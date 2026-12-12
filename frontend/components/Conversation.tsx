'use client';
import { useEffect, useRef, useState } from 'react';
import BotMarkdown from './BotMarkdown';
import type { Fact } from '@/lib/memory';

export type Mode = 'memory' | 'question';

export interface Msg {
  id: number;
  role: 'user' | 'bot';
  text: string;
  mode?: Mode;
  streaming?: boolean;
  error?: boolean;
  saved?: Fact[];        // set once the memory write finished (statements only)
  saveFailed?: boolean;  // the stream ended without the write finishing
  undone?: boolean;
  sources?: string[];    // what a question's answer drew on
}

// only wh-words: "Did some work on Atlas." is a statement, and a statement read as a question is never saved
const QUESTION_RE = /^(what|who|when|where|why|how|which|whose|whom)\b/i;
export const isQuestion = (t: string) => t.trim().endsWith('?') || QUESTION_RE.test(t.trim());

function Reply({ m, onUndo }: { m: Msg; onUndo: (m: Msg) => void }) {
  const [how, setHow] = useState(false);
  const busy = m.streaming && !m.text;
  return (
    <div className="bubble" aria-busy={m.streaming || undefined}>
      <p className="who">MemoryWeave</p>
      {busy ? <p style={{ margin: 0, color: 'var(--faint)' }}>Thinking…</p>
        : m.error ? <p className="err">{m.text}</p>
        : <div className={m.streaming ? 'cursor' : undefined}><BotMarkdown text={m.text} /></div>}
      {m.mode === 'memory' && !m.streaming && !m.error && (
        m.saved === undefined ? (m.saveFailed
          ? <p className="err" style={{ marginTop: 8 }}>Could not save this. Send it again to retry.</p>
          : <p className="small" style={{ marginTop: 8 }}>Saving…</p>)
        : m.saved.length === 0 ? <p className="small" style={{ marginTop: 8 }}>Nothing new to save.</p>
        : (
          <div className="receipt">
            <b>{m.undone ? 'Not saved.' : `Saved ${m.saved.length} ${m.saved.length === 1 ? 'fact' : 'facts'}:`}</b>
            <span style={m.undone ? { textDecoration: 'line-through' } : undefined}>{m.saved.map(f => f.text).join(' · ')}</span>
            {!m.undone && <button className="link" style={{ marginLeft: 'auto' }} onClick={() => onUndo(m)}>Undo</button>}
          </div>
        )
      )}
      {m.mode === 'question' && !m.streaming && !m.error && (
        <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column' }}>
          {!!m.sources?.length && (
            <>
              <button className="link" style={{ alignSelf: 'flex-start' }} aria-expanded={how} onClick={() => setHow(!how)}>
                {how ? 'Hide how I know' : 'Show how I know'}
              </button>
              {how && <ol className="how">{m.sources.map((s, i) => <li key={i}>{s}</li>)}</ol>}
            </>
          )}
          <p className="small" style={{ marginTop: 6 }}>
            {m.sources?.length ? 'Answered from saved facts' : 'Nothing saved matched this question'} · nothing new saved
          </p>
        </div>
      )}
    </div>
  );
}

export default function Conversation({
  msgs, onSend, onUndo, sending,
}: {
  msgs: Msg[];
  onSend: (text: string, mode: Mode) => void;
  onUndo: (m: Msg) => void;
  sending: boolean;
}) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const q = isQuestion(text);
  const last = msgs[msgs.length - 1];
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, last?.text]);

  const send = () => {
    const t = text.trim();
    if (!t || sending) return;
    onSend(t, q ? 'question' : 'memory');
    setText('');
  };

  return (
    <main className="chat-main">
      <div className="chat-col">
        <h1 className="h1">Your memory, in conversation</h1>
        {msgs.length === 0 ? (
          <p className="empty-chat">
            Tell me something to remember, like <q>My manager is Priya.</q> Later, ask <q>Who is my manager?</q> and I answer from what you saved.
          </p>
        ) : (
          <ol className="msgs" aria-label="Conversation" aria-live="polite">
            {msgs.map(m => (
              <li key={m.id} className={`msg${m.role === 'user' ? ' me' : ''}`}>
                {m.role === 'user'
                  ? <div className="bubble"><p className="who">You</p><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{m.text}</p></div>
                  : <Reply m={m} onUndo={onUndo} />}
              </li>
            ))}
          </ol>
        )}
        <div ref={endRef} />
        <form id="composer" className="composer" onSubmit={e => { e.preventDefault(); send(); }}>
          <label htmlFor="msg" className="lbl">Message</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <textarea
              id="msg" rows={2} value={text} aria-describedby="modehint"
              placeholder="Tell me something to remember, or ask a question"
              onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            />
            <button type="submit" className="btn btn-primary" style={{ minWidth: 96 }} disabled={sending || !text.trim()}>Send</button>
          </div>
          <p id="modehint" aria-live="polite" style={{ margin: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--body)' }}>
            <span className={`chip ${q ? 'chip-wait' : 'chip-ok'}`}>{q ? 'Question' : 'Memory'}</span>
            {q ? 'I will answer from memory and save nothing.' : 'I will save what you tell me. You can undo it.'}
          </p>
        </form>
      </div>
    </main>
  );
}
