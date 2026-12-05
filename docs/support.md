# UIport support matrix

This matrix describes the `0.1.x` CLI baseline together with unreleased `0.2.0` capabilities (`probe`, `--evidence-dir`, `--pixel-threshold`, `--pre-js`, `--pre-js-file`, `--reduced-motion`, `PRE_JS_FAILED`).

UIport exports a rendered section or a selected whole page. It does not reconstruct a complete application backend or crawl a site. A successful capture is not a general proof of fidelity.

| Capability | Scope | Evidence / limitation |
|---|---|---|
| DOM and original CSS | Supported for section containers and body/html roots | Original fixtures tested at four viewports; entire stylesheets retained conservatively |
| Responsive CSS | Media queries retained | The first DOM is exported; an observed change in element structure at another viewport produces a limitation |
| Images, srcset, CSS resources (including image-set) | Reuse captured browser responses, then HTTP fallback | Copied resources have byte/deadline budgets; missing resources produce partial output |
| Fonts and CSS imports | Supported | Local font fixture; nested imports, layers, supports and media tested |
| SVG fragments | Preserved | Hash stays on local URL, e.g. `assets/…svg#shape` |
| Hover/focus and CSS animations | Original CSS preserved | Example states and animations exercised by integration tests |
| Web Animations API | Observed keyframes/timing on DocumentTimeline | Paused/infinite timing tested; does not reconstruct triggering events |
| Open Shadow DOM | Partial | Declarative shadow tree and inline/adopted styles; simple local fixture covered. The selector must match an element of the light DOM: shadow content is captured when its host is inside the selection, but a root inside a shadow tree is not resolved |
| Source scripts, handlers and visual libraries | Preserved as in the prototype; capture --omit-scripts opts out | Scripts in the selection and recognized visual libraries are copied; initialization outside the selection, module dependencies and arbitrary listeners still need review. Preserved source code reports SOURCE_RUNTIME_UNVERIFIED |
| Canvas | Static readable frame only | An unreadable frame is reported; no dynamic WebGL guarantee |
| Iframes, object/embed | Disabled | Embedded documents are not extracted or allowed to run automatically |
| Closed shadow roots | Unsupported | They cannot be generically inspected; absence cannot be reliably detected |
| Dynamic layouts and interactions | Manual review | Structural diagnostics do not detect every text/state change; no arbitrary listener equivalence proof |

## Validation semantics

`validate` visits the source and output in separate browser contexts. Each requested viewport gets a screenshot of the selected root. Animations are disabled for the screenshot; pixelmatch uses threshold 0.1 (configurable via `--pixel-threshold`) and excludes antialias differences. Defaults permit a 0.02 differing-pixel ratio, identical width and up to 5 px height difference.

When `--evidence-dir DIR` is passed to `validate` or `diff`, per-viewport PNGs (`source`/`before`, `output`/`after`, `diff` and a 3-column `compare` sheet) are staged and written to that directory even when pixel differences fail validation or `diff` reports differences. `--evidence-dir` must not overlap the exported directory (`--dir`, `--before`, or `--after`) and never overwrites a nonempty folder.

`--pre-js CODE` and `--pre-js-file FILE` (up to 256 KiB) run an optional setup snippet on the source page only (in `probe`, `capture`, and `validate`) before lazy-loading scroll, to dismiss overlays or reveal states; neither the snippet nor the file path is copied to the export. If the snippet throws, the command fails with `PRE_JS_FAILED`. `--reduced-motion no-preference|reduce` configures `prefers-reduced-motion` consistently across browser contexts.

Output requests to any other HTTP(S) origin are blocked by default, even another localhost port. Request failures, HTTP errors and browser errors fail the check. `--allow-external` permits external requests but still reports them; the result does not establish offline portability. Links not clicked, hover states not exercised and future media loads are not certified by screenshots.

The report always says `behavior: "not-tested"`. Capture limitations are also embedded as JSON inside `index.html` and surfaced by validation, so moving the artifact does not discard that context. A partial capture may pass a static visual check without becoming a complete behavioral clone.

Contextual custom-property rules that matched the source but lose structural context in the export are adapted for the captured elements. Their original declarations, specificity and media/supports/container/layer conditions remain intact. This does not infer unseen states or guarantee arbitrary CSS/runtime layouts.

Existing prototype exports are accepted by their legacy root marker; validate does not rewrite them. The locale default remains pt-BR.

## Output contract

Without `--json` the result is a readable summary on stdout; with `--json` it is one JSON document. Progress always goes to stderr, and a capture or a validation never writes anything else to stdout.

A failure carries a stable code and a hint: `USAGE_INVALID`, `BROWSER_NOT_FOUND`, `OUTPUT_NOT_EMPTY`, `SELECTOR_NOT_FOUND`, `SELECTOR_AMBIGUOUS`, `PRE_JS_FAILED`, `TIMEOUT`, `CANCELLED`, `SOURCE_UNREACHABLE`, `ARTIFACT_MISSING`, `ARTIFACT_DAMAGED`, `COMPARISON_TOO_LARGE` and `INTERNAL`.

`uiport probe --url URL` discovers visible candidate containers, unique selectors, fonts, libraries, canvases and animations without writing files. `uiport inspect --dir DIR` reads the limitations of an exported section without opening a browser. `uiport capture --dry-run` checks the selector against the page and writes nothing.

## Limits and diagnostics

- One CSS selector matching one section container, body or html. Body/html export a single whole page without nesting another html/body; html also includes original head scripts.
- Viewports: 1–8, dimensions 200–3840 pixels. Screenshot comparisons capped at 20 megapixels.
- Total operation: default 120 seconds, configurable 1–600 seconds. The deadline also covers browser startup; cancellation closes the owned browser process tree. Process cleanup can add a short shutdown interval. Source navigation is bounded; resource fetches have up to 15 seconds each.
- Lazy scroll: default 80 steps, configurable 1–1000. `SCROLL_LIMIT` means content may remain unloaded.
- The selected root must render something at the captured viewport. A root that displays nothing — hidden, without a box of its own, or fully transparent — is reported as a partial result instead of failing the capture, and validation refuses it with an actionable message instead of waiting for a screenshot that can never succeed.
- Export resource budget: default 20 MiB/file, 100 MiB total; controls downloaded copies, not source browser memory. Successful responses from the fresh capture context are reused, including Referer-dependent resources. Retention has the same per-file/aggregate budgets, but Playwright materializes response bodies before actual-size validation; peak memory is not bounded by these budgets. All referenced CSS resources may be retained, including resources unused by the selected DOM, because CSS is conservative.
- Resources are downloaded concurrently, with at most eight transfers at a time. The per-file and total budgets are shared by those transfers, so a section that references many assets does not exceed the total budget. The same URL is downloaded once even when several declarations reference it. The result reports `downloadedBytes`, the bytes read from the network, and `budgetBytes`, the bytes charged against the total budget; the charged amount never exceeds the limit, while the read amount can exceed it by the chunk that the limit refused.
- Public HTTP(S) only; the tool imports no session of its own. A section that sits behind a login can be captured with `--storage-state FILE`, the session state file the browser itself produces. The file is read, used on the source page only, and never copied into the output; the export opens without it. The path of the file is not written to the artifact either.
- Local development URLs are supported. The capture reuses its own navigation responses; fallback fetch does not import browser cookies.
- Source JavaScript executes in the capture browser. The optional --omit-scripts mode is not a general-purpose sanitizer or sandbox for hostile websites.
- Source style values and content remain in the HTML. Review artifacts before redistribution. The CLI redacts URL credentials, queries and fragments in resource diagnostics and operational errors and does not print form values or full page HTML; `probe` reports only sanitized visible candidate labels (excluding scripts, styles, hidden subtrees and textareas, with control characters stripped). The path of a URL is kept, because it identifies the resource; a secret carried in a path segment is not masked, so avoid capturing an address that carries one.
- The exported DOM is the one captured at the first viewport. When the source changes the class or another attribute of an element across viewports without changing the element structure, the contextual custom property is expected to follow the export, but an observation that lands between the extraction and the measurement can bind it to the rule of another viewport. `validate` reports the consequence as a visual difference; when a section behaves this way, capture it at the viewport you intend to deliver.
- Network/rendering differences, DOM changed by runtime, special CSS/HTML features and states not observed can still require manual work. No invented replacement effects.

Common partial-result codes: `SOURCE_RUNTIME_UNVERIFIED`, `SOURCE_RUNTIME_OMITTED`, `RESOURCE_UNAVAILABLE`, `INVALID_RESOURCE_URL`, `STYLESHEET_UNAVAILABLE`, `SRCSET_INVALID`, `SCROLL_LIMIT`, `RESPONSIVE_DOM_CHANGED`, `SECTION_NOT_VISIBLE`, `SECTION_EMPTY_AREA`, `CANVAS_STATIC`, `CANVAS_UNREADABLE`, `EMBED_OMITTED`, `ANIMATION_UNSUPPORTED`, `SOURCE_REQUEST_FAILED`, `SOURCE_SCRIPT_ERROR`, `CSS_IMPORT_CYCLE`, `CSS_IMPORT_UNSUPPORTED`.

`SECTION_NOT_VISIBLE` and `SECTION_EMPTY_AREA` mean the selected root does not render at that viewport: its markup is still exported, but it displays nothing. Choose a selector that matches a visible element, or capture the whole page with `body`. `SRCSET_INVALID` means a `srcset` descriptor list could not be parsed; the original value is preserved unchanged instead of being dropped, so check which image the browser picks. `INVALID_RESOURCE_URL` means a resource URL could not be resolved and was left as it was.

## Supported environments

Node >=22.14; Node 24 LTS recommended. CI covers Linux (Node 22.14 and 24), macOS and Windows (Node 24). Browser installation uses the Playwright version pinned in the package. Chrome/Edge fallback is supported, but controlled visual comparisons are most repeatable with bundled Chromium. Firefox/WebKit and browser extension workflows are outside this line.
