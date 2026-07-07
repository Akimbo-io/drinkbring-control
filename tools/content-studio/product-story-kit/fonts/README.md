# Caption fonts

Bundled serif fonts used for burned-in captions. All three are licensed under
the SIL Open Font License (OFL), free to redistribute:

- `Lora.ttf` - default (warm, readable serif; what the DrinkBring video used)
- `Cormorant.ttf` - higher-contrast display serif
- `PlayfairDisplay.ttf` - editorial display serif

Set `captions.font` in `project.json` to the font name (e.g. `"Lora"`). To use a
different font for one video, drop a `fonts/` folder inside that project folder;
it takes precedence over this bundled set.
