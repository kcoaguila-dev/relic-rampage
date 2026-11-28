#!/usr/bin/env python3
"""Procedural starter sprite pack for Relic Rampage — 'Pulp/Grimdark Inked Chibi'.
All sprites: transparent PNG, 1-2px #0B0D14 ink outlines, palette-locked.
PixelLab can drop-in replace any file at the same path/size later."""
from PIL import Image, ImageDraw
import os, math

OUT = os.path.expanduser("~/workspace/relic-rampage/public/assets/sprites")
os.makedirs(OUT, exist_ok=True)
INK = (11, 13, 20, 255)
CYAN = (0, 229, 255, 255); WHITE = (255, 255, 255, 255)
CRIMSON = (255, 59, 48, 255); PINK = (255, 45, 85, 255); AMBER = (255, 149, 0, 255)
EMERALD = (48, 209, 88, 255); GOLD = (255, 214, 10, 255); VIOLET = (191, 90, 242, 255)
STONE = (90, 98, 120, 255); DARK = (29, 34, 48, 255); BONE = (232, 220, 194, 255)
GREEN_ACID = (120, 220, 60, 255)

def canvas(w, h=None):
    im = Image.new("RGBA", (w, h or w), (0, 0, 0, 0))
    return im, ImageDraw.Draw(im)

def save(im, name):
    im.save(os.path.join(OUT, name)); print(name, im.size)

def disc(d, cx, cy, r, fill, outline=INK, w=2):
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=fill, outline=outline, width=w)

def chibi_hero(size, name, body=(38, 48, 74, 255)):
    im, d = canvas(size)
    c = size/2
    # stubby body
    d.rounded_rectangle([c-9, c+4, c+9, c+15], 4, fill=body, outline=INK, width=2)
    d.rectangle([c-3, c+8, c+3, c+15], fill=CYAN)  # core light
    # big head (1:1.5 chibi)
    disc(d, c, c-4, 13, BONE)
    d.rectangle([c-13, c-10, c+13, c-2], fill=(24, 28, 40, 255))  # hood band
    d.rectangle([c-13, c-10, c+13, c-7], fill=INK)
    # cyan visor
    d.rounded_rectangle([c-9, c-6, c+9, c+1], 3, fill=CYAN, outline=INK, width=1)
    d.rectangle([c+3, c-5, c+7, c-2], fill=WHITE)
    # horn nubs
    d.polygon([(c-12, c-14), (c-8, c-18), (c-6, c-12)], fill=GOLD, outline=INK)
    d.polygon([(c+12, c-14), (c+8, c-18), (c+6, c-12)], fill=GOLD, outline=INK)
    # feet
    d.rectangle([c-9, c+14, c-3, c+17], fill=INK); d.rectangle([c+3, c+14, c+9, c+17], fill=INK)
    save(im, name)

def blob(size, name, main, belly, horns=True, eyes=PINK, extra=None):
    im, d = canvas(size)
    c = size/2; r = size*0.36
    disc(d, c, c+2, r, main)
    disc(d, c, c+r*0.35, r*0.55, belly)
    if horns:
        d.polygon([(c-r*0.8, c-r*0.5), (c-r*0.95, c-r*1.05), (c-r*0.35, c-r*0.8)], fill=BONE, outline=INK)
        d.polygon([(c+r*0.8, c-r*0.5), (c+r*0.95, c-r*1.05), (c+r*0.35, c-r*0.8)], fill=BONE, outline=INK)
    # eyes facing right (+x bias)
    disc(d, c+3, c-2, 3.2, eyes, outline=None, w=1); disc(d, c+10, c-2, 3.2, eyes, outline=None, w=1)
    d.arc([c+2, c+2, c+14, c+10], 10, 170, fill=INK, width=2)  # fanged grin hint
    if extra: extra(d, c, r)
    save(im, name)

chibi_hero(48, "player.png")
chibi_hero(48, "player_chibi.png")
blob(40, "swarmer.png", CRIMSON, (200, 40, 34, 255))
blob(44, "runner.png", (255, 107, 96, 255), (220, 80, 60, 255), eyes=WHITE)
def spitter_extra(d, c, r):
    disc(d, c+2, c+r*0.3, r*0.34, GREEN_ACID)  # acid sac
    disc(d, c, c+r*0.26, 3, (200, 255, 150, 255), outline=None, w=1)
blob(44, "spitter.png", AMBER, (230, 126, 0, 255), extra=spitter_extra)
def brute_extra(d, c, r):
    d.rectangle([c-r, c-r*0.55, c+r, c-r*0.2], fill=STONE, outline=INK, width=2)  # armor band
    d.rectangle([c-3, c-r*0.55, c+3, c-r*0.2], fill=PINK)  # core slit
blob(56, "brute.png", PINK, (190, 30, 65, 255), extra=brute_extra)

# Totem: symmetrical stacked stone idol
im, d = canvas(56)
d.rounded_rectangle([14, 6, 42, 50], 5, fill=STONE, outline=INK, width=2)
d.rectangle([14, 24, 42, 28], fill=INK)
disc(d, 28, 16, 6, PINK); disc(d, 28, 38, 6, PINK)
disc(d, 28, 16, 2.5, WHITE, outline=None, w=1); disc(d, 28, 38, 2.5, WHITE, outline=None, w=1)
d.polygon([(14, 8), (8, 2), (20, 4)], fill=BONE, outline=INK); d.polygon([(42, 8), (48, 2), (36, 4)], fill=BONE, outline=INK)
save(im, "totem.png")

def boss(size, name, main, core, crown):
    im, d = canvas(size)
    c = size/2; r = size*0.38
    disc(d, c, c+3, r, main)
    disc(d, c, c+3, r*0.62, tuple(max(0, x-40) for x in main[:3]) + (255,))
    disc(d, c, c+3, r*0.3, core)
    disc(d, c, c+3, r*0.13, WHITE, outline=None, w=1)
    for dx in (-0.75, 0, 0.75):  # crown / horns
        x = c + dx*r
        d.polygon([(x-4, c-r*0.8), (x, c-r*1.18), (x+4, c-r*0.8)], fill=crown, outline=INK)
    disc(d, c-r*0.42, c-r*0.25, 4, core, outline=None, w=1); disc(d, c+r*0.42, c-r*0.25, 4, core, outline=None, w=1)
    save(im, name)
boss(80, "boss_act1.png", STONE, PINK, (176, 132, 60, 255))
boss(80, "boss_act2.png", (140, 90, 30, 255), AMBER, GREEN_ACID)
boss(80, "boss_act3.png", (36, 30, 54, 255), VIOLET, GOLD)

def weapon(name, body, accent, shape):
    im, d = canvas(48, 24)
    if shape == "rifle":
        d.rectangle([4, 10, 34, 15], fill=body, outline=INK, width=1); d.rectangle([34, 11, 46, 14], fill=INK)
        d.rectangle([12, 15, 17, 20], fill=body, outline=INK, width=1); d.rectangle([20, 7, 28, 10], fill=accent)
    elif shape == "minigun":
        for i in range(3): d.rectangle([22, 6+i*5, 46, 9+i*5], fill=body, outline=INK, width=1)
        d.rounded_rectangle([4, 5, 24, 20], 3, fill=accent, outline=INK, width=1)
    elif shape == "flame":
        d.rectangle([4, 10, 30, 16], fill=body, outline=INK, width=1); d.polygon([(30, 8), (46, 13), (30, 18)], fill=AMBER, outline=INK)
        d.rounded_rectangle([6, 16, 16, 23], 2, fill=PINK, outline=INK, width=1)
    elif shape == "saw":
        disc(d, 36, 12, 9, STONE); disc(d, 36, 12, 3, INK, outline=None, w=1)
        d.rectangle([4, 10, 28, 15], fill=body, outline=INK, width=1)
    else:  # railgun
        d.rectangle([2, 9, 46, 14], fill=body, outline=INK, width=1)
        for x in (10, 20, 30): d.rectangle([x, 6, x+4, 18], fill=accent, outline=INK, width=1)
    save(im, name)
weapon("weapon_rifle.png", STONE, CYAN, "rifle")
weapon("weapon_minigun.png", STONE, GOLD, "minigun")
weapon("weapon_flamethrower.png", STONE, AMBER, "flame")
weapon("weapon_sawblade.png", STONE, CRIMSON, "saw")
weapon("weapon_railgun.png", STONE, VIOLET, "rail")

def pickup(name, draw):
    im, d = canvas(32); draw(d); save(im, name)
pickup("gem.png", lambda d: (d.polygon([(16, 3), (27, 12), (16, 29), (5, 12)], fill=EMERALD, outline=INK, width=2), d.polygon([(16, 7), (22, 12), (16, 22), (10, 12)], fill=(140, 255, 180, 255))))
pickup("key.png", lambda d: (disc(d, 11, 11, 7, VIOLET), d.rectangle([15, 15, 28, 19], fill=VIOLET, outline=INK, width=1), d.rectangle([23, 19, 26, 24], fill=VIOLET), d.rectangle([17, 19, 20, 22], fill=VIOLET)))
pickup("heart.png", lambda d: (d.polygon([(16, 28), (4, 15), (6, 6), (12, 4), (16, 9), (20, 4), (26, 6), (28, 15)], fill=(255, 93, 115, 255), outline=INK, width=2), d.rectangle([14, 10, 18, 20], fill=WHITE), d.rectangle([11, 13, 21, 17], fill=WHITE)))
pickup("nuke.png", lambda d: (disc(d, 16, 18, 10, GOLD), d.rectangle([13, 4, 19, 9], fill=INK), d.polygon([(16, 4), (21, 1), (19, 6)], fill=CRIMSON)))

def fate(name, draw):
    im, d = canvas(48)
    disc(d, 24, 24, 21, (24, 28, 40, 255), outline=GOLD, w=2)
    disc(d, 24, 24, 17, DARK, outline=INK, w=1)
    draw(d); save(im, name)
fate("fate_ricochet.png", lambda d: (d.line([12, 30, 30, 14], fill=CYAN, width=3), d.polygon([(30, 14), (24, 13), (29, 19)], fill=CYAN), d.line([30, 14, 36, 26], fill=CYAN, width=3)))
fate("fate_phase.png", lambda d: (disc(d, 24, 24, 11, CYAN), d.rectangle([24, 13, 35, 35], fill=DARK), d.arc([13, 13, 35, 35], 90, 270, fill=CYAN, width=3)))
fate("fate_chain.png", lambda d: d.polygon([(26, 10), (16, 26), (23, 26), (20, 38), (32, 21), (25, 21)], fill=GOLD, outline=INK))
fate("fate_greed.png", lambda d: (d.arc([14, 12, 34, 34], 180, 360, fill=CRIMSON, width=5), d.rectangle([14, 22, 18, 36], fill=CRIMSON), d.rectangle([30, 22, 34, 36], fill=(60, 110, 255, 255))))
fate("fate_vanguard.png", lambda d: d.polygon([(24, 11), (34, 15), (34, 25), (24, 37), (14, 25), (14, 15)], fill=(142, 203, 255, 255), outline=INK, width=2))
fate("fate_detonation.png", lambda d: [d.line([24, 24, 24+10*math.cos(a), 24+10*math.sin(a)], fill=AMBER, width=3) for a in [i*math.pi/4 for i in range(8)]] + [disc(d, 24, 24, 5, CRIMSON, outline=None, w=1)])

def tile(name, base, speck, draw=None):
    im, d = canvas(48)
    d.rectangle([0, 0, 47, 47], fill=base)
    for (x, y) in [(7, 9), (33, 5), (20, 28), (41, 36), (10, 40), (28, 17)]:
        d.rectangle([x, y, x+2, y+2], fill=speck)
    if draw: draw(d)
    save(im, name)
tile("tile_floor.png", (19, 22, 31, 255), (29, 34, 48, 255))
tile("tile_wall.png", (43, 50, 69, 255), (60, 70, 92, 255), lambda d: d.rectangle([0, 0, 47, 47], outline=INK, width=2))
tile("tile_cover.png", (74, 85, 104, 255), (95, 108, 130, 255), lambda d: (d.rectangle([6, 6, 41, 41], outline=INK, width=2), disc(d, 24, 24, 7, STONE)))
print("done")

# Also emit src/render/spriteData.ts: base64 data URIs of every PNG above.
# The GitHub push path is text-only and the single-file build cannot fetch
# sibling files, so the runtime loads sprites from these URIs; the PNGs in
# public/assets/sprites/ remain the editable masters (PixelLab drop-ins).
import base64, glob
repo = os.path.expanduser("~/workspace/relic-rampage")
lines = ["// GENERATED by tools/sprites/gen_sprites.py — do not edit by hand.",
         "// Data URIs of public/assets/sprites/*.png (masters live there).",
         "export const SPRITE_DATA_URIS: Readonly<Record<string, string>> = {"]
for p in sorted(glob.glob(os.path.join(OUT, "*.png"))):
    name = os.path.basename(p)
    b64 = base64.b64encode(open(p, "rb").read()).decode()
    lines.append(f'  "{name}": "data:image/png;base64,{b64}",')
lines.append("};")
open(os.path.join(repo, "src/render/spriteData.ts"), "w").write("\n".join(lines) + "\n")
print("spriteData.ts written")
