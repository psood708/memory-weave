'use client';
import { useEffect, useState } from 'react';

type Summary = { turn_count: number; avg_token_efficiency: number; kg_contribution_rate: number; avg_judge_score: number | null };
type Turn = {
  turn_number: number; system_tokens: number; naive_tokens: number; token_efficiency: number;
  judge_score: number | null; kg_contributed: boolean; total_latency_ms: number | null;
};
type RTurn = {
  turn_number: number; context_relevance: number | null; faithfulness: number | null; answer_relevance: number | null;
};
type Health = { judge_status: 'active' | 'circuit_open'; queue_depth: number };

const pct = (v: number | null | undefined) => (v == null ? '—' : String(Math.round(v * 100)));
const TILE = (i: number) => ({ margin: 0, fontFamily: 'var(--display)', fontSize: 32, fontWeight: 600, color: `var(--${['accent', 'cyan', 'pink', 'amber'][i]})` });

export default function Insights({ sessionId }: { sessionId: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [quality, setQuality] = useState<RTurn[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const get = (path: string) => fetch(`/proxy/eval/${path}`, { credentials: 'include' }).then(r => (r.ok ? r.json() : Promise.reject()));
    get(`metrics?session_id=${sessionId}`)
      .then(d => { setSummary(d.summary); setTurns(d.turns ?? []); })
      .catch(() => { setFailed(true); setTurns([]); });
    get(`retrieval?session_id=${sessionId}`).then(d => setQuality(d.turns ?? [])).catch(() => {});
    get('health').then(setHealth).catch(() => {});
  }, [sessionId]);

  const scored = quality.filter(q => q.context_relevance != null || q.faithfulness != null || q.answer_relevance != null);
  const avgNaive = turns?.length ? Math.round(turns.reduce((a, t) => a + t.naive_tokens, 0) / turns.length) : 0;
  const avgUsed = turns?.length ? Math.round(turns.reduce((a, t) => a + t.system_tokens, 0) / turns.length) : 0;
  const tiles = summary && turns?.length ? [
    { label: 'Replies measured', value: String(summary.turn_count), note: 'In this chat' },
    { label: 'Tokens per reply', value: String(avgUsed), note: `${avgNaive} if I sent the whole chat` },
    { label: 'Replies that used the graph', value: `${Math.round(summary.kg_contribution_rate * 100)}%`, note: 'The rest came from recent turns and past chats' },
    { label: 'Average answer score', value: summary.avg_judge_score == null ? '—' : `${summary.avg_judge_score.toFixed(1)} / 5`, note: health?.judge_status === 'circuit_open' ? 'Scoring model is paused' : 'From the scoring model' },
  ] : [];

  return (
    <main id="main" className="page">
      <div className="page-inner">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h1 className="h1">Insights</h1>
          <p className="lede">How well memory is working in this chat. Updated after each reply. <a className="link" href="/dashboard?tab=docs#insights">How these are measured</a></p>
        </div>
        {turns === null ? (
          <p className="lede">Loading…</p>
        ) : failed ? (
          <p className="err" role="alert">Could not load Insights. Is the backend running?</p>
        ) : turns.length === 0 ? (
          <section className="card"><p className="lede">Nothing measured yet. Send a message in Chat and come back.</p></section>
        ) : (
          <>
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
              {tiles.map((k, i) => (
                <div key={k.label} className="card" style={{ gap: 4, padding: 20 }}>
                  <dt style={{ fontSize: 14, color: 'var(--muted)', fontWeight: 500 }}>{k.label}</dt>
                  <dd style={TILE(i)}>{k.value}</dd>
                  <dd style={{ margin: 0, fontSize: 13, color: 'var(--faint)' }}>{k.note}</dd>
                </div>
              ))}
            </dl>
            <section className="card" aria-labelledby="turns">
              <h2 id="turns" className="h2">Each reply</h2>
              <div className="table-box">
                <table className="t">
                  <thead><tr><th scope="col">Turn</th><th scope="col">Tokens used</th><th scope="col">Whole chat would use</th><th scope="col">Used graph</th><th scope="col">Score</th><th scope="col">Time</th></tr></thead>
                  <tbody>
                    {turns.map(t => (
                      <tr key={t.turn_number}>
                        <td>{t.turn_number}</td>
                        <td>{t.system_tokens.toLocaleString('en-US')}</td>
                        <td>{t.naive_tokens.toLocaleString('en-US')}</td>
                        <td>{t.kg_contributed ? 'Yes' : 'No'}</td>
                        <td>{t.judge_score == null ? '—' : t.judge_score.toFixed(1)}</td>
                        <td>{t.total_latency_ms == null ? '—' : `${(t.total_latency_ms / 1000).toFixed(1)} s`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="card" aria-labelledby="quality">
              <h2 id="quality" className="h2">Answer quality</h2>
              <p className="small">Scored by the scoring model for each question, out of 100.</p>
              {scored.length === 0 ? (
                <p className="lede">No scored questions yet.</p>
              ) : (
                <div className="table-box">
                  <table className="t">
                    <thead><tr><th scope="col">Turn</th><th scope="col">Found the right facts</th><th scope="col">Stuck to the facts</th><th scope="col">Answered the question</th></tr></thead>
                    <tbody>
                      {scored.map(q => (
                        <tr key={q.turn_number}><td>{q.turn_number}</td><td>{pct(q.context_relevance)}</td><td>{pct(q.faithfulness)}</td><td>{pct(q.answer_relevance)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
