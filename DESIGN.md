# Airchain — Console design

The interface should look like a piece of studio hardware: a rack unit with
engraved labels, status lamps and number readouts. It is used two ways at
once — glanced at on an always-on screen, and sat at each morning to verify
promos — so the top of a page must be readable from across the room, with
calm, dense detail underneath.

To look at the interface safely, with stand-in data: `npm run ui:preview`
(see `preview/README.md`).

## The rules

1. **Colour means state, and nothing else.**

   | Lamp | Means |
   |---|---|
   | Green | Released / delivered. It went to air. |
   | Blue | Held: in, and standing by for its release time. Nothing is needed. |
   | Amber | Attention: needs the operator, or due today and not in yet. |
   | Red | Missed or failed. |
   | White (pulsing) | The engine is busy right now. |
   | Unlit | Nothing to report yet. |

   Everything else is graphite and off-white. Selection, focus and primary
   buttons are ink, never a hue. "It saved" is not green. Being busy is not
   green. A file type (program vs promo) does not get a hue.

2. **A state is never shown by colour alone.** Every lamp has a word.

3. **One place decides every lamp:** `src/renderer/theme/statusColors.ts`.
   Pages ask it; they never pick a colour themselves. Show a state with
   `<StatusLamp>`.

4. **Three typefaces, one job each** (bundled; see
   `src/renderer/assets/fonts/README.md`):
   - Barlow Condensed, capitals, wide tracking — labels, navigation, buttons.
   - IBM Plex Sans — names and reading text.
   - IBM Plex Mono — times, counts, filenames, any readout.

5. **Shape.** 2px corners, 1px hairlines, no drop shadows. The only glow is a
   lit lamp.

6. **Panels and rows, not cards.** A panel (`Card`) has an engraved label
   strip. Lists are rows ruled off by hairlines, not stacks of boxes.

7. **No emoji.** Where an icon carried meaning, use a word in the label face.

8. **Two modes, one design.** `console-dark` is the default; `console-light`
   is the same design in aluminium greys. The sidebar is dark in both. There
   are no other themes.

## Building with it

- Colours come from `useTheme().colors`; type, spacing and corners from
  `useTheme().tokens`. Do not write hex colours in a page.
- Use CSS `textTransform: "uppercase"` for capitals, so the text in the page
  (for tests and screen readers) keeps its normal case.
- Parts: `Card` (panel), `Button`, `StatusLamp`, `Readout` / `ReadoutRow`,
  `Pill` (a plain tag for things that are not a state).
- Check both modes. Text contrast is tested in `src/test/consoleThemes.test.ts`.

## Not yet brought fully into line

The profile editor (and its pattern builders) and the Weather page pick up the
shared parts but still have one-off layout and some emoji. Their full pass is
a separate plan.
