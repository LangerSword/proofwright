#!/usr/bin/env python3
"""Render the 2-colour halftone source art into 1-bit palette PNGs at several widths.

The art is strictly two colours (page blue + paper white), so a 1-bit indexed PNG is
lossless, 10–20x smaller than WebP/AVIF, and stays crisp at any device pixel ratio.
Output: public/art/<name>-<width>.png (width descriptors feed <img srcset>).
"""
from PIL import Image
import os

SITE = "/opt/data/night-proof/fleet/site-next"
SRC = os.path.join(SITE, "src/assets/art")
OUT = os.path.join(SITE, "public/art")
os.makedirs(OUT, exist_ok=True)

BLUE = (0, 0, 242)
WHITE = (242, 242, 242)

JOBS = {
    "prove": [332, 498, 664, 996],
    "park": [332, 498, 664, 996],
    "report": [332, 498, 664, 996],
    "fleet": [332, 498, 664, 996],
    "gates": [332, 498, 664, 996],
    "resume": [332, 498, 664, 996],
    "banner": [524, 786, 1048, 1572, 2096],
    "hero-dial": [450, 900],
}

total = 0
for name, widths in JOBS.items():
    im = Image.open(os.path.join(SRC, name + ".png")).convert("LA")
    for w in widths:
        h = round(im.height * w / im.width)
        a = im.resize((w, h), Image.LANCZOS).getchannel("A").point(lambda v: 255 if v >= 110 else 0, mode="1")
        p = Image.new("P", (w, h), 0)
        p.putpalette(list(BLUE) + list(WHITE) + [0] * 762)
        p.paste(1, mask=a)
        out = os.path.join(OUT, f"{name}-{w}.png")
        p.save(out, optimize=True, bits=1)
        total += os.path.getsize(out)
        print(f"{name}-{w}.png  {w}x{h}  {os.path.getsize(out) // 1024} KB")
print(f"TOTAL {total // 1024} KB across {sum(len(v) for v in JOBS.values())} files")
