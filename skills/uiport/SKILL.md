---
name: uiport
description: Capture a rendered web section as editable HTML, original CSS and local assets using UIport, inspect its limitations, visually verify against the source with diff sheets, and optionally port it into the user's project stack.
---

# UIport

Use for requests to extract, clone, copy, or port an existing web section into local files or project code. Use pages the user owns or has permission to reuse. Do not redesign or invent replacement effects.

## Choose the mode first

State the mode in your first reply based on the user's request:

| Mode | When | Deliverable |
|---|---|---|
| **extract** (default) | "extract/capture this section", "save as HTML/CSS" | Only `index.html` and `assets/` in the extraction folder; zero reports/screenshots inside it |
| **port** | "port/convert this section to React/Next/Tailwind/Vue in `components/...`" | First extract with UIport as the ground-truth spec (DOM, CSS, tokens, assets), then build in the user's stack using [references/porting.md](references/porting.md) |
| **mixed** | "bring this section with our copy/brand/pricing" | Keep the extracted structure/styles/motion as base and apply only the requested user additions, keeping additions clearly noted |

## Closed-loop workflow

1. **Setup**: Use the installed CLI (`uiport`) or local checkout (`node bin/cli.mjs` when testing unpublished changes). Run `uiport browser install` if Chromium is missing; no browser download happens inside commands. Run `uiport examples` to serve the bundled fixtures when testing locally.
2. **Discover (`probe`)**: Run `uiport probe --url "URL" --json` (add `--storage-state` or `--pre-js` if needed) to list visible section candidates with unique selectors, loaded fonts, visual libraries, canvases and active/declared animations. Pick one container selector (or `body`/`html` for full page). Re-run `uiport probe --url "URL" --selector "SELECTOR" --json` or `uiport capture --url "URL" --selector "SELECTOR" --dry-run` to confirm the root resolves to one visible element.
3. **Capture**: Run `uiport capture --url "URL" --selector "SELECTOR" --out "NEW_DIRECTORY" --json`. Match `--locale`, `--color-scheme`, `--reduced-motion`, and `--viewports` to the source. Never overwrite a nonempty directory.
   - Behind login: pass `--storage-state "FILE"` (browser-generated session state; read on the source page only, never copied or logged into the output).
   - Blocking overlays/cookie banners/tabs: pass `--pre-js "CODE"` or `--pre-js-file "FILE"` (runs on the source page only before scrolling/capture; never copied into the output).
   - Preserved scripts: source scripts inside the selection, inline handlers, and recognized visual libraries are retained by default (`SOURCE_RUNTIME_UNVERIFIED`). Use `--omit-scripts` to strip them explicitly (`SOURCE_RUNTIME_OMITTED`).
4. **Inspect**: Run `uiport inspect --dir "DIRECTORY" --json` (or read `limitations` from capture). Exit `0` means no known limitations (not universal fidelity); exit `2` means a partial artifact was created; inspect every limitation before trusting the result.
5. **Validate with visual evidence**: Run `uiport validate --url "URL" --selector "SELECTOR" --dir "DIRECTORY" --evidence-dir "TEMP_EVIDENCE_DIR" --json` using the exact same `--viewports`, `--locale`, `--color-scheme`, `--reduced-motion`, `--storage-state`, and `--pre-js`/`--pre-js-file`. Always put `--evidence-dir` outside the delivered extraction directory.
6. **Inspect sheets and iterate (max 5 rounds)**: Open every generated `*-compare.png` (`Source | Output | Diff`) and `*-diff.png` inside `TEMP_EVIDENCE_DIR`. Check [references/troubleshooting.md](references/troubleshooting.md) for symptom → cause → fix. Fix only the real root cause in the export (or re-capture with corrected options), compare manual edits with `uiport diff --before "ORIGINAL" --after "EDITED" --evidence-dir "DIFF_EVIDENCE" --json`, and re-validate. Never loosen `--max-diff-ratio` or `--pixel-threshold` silently to force a pass. If a gap remains after 5 rounds, stop and report the exact numbers and reason.
7. **Inspect interactions manually**: Validation disables animations for screenshots and reports `behavior: "not-tested"`. Preview with `uiport serve --dir "DIRECTORY"` and check hover, focus, scroll, and animations separately. For `port` or `mixed` mode, follow [references/porting.md](references/porting.md).
8. **Deliver cleanly**: Keep `index.html` and `assets/` only inside the extraction folder (or the ported files in the target project). Keep `--evidence-dir` outside the delivery or clean up temporary evidence when requested.

## Final report format

Include in your final message:
- **Mode & Target**: `extract` | `port` | `mixed`, source URL, selector, and output path.
- **Verification table**: per-viewport dimensions match, pixel diff `%`, network pass/fail, and `behavior` status.
- **Evidence**: paths to final `*-compare.png` sheets (outside the delivered extraction folder).
- **Limitations & residuals**: every remaining limitation code or unverified interaction and why.

## When a command fails

Every error carries a `code` and a `hint`.

| Code | What to do |
|---|---|
| `USAGE_INVALID` | Fix the arguments; the hint names the option or conflict (such as `--evidence-dir` overlapping output). |
| `BROWSER_NOT_FOUND` | Run `uiport browser install`, or set `UIPORT_BROWSER_PATH`. |
| `OUTPUT_NOT_EMPTY` | Choose a new directory, or empty the existing one (applies to `--out` and `--evidence-dir`). |
| `SELECTOR_NOT_FOUND` | Run `uiport probe --url "URL"` to list visible candidates, or pass `--pre-js` if an interaction reveals it. |
| `SELECTOR_AMBIGUOUS` | Narrow the selector using `uiport probe`, or capture the whole page with `--selector body`. |
| `PRE_JS_FAILED` | Fix the `--pre-js` / `--pre-js-file` script error on the source page. |
| `TIMEOUT` | Raise `--timeout` or reduce `--viewports`. |
| `CANCELLED` | The run was interrupted. |
| `SOURCE_UNREACHABLE` | The page could not be reached: check the address and that the service is up. |
| `ARTIFACT_MISSING` | The directory has no exported section: capture it first. |
| `ARTIFACT_DAMAGED` | The export has no metadata or no extraction root: capture it again. |
| `COMPARISON_TOO_LARGE` | The section is above 20 megapixels: compare a narrower section or a single viewport. |
| `INTERNAL` | An unexpected failure: read the message, and report it with the version. |

## What each limitation asks for

| Limitation | What to do |
|---|---|
| `SOURCE_RUNTIME_UNVERIFIED` | Test the interactions before delivering; outside initialization and listeners are not guaranteed. |
| `SOURCE_RUNTIME_OMITTED` | Scripts were omitted by `--omit-scripts`; behavior of the section is not reproduced. |
| `RESOURCE_UNAVAILABLE` | A resource was not downloaded: check it in the output. |
| `INVALID_RESOURCE_URL` | A resource address could not be resolved: check it in the output. |
| `STYLESHEET_UNAVAILABLE` | A stylesheet could not be read: the section may be missing styles. |
| `SOURCE_REQUEST_FAILED` | A request of the source failed: check whether the section depends on it. |
| `SOURCE_SCRIPT_ERROR` | The source raised a JavaScript error: the section may be incomplete. |
| `SRCSET_INVALID` | A descriptor list was not parsed: check which image the browser picks. |
| `SCROLL_LIMIT` | The lazy loading was cut short: raise `--max-scroll-steps`. |
| `RESPONSIVE_DOM_CHANGED` | The structure changes across viewports; the first viewport was exported. |
| `SECTION_NOT_VISIBLE` / `SECTION_EMPTY_AREA` | The selected root displays nothing: pick a visible container from `uiport probe` or capture `body`. |
| `CANVAS_STATIC` / `CANVAS_UNREADABLE` | A canvas was exported as a still image, or could not be read. |
| `EMBED_OMITTED` | An embedded document (`iframe`/`object`/`embed`) was disabled. |
| `ANIMATION_UNSUPPORTED` | An animation could not be replayed on `DocumentTimeline`. |
| `CSS_IMPORT_CYCLE` / `CSS_IMPORT_UNSUPPORTED` | A stylesheet import was omitted. |

The tool license covers UIport, not third-party captured assets. Never publish customer extracts or credentials as fixtures.
