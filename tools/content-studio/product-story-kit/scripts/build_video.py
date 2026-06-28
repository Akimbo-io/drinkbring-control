#!/usr/bin/env python3
"""Stage 3 - assemble the narrated video with ffmpeg.

Each beat maps to one or more shots. For each shot, if an animated clip
`<id>-anim.mp4` exists (from stage 1b), that motion clip is used - looped and
cropped to fill the beat's time. Otherwise the still is given a Ken Burns
push/pan so it never sits still. Segments are concatenated with crossfades; the
per-beat VO is delayed to its beat's start; the music bed is looped low under
everything and faded in/out. Output: `<name>-final.mp4`.
"""
import subprocess
import sys

from lib import load_project, probe

proj, D = load_project(sys.argv)
v = proj.get("video", {})
W = v.get("width", 1080)
H = v.get("height", 1920)
FPS = v.get("fps", 30)
XF = v.get("crossfade", 0.4)
LEAD = v.get("lead", 0.3)
TAIL = v.get("tail", 0.5)
MUSIC_VOL = v.get("music_volume", 0.10)
NAME = proj.get("name", "video")

BEATS = proj.get("beats", [])
OUT = D / ("%s-final.mp4" % NAME)


def source_for(img):
    """Return (path, is_clip). Prefer an animated clip over the still."""
    clip = D / ("%s-anim.mp4" % img)
    if clip.exists():
        return clip, True
    still = D / ("%s.png" % img)
    if still.exists():
        return still, False
    sys.exit("Missing source for shot %s (no %s-anim.mp4 and no %s.png)" % (img, img, img))


# Flatten beats into a segment list (one shot per segment).
segments = []          # (img_id, duration)
beat_first_seg = []    # first segment index per beat
vo = []
for beat in BEATS:
    dur = probe(D / ("vo-%02d.mp3" % beat["id"]))
    vo.append(dur)
    window = LEAD + dur + TAIL
    imgs = beat["images"]
    seg = round(window / len(imgs), 3)
    beat_first_seg.append(len(segments))
    for img in imgs:
        segments.append((img, seg))

durs = [d for _, d in segments]
frames = [max(1, round(d * FPS)) for d in durs]
seg_start = [0.0]
for i in range(1, len(segments)):
    seg_start.append(round(seg_start[-1] + durs[i - 1] - XF, 3))
total = round(seg_start[-1] + durs[-1], 3)
print("%d segments, total %.1fs" % (len(segments), total))

(D / "clips").mkdir(exist_ok=True)
for i, (img, d) in enumerate(segments):
    F = frames[i]
    src, is_clip = source_for(img)
    seg_out = str(D / ("clips/seg-%02d.mp4" % i))
    if is_clip:
        # loop the animated clip to fill the beat, crop to frame, normalise fps
        vf = ("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,fps=%d,format=yuv420p"
              % (W, H, W, H, FPS))
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-stream_loop", "-1", "-i", str(src),
             "-t", str(d), "-filter_complex", vf,
             "-c:v", "libx264", "-preset", "medium", "-crf", "18", seg_out],
            check=True,
        )
        print("  seg %02d %s %ss (animated)" % (i, img, d))
        continue
    # Ken Burns on a still
    last = (i == len(segments) - 1)
    if last:
        z = "if(eq(on,0),1.16,max(zoom-0.0009,1.0))"; x = "iw/2-(iw/zoom/2)"; y = "ih/2-(ih/zoom/2)"
    elif i % 3 == 1:
        z = "min(zoom+0.0008,1.16)"; x = "(iw-iw/zoom)*on/%d" % F; y = "ih/2-(ih/zoom/2)"
    elif i % 3 == 2:
        z = "min(zoom+0.0008,1.16)"; x = "iw/2-(iw/zoom/2)"; y = "(ih-ih/zoom)*on/%d" % F
    else:
        z = "min(zoom+0.0009,1.17)"; x = "iw/2-(iw/zoom/2)"; y = "ih/2-(ih/zoom/2)"
    vf = ("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,scale=5400:9600,"
          "zoompan=z='%s':x='%s':y='%s':d=%d:s=%dx%d:fps=%d,format=yuv420p"
          % (W, H, W, H, z, x, y, F, W, H, FPS))
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", str(src),
         "-t", str(d), "-r", str(FPS), "-filter_complex", vf,
         "-c:v", "libx264", "-preset", "medium", "-crf", "18", seg_out],
        check=True,
    )
    print("  seg %02d %s %ss" % (i, img, d))

# Concat with crossfades.
inputs = []
for i in range(len(segments)):
    inputs += ["-i", str(D / ("clips/seg-%02d.mp4" % i))]
fc = ""; prev = "0:v"
for i in range(1, len(segments)):
    off = round(sum(durs[:i]) - XF * i, 3)
    fc += "[%s][%d:v]xfade=transition=fade:duration=%s:offset=%s[v%d];" % (prev, i, XF, off, i)
    prev = "v%d" % i
fc = fc[:-1]
print("building silent video...")
subprocess.run(
    ["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", fc, "-map", "[%s]" % prev,
     "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
     str(D / "video_silent.mp4")],
    check=True,
)

# Audio: VO delayed to each beat's start + LEAD; music looped low under it.
ainputs = []
for beat in BEATS:
    ainputs += ["-i", str(D / ("vo-%02d.mp3" % beat["id"]))]
ainputs += ["-stream_loop", "-1", "-i", str(D / "music.mp3")]
nb = len(BEATS)
af = ""
for b in range(nb):
    delay = int((seg_start[beat_first_seg[b]] + LEAD) * 1000)
    af += "[%d:a]adelay=%d|%d,apad[a%d];" % (b + 1, delay, delay, b)
af += "".join("[a%d]" % b for b in range(nb)) + "amix=inputs=%d:normalize=0:dropout_transition=0[vo];" % nb
af += ("[%d:a]atrim=0:%s,volume=%s,afade=t=in:st=0:d=2,afade=t=out:st=%s:d=2[mus];"
       % (nb + 1, total, MUSIC_VOL, round(total - 2, 2)))
af += "[vo][mus]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.95[mix]"
print("mixing + muxing...")
subprocess.run(
    ["ffmpeg", "-y", "-loglevel", "error", "-i", str(D / "video_silent.mp4"), *ainputs,
     "-filter_complex", af, "-map", "0:v", "-map", "[mix]",
     "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", str(total), str(OUT)],
    check=True,
)
print("\nDONE -> %s  (%.1fs)" % (OUT, probe(OUT)))
