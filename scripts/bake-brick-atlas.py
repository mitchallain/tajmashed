"""Cut 16 worn clay bricks out of Poly Haven's "Short Bricks Floor" scan (CC0) into the 4x4 atlas
that the apron's pavers share (src/scene/scannedBrick.ts).

Download the 4k files (diff jpg, nor_gl png, arm jpg) from https://polyhaven.com/a/short_bricks_floor, then:
  nix shell --impure --expr 'with import <nixpkgs> {}; python3.withPackages (p: [p.numpy p.pillow])' \
    -c python3 -I scripts/bake-brick-atlas.py <download dir> src/scene/scans
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

src, out = Path(sys.argv[1]), Path(sys.argv[2])
CELL = (256, 128)
# A brick-sized piece (97 x 204 mm) from inside each of 16 pavers, in thousandths of the scan
SIZE = (48, 100)
PIECES = [
    (440, 306), (445, 200), (275, 94), (15, 90), (285, 750), (360, 803), (520, 475), (690, 388),
    (530, 804), (935, 342), (612, 311), (440, 413), (195, 595), (365, 360), (845, 718), (15, 850),
]


def atlas(name):
    img = Image.open(src / f'short_bricks_floor_{name}').convert('RGB')
    k = img.width / 1000
    sheet = np.zeros((CELL[1] * 4, CELL[0] * 4, 3), np.float32)
    for i, (x, y) in enumerate(PIECES):
        box = [round(v * k) for v in (x, y, x + SIZE[0], y + SIZE[1])]
        # Upright in the scan: turned a quarter clockwise to lie along the brick
        piece = img.crop(box).resize((CELL[1], CELL[0]), Image.LANCZOS)
        r, c = divmod(i, 4)
        sheet[r * CELL[1]:(r + 1) * CELL[1], c * CELL[0]:(c + 1) * CELL[0]] = np.rot90(np.asarray(piece, np.float32) / 255, -1)
    return sheet


def save(a, name, quality):
    Image.fromarray((a.clip(0, 1) * 255 + 0.5).astype(np.uint8)).save(out / name, quality=quality, method=6)


color = atlas('diff_4k.jpg') ** 2.2
# The apron's tints set the brightness: lift the scan to a mid tone without clipping
color *= 0.8 / np.percentile(color, 99.8)
print('mean linear colour', color.mean((0, 1)))
save(color ** (1 / 2.2), 'brick-color.webp', 78)

n = atlas('nor_gl_4k.png') * 2 - 1
n = np.stack([n[..., 1], -n[..., 0], n[..., 2]], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
save(n * 0.5 + 0.5, 'brick-normal.webp', 72)

arm = atlas('arm_4k.jpg')
arm[..., 2] = 0  # no metal
print('mean AO, roughness', arm.mean((0, 1)))
save(arm, 'brick-arm.webp', 70)
