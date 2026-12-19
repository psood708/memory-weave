// Run: npm test  (node strips the types from memory.ts itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toFacts, newFacts, layout, spread, sourceFacts } from './memory.ts';

const ents = [
  { id: 'e_user', name: 'User', type: 'person', kind: 'Person', degree: 2 },
  { id: 'e_brightpath', name: 'Brightpath', type: 'concept', kind: 'Organization', degree: 1 },
  { id: 'e_daniel', name: 'Daniel', type: 'person', kind: 'Person', degree: 2 },
  { id: 'e_atlas', name: 'Atlas', type: 'concept', kind: 'Project', degree: 2 },
  { id: 'e_orbit', name: 'Orbit Labs', type: 'concept', kind: 'Organization', degree: 1 },
  { id: 'e_lonely', name: 'Lonely', type: 'concept', kind: 'Fact', degree: 0 },
];
const edges = [
  { s: 'e_user', t: 'e_brightpath', rel: 'works_at', active: true },
  { s: 'e_user', t: 'e_atlas', rel: 'works_on', active: true },
  { s: 'e_daniel', t: 'e_atlas', rel: 'works_on', active: true },
  { s: 'e_daniel', t: 'e_orbit', rel: 'previously_works_at', active: true },
];

test('facts read as sentences, with the speaker as "You"', () => {
  const f = toFacts(ents, edges);
  assert.deepEqual(f.map(x => x.text), ['You work at Brightpath', 'You work on Atlas', 'Daniel works on Atlas', 'Daniel works at Orbit Labs']);
  assert.deepEqual(f.map(x => x.past), [false, false, false, true]);
  assert.equal(f[0].source, 'User');
});

test('newFacts finds only what the last message added', () => {
  const before = toFacts(ents, edges.slice(0, 2));
  assert.deepEqual(newFacts(before, toFacts(ents, edges)).map(x => x.text), ['Daniel works on Atlas', 'Daniel works at Orbit Labs']);
});

test('layout centres the user, rings out by distance, skips unlinked names, stays in the box', () => {
  const p = Object.fromEntries(layout(ents, edges).map(n => [n.name, n]));
  assert.deepEqual([p.User.x, p.User.y], [50, 50]);
  assert.equal(p.Lonely, undefined);
  const dist = n => Math.hypot(p[n].x - 50, p[n].y - 50);
  assert.ok(dist('Atlas') < dist('Daniel') && dist('Daniel') < dist('Orbit Labs'));
  for (const n of Object.values(p)) assert.ok(n.x >= 12 && n.x <= 88 && n.y >= 12 && n.y <= 88);
  assert.deepEqual(layout([], []), []);
});

test('sourceFacts shows the linking facts when there are some, else every fact, as sentences', () => {
  // real lines from a done event: the path comes first, then the whole neighbourhood
  const lines = ['Link between Brightpath and Daniel:', '(User, works at, Brightpath)', '(User, works on, Atlas)', '(Daniel, works on, Atlas)',
    'Entities:', '- Daniel (Person): Designer of the Atlas interface', 'Relationships:', '(User, prefers, Green Tea)', '(Daniel, works on, Atlas)'];
  assert.deepEqual(sourceFacts(lines), ['You work at Brightpath', 'You work on Atlas', 'Daniel works on Atlas']);
  const noPath = ['Entities:', '- Atlas (Project): x', 'Relationships:', '(User, has, Biscotti)', '(Daniel, previously_worked_at, Orbit Labs)', '(User, has, Biscotti)'];
  assert.deepEqual(sourceFacts(noPath), ['You have Biscotti', 'Daniel worked at Orbit Labs']);
  assert.deepEqual(sourceFacts([]), []);
});

test('spread pushes 20 crowded names apart and keeps them in the box', () => {
  const many = [{ id: 'e_user', name: 'User', type: 'person', degree: 19 },
    ...Array.from({ length: 19 }, (_, i) => ({ id: `e_${i}`, name: `Name ${i}`, type: 'concept', degree: 1 }))];
  const star = many.slice(1).map(e => ({ s: 'e_user', t: e.id, rel: 'knows' }));
  const box = { w: 420, h: 560 }, node = { w: 130, h: 52 };
  const px = spread(layout(many, star), box, node).map(n => ({ x: n.x * box.w / 100, y: n.y * box.h / 100 }));
  assert.equal(px.length, 20);
  for (const a of px) assert.ok(a.x >= node.w / 2 - 0.5 && a.x <= box.w - node.w / 2 + 0.5 && a.y >= node.h / 2 - 0.5 && a.y <= box.h - node.h / 2 + 0.5);
  const overlaps = px.flatMap((a, i) => px.slice(i + 1).filter(b => Math.abs(a.x - b.x) < node.w - 0.5 && Math.abs(a.y - b.y) < node.h - 0.5));
  assert.equal(overlaps.length, 0);
});
