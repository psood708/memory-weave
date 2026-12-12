'use client';
import { useCallback, useEffect, useState } from 'react';

interface FileRecord {
  id: string;
  filename: string;
  file_type: string;
  size_bytes: number;
  chunk_count: number;
  kg_nodes: number;
  status: 'processing' | 'ready' | 'error';
  uploaded_at: string;
}

const MAX = 5 * 1024 * 1024;
const STATUS = { ready: ['Ready', 'chip-ok'], processing: ['Learning…', 'chip-wait'], error: ['Failed', ''] } as const;

function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export default function Files({ sessionId, provider }: { sessionId: string; provider: string }) {
  const [files, setFiles] = useState<FileRecord[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/proxy/api/files', { credentials: 'include' });
      setFiles(res.ok ? await res.json() : []);
    } catch {
      setFiles([]);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNote('');
    if (file.size > MAX) return setError(`${file.name} is ${fmtBytes(file.size)}. The limit is 5 MB.`);
    setError('');
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('session_id', sessionId);
      form.append('provider', provider);
      const res = await fetch('/proxy/api/files/upload', { method: 'POST', credentials: 'include', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(`Could not add ${file.name}: ${data.detail ?? res.statusText}`);
      else setNote(`Added ${file.name}: ${data.chunk_count} passages, ${data.kg_nodes} names.`);
      await load();
    } catch {
      setError(`Could not add ${file.name}: the server did not answer.`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: FileRecord) => {
    try {
      const res = await fetch(`/proxy/api/files/${f.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error();
      setFiles(fs => (fs ?? []).filter(x => x.id !== f.id));
      setNote(`Removed ${f.filename}.`);
    } catch {
      setNote(`Could not remove ${f.filename}. Try again.`);
    }
  };

  return (
    <main id="main" className="page">
      <div className="page-inner">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h1 className="h1">Files</h1>
          <p className="lede">Add a document and I will learn the facts in it, so you can ask about them in chat.</p>
        </div>
        <section className="card" aria-labelledby="add">
          <h2 id="add" className="h2">Add a file</h2>
          <div style={{ border: '2px dashed var(--input-line)', borderRadius: 12, padding: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label htmlFor="file" className="lbl">Choose a file</label>
            <input id="file" type="file" accept=".pdf,.txt,.md,.py,.js,.ts,.json,.yaml,.yml,.toml" aria-describedby="filehint fileerr" onChange={upload} disabled={busy} />
            <p id="filehint" className="small">{busy ? 'Reading the file…' : 'PDF, TXT, MD, PY, JS, TS, JSON, YAML or TOML, up to 5 MB.'}</p>
            <p id="fileerr" role="alert" className="err">{error}</p>
          </div>
        </section>
        <section className="card" aria-labelledby="yours">
          <h2 id="yours" className="h2">Your files</h2>
          <p aria-live="polite" className="small">{note}</p>
          {files === null ? (
            <p className="lede">Loading…</p>
          ) : files.length === 0 ? (
            <p className="lede">No files yet. Add one above.</p>
          ) : (
            <div className="table-box">
              <table className="t">
                <thead><tr><th scope="col">File</th><th scope="col">Size</th><th scope="col">What I learned</th><th scope="col">Status</th><th scope="col">Added</th><th scope="col">Action</th></tr></thead>
                <tbody>
                  {files.map(f => {
                    const [label, chip] = STATUS[f.status] ?? STATUS.error;
                    return (
                      <tr key={f.id}>
                        <td style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{f.filename}</td>
                        <td>{fmtBytes(f.size_bytes)}</td>
                        <td>{f.status === 'ready' ? `${f.chunk_count} passages · ${f.kg_nodes ?? 0} names` : '—'}</td>
                        <td><span className={`chip ${chip}`}>{label}</span></td>
                        <td>{fmtDate(f.uploaded_at)}</td>
                        <td><button className="link" aria-label={`Remove ${f.filename}`} onClick={() => remove(f)}>Remove</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
