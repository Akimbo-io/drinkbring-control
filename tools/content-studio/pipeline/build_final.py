#!/usr/bin/env python3
"""Segment-based build: each VO beat maps to several images (kept moving), concat w/ crossfades,
subtle music under a native Bulgarian VO, mux final."""
import subprocess, pathlib

D = pathlib.Path.home() / "drinkbring-store" / ".video" / "yoichi"
W, H, FPS, XF = 1080, 1920, 30, 0.4
LEAD, TAIL = 0.3, 0.5

# beat -> images shown while that VO line plays (line duration split across them)
BEATS = [
  (1, ["shot-01a", "shot-01"]),
  (2, ["shot-02", "shot-02b"]),
  (3, ["shot-03a", "shot-03", "shot-03b"]),
  (4, ["shot-04", "shot-04b"]),
  (5, ["shot-05", "shot-05b"]),
  (6, ["shot-06"]),
  (7, ["shot-07"]),
  (8, ["shot-08"]),
]

def probe(p):
    return float(subprocess.check_output(
        ["ffprobe","-v","error","-show_entries","format=duration","-of","default=nk=1:nw=1",str(p)]).strip())

# build flat segment list: (image, duration, is_last_bottle)
segments = []          # (img, dur)
beat_first_seg = []    # index of first segment of each beat
vo = []
for vidx, imgs in BEATS:
    v = probe(D/f"vo-{vidx:02d}.mp3"); vo.append(v)
    window = LEAD + v + TAIL
    seg = round(window/len(imgs), 3)
    beat_first_seg.append(len(segments))
    for img in imgs:
        segments.append((img, seg))

durs = [d for _,d in segments]
frames = [max(1, round(d*FPS)) for d in durs]
# segment start times in crossfaded timeline
seg_start = [0.0]
for i in range(1, len(segments)):
    seg_start.append(round(seg_start[-1] + durs[i-1] - XF, 3))
total = round(seg_start[-1] + durs[-1], 3)
print(f"{len(segments)} segments, total {total}s")

(D/"clips").mkdir(exist_ok=True)
for i,(img,d) in enumerate(segments):
    F = frames[i]
    # motion variety: zoom-in, alternating a gentle pan; last (bottle) zooms out
    last = (i == len(segments)-1)
    if last:
        z = "if(eq(on,0),1.16,max(zoom-0.0009,1.0))"; x="iw/2-(iw/zoom/2)"; y="ih/2-(ih/zoom/2)"
    elif i % 3 == 1:
        z = "min(zoom+0.0008,1.16)"; x=f"(iw-iw/zoom)*on/{F}"; y="ih/2-(ih/zoom/2)"      # pan right
    elif i % 3 == 2:
        z = "min(zoom+0.0008,1.16)"; x="iw/2-(iw/zoom/2)"; y=f"(ih-ih/zoom)*on/{F}"      # pan down
    else:
        z = "min(zoom+0.0009,1.17)"; x="iw/2-(iw/zoom/2)"; y="ih/2-(ih/zoom/2)"          # push in
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},scale=5400:9600,"
          f"zoompan=z='{z}':x='{x}':y='{y}':d={F}:s={W}x{H}:fps={FPS},format=yuv420p")
    subprocess.run(["ffmpeg","-y","-loglevel","error","-loop","1","-i",str(D/f"{img}.png"),
        "-t",str(d),"-r",str(FPS),"-filter_complex",vf,
        "-c:v","libx264","-preset","medium","-crf","18",str(D/f"clips/seg-{i:02d}.mp4")],check=True)
    print(f"  seg {i:02d} {img} {d}s")

# concat with crossfades
inputs=[]
for i in range(len(segments)): inputs += ["-i",str(D/f"clips/seg-{i:02d}.mp4")]
fc=""; prev="0:v"
for i in range(1,len(segments)):
    off = round(sum(durs[:i]) - XF*i, 3)
    fc += f"[{prev}][{i}:v]xfade=transition=fade:duration={XF}:offset={off}[v{i}];"
    prev=f"v{i}"
fc=fc[:-1]
print("building silent video...")
subprocess.run(["ffmpeg","-y","-loglevel","error",*inputs,"-filter_complex",fc,"-map",f"[{prev}]",
    "-c:v","libx264","-preset","medium","-crf","18","-pix_fmt","yuv420p",str(D/"video_silent.mp4")],check=True)

# audio: VO at each beat's first-segment start + LEAD; music looped low
ainputs=[]
for vidx,_ in BEATS: ainputs += ["-i",str(D/f"vo-{vidx:02d}.mp3")]
ainputs += ["-stream_loop","-1","-i",str(D/"music.mp3")]
nb=len(BEATS)
af=""
# input 0 is the silent video, so vo beats are inputs 1..nb and music is input nb+1
for b in range(nb):
    delay=int((seg_start[beat_first_seg[b]]+LEAD)*1000)
    af += f"[{b+1}:a]adelay={delay}|{delay},apad[a{b}];"
af += "".join(f"[a{b}]" for b in range(nb)) + f"amix=inputs={nb}:normalize=0:dropout_transition=0[vo];"
af += f"[{nb+1}:a]atrim=0:{total},volume=0.10,afade=t=in:st=0:d=2,afade=t=out:st={round(total-2,2)}:d=2[mus];"
af += f"[vo][mus]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.95[mix]"
print("mixing + muxing...")
subprocess.run(["ffmpeg","-y","-loglevel","error","-i",str(D/"video_silent.mp4"),*ainputs,
    "-filter_complex",af,"-map","0:v","-map","[mix]",
    "-c:v","copy","-c:a","aac","-b:a","192k","-t",str(total),str(D/"yoichi-final.mp4")],check=True)
print(f"\nDONE -> {D}/yoichi-final.mp4  ({probe(D/'yoichi-final.mp4'):.1f}s)")
