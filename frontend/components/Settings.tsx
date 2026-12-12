'use client';
import { useState } from 'react';
import { signOut } from 'next-auth/react';
import { clearMemory } from '@/lib/api';
import type { MemoryState, Provider } from '@/lib/api';
import { useTheme } from '@/lib/theme';

type Target = 'all' | 'episodic' | 'kg' | 'working';
const CLEARS: { id: Target; title: string; desc: string }[] = [
  { id: 'working', title: 'Recent chat', desc: 'Starts this chat fresh. Saved facts stay.' },
  { id: 'episodic', title: 'Saved conversations', desc: 'Deletes the past chats I search through.' },
  { id: 'kg', title: 'Graph', desc: 'Deletes every saved name and link.' },
  { id: 'all', title: 'Everything', desc: 'All of the above. Your account and settings stay.' },
];
const RUNS_ON: Record<Provider, string> = { ollama: 'Ollama on this computer', groq: 'Groq', custom: 'HuggingFace' };

export default function Settings({
  sessionId, provider, chatModel, memory, user, onCleared,
}: {
  sessionId: string;
  provider: Provider;
  chatModel: string;
  memory: MemoryState | null;
  user: { name?: string | null; email?: string | null } | null;
  onCleared: (target: Target) => Promise<void>;
}) {
  const [dark, setDark] = useTheme();
  const [confirming, setConfirming] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const clear = async (k: (typeof CLEARS)[number]) => {
    setBusy(true);
    try {
      await clearMemory(sessionId, provider, k.id);
      await onCleared(k.id);
      setMsg(`${k.title} cleared.`);
    } catch {
      setMsg(`Could not clear ${k.title.toLowerCase()}. Try again.`);
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const counts = [
    ['Recent turns in this chat', memory ? String(memory.working_turns.length) : '—'],
    ['Saved conversations', memory ? String(memory.episodes.length) : '—'],
    ['Graph', !memory ? '—' : memory.entities.length ? `${memory.entities.length} names · ${memory.edges.length} links` : 'Empty'],
  ];

  return (
    <main id="main" className="page">
      <div className="page-inner" style={{ maxWidth: 880 }}>
        <h1 className="h1">Settings</h1>
        <section className="card" aria-labelledby="model">
          <h2 id="model" className="h2">Model</h2>
          <dl className="grid-dl">
            <div><dt className="small">Runs on</dt><dd style={{ fontWeight: 500 }}>{RUNS_ON[provider]}</dd></div>
            <div><dt className="small">Chat model</dt><dd style={{ fontWeight: 500 }}>{chatModel || 'Default'}</dd></div>
          </dl>
          <a className="btn" href="/setup" style={{ alignSelf: 'flex-start' }}>Change models</a>
        </section>
        <section className="card" aria-labelledby="look">
          <h2 id="look" className="h2">Appearance</h2>
          <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: '8px 24px' }}>
            <legend className="lbl" style={{ padding: 0, marginBottom: 8 }}>Theme</legend>
            {([[false, 'Light'], [true, 'Dark']] as const).map(([v, label]) => (
              <label key={label} className="check">
                <input type="radio" name="theme" checked={dark === v} onChange={() => setDark(v)} />{label}
              </label>
            ))}
          </fieldset>
        </section>
        <section className="card" aria-labelledby="mem">
          <h2 id="mem" className="h2">Memory</h2>
          <dl className="grid-dl">
            {counts.map(([label, value]) => (
              <div key={label}><dt className="small">{label}</dt><dd style={{ fontFamily: 'var(--display)', fontSize: 24, fontWeight: 600 }}>{value}</dd></div>
            ))}
          </dl>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
            {CLEARS.map(k => (
              <li key={k.id} style={{ borderTop: '1px solid var(--line2)', padding: '14px 0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 16px' }}>
                <div style={{ flex: '1 1 320px' }}>
                  <p style={{ margin: 0, fontWeight: 600 }}>{k.title}</p>
                  <p className="small">{k.desc}</p>
                </div>
                {confirming === k.id ? (
                  <div role="group" aria-label={`Clear ${k.title.toLowerCase()}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 14 }}>This can&apos;t be undone.</span>
                    <button className="btn btn-danger" disabled={busy} onClick={() => clear(k)}>{busy ? 'Clearing…' : `Clear ${k.title.toLowerCase()}`}</button>
                    <button className="btn" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button>
                  </div>
                ) : (
                  <button className="btn btn-danger" aria-label={`Clear ${k.title.toLowerCase()}`} onClick={() => setConfirming(k.id)}>Clear…</button>
                )}
              </li>
            ))}
          </ul>
          <p aria-live="polite" className="small">{msg}</p>
        </section>
        <section className="card" aria-labelledby="acct">
          <h2 id="acct" className="h2">Account</h2>
          <p style={{ margin: 0 }}>{user?.name || user?.email ? `Signed in as ${user.name || user.email}.` : 'Signed in.'}</p>
          <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => signOut({ callbackUrl: '/' })}>Sign out</button>
        </section>
        <section className="card" aria-labelledby="about">
          <h2 id="about" className="h2">About</h2>
          <dl className="grid-dl">
            <div><dt className="small">Version</dt><dd>v0.4</dd></div>
            <div><dt className="small">Memory parts</dt><dd>Recent turns, saved conversations, graph</dd></div>
            <div><dt className="small">Stored in</dt><dd>Postgres, ChromaDB and a graph file on the server</dd></div>
          </dl>
        </section>
      </div>
    </main>
  );
}
