#!/usr/bin/env python3
"""Stage 2 - generate the voiceover and music bed via ElevenLabs.

One VO clip per beat (`vo-<beat-id:02d>.mp3`), spoken in the configured voice, plus
one copyright-free music bed (`music.mp3`). Idempotent: existing clips are skipped,
so re-runs never re-spend ElevenLabs credits.
"""
import json
import sys
import urllib.request

from lib import load_project, get_key

proj, D = load_project(sys.argv)
KEY = get_key("ELEVENLABS_API_KEY")

audio = proj.get("audio", {})
VOICE = audio["voice_id"]
MODEL = audio.get("model", "eleven_multilingual_v2")
SETTINGS = audio.get("voice_settings", {
    "stability": 0.55, "similarity_boost": 0.8, "style": 0.0,
    "use_speaker_boost": True, "speed": 0.98,
})
BEATS = proj.get("beats", [])


def tts(label, text):
    body = json.dumps({"text": text, "model_id": MODEL, "voice_settings": SETTINGS}).encode()
    req = urllib.request.Request(
        "https://api.elevenlabs.io/v1/text-to-speech/%s?output_format=mp3_44100_128" % VOICE,
        data=body,
        headers={"xi-api-key": KEY, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        (D / ("%s.mp3" % label)).write_bytes(r.read())


print("Generating voiceover...")
for beat in BEATS:
    label = "vo-%02d" % beat["id"]
    if (D / ("%s.mp3" % label)).exists():
        print("  %s: exists, skipping" % label)
        continue
    tts(label, beat["vo"])
    print("  %s: ok" % label)

music = audio.get("music")
if not music:
    print("No music block in project.json; skipping music.")
    sys.exit(0)

if (D / "music.mp3").exists():
    print("music.mp3 already exists, skipping.")
    sys.exit(0)

print("Generating music bed...")
mbody = json.dumps({
    "prompt": music["prompt"],
    "music_length_ms": music.get("length_ms", 32000),
}).encode()
req = urllib.request.Request(
    "https://api.elevenlabs.io/v1/music",
    data=mbody,
    headers={"xi-api-key": KEY, "Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(req, timeout=180) as r:
    (D / "music.mp3").write_bytes(r.read())
print("  music.mp3: ok")
print("Done.")
