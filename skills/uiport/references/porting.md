# Porting an extracted section into your project stack

Use this workflow when the user asks to **port** a section into React, Next.js, Vue, Svelte, Tailwind, or an existing codebase (`port` or `mixed` mode).

## 1. Extract the ground-truth spec first

Do not code from memory or a single screenshot. Capture the section with UIport into a temporary folder outside the final target component (for example `.uiport-tmp/<name>`):

1. Run `uiport probe --url "URL" --json` to record candidate containers, fonts, visual libraries, and animation counts.
2. Run `uiport capture --url "URL" --selector "SELECTOR" --out ".uiport-tmp/<name>" --json`.
3. Run `uiport validate --url "URL" --selector "SELECTOR" --dir ".uiport-tmp/<name>" --evidence-dir ".uiport-tmp/<name>-evidence" --json` and inspect `*-compare.png` so you know the extraction itself matches the source before porting.

## 2. Translate from real extracted artifacts

Read `.uiport-tmp/<name>/index.html` and `.uiport-tmp/<name>/assets/` as your specification:

- **Structure & semantics**: preserve the DOM hierarchy, landmark roles, accessible labels, and SVG paths rather than approximating layout containers.
- **Tokens & styles**: extract exact font families, sizes, weights, colors, spacing, radii, shadows, borders, and `@media` breakpoints from the captured `<style>` rules and custom properties.
- **Assets**: copy only the localized files actually used by the section from `assets/` into the project's public/assets folder and update URLs to match the project's asset conventions.
- **Motion**: preserve observed CSS `@keyframes`, `transition` durations/easings, and serialized WAAPI timings from `index.html`. Prefer the project's existing animation approach (CSS → WAAPI → existing framework motion library).

## 3. Mixed mode additions

When the user asks for custom copy, logos, brand colors, or extra blocks ("like this hero, with our pricing tiers"):

- Keep the cloned structure, proportions, and motion spec intact.
- Apply the requested content/style substitutions cleanly and list every intentional deviation in the final report.

## 4. Verify the ported component

Serve the project's route locally and compare it against the extracted UIport reference:

- **Direct route vs extracted artifact (`validate`)**: `validate` expects a live `--url` and a UIport-exported `--dir` containing `index.html` and UIport markers. Run:
  `uiport validate --url "http://127.0.0.1:<port>/<route>" --selector "<ported-selector>" --dir ".uiport-tmp/<name>" --evidence-dir ".uiport-tmp/<name>-ported-evidence" --json`
  (in the resulting `*-compare.png` sheet, `Source` is your local ported route and `Output` is the original extracted artifact).
- **Or capture and `diff` both exports**: run `uiport capture --url "http://127.0.0.1:<port>/<route>" --selector "<ported-selector>" --out ".uiport-tmp/<name>-ported" --json`, then `uiport diff --before ".uiport-tmp/<name>" --after ".uiport-tmp/<name>-ported" --evidence-dir ".uiport-tmp/<name>-diff-evidence" --json`.
- Open every generated `*-compare.png` sheet to confirm proportions, spacing, typography, and alignment across viewports.
- Clean up `.uiport-tmp/` before delivering unless the user asked to keep the raw HTML/CSS export.
