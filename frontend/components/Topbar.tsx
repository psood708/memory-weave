'use client';
import { useEffect, useState } from 'react';
import type { Provider } from '@/lib/api';
import { useTheme } from '@/lib/theme';

export type Tab = 'conversation' | 'files' | 'evals' | 'docs' | 'settings';
export const TABS: [Tab, string][] = [
  ['conversation', 'Chat'], ['files', 'Files'], ['evals', 'Insights'], ['docs', 'Help'], ['settings', 'Settings'],
];

export function Brand({ href }: { href?: string }) {
  const inner = (
    <>
      <span className="dots" aria-hidden="true"><i style={{ background: 'var(--pink)' }} /><i style={{ background: 'var(--cyan)' }} /><i style={{ background: 'var(--lime)' }} /></span>
      MemoryWeave
    </>
  );
  return href ? <a className="brand" href={href}>{inner}</a> : <div className="brand">{inner}</div>;
}

export function ThemeButton() {
  const [dark, setDark] = useTheme();
  return <button className="btn" aria-pressed={dark} onClick={() => setDark(!dark)}>Dark mode</button>;
}

async function pingOllama(): Promise<boolean> {
  try {
    const res = await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

// Ollama must answer on this computer; a cloud provider must have been saved with its key.
function useStatus(provider: Provider, configured: Provider | null, chatModel: string) {
  const [ollama, setOllama] = useState<'checking' | 'ok' | 'down'>('checking');
  useEffect(() => {
    if (provider !== 'ollama') return;
    let live = true;
    const check = async () => { const ok = await pingOllama(); if (live) setOllama(ok ? 'ok' : 'down'); };
    check();
    const id = setInterval(check, 30_000);
    return () => { live = false; clearInterval(id); };
  }, [provider]);
  const model = chatModel || (provider === 'ollama' ? 'Ollama' : provider === 'groq' ? 'Groq' : 'HuggingFace');
  if (provider === 'ollama') {
    if (ollama === 'ok') return { text: `${model} on this computer · ready`, color: 'var(--ok)' };
    if (ollama === 'checking') return { text: 'Checking Ollama…', color: 'var(--faint)' };
    return { text: 'Ollama is not running. Start it with: ollama serve', color: 'var(--danger)' };
  }
  return configured === provider
    ? { text: `${model} · ready`, color: 'var(--ok)' }
    : { text: 'No API key saved. Open Settings › Change models', color: 'var(--danger)' };
}

export default function Topbar({
  tab, onTab, provider, configuredProvider, chatModel, memoryOpen, onToggleMemory,
}: {
  tab: Tab;
  onTab: (t: Tab) => void;
  provider: Provider;
  configuredProvider: Provider | null;
  chatModel: string;
  memoryOpen?: boolean;
  onToggleMemory?: () => void;
}) {
  const status = useStatus(provider, configuredProvider, chatModel);
  return (
    <header className="topbar">
      <Brand href="/dashboard" />
      <nav aria-label="Main">
        <ul className="nav-list">
          {TABS.map(([id, label]) => (
            <li key={id}>
              <a
                className="nav"
                href={`/dashboard?tab=${id}`}
                aria-current={tab === id ? 'page' : undefined}
                onClick={e => { e.preventDefault(); onTab(id); }}
              >{label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="topbar-end">
        <p className="status" role="status"><i aria-hidden="true" style={{ background: status.color }} />{status.text}</p>
        {onToggleMemory && (
          <button className="btn" aria-expanded={memoryOpen} aria-controls="memory" onClick={onToggleMemory}>
            {memoryOpen ? 'Hide memory' : 'Show memory'}
          </button>
        )}
        <ThemeButton />
      </div>
    </header>
  );
}
