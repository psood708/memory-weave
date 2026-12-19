'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hueFor, layout, shown, spread, toFacts, type Fact, type RawEdge, type RawEntity } from '@/lib/memory';

const SHAPE: Record<string, string> = { person: '999px', organization: '4px', company: '4px' };
const NODE = { w: 130, h: 50 };  // a name button at its widest (.node max-width 140 incl. border) and two lines tall

function Graph({ entities, edges, facts }: { entities: RawEntity[]; edges: RawEdge[]; facts: Fact[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const rings = useMemo(() => layout(entities, edges), [entities, edges]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rings.length > 0]);  // the box only exists once there is something to draw
  // tall enough that the names fill about half the box, so spread() has room
  const height = Math.max(380, Math.min(900, width ? Math.ceil((rings.length * (NODE.w + 6) * (NODE.h + 6)) / (0.5 * width)) : 0));
  const placed = useMemo(() => (width ? spread(rings, { w: width, h: height }, NODE) : rings), [rings, width, height]);
  const pos = useMemo(() => new Map(placed.map(p => [p.name, p])), [placed]);
  const [picked, setPicked] = useState<string | null>(null);
  const sel = picked && pos.has(picked) ? picked : (pos.has('User') ? 'User' : placed[0]?.name);
  if (!placed.length) return <p className="lede">Nothing saved yet. Tell me something in the chat and it shows up here.</p>;

  const line = (f: Fact) => { const a = pos.get(f.source), b = pos.get(f.target); return a && b ? `M ${a.x} ${a.y} L ${b.x} ${b.y} ` : ''; };
  const hot = (f: Fact) => f.source === sel || f.target === sel;
  const d = (keep: (f: Fact) => boolean) => facts.filter(keep).map(line).join('');
  const selHue = `var(--${hueFor(pos.get(sel!)?.kind ?? '')})`;
  const selFacts = facts.filter(hot);

  return (
    <>
      <div ref={box} className="graph" style={{ height }} role="group" aria-label={`Memory graph: ${placed.length} names, ${facts.length} links`}>
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={d(f => !f.past && !hot(f))} style={{ stroke: 'var(--edge)', strokeWidth: 1.5 }} />
          <path d={d(f => f.past && !hot(f))} style={{ stroke: 'var(--edge)', strokeWidth: 1.5, strokeDasharray: '5 5' }} />
          <path d={d(f => !f.past && hot(f))} style={{ stroke: selHue, strokeWidth: 3 }} />
          <path d={d(f => f.past && hot(f))} style={{ stroke: selHue, strokeWidth: 3, strokeDasharray: '5 5' }} />
        </svg>
        {placed.map(n => {
          const on = n.name === sel, hue = `var(--${hueFor(n.kind)})`, k = n.kind.toLowerCase();
          return (
            <button
              key={n.name} className="node" aria-pressed={on}
              aria-label={`${shown(n.name)}, ${k}, ${n.links} ${n.links === 1 ? 'link' : 'links'}`}
              onClick={() => setPicked(n.name)}
              style={{
                left: `${n.x}%`, top: `${n.y}%`, borderRadius: SHAPE[k] ?? '12px', borderColor: hue,
                borderStyle: k === 'tool' || k === 'technology' ? 'dashed' : 'solid',
                ...(on ? { background: hue, color: 'var(--accent-ink)' } : {}),
              }}
            >
              <b>{shown(n.name)}</b>
              <small style={on ? undefined : { color: hue }}>{n.kind}</small>
            </button>
          );
        })}
      </div>
      <p className="small">Solid line: current · dashed line: past. Pick a name to see what I know about it.</p>
      <section aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>What I know about {shown(sel!)}</h3>
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {selFacts.map(f => <li key={f.key}>{f.text}{f.past && <span style={{ color: 'var(--faint)' }}> · past</span>}</li>)}
        </ul>
      </section>
    </>
  );
}

function FactList({ facts, onForget }: { facts: Fact[]; onForget: (f: Fact) => Promise<void> }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'now' | 'past'>('all');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const rows = facts.filter(f => (filter === 'all' || (filter === 'past') === f.past) && f.text.toLowerCase().includes(query.toLowerCase()));

  const forget = async (f: Fact) => {
    setBusy(f.key);
    try { await onForget(f); setNote(`Forgot: ${f.text}`); }
    catch { setNote(`Could not forget "${f.text}". Try again.`); }
    finally { setBusy(null); setConfirm(null); }
  };

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label htmlFor="q" className="lbl">Search facts</label>
        <input id="q" type="search" className="field" value={query} onChange={e => setQuery(e.target.value)} placeholder="A name, a project, a place…" />
      </div>
      <div role="group" aria-label="Show facts" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {([['all', 'All'], ['now', 'Current'], ['past', 'Past']] as const).map(([id, label]) => (
          <button key={id} className="btn pick" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      <p aria-live="polite" className="small">{note}</p>
      <div className="table-box">
        <table className="t">
          <thead><tr><th scope="col" style={{ width: '58%' }}>Fact</th><th scope="col" style={{ width: '16%' }}>Status</th><th scope="col" style={{ width: '26%' }}>Action</th></tr></thead>
          <tbody>
            {rows.map(f => (
              <tr key={f.key}>
                <td style={f.past ? { color: 'var(--muted)' } : { fontWeight: 500 }}>{f.text}</td>
                <td><span className={`chip ${f.past ? 'chip-wait' : 'chip-ok'}`}>{f.past ? 'Past' : 'Current'}</span></td>
                <td>
                  {confirm === f.key ? (
                    <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      <button className="link" style={{ color: 'var(--danger)' }} disabled={busy === f.key} onClick={() => forget(f)} aria-label={`Yes, forget: ${f.text}`}>Forget</button>
                      <button className="link" onClick={() => setConfirm(null)}>Keep</button>
                    </span>
                  ) : (
                    <button className="link" aria-label={`Forget: ${f.text}`} onClick={() => setConfirm(f.key)}>Forget…</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">{rows.length} of {facts.length} facts shown{facts.length ? '' : '. Nothing saved yet.'}</p>
    </>
  );
}

export default function MemoryPanel({
  entities, edges, onForget,
}: {
  entities: RawEntity[];
  edges: RawEdge[];
  onForget: (f: Fact) => Promise<void>;
}) {
  const [view, setView] = useState<'graph' | 'facts'>('graph');
  const facts = useMemo(() => toFacts(entities, edges), [entities, edges]);
  return (
    <aside id="memory" className="memory" aria-label="Saved memory">
      <h2 className="h2">What I remember</h2>
      <div role="group" aria-label="View" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button className="btn pick" aria-pressed={view === 'graph'} onClick={() => setView('graph')}>Graph</button>
        <button className="btn pick" aria-pressed={view === 'facts'} onClick={() => setView('facts')}>Facts</button>
      </div>
      {view === 'graph'
        ? <Graph entities={entities} edges={edges} facts={facts} />
        : <FactList facts={facts} onForget={onForget} />}
    </aside>
  );
}
