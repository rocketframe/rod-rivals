// Quick checks of the match simulation (no browser needed): npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Sim, buildRoster, POS } from '../js/sim.js';

test('the computer fills every free position, and people get the positions they asked for', () => {
  const roster = buildRoster([{ id: 'a', team: 1, role: 'gk' }, { id: 'b', team: 0, role: 'fwd' }, { id: 'c' }], 17);
  assert.equal(roster.length, 18);
  const ia = roster.findIndex((r) => r.id === 'a'), ib = roster.findIndex((r) => r.id === 'b');
  assert.deepEqual([POS[ia].team, POS[ia].role], [1, 'gk']);
  assert.deepEqual([POS[ib].team, POS[ib].role], [0, 'fwd']);
  assert.equal(roster.filter((r) => r.kind === 'human').length, 3);
  assert.equal(roster.filter((r) => r.kind === 'cpu').length, 15); // 17 asked, 15 seats left
  assert.equal(buildRoster([{ id: 'x' }], 0).filter((r) => r.kind !== 'empty').length, 1);
});

test('a computer-only match produces goals and ends at the target', () => {
  const sim = new Sim({ roster: buildRoster([], 17), target: 3, level: 2, seed: 42 });
  let t = 0;
  while (sim.state !== 'over' && t < 60 * 60 * 20) { sim.step(1 / 60); sim.drainEvents(); t++; }
  assert.equal(sim.state, 'over');
  assert.equal(Math.max(...sim.score), 3);
  assert.equal(sim.winner, sim.score[0] > sim.score[1] ? 0 : 1);
});

test('a snapshot restores into a new simulation', () => {
  const roster = buildRoster([{ id: 'me', team: 0, role: 'mid' }], 17);
  const a = new Sim({ roster, target: 5, seed: 1 });
  for (let i = 0; i < 600; i++) a.step(1 / 60);
  const s = JSON.parse(JSON.stringify(a.snapshot(false)));
  const b = new Sim({ roster, target: 5, seed: 2 });
  b.restore(s);
  assert.deepEqual(b.snapshot(false).b, s.b);
  assert.deepEqual(b.snapshot(false).p, s.p);
  assert.ok(JSON.stringify(s).length < 8192, 'fits in one relay message');
});

test('hub-game.json is well formed', () => {
  const m = JSON.parse(readFileSync(new URL('../hub-game.json', import.meta.url)));
  assert.equal(m.hubApi, 1);
  assert.equal(m.engine, 'relay');
  assert.ok(m.ai.max <= m.players.max - 1);
});
