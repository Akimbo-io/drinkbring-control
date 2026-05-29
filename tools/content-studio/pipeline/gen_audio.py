#!/usr/bin/env python3
"""Generate Bulgarian VO (calm native male voice) + a copyright-free music bed via ElevenLabs.

Reads ELEVENLABS_API_KEY from env (see .env.example). Edit LINES for your script.
Voice "Бял Бор" (08byaf26Bs1dy0wgZhMu) is a native Bulgarian male; swap VOICE for others.
"""
import json, os, urllib.request, pathlib, sys

KEY = os.environ.get("ELEVENLABS_API_KEY")
if not KEY:
    sys.exit("Set ELEVENLABS_API_KEY (see tools/content-studio/.env.example)")

OUT = pathlib.Path(os.environ.get("STUDIO_OUT", "assets/yoichi"))
OUT.mkdir(parents=True, exist_ok=True)

VOICE = os.environ.get("ELEVEN_VOICE_ID", "08byaf26Bs1dy0wgZhMu")  # "Бял Бор", native BG male
MODEL = "eleven_multilingual_v2"

LINES = [
  ("vo-01", "Масатака Такецуру израства в Хирошима, в род, който вари саке от два века. Но мечтае за друго питие, шотландското уиски."),
  ("vo-02", "През 1918, едва на 24 години, заминава сам за Шотландия, за да открадне тайна, която никой не споделя с чужденци."),
  ("vo-03", "Учи химия в университета в Глазгоу и чиракува в дестилериите Лонгморн и Хейзълбърн. Там, рамо до рамо с шотландските майстори на казана, изучава малцуването, ферментацията и дестилацията, и описва всяка стъпка в тетрадки, които и до днес са библията на японското уиски."),
  ("vo-04", "Докато живее под наем у семейство Коуън, се влюбва в дъщерята Рита. Женят се тайно, против волята на двете семейства, и тя напуска Шотландия завинаги, за да го последва в Япония."),
  ("vo-05", "През 1934 избира малкото рибарско градче Йоичи на остров Хокайдо, защото студът, мъглата и торфът там му напомнят за Шотландия."),
  ("vo-06", "Вдига дестилерията от нулата и оставя времето да свърши останалото, година след година в дъбови бъчви."),
  ("vo-07", "Днес целият свят го нарича бащата на японското уиски."),
  ("vo-08", "Nikka Taketsuru. Вкусът на човека, който повярва пръв. Само в DrinkBring точка ком."),
]

def tts(label, text):
    body = json.dumps({
        "text": text, "model_id": MODEL,
        "voice_settings": {"stability": 0.55, "similarity_boost": 0.8, "style": 0.0,
                           "use_speaker_boost": True, "speed": 0.98},
    }).encode()
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=mp3_44100_128",
        data=body, headers={"xi-api-key": KEY, "Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=120) as r:
        (OUT / f"{label}.mp3").write_bytes(r.read())
    print(f"  {label}: ok")

if __name__ == "__main__":
    print("Generating VO...")
    for label, text in LINES:
        tts(label, text)
    if (OUT / "music.mp3").exists():
        print("music.mp3 exists, skipping."); sys.exit(0)
    print("Generating music bed...")
    mbody = json.dumps({
        "prompt": ("Slow, subtle cinematic ambient score for a heritage documentary. Warm and "
                   "melancholic, sparse piano, soft sustained strings, faint Japanese koto texture, "
                   "no percussion, no vocals, low and unobtrusive, lets a narrator speak over it."),
        "music_length_ms": 32000,
    }).encode()
    req = urllib.request.Request("https://api.elevenlabs.io/v1/music",
        data=mbody, headers={"xi-api-key": KEY, "Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=180) as r:
        (OUT / "music.mp3").write_bytes(r.read())
    print("  music.mp3: ok")
