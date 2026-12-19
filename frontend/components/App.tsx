'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import Topbar, { type Tab, TABS } from './Topbar';
import Conversation, { type Msg, type Mode } from './Conversation';
import MemoryPanel from './MemoryPanel';
import Files from './Files';
import Insights from './EvalDashboard';
import Help from './Docs';
import Settings from './Settings';
import { fetchMemoryState, forgetFact, streamChat, type MemoryState, type Provider } from '@/lib/api';
import { newFacts, sourceFacts, toFacts, type Fact } from '@/lib/memory';

const tabFromUrl = (fallback: Tab): Tab => {
  if (typeof window === 'undefined') return fallback;
  const t = new URLSearchParams(window.location.search).get('tab');
  return TABS.some(([id]) => id === t) ? (t as Tab) : fallback;
};

export default function App(props: { initialTab?: Tab }) {
  const { data: session } = useSession();
  const [tab, setTabState] = useState<Tab>(props.initialTab ?? 'conversation');
  const [sessionId] = useState(() => {
    if (typeof window === 'undefined') return '';
    const stored = sessionStorage.getItem('mw.session');
    if (stored) return stored;
    const id = crypto.randomUUID();
    sessionStorage.setItem('mw.session', id);
    return id;
  });
  const [provider, setProvider] = useState<Provider>('ollama');
  const [configured, setConfigured] = useState<Provider | null>(null);
  const [chatModel, setChatModel] = useState('');
  const [memory, setMemory] = useState<MemoryState | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [sending, setSending] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(true);
  const memoryRef = useRef<MemoryState | null>(null);
  const idRef = useRef(0);
  memoryRef.current = memory;

  // tabs live in the URL so Back and reload land on the same screen
  const setTab = (t: Tab) => {
    setTabState(t);
    window.history.pushState(null, '', t === 'conversation' ? '/dashboard' : `/dashboard?tab=${t}`);
  };
  useEffect(() => {
    const onPop = () => setTabState(tabFromUrl('conversation'));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => { setMemoryOpen(localStorage.getItem('mw.memoryOpen') !== '0'); }, []);
  const toggleMemory = () => setMemoryOpen(o => { try { localStorage.setItem('mw.memoryOpen', o ? '0' : '1'); } catch {} return !o; });

  // saved provider + model; read again when the tab regains focus (the user may come back from /setup)
  const refreshConfig = useCallback(() => {
    fetch('/proxy/api/user/model-config', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (!data?.configured) return;
        // the DB stores HuggingFace as "huggingface"; the frontend calls it "custom"
        const p: Provider = data.provider === 'huggingface' ? 'custom' : (['ollama', 'groq', 'custom'].includes(data.provider) ? data.provider : 'ollama');
        setProvider(p);
        setConfigured(p);
        setChatModel(data.chat_model ?? '');
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    refreshConfig();
    const onVisible = () => { if (document.visibilityState === 'visible') refreshConfig(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshConfig]);

  const reloadMemory = useCallback(async () => {
    const ms = await fetchMemoryState(sessionId, provider);
    setMemory(ms);
    return ms;
  }, [sessionId, provider]);
  useEffect(() => { if (sessionId) reloadMemory().catch(() => {}); }, [sessionId, reloadMemory]);

  const patch = (id: number, p: Partial<Msg>) => setMsgs(ms => ms.map(m => (m.id === id ? { ...m, ...p } : m)));

  const onSend = async (text: string, mode: Mode) => {
    const userId = ++idRef.current, botId = ++idRef.current;
    let acc = '', written = false;
    setSending(true);
    setMsgs(ms => [...ms, { id: userId, role: 'user', text }, { id: botId, role: 'bot', text: '', mode, streaming: true }]);
    // Undo forgets every fact in the receipt, so diff against a real snapshot: never treat "not loaded yet" as "no facts".
    const snap = memoryRef.current ?? (await reloadMemory().catch(() => null));
    const before = snap ? toFacts(snap.entities, snap.edges) : null;
    streamChat(sessionId, text, provider, mode, {
      onAgentStep: () => {},
      onToken: t => { acc += t; patch(botId, { text: acc }); },
      onDone: (_meta, context) => {
        const sources = [
          ...sourceFacts((context?.nodes ?? []).map((n: { name: string }) => n.name)),
          ...(context?.episodes ?? []).map((e: { text: string }) => `From an earlier chat: “${e.text.replace(/^User:\s*/, '').split(/\s*Assistant:/)[0]}”`),  // keep what you said, not the transcript
        ].slice(0, 6);
        patch(botId, { streaming: false, text: acc, sources });
      },
      onMemoryUpdated: () => {
        written = true;
        reloadMemory()
          // no snapshot: we cannot tell what is new, so offer nothing to undo rather than everything
          .then(ms => patch(botId, { saved: before ? newFacts(before, toFacts(ms.entities, ms.edges)) : [] }))
          .catch(() => patch(botId, { saveFailed: true }));
      },
      onError: err => patch(botId, { streaming: false, error: true, text: err.message || 'The model did not respond.' }),
      onClose: () => {
        setSending(false);
        if (mode === 'memory' && !written) patch(botId, { streaming: false, saveFailed: true });
      },
    });
  };

  const forget = async (f: Fact) => {
    await forgetFact(sessionId, provider, f.source, f.target);
    await reloadMemory();
  };

  const onUndo = async (m: Msg) => {
    try {
      for (const f of m.saved ?? []) await forgetFact(sessionId, provider, f.source, f.target);
      patch(m.id, { undone: true });
    } finally {
      reloadMemory().catch(() => {});
    }
  };

  return (
    <div className="app">
      <a className="skip" href={tab === 'conversation' ? '#msg' : '#main'}>{tab === 'conversation' ? 'Skip to message box' : 'Skip to content'}</a>
      <Topbar
        tab={tab} onTab={setTab} provider={provider} configuredProvider={configured} chatModel={chatModel}
        {...(tab === 'conversation' ? { memoryOpen, onToggleMemory: toggleMemory } : {})}
      />
      {tab === 'conversation' && (
        <div className="chat-wrap">
          <Conversation msgs={msgs} onSend={onSend} onUndo={onUndo} sending={sending} />
          {memoryOpen && <MemoryPanel entities={memory?.entities ?? []} edges={memory?.edges ?? []} onForget={forget} />}
        </div>
      )}
      {tab === 'files' && <Files sessionId={sessionId} provider={provider} />}
      {tab === 'evals' && <Insights sessionId={sessionId} />}
      {tab === 'docs' && <Help />}
      {tab === 'settings' && (
        <Settings
          sessionId={sessionId} provider={provider} chatModel={chatModel} memory={memory} user={session?.user ?? null}
          onCleared={async target => {
            if (target === 'all' || target === 'working') setMsgs([]);
            await reloadMemory().catch(() => {});
          }}
        />
      )}
    </div>
  );
}
