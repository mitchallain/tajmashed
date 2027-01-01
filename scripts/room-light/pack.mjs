// node scripts/room-light/pack.mjs room.f32
import { readFileSync, writeFileSync } from 'node:fs';
import { packBake } from '../../src/scene/roomGrid.ts';

const raw = readFileSync(process.argv[2]);
const packed = packBake(new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4));
writeFileSync(new URL('../../src/scene/room-light.bin', import.meta.url), packed);
