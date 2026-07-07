# The approach - how these videos get made

This is the method behind the DrinkBring product films, written down so you can
keep building on it rather than just running it. The tooling is the easy part;
the craft is in the four decisions below.

## 1. The storyline is everything

A product film lives or dies on the script. The rule: **specific, never generic.**

- Find the *real* story behind the product. For Nikka Taketsuru that was Masataka
  Taketsuru sailing to Scotland in 1918, apprenticing at real distilleries
  (Longmorn, Hazelburn), marrying Rita against both families' wishes, and
  founding Yoichi in Hokkaido in 1934 because the cold and peat reminded him of
  Scotland. Use the real names, years and places. They are what make it feel true.
- Structure it as **beats**. Each beat is one narration line (1-2 sentences) that
  moves the story forward: origin -> turning point -> struggle -> sacrifice ->
  payoff -> the product today. 7-9 beats is a good 60-90s length.
- Write the **spoken** line and the **caption** separately. The voice can say
  "Само в DrinkBring точка ком"; the caption shows the brand clean. Captions are
  also trimmed shorter than speech so they fit the screen.
- End on the product and a single emotional line, not a feature list.

In `project.json` this is the `beats` array. Writing it by hand is the point -
this is where your judgement goes. (The dashboard's `generate.py` can draft a
storyboard with Claude for speed, but the hand-written version is sharper.)

## 2. Generating the creatives (stills)

- One **style suffix** is appended to every image prompt so the whole set looks
  like one film: "Cinematic documentary still, warm amber color grade, soft
  volumetric light, fine 35mm film grain..." Consistency comes from this suffix,
  not from luck.
- Keep stills **free of text** - the burned captions are the only words on
  screen. Generated text in the image looks AI and fights the caption.
- The **product reveal** is the opposite: use `ref_image_url` (image-to-image off
  the real bottle photo) and tell the model to keep the label and wordmark sharp
  and faithful. Never let it re-imagine the bottle. Labels are a ship-blocker, not
  a polish item.
- Long beats get **several stills** so no single shot sits on screen too long.
  shot-03 has 3 images for an 8-second beat.
- A shot with no prompt is one you supply yourself (e.g. a Higgsfield look-anchor
  frame); drop `<id>.png` into the folder and the pipeline uses it.

## 3. Animating the stills (optional but where it is going)

Ken Burns (a slow push/pan on a still) carries the original cut and is free. The
next level is real motion: animate each still into a 4-8s clip with kie.ai Veo
image-to-video (`animation.enabled: true`).

- Animate the **few shots that benefit most** (steam, pouring liquid, a slow
  reveal) and leave the rest on Ken Burns. Veo clips are the most expensive call
  in the pipeline, so be deliberate.
- Keep the motion **subtle and additive**: "gentle parallax, steam drifts, light
  flickers, the scene comes alive naturally, no new objects, no text." Big motion
  invents things and breaks continuity.
- kie.ai needs a public image URL; stage 1 records it in `manifest.json`, so run
  animation soon after generating the stills.
- The assembler prefers `<id>-anim.mp4` over the still automatically, so animation
  is a drop-in upgrade - no other change needed.

Further out: presenter / avatar intros (Higgsfield Seedance), B-roll inserts, and
sound-design beats are all natural extensions of the same beat structure.

## 4. Voice, music, assembly

- **Voice:** a calm native storyteller, not a hype read. The original used a
  Bulgarian male voice ("Бял Бор") at 0.98 speed. Match the voice to the product's
  world.
- **Music:** a low, unobtrusive bed the narrator sits on top of - sparse piano,
  soft strings, no drums. Generated copyright-free, ducked to ~10% volume.
- **Assembly:** stills/clips get crossfades; each VO line is delayed to its beat;
  the music is faded in and out. Captions are burned last in a premium serif
  (Lora) with a soft back-glow so they read on any background.

## The loop

Storyline -> stills -> (animate) -> voice + music -> assemble -> captions. Every
stage is idempotent and re-runnable, so you iterate on one beat without rebuilding
the whole film. Start from `examples/yoichi-taketsuru/project.json` and change one
thing at a time.
