#!/usr/bin/env python3
"""Parameterised Content Studio pipeline: product -> captioned 9:16 video.

One coherent driver (replaces the hard-coded Yoichi scripts). Steps:
  1. script   : Claude writes a per-product storyboard (gen_storyboard.py)
  2. images   : kie.ai gpt4o-image, one cinematic still per beat (image-to-image
                off the real bottle photo for the reveal beat)
  3. voice    : ElevenLabs TTS, one Bulgarian VO line per beat
  4. assemble : ffmpeg Ken Burns per still, crossfade concat, VO + music mix
  5. captions : burn in the Bulgarian narration as subtitles, two words at a
                time, in the brand display font (Unbounded)

Progress is emitted as one JSON object per line on stdout (UTF-8), so a caller
can stream it. Final line: {"event":"done","video":"<public path>", ...}.

Usage:
  python pipeline/generate.py --product-json '<json>' --job <id> [--beats 6]
"""
import argparse, concurrent.futures, json, os, pathlib, re, shutil, subprocess, sys, time, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parent.parent          # tools/content-studio
REPO = ROOT.parent.parent                                       # project root
sys.path.insert(0, str(ROOT / "pipeline"))
from gen_storyboard import generate_storyboard, _load_env       # noqa: E402

_load_env()
sys.stdout.reconfigure(encoding="utf-8")

KIE = os.environ.get("KIE_API_KEY")
EL = os.environ.get("ELEVENLABS_API_KEY")
VOICE = os.environ.get("ELEVEN_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb")
EL_MODEL = os.environ.get("ELEVEN_MODEL", "eleven_multilingual_v2")
MUSIC_BED = (ROOT / os.environ.get("MUSIC_BED", "assets/music/bed-cinematic.mp3")).resolve()

# Render styles (visual grade + story structure + voice) live in styles.json so
# the preview generator (scripts/gen-style-previews.mjs) and this driver can
# never drift apart. "story" is the flagship: the hand-crafted Yoichi treatment.
STYLES = json.loads((ROOT / "pipeline" / "styles.json").read_text(encoding="utf-8"))
STYLES.pop("_comment", None)
STYLE_BASE = STYLES["story"]["suffix"]  # overridden per --style in main()
# Story beats must be clean of any text so burned-in captions are the only words.
NO_TEXT = (" Absolutely no text, no letters, no words, no captions, no logos, "
           "no watermark anywhere in the image.")
# The reveal beat is the opposite: reproduce the real bottle + label faithfully.
REVEAL_EXTRA = (" Premium studio product photography. Faithfully reproduce the exact bottle "
                "and its real label from the reference image — keep the label's text, colours "
                "and layout accurate and legible. Do not add any other text or watermark.")

W, H, FPS, XF = 1080, 1920, 30, 0.4
LEAD, TAIL = 0.35, 0.6
# Per-style overrides, applied in main() from styles.json ("pace", "caption",
# "voice", "music", "open_with_product"). Flagship values are the defaults.
VOICE_ON = True
CAPTION = {"size": 80, "words": 2, "margin_v": 300}
MUSIC_VOL = 0.10


def beat_window_for(seconds, n_segments, xfade):
    """Fixed on-screen window per segment for a narrator-less clip, sized so the
    whole cut (with its crossfade overlaps) runs about `seconds`."""
    n = max(1, n_segments)
    return round((seconds + xfade * (n - 1)) / n, 3)
# 2.5x supersample. The Ken Burns runs at this size and we lanczos-DOWNSCALE to
# WxH afterwards, so zoompan's whole-pixel x/y rounding lands sub-pixel at final
# resolution — that (plus linear motion) is what kills the frame-to-frame shake.
# Measured: jitter 1.64 (old 1.5x, output-at-final) -> 0.32 here; 3x barely helps.
SS = 2700, 4800


def emit(event, **kw):
    print(json.dumps({"event": event, **kw}, ensure_ascii=False), flush=True)


PUB_DIR = None  # set in main(); cleaned up on failure so no broken video is served


def die(msg):
    if PUB_DIR is not None and not (PUB_DIR / "final.mp4").exists():
        shutil.rmtree(PUB_DIR, ignore_errors=True)
    emit("error", message=str(msg))
    sys.exit(1)


# ----------------------------------------------------------------------------- images
# kie.ai GPT Image 2 via the unified jobs API. Unlike the legacy gpt4o-image
# endpoint (2:3 max, so the assembler cropped ~20% of every frame), GPT Image 2
# renders native 9:16 — the full generated frame reaches the video.
KIE_CREATE = "https://api.kie.ai/api/v1/jobs/createTask"
KIE_QUERY = "https://api.kie.ai/api/v1/jobs/recordInfo?taskId="


def _kie_submit(scene, files_url=None, reveal=False):
    prompt = scene + STYLE_BASE + (REVEAL_EXTRA if reveal else NO_TEXT)
    # 2K (1152x2048) = 10cr/$0.05 vs 1K (720x1280) = 6cr/$0.03 — measured
    # 2026-07-06. 2K downscales into the 1080x1920 canvas (sharper than the old
    # cropped 2:3 frames ever were); 1K would need a soft 1.5x upscale.
    inp = {"prompt": prompt, "aspect_ratio": "9:16", "resolution": "2K"}
    model = "gpt-image-2-text-to-image"
    if files_url:
        # image-to-image keeps the reveal bottle's real label faithful
        model = "gpt-image-2-image-to-image"
        inp["input_urls"] = [files_url]
    req = urllib.request.Request(KIE_CREATE,
        data=json.dumps({"model": model, "input": inp}).encode(),
        headers={"Authorization": f"Bearer {KIE}", "Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read()).get("data", {}).get("taskId", "")


def _kie_poll(tid):
    # gpt-image-2 can sit "waiting" in kie's queue for minutes before it even
    # starts "generating", so be patient (~100 * 8s ≈ 13 min) — a backed-up queue
    # is not a failure, and we're already charged once the task is submitted.
    for _ in range(100):
        try:
            req = urllib.request.Request(KIE_QUERY + tid,
                headers={"Authorization": f"Bearer {KIE}"})
            with urllib.request.urlopen(req, timeout=40) as r:
                d = json.loads(r.read()).get("data", {}) or {}
            state = d.get("state")
            if state == "success":
                rj = d.get("resultJson")
                if isinstance(rj, str):
                    rj = json.loads(rj or "{}")
                urls = (rj or {}).get("resultUrls") or []
                return urls[0] if urls else None
            if state == "fail":
                return None
        except Exception:
            pass
        time.sleep(8)
    return None


def _download(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    dest.write_bytes(urllib.request.urlopen(req, timeout=90).read())


def _corner_color(src):
    """Average colour of the image's top-left corner, as ffmpeg 0xRRGGBB. Used to
    pad the reveal seamlessly whatever the product's backdrop (white, black, ...)."""
    try:
        out = subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-i", str(src),
             "-vf", "crop=iw/8:ih/8:0:0,scale=1:1", "-frames:v", "1",
             "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            capture_output=True, check=True).stdout
        if len(out) >= 3:
            return f"0x{out[0]:02X}{out[1]:02X}{out[2]:02X}"
    except Exception:  # noqa: BLE001
        pass
    return "white"


def compose_real_reveal(bottle_url, dest):
    """Reveal still built from the REAL product photo — never an AI regeneration,
    so the exact bottle and label are guaranteed (no hallucinated look-alike). The
    product is fit into the 9:16 supersample canvas, padded with its own backdrop
    colour (seamless), with a soft vignette for depth — a clean premium hero shot."""
    sw, sh = SS
    fg_w, fg_h = int(sw * 0.9), int(sh * 0.9)
    src = dest.parent / f"{dest.stem}.src"
    _download(bottle_url, src)
    pad = _corner_color(src)
    fc = (
        f"scale={fg_w}:{fg_h}:force_original_aspect_ratio=decrease,"
        f"pad={sw}:{sh}:(ow-iw)/2:(oh-ih)/2:color={pad},"
        "vignette=PI/5,format=rgb24"
    )
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
                    "-filter_complex", fc, "-frames:v", "1", str(dest)], check=True)
    try:
        src.unlink()
    except OSError:
        pass


def gen_image(task, outdir, bottle_url):
    """Submit -> poll -> download one still. task=(label, scene, is_reveal).
    kie's gpt-image-2 queue is bursty and occasionally returns "fail", so retry
    the whole cycle a few times and RETURN THE REASON on give-up instead of
    swallowing it (a silent None turns into an opaque "N images failed").
    Returns (label, dest path or None, reason or None)."""
    label, scene, is_reveal = task
    dest = outdir / f"{label}.png"
    if is_reveal and bottle_url:
        # The reveal MUST show the real product, not an AI-regenerated (and thus
        # hallucinated) bottle. Composite the actual photo; only fall back to kie
        # image-to-image if the real composite genuinely fails.
        try:
            compose_real_reveal(bottle_url, dest)
            return label, dest, None
        except Exception as e:  # noqa: BLE001
            print(f"[{label}] real reveal composite failed ({e}); using kie",
                  file=sys.stderr, flush=True)
    reason = "unknown"
    for _ in range(3):
        try:
            tid = _kie_submit(scene, files_url=bottle_url if is_reveal else None,
                              reveal=is_reveal)
            if not tid:
                reason = "createTask returned no taskId"
                time.sleep(5)
                continue
            url = _kie_poll(tid)
            if not url:
                reason = f"generation failed or timed out (task {tid})"
                time.sleep(5)
                continue
            dest = outdir / f"{label}.png"
            _download(url, dest)
            return label, dest, None
        except Exception as e:
            reason = f"{type(e).__name__}: {str(e)[:120]}"
            time.sleep(5)
    return label, None, reason


def image_tasks(beats, open_with_product=False):
    """Flatten beats into per-still tasks and record each beat's image labels.
    First still keeps the classic shot-NN name; extras get shot-NNb, shot-NNc
    (mirrors the product-story-kit convention). The reveal (single scene of the
    last beat) is image-to-image off the real bottle photo. With
    open_with_product the FIRST beat is a real-bottle composite too, so the
    product is on screen from the first frame (the fresh social style)."""
    tasks = []
    for bi, b in enumerate(beats):
        real = bi == len(beats) - 1 or (open_with_product and bi == 0)
        if real:
            b["scenes"] = b["scenes"][:1]
        labels = []
        for si, scene in enumerate(b["scenes"]):
            label = f"shot-{b['id']:02d}" + ("" if si == 0 else chr(97 + si))
            labels.append(label)
            tasks.append((label, scene, real))
        b["images"] = labels
    return tasks


# ----------------------------------------------------------------------------- voice
def gen_vo(beat, outdir, vcfg):
    label = f"vo-{beat['id']:02d}"
    body = json.dumps({
        "text": beat["vo"], "model_id": EL_MODEL,
        "voice_settings": {"stability": vcfg.get("stability", 0.5),
                           "similarity_boost": vcfg.get("similarity_boost", 0.8),
                           "style": 0.0, "use_speaker_boost": True,
                           "speed": vcfg.get("speed", 0.97)},
    }).encode()
    voice_id = vcfg.get("voice_id") or VOICE
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}?output_format=mp3_44100_128",
        data=body, headers={"xi-api-key": EL, "Content-Type": "application/json"}, method="POST")
    dest = outdir / f"{label}.mp3"
    with urllib.request.urlopen(req, timeout=120) as r:
        dest.write_bytes(r.read())
    return dest


# ----------------------------------------------------------------------------- ffmpeg
def probe(p):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nk=1:nw=1", str(p)]).strip())


def build_clips(beats, outdir, fixed_window=None):
    """Flatten beats into segments (1-3 stills per beat, kit-style): a beat's
    LEAD+vo+TAIL window is split evenly across its stills, so long narration
    never sits on one image. Without a narrator (fixed_window) every beat gets
    the same window and the "spoken" span is what is left after lead/tail, so
    caption timing keeps working. Returns (durs per segment, first segment index
    per beat, vo duration per beat)."""
    clipdir = outdir / "clips"
    clipdir.mkdir(exist_ok=True)
    segments = []   # (png label, duration)
    beat_first = []
    vo_durs = []
    for b in beats:
        if fixed_window is not None:
            window = fixed_window * len(b["images"])
            vo = max(0.3, window - LEAD - TAIL)
        else:
            vo = probe(outdir / f"vo-{b['id']:02d}.mp3")
            window = LEAD + vo + TAIL
        vo_durs.append(vo)
        seg = round(window / len(b["images"]), 3)
        beat_first.append(len(segments))
        for label in b["images"]:
            segments.append((label, seg))
    durs = [d for _, d in segments]
    n = len(segments)
    sw, sh = SS
    for i, (label, d) in enumerate(segments):
        F = max(1, round(d * FPS))
        den = max(1, F - 1)   # on/den runs 0..1 across the clip
        last = (i == n - 1)
        # Motion is LINEAR in the output frame `on` (constant velocity, no easing
        # wobble) and rendered on the SS canvas; the trailing lanczos downscale
        # turns zoompan's integer x/y stepping into smooth sub-pixel motion.
        if last:
            z = f"1.14-0.14*on/{den}"; x = "iw/2-(iw/zoom/2)"; y = "ih/2-(ih/zoom/2)"   # settle onto the product
        elif i % 3 == 1:
            z = "1.10"; x = f"(iw-iw/zoom)*on/{den}"; y = "ih/2-(ih/zoom/2)"             # pan right
        elif i % 3 == 2:
            z = "1.10"; x = "iw/2-(iw/zoom/2)"; y = f"(ih-ih/zoom)*on/{den}"             # tilt down
        else:
            z = f"1.0+0.14*on/{den}"; x = "iw/2-(iw/zoom/2)"; y = "ih/2-(ih/zoom/2)"     # push in
        # NOTE: bound output with -frames:v F. zoompan emits d frames per INPUT
        # frame, so with -loop 1 (infinite input) it must be frame-capped or it
        # buffers without limit and OOMs.
        vf = (f"scale={sw}:{sh}:force_original_aspect_ratio=increase,crop={sw}:{sh},"
              f"zoompan=z='{z}':x='{x}':y='{y}':d={F}:s={sw}x{sh}:fps={FPS},"
              f"trim=end_frame={F},scale={W}:{H}:flags=lanczos,format=yuv420p")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-loop", "1",
            "-i", str(outdir / f"{label}.png"), "-r", str(FPS),
            "-filter_complex", vf, "-frames:v", str(F),
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            str(clipdir / f"seg-{i:02d}.mp4")], check=True)
    return durs, beat_first, vo_durs


def concat_xfade(n, durs, outdir):
    inputs = []
    for i in range(n):
        inputs += ["-i", str(outdir / "clips" / f"seg-{i:02d}.mp4")]
    fc = ""; prev = "0:v"
    for i in range(1, n):
        off = round(sum(durs[:i]) - XF * i, 3)
        fc += f"[{prev}][{i}:v]xfade=transition=fade:duration={XF}:offset={off}[v{i}];"
        prev = f"v{i}"
    fc = fc[:-1] if fc else "[0:v]null[v0]"
    last = prev if n > 1 else "0:v"
    silent = outdir / "video_silent.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *inputs, "-filter_complex", fc,
        "-map", f"[{last}]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
        "-pix_fmt", "yuv420p", str(silent)], check=True)
    return silent


def mix_audio(beats, durs, beat_first, outdir, silent, music_bed=None):
    """durs are per SEGMENT; each beat's VO is delayed to its first segment.
    Without a narrator (VOICE_ON false) the mix is the music bed alone."""
    nseg = len(durs)
    nb = len(beats)
    seg_start = [0.0]
    for i in range(1, nseg):
        seg_start.append(round(seg_start[-1] + durs[i - 1] - XF, 3))
    total = round(seg_start[-1] + durs[-1], 3)
    bed = music_bed or MUSIC_BED
    fade = min(2, max(0.3, round(total / 6, 2)))  # a 15s clip cannot afford 2s fades
    ainputs = []
    if VOICE_ON:
        for b in beats:
            ainputs += ["-i", str(outdir / f"vo-{b['id']:02d}.mp3")]
    ainputs += ["-stream_loop", "-1", "-i", str(bed)]
    af = ""
    if VOICE_ON:
        for b in range(nb):
            delay = int((seg_start[beat_first[b]] + LEAD) * 1000)
            af += f"[{b+1}:a]adelay={delay}|{delay},apad[a{b}];"
        af += "".join(f"[a{b}]" for b in range(nb)) + f"amix=inputs={nb}:normalize=0:dropout_transition=0[vo];"
        af += (f"[{nb+1}:a]atrim=0:{total},volume={MUSIC_VOL},afade=t=in:st=0:d={fade},"
               f"afade=t=out:st={round(total-fade,2)}:d={fade}[mus];")
        af += "[vo][mus]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.95[mix]"
    else:
        af += (f"[1:a]atrim=0:{total},volume={MUSIC_VOL},afade=t=in:st=0:d={fade},"
               f"afade=t=out:st={round(total-fade,2)}:d={fade},alimiter=limit=0.95[mix]")
    final = outdir / "video_final.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(silent), *ainputs,
        "-filter_complex", af, "-map", "0:v", "-map", "[mix]",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", str(total), str(final)], check=True)
    return final, total, seg_start


def ts(t):
    h = int(t // 3600); m = int((t % 3600) // 60); s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}"


CAPTION_WORDS = 2  # burn subtitles two words at a time (punchy, karaoke-style)


def _word_pairs(text, n=None):
    """Split the narration into <=n-word cues that pop in time with the voice."""
    n = n or CAPTION["words"] or CAPTION_WORDS
    words = [w for w in text.split() if w]
    return [" ".join(words[i:i + n]) for i in range(0, len(words), n)]


def burn_captions(beats, vo_durs, seg_start, beat_first, outdir, final):
    # Bold brand display font (Unbounded), big, lower-third, crisp white with a
    # strong semi-black outline + soft shadow so it reads on any footage.
    style = (f"Style: Cap,Unbounded,{CAPTION['size']},&H00FFFFFF,&H00FFFFFF,&HB4000000,&H64000000,"
             f"0,0,0,0,100,100,1,0,1,4,2,2,110,110,{CAPTION['margin_v']},1")
    header = (f"[Script Info]\nScriptType: v4.00+\nPlayResX: {W}\nPlayResY: {H}\n"
              "ScaledBorderAndShadow: yes\n\n[V4+ Styles]\n"
              "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,"
              "BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,"
              "BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n"
              + style + "\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,"
              "MarginV,Effect,Text\n")
    lines = []
    for b, beat in enumerate(beats):
        bstart = seg_start[beat_first[b]] + LEAD * 0.5
        dur = vo_durs[b] + LEAD * 0.5 + TAIL * 0.5
        if b + 1 < len(beats):  # never let this beat's cues bleed into the next
            nxt = seg_start[beat_first[b + 1]] + LEAD * 0.5
            dur = min(dur, max(0.4, nxt - bstart))
        # Subtitle the spoken narration itself (fall back to the caption), two
        # words at a time, timed across the beat so the pairs track the voice.
        # Without a narrator the written caption IS the text.
        if VOICE_ON:
            text = (beat.get("vo") or beat.get("caption") or "")
        else:
            text = (beat.get("caption") or beat.get("vo") or "")
        text = text.replace("\\N", " ").replace("\n", " ").strip()
        cks = _word_pairs(text)
        if not cks:
            continue
        weights = [max(1, len(c)) for c in cks]
        tot = sum(weights)
        acc = 0.0
        for c, wgt in zip(cks, weights):
            piece = dur * wgt / tot
            st = bstart + acc
            en = st + piece
            acc += piece
            lines.append(f"Dialogue: 0,{ts(st)},{ts(en)},Cap,,0,0,0,,{{\\fad(120,120)}}{c}")
    (outdir / "captions.ass").write_text(header + "\n".join(lines) + "\n", encoding="utf-8")
    # copy font next to the ass so libass finds it via fontsdir=.
    shutil.copy(ROOT / "fonts" / "Unbounded.ttf", outdir / "Unbounded.ttf")
    captioned = outdir / "captioned.mp4"
    # run with cwd=outdir so relative paths dodge Windows drive-colon escaping
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", final.name,
        "-vf", "subtitles=captions.ass:fontsdir=.",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "copy", captioned.name], check=True, cwd=str(outdir))
    return captioned


def make_poster(captioned, dest):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "0.4", "-i", str(captioned),
        "-frames:v", "1", "-q:v", "3", str(dest)], check=True)


# ----------------------------------------------------------------------------- main
REVEAL_BEAT = None


def main():
    global REVEAL_BEAT, PUB_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--product-json", help="product JSON string, or '-' to read stdin")
    ap.add_argument("--product-file", help="path to a UTF-8 JSON file (avoids argv encoding)")
    ap.add_argument("--job", required=True)
    ap.add_argument("--beats", type=int, default=6)
    ap.add_argument("--seconds", type=int, default=60,
                    help="target video length; sizes the narration word budget")
    ap.add_argument("--style", default="story", choices=sorted(STYLES.keys()))
    args = ap.parse_args()

    global STYLE_BASE, LEAD, TAIL, XF, VOICE_ON, CAPTION, MUSIC_VOL
    style = STYLES[args.style]
    STYLE_BASE = style["suffix"]
    VOICE_ON = style.get("voice", {}) is not None
    pace = style.get("pace") or {}
    LEAD = float(pace.get("lead", LEAD)); TAIL = float(pace.get("tail", TAIL)); XF = float(pace.get("xfade", XF))
    CAPTION = {**CAPTION, **(style.get("caption") or {})}
    music = style.get("music") or {}
    MUSIC_VOL = float(music.get("volume", MUSIC_VOL))
    music_bed = MUSIC_BED
    if music.get("file"):
        cand = (ROOT / music["file"]).resolve()
        if cand.exists():
            music_bed = cand
        else:
            print(f"[music] {music['file']} not found, using {MUSIC_BED.name}", file=sys.stderr, flush=True)

    if not KIE or (VOICE_ON and not EL):
        die("Missing KIE_API_KEY or ELEVENLABS_API_KEY")
    if not MUSIC_BED.exists():
        die(f"Music bed not found: {MUSIC_BED}")

    if args.product_file:
        raw = pathlib.Path(args.product_file).read_text(encoding="utf-8")
    elif args.product_json == "-":
        raw = sys.stdin.buffer.read().decode("utf-8")
    elif args.product_json:
        raw = args.product_json
    else:
        die("pass --product-file or --product-json")
    product = json.loads(raw)
    job = re.sub(r"[^a-zA-Z0-9_-]", "-", args.job)[:64]
    work = ROOT / "assets" / "jobs" / job
    work.mkdir(parents=True, exist_ok=True)
    pub = REPO / "public" / "studio" / "jobs" / job
    pub.mkdir(parents=True, exist_ok=True)
    PUB_DIR = pub

    # 1. script
    emit("step", step="script", status="start", style=args.style)
    try:
        sb = generate_storyboard(product, args.beats, story_rule=style.get("story"),
                                 target_seconds=args.seconds, caption_mode=not VOICE_ON)
    except Exception as e:
        die(f"storyboard failed: {e}")
    beats = sb["beats"]
    if not beats:
        die("empty storyboard")
    REVEAL_BEAT = beats[-1]
    (work / "storyboard.json").write_text(json.dumps(sb, ensure_ascii=False, indent=2), encoding="utf-8")
    emit("step", step="script", status="done", beats=len(beats))

    # 2. images (parallel; one task per scene — a beat may have several stills)
    tasks = image_tasks(beats, open_with_product=bool(style.get("open_with_product")))
    emit("step", step="images", status="start", total=len(tasks))
    bottle_url = product.get("image")
    done_imgs = 0
    fails: dict = {}
    # 4 (not 6) simultaneous submits: gentler on kie's queue so images don't all
    # pile up and race their poll windows when the service is backed up.
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(gen_image, t, work, bottle_url): t for t in tasks}
        for fut in concurrent.futures.as_completed(futs):
            label, dest, err = fut.result()
            done_imgs += 1
            if not dest:
                fails[label] = err
            emit("progress", step="images", done=done_imgs, total=len(tasks),
                 ok=bool(dest), label=label)
    missing = [lb for lb, _, _ in tasks if not (work / f"{lb}.png").exists()]
    if missing:
        detail = "; ".join(f"{lb}: {fails.get(lb, 'missing')}" for lb in missing)
        die(f"{len(missing)}/{len(tasks)} image(s) failed to generate — {detail[:380]}")
    emit("step", step="images", status="done")

    # 3. voice (sequential; free plan rate). A narrator-less style skips it.
    vcfg = style.get("voice") or {}
    if VOICE_ON:
        emit("step", step="voice", status="start", total=len(beats))
        for i, b in enumerate(beats):
            try:
                gen_vo(b, work, vcfg)
            except urllib.error.HTTPError as e:
                die(f"TTS failed (beat {b['id']}): HTTP {e.code}: {e.read().decode()[:160]}")
            except Exception as e:
                die(f"TTS failed (beat {b['id']}): {e}")
            emit("progress", step="voice", done=i + 1, total=len(beats))
        emit("step", step="voice", status="done")
    else:
        emit("step", step="voice", status="skipped")

    # 4. assemble
    emit("step", step="assemble", status="start")
    try:
        fixed = None if VOICE_ON else beat_window_for(args.seconds, len(tasks), XF)
        durs, beat_first, vo_durs = build_clips(beats, work, fixed_window=fixed)
        silent = concat_xfade(len(durs), durs, work)
        final, total, seg_start = mix_audio(beats, durs, beat_first, work, silent, music_bed=music_bed)
    except subprocess.CalledProcessError as e:
        die(f"ffmpeg assemble failed: {e}")
    emit("step", step="assemble", status="done", duration=total)

    # 5. captions + publish
    emit("step", step="captions", status="start")
    try:
        captioned = burn_captions(beats, vo_durs, seg_start, beat_first, work, final)
        out_mp4 = pub / "final.mp4"
        shutil.copy(captioned, out_mp4)
        make_poster(captioned, pub / "poster.jpg")
    except subprocess.CalledProcessError as e:
        die(f"caption/render failed: {e}")
    emit("step", step="captions", status="done")

    emit("done",
         video=f"/studio/jobs/{job}/final.mp4",
         poster=f"/studio/jobs/{job}/poster.jpg",
         duration=round(total, 1),
         beats=len(beats),
         images=len(tasks))


if __name__ == "__main__":
    main()
