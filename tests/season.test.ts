import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSeasonState, isSeason, nextSeason } from '../src/scene/season.ts';
import { FALLEN_BLOOMS, getSniffSpots, setBloomsOnLawn } from '../src/scene/yard.ts';

describe('seasons', () => {
  it('steps round the year and rejects unknown names', () => {
    assert.equal(nextSeason('winter'), 'spring');
    assert.equal(nextSeason('spring'), 'fall');
    assert.equal(nextSeason('fall'), 'winter');
    assert.ok(isSeason('fall') && !isSeason('summer') && !isSeason(null));
  });

  it('starts in winter, eases, and settles exactly', () => {
    const s = createSeasonState();
    assert.deepEqual([s.season, s.spring, s.fall], ['winter', 0, 0]);
    s.set('fall');
    s.update(1);
    assert.ok(s.fall > 0 && s.fall < 1);
    s.set('spring');
    for (let i = 0; i < 300; i++) s.update(1 / 60);
    assert.deepEqual([s.spring, s.fall], [1, 0]);
    s.set('winter', true);
    assert.deepEqual([s.spring, s.fall], [0, 0]);
  });

  it('gives the pup no bloom to sniff once they are gone', () => {
    const near = () => getSniffSpots().filter((p) => FALLEN_BLOOMS.includes(p)).length;
    const before = near();
    assert.ok(before > 0);
    setBloomsOnLawn(false);
    assert.equal(near(), 0);
    setBloomsOnLawn(true);
    assert.equal(near(), before);
  });
});
