// Run: npm test  (node strips the types from memory.ts itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toFacts, newFacts, layout } from './memory.ts';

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
