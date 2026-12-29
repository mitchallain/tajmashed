import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWing } from '../src/scene/butterflies.ts';
import { BLOOM_Y, CAST, createButterflyFlight, flightMinZ, perches, type FlightConditions, type Flyer } from '../src/scene/butterflyFlight.ts';
import { buildFallenCamellias } from '../src/scene/camellia.ts';
import { SHED } from '../src/scene/dimensions.ts';
import { mulberry32 } from '../src/scene/noise.ts';
import { FALLEN_BLOOMS, inDoorSweep, setBloomsOnLawn } from '../src/scene/yard.ts';

const sky = (over: Partial<FlightConditions> = {}): FlightConditions => ({ sunny: 1, season: 'spring', threats: [], ...over });

function run(flight: ReturnType<typeof createButterflyFlight>, seconds: number, hz: number, now: FlightConditions, each?: (f: Flyer) => void): void {
  for (let i = 0; i < seconds * hz; i++) {
    flight.update(1 / hz, now);
    if (each) for (const f of flight.flyers) if (f.state !== 'away') each(f);
  }
}

describe('butterflies', () => {
  for (const hz of [20, 60]) {
    it(`flutter about, settle, leave and come back, clear of the shed and the ground (${hz} fps)`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const flight = createButterflyFlight(mulberry32(seed));
        const seen = new Map<string, number>();
        const last = new Map<Flyer, { x: number; y: number; z: number }>();
        run(flight, 600, hz, sky(), (f) => {
          seen.set(f.state, (seen.get(f.state) ?? 0) + 1);
          const { x, y, z } = f.at;
          assert.ok([x, y, z, f.yaw, f.pitch, f.roll, f.wing].every(Number.isFinite));
          assert.ok(y > 0.02 && y < 5, `height ${y}`);
          if (Math.abs(x) < 6) {
            assert.ok(z >= flightMinZ(x) - 1e-6, `too near the shed: ${x}, ${z}`);
            assert.ok(!inDoorSweep(x, z, 0.05), `in the doors' swing: ${x}, ${z}`);
          }
          assert.ok(!(Math.abs(x) < SHED.halfW + 0.1 && z < SHED.halfD + 0.1));
          // no jumps while it can be seen
          const p = last.get(f);
          if (p && f.scale > 0.2) assert.ok(Math.hypot(x - p.x, y - p.y, z - p.z) < 5 / hz, 'jumped');
          last.set(f, { x, y, z });
        });
        const total = [...seen.values()].reduce((a, b) => a + b, 0);
        assert.ok((seen.get('perch') ?? 0) / total > 0.15, `sits ${seen.get('perch')} of ${total}`);
        assert.ok((seen.get('fly') ?? 0) / total > 0.3, `flies ${seen.get('fly')} of ${total}`);
        assert.ok((seen.get('leave') ?? 0) > 0);
      }
    });
  }

  it('leave when the sun goes, and stay away', () => {
    const flight = createButterflyFlight(mulberry32(3));
    flight.summon();
    run(flight, 20, 60, sky());
    assert.ok(flight.flyers.every((f) => f.state !== 'away'));
    run(flight, 12, 60, sky({ sunny: 0.2 }));
    assert.ok(flight.flyers.every((f) => f.state === 'away' && f.scale === 0));
    run(flight, 120, 60, sky({ sunny: 0.2 }));
    assert.ok(flight.flyers.every((f) => f.state === 'away'));
  });

  it('are the ones for the season', () => {
    const flight = createButterflyFlight(mulberry32(4));
    for (const season of ['winter', 'spring', 'fall'] as const) {
      setBloomsOnLawn(season !== 'fall');
      run(flight, 12, 60, sky({ season }));
      flight.summon();
      run(flight, 5, 60, sky({ season }));
      const here = flight.flyers.filter((f) => f.state !== 'away').map((f) => f.species);
      assert.deepEqual(here, [...CAST[season]]);
    }
    assert.ok(perches().every((p) => !p.bloom), 'no blooms to sit on in fall');
    setBloomsOnLawn(true);
  });

  it('take off when the pup comes near', () => {
    const flight = createButterflyFlight(mulberry32(5));
    flight.summon();
    let sitting: Flyer | undefined;
    for (let i = 0; i < 6000 && !sitting; i++) {
      flight.update(1 / 60, sky());
      sitting = flight.flyers.find((f) => f.state === 'perch');
    }
    assert.ok(sitting);
    const pup = { x: sitting.at.x + 0.3, z: sitting.at.z, r: 0.75 };
    run(flight, 1.5, 60, sky({ threats: [pup] }));
    assert.equal(sitting.state, 'fly');
    assert.ok(Math.hypot(sitting.at.x - pup.x, sitting.at.z - pup.z) > 0.6 || sitting.at.y > 0.8);
  });

  it('sit on top of the blooms', () => {
    // (the seed environment.ts uses)
    const p = buildFallenCamellias(FALLEN_BLOOMS, 3781).attributes.position;
    for (const b of FALLEN_BLOOMS) {
      let top = 0;
      for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i) - b.x, p.getZ(i) - b.z) < 0.03) top = Math.max(top, p.getY(i));
      assert.ok(Math.abs(top - BLOOM_Y) < 0.012, `bloom ${top} high`);
    }
  });

  it('hold still while the yard is paused', () => {
    const flight = createButterflyFlight(mulberry32(6));
    flight.summon();
    run(flight, 10, 60, sky());
    const before = JSON.stringify(flight.flyers);
    flight.update(0, sky({ sunny: 0 }));
    assert.equal(JSON.stringify(flight.flyers), before);
  });

  it('have wings whose faces point the way their normals say', () => {
    for (const species of ['sulphur', 'fritillary', 'swallowtail'] as const) {
      for (const side of [1, -1] as const) {
        const g = buildWing(species, side);
        const p = g.attributes.position;
        const n = g.attributes.normal;
        const ix = g.index!.array;
        for (let i = 0; i < ix.length; i += 3) {
          const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]];
          const up = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
          assert.ok(up * n.getY(a) >= -1e-12);
        }
        for (const v of g.attributes.color.array) assert.ok(v >= 0 && v <= 1);
      }
    }
  });
});
