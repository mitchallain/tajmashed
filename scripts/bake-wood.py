"""Make the shed's two interior wood textures from Poly Haven scans (CC0), for src/scene/scannedWood.ts:
  pine-color.webp     8 planks of "Hinoki Planks", one per 1/8 of the height, seams on the boundaries
  plywood-color.webp  two staggered courses of 4x8 ft sheets (2.44 m square) from "Plywood"
Colour only: the scans' planed faces are flat to about 2 degrees, which doesn't show.

Download the 4k diff jpg files from https://polyhaven.com/a/hinoki_planks and
https://polyhaven.com/a/plywood into one directory, then:
  nix shell --impure --expr 'with import <nixpkgs> {}; python3.withPackages (p: [p.numpy p.pillow])' \
    -c python3 -I scripts/bake-wood.py <download dir> src/scene/scans
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

src, out = Path(sys.argv[1]), Path(sys.argv[2])
# Seams between the planks (pixel rows of the 4k scan), and the planks used
SEAMS = [1, 311, 629, 946, 1260, 1577, 1892, 2209, 2516, 2832, 3153, 3460, 3783, 4095]
PLANKS = [1, 2, 3, 4, 7, 9, 10, 11]
# Mean colours (sRGB): fresh framing pine, and the greyer face of roof plywood
PINE = (210, 174, 127)
PLY = (200, 170, 128)


def load(name):
    return Image.open(src / name).convert('RGB')


def array(img):
    return np.asarray(img, np.float32) / 255


def save(a, name, quality):
    Image.fromarray((a.clip(0, 1) * 255 + 0.5).astype(np.uint8)).save(out / name, quality=quality, method=6)


def tint(a, mean):
    """Shift the scan's mean colour to `mean` in linear light."""
    linear = a ** 2.2
    linear *= (np.array(mean) / 255) ** 2.2 / linear.mean((0, 1))
    print('clipped', (linear > 1).mean())
    return linear.clip(0, 1) ** (1 / 2.2)


def pine(name, w, h):
    img = load(name)
    rows = [img.crop((0, SEAMS[i], img.width, SEAMS[i + 1])).resize((w, h // 8), Image.LANCZOS) for i in PLANKS]
    return np.concatenate([array(r) for r in rows])


def plywood(name, size):
    """One scan tile stretched over 1.22 m: a softwood sheet's grain is broader than the scan's."""
    half = size // 2
    tile = array(load(name).resize((half, half), Image.LANCZOS))
    flip = tile[:, ::-1]
    sheet = np.concatenate([tile, tile], 1)
    other = np.roll(np.concatenate([flip, flip], 1), (half // 3, half // 4), (0, 1))
    return np.concatenate([sheet, other])


save(tint(pine('hinoki_planks_diff_4k.jpg', 2048, 1024), PINE), 'pine-color.webp', 72)

SIZE = 1024
ply = tint(plywood('plywood_diff_4k.jpg', SIZE), PLY)
# The gaps between the sheets: a course every half, end joints staggered by half a sheet.
# Each sheet also has its own tone.
half, gap = SIZE // 2, 1
ply[half:, :half] *= 0.94
ply[:half] *= 1.03
for y in (0, half):
    ply[max(0, y - gap):y + gap] *= 0.35
ply[-gap:] *= 0.35
ply[:half, :gap] *= 0.35
ply[:half, -gap:] *= 0.35
ply[half:, half - gap:half + gap] *= 0.35
save(ply, 'plywood-color.webp', 72)
