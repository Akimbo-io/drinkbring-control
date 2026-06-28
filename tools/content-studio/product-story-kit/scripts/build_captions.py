#!/usr/bin/env python3
"""Stage 4 - generate timed captions and burn them into the final video.

Recomputes the exact segment timeline from build_video.py, splits each beat's
written caption into screen-sized chunks, and burns them with a soft back-glow
(ASS \\blur) in the configured serif font. Input `<name>-final.mp4`,
output `<name>-captioned.mp4`.
"""
import subprocess
import sys

from lib import load_project, probe, fonts_dir

proj, D = load_project(sys.argv)
v = proj.get("video", {})
FPS = v.get("fps", 30)
XF = v.get("crossfade", 0.4)
LEAD = v.get("lead", 0.3)
TAIL = v.get("tail", 0.5)
PLAYW = v.get("width", 1080)
PLAYH = v.get("height", 1920)

cap_cfg = proj.get("captions", {})
FONT = cap_cfg.get("font", "Lora")
FONTSIZE = cap_cfg.get("fontsize", 58)
MAXCHARS = cap_cfg.get("max_chars", 34)
NAME = proj.get("name", "video")

BEATS = proj.get("beats", [])
FINAL = D / ("%s-final.mp4" % NAME)
OUT = D / ("%s-captioned.mp4" % NAME)

# Recompute the segment timeline (must match build_video.py exactly).
segments = []; beat_first = []; vo = []
for beat in BEATS:
    dur = probe(D / ("vo-%02d.mp3" % beat["id"]))
    vo.append(dur)
    seg = round((LEAD + dur + TAIL) / len(beat["images"]), 3)
    beat_first.append(len(segments))
    for _ in beat["images"]:
        segments.append(seg)
seg_start = [0.0]
for i in range(1, len(segments)):
    seg_start.append(round(seg_start[-1] + segments[i - 1] - XF, 3))


def chunks(text):
    out = []; cur = ""
    for w in text.split(" "):
        if cur and len(cur) + 1 + len(w) > MAXCHARS:
            out.append(cur); cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        out.append(cur)
    return out


def ts(t):
    h = int(t // 3600); m = int((t % 3600) // 60); s = t % 60
    return "%d:%02d:%05.2f" % (h, m, s)


events = []
for b, beat in enumerate(BEATS):
    bstart = seg_start[beat_first[b]] + LEAD
    dur = vo[b]
    text = beat.get("caption", beat["vo"])
    # honour explicit hard breaks (\N); otherwise char-chunk to fit the screen
    cks = [text] if "\\N" in text else chunks(text)
    weights = [max(1, len(c)) for c in cks]; tot = sum(weights)
    acc = 0.0
    for c, w in zip(cks, weights):
        seg_dur = dur * w / tot
        st = bstart + acc; en = st + seg_dur; acc += seg_dur
        events.append((st, en, c))

style = ("Style: Cap,%s,%d,&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,"
         "0,0,0,0,100,100,0,0,1,3,0,2,120,120,150,1") % (FONT, FONTSIZE)
header = (
    f"[Script Info]\nScriptType: v4.00+\nPlayResX: {PLAYW}\nPlayResY: {PLAYH}\n"
    "ScaledBorderAndShadow: yes\n\n"
    "[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,"
    "OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,"
    "Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n"
    + style + "\n\n[Events]\n"
    "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n"
)
lines = []
for st, en, text in events:
    lines.append("Dialogue: 0,%s,%s,Cap,,0,0,0,,{\\blur7\\fad(220,220)}%s" % (ts(st), ts(en), text))
(D / "captions.ass").write_text(header + "\n".join(lines) + "\n")
print("%d caption events written." % len(events))

subprocess.run(
    ["ffmpeg", "-y", "-loglevel", "error", "-i", str(FINAL),
     "-vf", "subtitles=%s:fontsdir=%s" % (D / "captions.ass", fonts_dir(D)),
     "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
     "-c:a", "copy", str(OUT)],
    check=True,
)
print("DONE -> %s (%.1fs)" % (OUT, probe(OUT)))
