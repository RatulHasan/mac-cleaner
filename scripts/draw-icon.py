#!/usr/bin/env python3
"""Draw the app icon: a small map of tiles on a dark rounded square.

    python3 scripts/draw-icon.py design/icon.png
    pnpm tauri icon design/icon.png

Drawn at four times the size and scaled down, so edges are smooth.
"""
import sys
from PIL import Image, ImageDraw

SIZE, K = 1024, 4
S = SIZE * K


def rounded(draw, box, r, fill):
    draw.rounded_rectangle([v * K for v in box], radius=r * K, fill=fill)


def gradient(box, top, bottom, radius):
    """A tile with a soft top-to-bottom gradient."""
    x0, y0, x1, y1 = [int(v * K) for v in box]
    w, h = x1 - x0, y1 - y0
    tile = Image.new("RGB", (w, h))
    px = ImageDraw.Draw(tile)
    for y in range(h):
        t = y / max(1, h - 1)
        px.line([(0, y), (w, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius * K, fill=255)
    return tile, mask, (x0, y0)


def main(out):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    # macOS icon grid: an 824 square in a 1024 canvas.
    plate = gradient((100, 100, 924, 924), (27, 29, 37), (11, 12, 16), 186)
    img.paste(plate[0], plate[2], plate[1])

    gap, a, b = 22, 188, 836  # inner area
    split_x, split_y, split_x2 = 520, 470, 700
    tiles = [
        # box, top colour, bottom colour
        ((a, a, split_x - gap / 2, b), (94, 231, 178), (38, 178, 128)),  # the space you get back
        ((split_x + gap / 2, a, b, split_y - gap / 2), (116, 164, 255), (62, 106, 214)),
        ((split_x + gap / 2, split_y + gap / 2, split_x2 - gap / 2, b), (190, 140, 255), (128, 84, 214)),
        ((split_x2 + gap / 2, split_y + gap / 2, b, 660 - gap / 2), (255, 176, 102), (224, 122, 52)),
        ((split_x2 + gap / 2, 660 + gap / 2, b, b), (74, 79, 96), (52, 56, 70)),
    ]
    for box, top, bottom in tiles:
        tile, mask, at = gradient(box, top, bottom, 34)
        img.paste(tile, at, mask)

    img.resize((SIZE, SIZE), Image.LANCZOS).save(out)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "design/icon.png")
