'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

type ProviderId = 'ollama' | 'groq' | 'huggingface';
type Entry = { id: string; label: string };
type Catalog = { chat: Entry[]; embedding: Entry[]; judge: Entry[] };

const PROVIDERS: { id: ProviderId; name: string; desc: string; key?: string; url?: string; host?: string }[] = [
  { id: 'ollama', name: 'Ollama on this computer', desc: 'Private and free. Needs Ollama running.' },
  { id: 'groq', name: 'Groq', desc: 'Fast cloud models. Needs a Groq API key.', key: 'Groq API key', url: 'https://console.groq.com/keys', host: 'console.groq.com/keys' },
  { id: 'huggingface', name: 'HuggingFace', desc: 'Open models in the cloud. Needs a HuggingFace access token.', key: 'HuggingFace access token', url: 'https://huggingface.co/settings/tokens', host: 'huggingface.co/settings/tokens' },
];
const STEPS = ['1 · Where it runs', '2 · Connect', '3 · Models'];
const PICKERS: { role: keyof Catalog; label: string; hint: string }[] = [
  { role: 'chat', label: 'Chat model', hint: 'Writes the answers.' },
  { role: 'embedding', label: 'Search model', hint: 'Finds past conversations that match your question.' },
  { role: 'judge', label: 'Scoring model', hint: 'Scores answers for the Insights page.' },
];

export default function Setup() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [provider, setProvider] = useState<ProviderId>('ollama');
  const [key, setKey] = useState('');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [picked, setPicked] = useState<Record<keyof Catalog, string>>({ chat: '', embedding: '', judge: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pv = PROVIDERS.find(p => p.id === provider)!;

  useEffect(() => {
    fetch('/proxy/api/models/catalog')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((d: Catalog) => {
        setCatalog(d);
        setPicked({ chat: d.chat[0]?.id ?? '', embedding: d.embedding[0]?.id ?? '', judge: d.judge[0]?.id ?? '' });
      })
      .catch(() => setError('Could not load the model list. Is the backend running?'));
  }, []);

  const save = async (body: object) => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch('/proxy/api/user/model-config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail ?? 'Could not save your choices.');
      router.push('/dashboard');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your choices.');
      setSaving(false);
    }
  };

  const next = () => {
    if (step === 2 && pv.key && !key.trim()) return setError(`Add your ${pv.key} to continue.`);
    setError('');
    setStep(step + 1);
  };
  const back = () => { setError(''); setStep(step - 1); };

  return (
    <>
      <h1 className="h1">Set up MemoryWeave</h1>
      <ol aria-label="Setup steps" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {STEPS.map((label, i) => {
          const n = i + 1;
          return (
            <li key={label} aria-current={n === step ? 'step' : undefined} style={{
              padding: '6px 14px', borderRadius: 999, fontSize: 14, fontWeight: 600,
              ...(n === step ? { background: 'var(--accent)', color: 'var(--accent-ink)' }
                : n < step ? { background: 'var(--saved-bg)', color: 'var(--saved-ink)' }
                : { border: '1px solid var(--line)', color: 'var(--muted)' }),
            }}>{label}</li>
          );
        })}
      </ol>

      {step === 1 && (
        <section className="card">
          <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <legend className="h2" style={{ padding: 0, marginBottom: 12 }}>Where should the model run?</legend>
            {PROVIDERS.map(p => (
              <label key={p.id} style={{
                display: 'flex', gap: 12, alignItems: 'flex-start', padding: '14px 16px', borderRadius: 12, cursor: 'pointer',
                border: `2px solid ${p.id === provider ? 'var(--accent)' : 'var(--line)'}`, background: p.id === provider ? 'var(--hover)' : undefined,
              }}>
                <input type="radio" name="provider" checked={p.id === provider} onChange={() => { setProvider(p.id); setKey(''); }}
                  style={{ width: 20, height: 20, margin: '2px 0 0', accentColor: 'var(--accent)' }} />
                <span style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontWeight: 600 }}>{p.name}</span>
                  <span style={{ color: 'var(--muted)', fontSize: 14 }}>{p.desc}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <button className="link" disabled={saving} onClick={() => save({ provider: 'ollama' })}>Skip and use Ollama defaults</button>
            <button className="btn btn-primary" onClick={next}>Continue</button>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="card">
          <h2 className="h2">{pv.key ? `Connect ${pv.name}` : 'Check Ollama'}</h2>
          {pv.key ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="key" className="lbl">{pv.key}</label>
              <input id="key" className="field" type="password" autoComplete="off" value={key}
                onChange={e => { setKey(e.target.value); setError(''); }}
                aria-describedby="keyhint keyerr" aria-invalid={!!error} style={{ maxWidth: 520 }} />
              <p id="keyhint" className="small">Get one at <a className="link" href={pv.url} target="_blank" rel="noreferrer">{pv.host}</a>. It is stored encrypted, and only used to call {pv.name}.</p>
            </div>
          ) : (
            <p className="small">Ollama must be running on this computer. If it is not, open a terminal and run <span className="code">ollama serve</span>, then pull the chat model you pick next.</p>
          )}
          <p id="keyerr" role="alert" className="err">{error}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
            <button className="btn" onClick={back}>Back</button>
            <button className="btn btn-primary" onClick={next}>Continue</button>
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="card">
          <h2 className="h2">Pick your models</h2>
          {!catalog ? <p className="lede">Loading models…</p> : PICKERS.map(m => (
            <div key={m.role} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor={m.role} className="lbl">{m.label}</label>
              <select id={m.role} className="field" value={picked[m.role]} aria-describedby={`${m.role}-hint`} style={{ maxWidth: 520 }}
                onChange={e => setPicked({ ...picked, [m.role]: e.target.value })}>
                {catalog[m.role].map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <p id={`${m.role}-hint`} className="small">{m.hint}</p>
            </div>
          ))}
          <p role="alert" className="err">{error}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
            <button className="btn" onClick={back}>Back</button>
            <button className="btn btn-primary" disabled={saving || !catalog} onClick={() => save({
              provider,
              chat_model: picked.chat || null,
              embedding_model: picked.embedding || null,
              judge_model: picked.judge || null,
              hf_api_key: pv.key ? key.trim() : null,
            })}>{saving ? 'Saving…' : 'Finish and start chatting'}</button>
          </div>
        </section>
      )}
    </>
  );
}
