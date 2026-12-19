// Turns the raw graph from /api/memory into what the chat screen shows: readable facts and a laid-out graph.
// No imports on purpose: `node --test` runs lib/memory.test.mjs against this file directly.

export interface RawEntity { id: string; name: string; type: string; kind?: string; degree: number }
export interface RawEdge { s: string; t: string; rel: string; active?: boolean }

export interface Fact {
  key: string;            // stable id for React and for Forget
  source: string;         // node names, as the forget endpoint expects them
  target: string;
  text: string;           // "You work at Brightpath"
  past: boolean;
}

const ME = 'User';
export const shown = (name: string) => (name === ME ? 'You' : name);

// "works_at" said about the speaker reads "You work at"; only the first verb changes.
function verbFor(subject: string, rel: string): string {
  const words = rel.replace(/^previously_/, '').split('_').filter(Boolean);
  if (subject === ME && words.length) {
    const irregular: Record<string, string> = { is: 'are', was: 'were', has: 'have' };
    const w = words[0];
    words[0] = irregular[w] ?? (w.endsWith('ss') || !w.endsWith('s') ? w : w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.slice(0, -1));
  }
  return words.join(' ');
}

export function toFacts(entities: RawEntity[], edges: RawEdge[]): Fact[] {
  const byId = new Map(entities.map(e => [e.id, e.name]));
  return edges.flatMap(e => {
    const s = byId.get(e.s), t = byId.get(e.t);
    if (!s || !t) return [];
    const past = e.active === false || e.rel.startsWith('previously_');
    return [{ key: `${s}→${t}`, source: s, target: t, past, text: `${shown(s)} ${verbFor(s, e.rel)} ${shown(t)}` }];
  });
}

// The answer's context arrives as prompt lines; keep the "(a, rel, b)" facts and say them as sentences.
// shortcut: the backend cuts each line at 60 chars, so a very long fact is dropped; send structured facts if that bites.
// Facts under a "Link between X and Y:" heading are the path the answer used; prefer those over the whole neighbourhood.
export function sourceFacts(lines: string[]): string[] {
  const link: string[] = [], all: string[] = [];
  let inLink = false;
  for (const raw of lines) {
    const l = raw.trim(), m = /^\((.+?), (.+?), (.+)\)$/.exec(l);
    if (!m) { inLink = l.startsWith('Link between'); continue; }
    (inLink ? link : all).push(`${shown(m[1])} ${verbFor(m[1], m[2].replace(/ /g, '_'))} ${shown(m[3])}`);
  }
  return [...new Set(link.length ? link : all)];
}

// Facts present now that were not there before: what the last message saved.
export function newFacts(before: Fact[], after: Fact[]): Fact[] {
  const had = new Set(before.map(f => f.key + f.text));
  return after.filter(f => !had.has(f.key + f.text));
}

// One colour per kind of thing; the CSS variables exist in both themes.
export function hueFor(kind: string): string {
  const k = kind.toLowerCase();
  if (k === 'person') return 'pink';
  if (k === 'organization' || k === 'company') return 'cyan';
  if (k === 'project') return 'lime';
  if (k === 'event' || k === 'tool' || k === 'technology') return 'amber';
  return 'accent';
}

export interface Placed { name: string; kind: string; x: number; y: number; links: number }

// Rings around the user: direct links on the first ring, their links on the next, and so on.
// Children sit near their parent's angle so lines rarely cross. x, y are % of the box, kept 12..88.
// spread() then pushes apart any names that still overlap.
export function layout(entities: RawEntity[], edges: RawEdge[]): Placed[] {
  const names = entities.map(e => e.name);
  const kind = new Map(entities.map(e => [e.name, e.kind || e.type]));
  const byId = new Map(entities.map(e => [e.id, e.name]));
  const adj = new Map<string, Set<string>>(names.map(n => [n, new Set()]));
  for (const e of edges) {
    const s = byId.get(e.s), t = byId.get(e.t);
    if (s && t && s !== t) { adj.get(s)!.add(t); adj.get(t)!.add(s); }
  }
  const linked = names.filter(n => adj.get(n)!.size > 0);
  if (!linked.length) return [];
  const root = adj.has(ME) && adj.get(ME)!.size ? ME : linked.reduce((a, b) => (adj.get(b)!.size > adj.get(a)!.size ? b : a));

  const angle = new Map<string, number>([[root, 0]]);
  const ring = new Map<string, number>([[root, 0]]);
  let frontier = [root];
  const seen = new Set([root]);
  while (frontier.length) {
    const next: string[] = [];
    for (const p of frontier) for (const c of [...adj.get(p)!].sort()) if (!seen.has(c)) { seen.add(c); next.push(c); ring.set(c, ring.get(p)! + 1); angle.set(c, angle.get(p)!); }
    // spread this ring evenly, in the order of their parents' angles
    next.sort((a, b) => angle.get(a)! - angle.get(b)!).forEach((n, i) => angle.set(n, (2 * Math.PI * i) / next.length - Math.PI / 2));
    frontier = next;
  }
  // names not connected to the root's group go on an outer ring
  const rest = linked.filter(n => !seen.has(n));
  const outer = Math.max(0, ...ring.values()) + 1;
  rest.forEach((n, i) => { ring.set(n, outer); angle.set(n, (2 * Math.PI * i) / rest.length + Math.PI / 4); });

  const rings = Math.max(...ring.values());
  return linked.map(n => {
    const r = rings ? (ring.get(n)! / rings) * 38 : 0;
    const a = angle.get(n)!;
    const clamp = (v: number) => Math.round(Math.min(88, Math.max(12, v)) * 10) / 10;
    return { name: n, kind: kind.get(n) || 'Thing', x: clamp(50 + r * Math.cos(a)), y: clamp(50 + r * Math.sin(a)), links: adj.get(n)!.size };
  });
}

// Pushes overlapping names apart, inside a box of box.w × box.h px; node is a name button's size in px.
// Takes and returns x, y as % of the box, like layout().
export function spread(placed: Placed[], box: { w: number; h: number }, node: { w: number; h: number }): Placed[] {
  const W = node.w + 6, H = node.h + 6;  // 6px gap between buttons
  const p = placed.map(n => ({ ...n, x: (n.x * box.w) / 100, y: (n.y * box.h) / 100 }));
  const fit = (v: number, half: number, size: number) => Math.min(size - half, Math.max(half, v));
  for (let round = 0; round < 400; round++) {
    let moved = false;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      const a = p[i], b = p[j], dx = b.x - a.x, dy = b.y - a.y, ox = W - Math.abs(dx), oy = H - Math.abs(dy);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      // move along the axis that needs the smaller push; each node takes half
      if (ox / W < oy / H) { const s = (dx >= 0 ? 1 : -1) * ox / 2; a.x -= s; b.x += s; }
      else { const s = (dy >= 0 ? 1 : -1) * oy / 2; a.y -= s; b.y += s; }
    }
    for (const n of p) { n.x = fit(n.x, node.w / 2, box.w); n.y = fit(n.y, node.h / 2, box.h); }
    if (!moved) break;
  }
  return p.map(n => ({ ...n, x: Math.round((n.x / box.w) * 1000) / 10, y: Math.round((n.y / box.h) * 1000) / 10 }));
}
