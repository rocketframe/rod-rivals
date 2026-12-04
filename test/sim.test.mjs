// Quick checks of the match simulation (no browser needed): npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Sim, buildRoster, POS, MAX_CPU, humanZone } from '../js/sim.js';

test('the computer fills every free position, and people get the positions they asked for', () => {
  const roster = buildRoster([{ id: 'a', team: 1, role: 'gk' }, { id: 'b', team: 0, role: 'fwd' }, { id: 'c' }], MAX_CPU);
  assert.equal(roster.length, 14);
  const ia = roster.findIndex((r) => r.id === 'a'), ib = roster.findIndex((r) => r.id === 'b');
  assert.deepEqual([POS[ia].team, POS[ia].role], [1, 'gk']);
  assert.deepEqual([POS[ib].team, POS[ib].role], [0, 'fwd']);
  assert.equal(roster.filter((r) => r.kind === 'human').length, 3);
  assert.equal(roster.filter((r) => r.kind === 'cpu').length, 11); // 13 asked, 11 seats left
  assert.equal(buildRoster([{ id: 'x' }], 0).filter((r) => r.kind !== 'empty').length, 1);
});

test('a computer-only match produces goals and ends at the target', () => {
  const sim = new Sim({ roster: buildRoster([], MAX_CPU), target: 3, level: 2, seed: 42 });
  let t = 0;
  while (sim.state !== 'over' && t < 60 * 60 * 20) { sim.step(1 / 60); sim.drainEvents(); t++; }
  assert.equal(sim.state, 'over');
  assert.equal(Math.max(...sim.score), 3);
  assert.equal(sim.winner, sim.score[0] > sim.score[1] ? 0 : 1);
});

test('a snapshot restores into a new simulation', () => {
  const roster = buildRoster([{ id: 'me', team: 0, role: 'mid' }], MAX_CPU);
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

test('a person never gets less of the table than a computer figure in the same position', () => {
  for (const pos of POS) {
    const h = humanZone(pos), c = pos.zone;
    assert.ok(h.x0 <= c.x0 && h.x1 >= c.x1 && h.z0 <= c.z0 && h.z1 >= c.z1, `${pos.team} ${pos.role} ${pos.slot}`);
  }
  const roster = buildRoster([{ id: 'me', team: 0, role: 'mid' }], MAX_CPU);
  const i = roster.findIndex((r) => r.id === 'me');
  assert.deepEqual(new Sim({ roster, seed: 3 }).players[i].zone, humanZone(POS[i]));
});

test('no two figures share any ground, like rods on a real table', () => {
  // Every mix of people and computers: compare each figure's widest patch with every other figure's.
  const overlap = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-9 && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 1e-9;
  for (let i = 0; i < POS.length; i++) for (let j = i + 1; j < POS.length; j++) {
    for (const a of [POS[i].zone, humanZone(POS[i])]) for (const b of [POS[j].zone, humanZone(POS[j])]) {
      assert.ok(!overlap(a, b), `${POS[i].team} ${POS[i].role} ${POS[i].slot} vs ${POS[j].team} ${POS[j].role} ${POS[j].slot}`);
    }
  }
  // Figures on one rod split the width between them with no gaps.
  for (const p of POS) if (p.role !== 'gk' && p.slot > 0) {
    const prev = POS.find((q) => q.team === p.team && q.role === p.role && q.slot === p.slot - 1);
    assert.equal(prev.zone.z1, p.zone.z0);
  }
});
