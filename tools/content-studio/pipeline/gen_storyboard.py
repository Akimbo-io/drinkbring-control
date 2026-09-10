#!/usr/bin/env python3
"""Generate a per-product cinematic storyboard via Claude.

Given a product (name, category, brand, description), produces N beats, each with:
  - scene  : English image-generation scene (the driver appends the shared style)
  - vo     : one spoken Bulgarian narration sentence
  - caption: the written Bulgarian caption for burn-in

The final beat is always the bottle reveal + brand CTA ("Само в DrinkBring.").
Used by generate.py; can also be run standalone for debugging.
"""
import json, os, re, sys, urllib.request, urllib.error, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent  # tools/content-studio


def _load_env():
    env_path = ROOT / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_env()
MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-4-6")

# Calm Bulgarian narration at the studio's ElevenLabs speed (~0.98) runs roughly
# this many words per second. It's the ONE knob to tune if renders come out
# consistently longer/shorter than the target (see gen_storyboard verification).
WORDS_PER_SEC = float(os.environ.get("STUDIO_WORDS_PER_SEC", "2.5"))


def _word_budget(target_seconds: int, n: int) -> tuple[int, int]:
    """Total + per-beat narration word budget for a target length. Each beat also
    costs ~0.55s of lead/tail padding on screen (see generate.py build_clips), so
    subtract that before converting the spoken seconds into words."""
    padding = 0.55 * n + 0.4
    speech = max(4.0, target_seconds - padding)
    total = max(n * 4, round(speech * WORDS_PER_SEC))
    per_beat = max(4, round(total / n))
    return total, per_beat

SYSTEM = (
    "You are the creative director for DrinkBring, a premium Bulgarian online "
    "spirits retailer. You write short, cinematic 'origin story' scripts for "
    "single-product vertical videos (9:16, for Reels/TikTok/Stories). Your tone "
    "is calm, warm, premium and emotional — a heritage documentary, not an ad. "
    "Narration is in natural spoken Bulgarian. Image prompts are in English."
)

INSTRUCTIONS = """Create a {n}-beat origin-story video script for this product.

PRODUCT
- Name: {name}
- Category: {category}
- Brand: {brand}
- Price: {price} {currency}
- Shop blurb: {description}

RULES
- Output EXACTLY {n} beats.
- {story_rule}
- The FINAL beat ({n}) is the product reveal: the actual bottle on a beautiful
  surface, and the brand pay-off line ending EXACTLY with "Само в DrinkBring."
- Use real, known heritage of the brand / category / origin region when you are
  confident it is accurate. If unsure of a specific fact, evoke the category's
  authentic craft and origin atmosphere WITHOUT inventing false specific claims
  (no fake dates, names, awards).
- For each beat return:
  - "scenes": a list of 1-3 English visual descriptions, one per cinematic still.
    Most beats have exactly 1; give 2-3 only when the beat's narration is long,
    so no single image lingers on screen. The FINAL beat has exactly 1. Photoreal,
    period/region accurate, vertical composition. NO text, letters, words, logos,
    captions or watermarks anywhere in any image. (The reveal beat may show the
    bottle and its real label.)
  - "vo": the spoken Bulgarian narration a narrator reads aloud ({vo_words}).
  - "caption": the same idea as clean WRITTEN Bulgarian for on-screen subtitles.
    You may use a single "\\N" to break two short lines.
- SPOKEN-VOICE SAFETY for "vo" (a text-to-speech voice reads it aloud): NEVER put
  digits in "vo". Spell every number as Bulgarian words (1918 -> "хиляда
  деветстотин и осемнайсета", 12 -> "дванадесет", 40% -> "четиридесет процента"),
  and prefer an evocative phrase ("преди повече от век", "от няколко поколения")
  over an exact figure when the number is not essential. Keep brand names (the
  product's brand and "DrinkBring") in their ORIGINAL spelling in BOTH "vo" and
  "caption"; do NOT transliterate them to Cyrillic. If a name contains a number
  (an age like "Chivas Regal 12"), keep the Latin letters but say the number as a
  Bulgarian word in "vo" ("Chivas Regal дванадесет"). Translate any OTHER
  non-Bulgarian word (e.g. eaux-de-vie -> "винени спиртове"). "caption" MAY use
  digits normally.
- Never use em dashes in "vo" or "caption" — use commas or a full stop instead.{length_rule}

Return STRICT JSON only, no prose, in exactly this shape:
{{"beats": [{{"scenes": ["..."], "vo": "...", "caption": "..."}}, ...]}}"""


def _first_json_object(text: str) -> str:
    """The FIRST balanced {...} object in text, ignoring anything after it. The
    model sometimes appends commentary or a whole second attempt after the JSON;
    `text.find('{')..rfind('}')` would swallow that and fail with 'Extra data'.
    Brace counting skips string literals so braces inside narration don't count."""
    start = text.find("{")
    if start == -1:
        raise ValueError(f"no JSON object in model output: {text[:200]}")
    depth = 0
    in_str = False
    esc = False
    for i in range(start, len(text)):
        c = text[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return text[start : i + 1]
    return text[start:]  # unbalanced (truncated) — let the parser report it


def _repair_json(s: str) -> str:
    """Fix the two malformations this model reliably emits for this prompt:
      1. A beat's single "scenes" array double-closed: `[...]], "vo"` — a stray
         extra `]` right before the next key. (~80% of failures.)
      2. Raw "\\N" caption line breaks (an INVALID JSON escape the prompt itself
         invites): double any backslash that doesn't start a legal escape."""
    s = re.sub(r"\]\s*\]\s*(,\s*\")", r"]\1", s)
    s = re.sub(r'\\(?![\\/"bfnrtu])', r"\\\\", s)
    return s


def _extract_json(text: str) -> dict:
    text = text.strip()
    # strip code fences if present
    text = re.sub(r"^```(?:json)?", "", text).strip()
    text = re.sub(r"```$", "", text).strip()
    blob = _first_json_object(text)
    # strict=False tolerates literal control chars inside strings. Try the raw
    # object first, then the repaired one, so clean output is never touched.
    for candidate in (blob, _repair_json(blob)):
        try:
            return json.loads(candidate, strict=False)
        except json.JSONDecodeError:
            continue
    return json.loads(_repair_json(blob), strict=False)  # re-raise for the caller


# The classic origin-story structure; a render style may replace it (styles.json).
DEFAULT_STORY_RULE = (
    "Beats 1..{n_minus_1} tell the story: heritage, place, people, craft, ingredients, "
    "ritual, time. Build emotion. Do NOT show the bottle in these beats."
)


def _clean_scenes(b: dict) -> list:
    """The beat's usable English scene prompts (accepts the legacy single-'scene'
    shape too); empty list if the model returned none."""
    scenes = b.get("scenes")
    if not isinstance(scenes, list):
        scenes = [b.get("scene") or ""]
    return [s.strip() for s in scenes if isinstance(s, str) and s.strip()][:3]


def _no_dashes(s: str) -> str:
    """Guarantee no em/en dashes in narration or captions (DrinkBring brand
    style). The prompt forbids them, but the model still slips one in now and
    then, so enforce it here: turn ' — ' into ', '."""
    return re.sub(r"\s*[—–]\s*", ", ", s or "").strip()


def _normalize(beats: list, product: dict) -> list:
    """Model beats -> pipeline shape. A beat that came back with NO usable scenes
    is REPAIRED with a safe cinematic fallback (never raises), so one soft beat
    can't sink the whole render."""
    total = len(beats)
    name = product.get("name") or "the product"
    out = []
    for i, b in enumerate(beats):
        scenes = _clean_scenes(b) or [
            f"A cinematic, atmospheric establishing still evoking the heritage and "
            f"craft behind {name}; no product or text visible."]
        if i == total - 1:
            scenes = scenes[:1]   # the reveal is always a single faithful shot
        out.append({
            "id": i + 1,
            "scenes": scenes,
            "vo": _no_dashes(b.get("vo") or ""),
            "caption": _no_dashes(b.get("caption") or ""),
        })
    return out


SYSTEM_CAPTIONS = (
    "You are the creative director for DrinkBring, a premium Bulgarian online "
    "spirits retailer. You write FAST, modern social clips for a single product "
    "(9:16 Reels/TikTok): no narrator, the words are short on-screen captions, "
    "quick cuts, appetite and energy over heritage. Captions are in natural "
    "spoken Bulgarian. Image prompts are in English."
)


def generate_storyboard(product: dict, n: int = 6, story_rule: str | None = None,
                        target_seconds: int | None = None, caption_mode: bool = False) -> dict:
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise SystemExit("Set ANTHROPIC_API_KEY (tools/content-studio/.env)")
    # A target length turns into a narration word budget that OVERRIDES any
    # per-beat word counts in the base rules / style rule; without one we keep the
    # legacy free-length behaviour.
    if caption_mode:
        vo_words = "IDENTICAL to \"caption\": 2 to 6 words"
        length_rule = (
            f"\n\nFORMAT (top priority, this OVERRIDES any narration guidance above): this is "
            f"a fast social clip of about {target_seconds or 15} seconds with NO narrator. "
            f"Each beat is on screen for about {round((target_seconds or 15) / n, 1)} seconds, "
            f"so \"caption\" is ONE punchy line of 2 to 6 plain Bulgarian words (digits are "
            f"fine) and \"vo\" repeats it word for word. The final beat's caption still ends "
            f"with \"Само в DrinkBring.\" and must stay within 8 words in total."
        )
    elif target_seconds:
        total_words, per_beat = _word_budget(target_seconds, n)
        vo_words = f"about {per_beat} words"
        length_rule = (
            f"\n\nLENGTH (top priority, this OVERRIDES any words-per-beat guidance in "
            f"the rules above): the finished video must run about {target_seconds} "
            f"seconds. Keep the TOTAL spoken narration across all {n} beats to about "
            f"{total_words} words (roughly {per_beat} per beat). Prefer shorter over "
            f"longer; never exceed this budget."
        )
    else:
        vo_words = "one sentence, 10-22 words"
        length_rule = ""
    prompt = INSTRUCTIONS.format(
        n=n, n_minus_1=n - 1,
        story_rule=(story_rule or DEFAULT_STORY_RULE).format(n_minus_1=n - 1),
        vo_words=vo_words,
        length_rule=length_rule,
        name=product.get("name", ""),
        category=product.get("category") or "—",
        brand=product.get("brand_name") or "—",
        price=product.get("price") if product.get("price") is not None else "—",
        currency=product.get("currency") or "",
        description=(product.get("description") or "").strip()[:600],
    )
    body = json.dumps({
        "model": MODEL,
        "max_tokens": 2000,
        "system": SYSTEM_CAPTIONS if caption_mode else SYSTEM,
        "messages": [{"role": "user", "content": prompt}],
    }).encode("utf-8")
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=body,
        headers={
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        method="POST",
    )
    # The model is stochastic, so a fresh call usually fixes an off response
    # (unparseable JSON, or a beat that came back with no scenes). Try a few times
    # for a CLEAN storyboard; keep the last parseable one to repair as a fallback
    # so a single soft beat never fails the whole render.
    good = None       # every beat has narration (missing scenes get repaired)
    last_err: Exception | None = None
    attempts = 4
    for _attempt in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                resp = json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Anthropic HTTP {e.code}: {e.read().decode()[:300]}")
        text = "".join(b.get("text", "") for b in resp.get("content", []) if b.get("type") == "text")
        try:
            beats = _extract_json(text).get("beats", [])
        except (ValueError, json.JSONDecodeError) as e:
            last_err = e
            continue
        if not beats:
            last_err = ValueError("model returned no beats")
            continue
        # Narration is the ONE field we cannot repair: a missing "scenes" gets a
        # cinematic fallback in _normalize, but an empty "vo" means a silent,
        # ~3.5s video (the exact bug we're fixing). Only accept a storyboard
        # where every beat actually speaks; otherwise retry, and fail loud rather
        # than render slop.
        if all((b.get("vo") or "").strip() for b in beats):
            good = beats
            break
        last_err = ValueError("a beat returned with empty narration (vo)")
    if not good:
        raise ValueError(f"storyboard unusable after {attempts} attempts: {last_err}")
    return {"product": product.get("name"), "beats": _normalize(good, product)}


if __name__ == "__main__":
    import argparse
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--sku")
    ap.add_argument("--product-json")
    ap.add_argument("--beats", type=int, default=6)
    args = ap.parse_args()
    if args.product_json:
        product = json.loads(args.product_json)
    elif args.sku:
        snap = json.loads((ROOT.parent.parent / "data" / "products.json").read_text(encoding="utf-8"))
        product = next((p for p in snap if str(p.get("sku")) == str(args.sku)), None)
        if not product:
            raise SystemExit(f"sku {args.sku} not found in data/products.json")
    else:
        raise SystemExit("pass --sku or --product-json")
    sb = generate_storyboard(product, args.beats)
    print(json.dumps(sb, ensure_ascii=False, indent=2))
