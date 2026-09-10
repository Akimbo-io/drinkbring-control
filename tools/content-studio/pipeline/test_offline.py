"""Offline checks for the narrator-less ("fresh") path: no API keys, no network.
Builds six synthetic stills, assembles them with fixed beat windows, mixes the
music bed alone and burns captions. Run: python3 tools/content-studio/pipeline/test_offline.py"""
import json, pathlib, shutil, subprocess, sys, tempfile

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generate as g  # noqa: E402


def make_still(path, color):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi",
                    f"-i", f"color=c={color}:s=540x960:d=1", "-frames:v", "1", str(path)], check=True)


def main():
    styles = json.loads((HERE / "styles.json").read_text(encoding="utf-8"))
    fresh = styles["fresh"]
    assert fresh["voice"] is None and fresh["open_with_product"], "fresh style shape"

    # window sizing: a 15 s cut of 6 beats runs ~15 s including crossfade overlaps
    xf = fresh["pace"]["xfade"]
    win = g.beat_window_for(15, 6, xf)
    total = win * 6 - xf * 5
    assert abs(total - 15) < 0.05, f"total {total}"

    # apply the style the way main() does
    g.VOICE_ON = False
    g.LEAD, g.TAIL, g.XF = fresh["pace"]["lead"], fresh["pace"]["tail"], fresh["pace"]["xfade"]
    g.CAPTION = {**g.CAPTION, **fresh["caption"]}
    g.MUSIC_VOL = fresh["music"]["volume"]

    work = pathlib.Path(tempfile.mkdtemp(prefix="fresh-test-"))
    try:
        beats = []
        colors = ["0x102030", "0x304050", "0x506070", "0x708090", "0x90a0b0", "0xb0c0d0"]
        for i, c in enumerate(colors, 1):
            beats.append({"id": i, "scenes": ["x"], "vo": f"ред {i} тест", "caption": f"Ред {i} тест"})
        tasks = g.image_tasks(beats, open_with_product=True)
        assert tasks[0][2] is True and tasks[-1][2] is True and tasks[1][2] is False, "real-bottle beats"
        for label, _, _ in tasks:
            make_still(work / f"{label}.png", colors[int(label[5:7]) - 1])
        durs, beat_first, vo_durs = g.build_clips(beats, work, fixed_window=win)
        assert len(durs) == 6 and abs(durs[0] - win) < 0.01, durs
        silent = g.concat_xfade(len(durs), durs, work)
        final, total, seg_start = g.mix_audio(beats, durs, beat_first, work, silent)
        assert 14.0 <= total <= 16.0, f"total {total}"
        captioned = g.burn_captions(beats, vo_durs, seg_start, beat_first, work, final)
        ass = (work / "captions.ass").read_text(encoding="utf-8")
        assert f",Unbounded,{fresh['caption']['size']}," in ass, "caption size"
        assert "Ред 1 тест" in ass or "Ред 1" in ass, "caption text from 'caption'"
        dur = g.probe(captioned)
        assert 14.0 <= dur <= 16.0, f"captioned {dur}"
        # audio present (music only), one audio stream
        streams = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type",
                                           "-of", "csv=p=0", str(captioned)]).decode().split()
        assert streams.count("audio") == 1, streams
        print(f"ok: 6 beats, window {win}s, cut {dur:.2f}s, captions {fresh['caption']['size']}px, music only")
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
