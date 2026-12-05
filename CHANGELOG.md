# Changelog

Notable changes are documented here. Versions follow Semantic Versioning.

## [0.2.0] — 2026-12-05

### Added
- `uiport probe --url URL` to inspect visible container candidates, unique selectors, loaded/declared fonts, detected visual libraries, canvases and active/declared animations without writing files.
- `--evidence-dir DIR` and `--pixel-threshold N` for `validate` and `diff`, writing per-viewport source/before, output/after, red pixel-diff PNGs and a 3-column comparison sheet (`*-compare.png`) outside the exported directory, including on visual failures and diffs.
- `--pre-js CODE` and `--pre-js-file FILE` (up to 256 KiB) for `probe`, `capture` and `validate`, executing source-only setup scripts before scrolling and capture without copying code or paths into the output; runtime failures report `PRE_JS_FAILED`.
- `--reduced-motion no-preference|reduce` across `probe`, `capture`, `validate` and `diff`.
- `skills/uiport/references/troubleshooting.md` and `skills/uiport/references/porting.md`, expanding the agent skill with `extract` / `port` / `mixed` modes, closed-loop visual sheet verification and a standardized final report template.

### Changed
- `README.md` and `README.pt-BR.md` now lead with the core problem statement, scannable capability summary, `npx skills add` setup and the `probe` / `--evidence-dir` workflow while preserving all honest scope limits.
- Unified pixelmatch comparison and dimension checks across `validate` and `diff` in `scripts/evidence.mjs`.
- Updated pinned `playwright-core` to `1.65.2`.

### Fixed
- Validated `#uiport-metadata` object and field shapes uniformly across `validate`, `diff` and `inspect` via `parseExportMetadata`, rejecting non-object or malformed payloads with `ARTIFACT_DAMAGED` and guarding prototype-key lookups in `report`.
- Hardened `probe`, `measureRoot`, `waitForPageStable` and `scrollForLazyContent` against DOM clobbering and non-finite `window.innerHeight`, excluded hidden ancestor headings and non-rendered media fallback text from candidate labels, and stripped C0/C1 control characters across selectors, labels and operational errors.
- Replaced the trailing-punctuation regex in `safeErrorMessage` with a linear backward scan, broadened URL redaction to `ws://`/`wss://`/`ftp://`, and hardened `--evidence-dir` overlap checks and `--pre-js-file` non-blocking file reads.

## [0.1.5] — 2026-11-29

### Added
- `capture` and `validate` accept `--storage-state FILE`, the session state file the browser itself produces, so a section that sits behind a login can be captured. The file belongs to the user: it is read, used on the source page only, never copied into the output, and its path is not written anywhere. The export opens without it.
- `docs/analysis.md` records the engineering review: what was examined, what was found, what was measured, what the independent reviews found, and what was deliberately left alone.

### Changed
- The support matrix states two boundaries the tool always had. The export is the DOM of the first viewport, so a section that changes the class of an element across viewports can bind a contextual property to the rule of another viewport; the validation reports the consequence. The redaction covers credentials, queries and fragments and keeps the path of a URL.

## [0.1.4] — 2026-11-29

### Changed
- The browser moves from Chromium 151 to Chromium 159, through the newer version of Playwright. The exported section is the same; a shorthand property may be written in another order by the browser.
- The visual comparison uses the OKLab distance of the newer pixelmatch, which replaces the previous YIQ measure. The counted pixels of a real screenshot with text differ by about one percent, and the outcome of a comparison does not change.
- The type check runs on the native TypeScript 7 compiler, and the options of a command now have a declared shape.

### Fixed
- The published directory keeps a readable mode. It inherited the private mode of the staging folder, so a web server or another account could not read the export.
- The comparison of two exports refuses a damaged artifact instead of reading its missing metadata as an artifact without limitations, compares the limitations by code and message, and reports a difference in either direction.
- The measurement of the selected root walks the whole subtree and reads the text a root holds, so a root that renders through them is no longer reported as displaying nothing.
- The failures of the comparison carry their own codes, the section is measured before it is rendered, and the two preview servers are closed as soon as they start.
- A run that is interrupted or that runs out of time reports `TIMEOUT` or `CANCELLED`, even when the browser rejected the pending operation first. Before, the most common timeout arrived as an internal failure.
- A page that cannot be reached reports `SOURCE_UNREACHABLE`, with the address it could not reach and without its query or fragment.
- The check of a selector without a capture scrolls the page like the capture does, measures the visibility the same way, and reports the result the capture would give.
- The readable result of a validation names the reason of the failure — the pixels, the network or the errors of the page — and lists the limitations of the exported section.
- The inspection refuses a directory that is not an exported section, instead of reading it as one without limitations.
- The errors of use carry their own code: an unknown color scheme, a fractional scroll step, a browser command without its argument and a missing browser executable.
- The publication job reads the section of the changelog that belongs to the tag. The tag carries a leading "v" and the section does not, so the job stopped after the package had been published.
- The dependencies are pinned to the exact versions again. Two installations had left six of them with a range, which lets an install resolve to a version nobody verified.

## [0.1.3] — 2026-11-28

### Added
- `uiport diff --before DIRECTORY --after DIRECTORY` compares two exported sections: the pixels they render and the limitations they report.
- `uiport examples` serves the original examples that ship with the package, so the tool can be tried without choosing a page first.
- `uiport inspect --dir DIRECTORY` reads the limitations of an exported section without opening a browser.
- `uiport capture --dry-run` checks the selector against the page and writes nothing.
- Every failure carries a stable code and a hint, so a script can branch on it and a person knows what to do.

### Changed
- Without `--json` the result is a readable summary on stdout; with `--json` it stays one JSON document. Progress always goes to stderr.
- The agent skill tells what to do with each failure code and each limitation.

### Fixed
- Bind a contextual custom property to the element of the exported DOM. The identifiers are assigned by position, so an observation from another viewport could point the property at a different element.
- Keep a style element created by a script in one piece when its text holds a closing tag, and escape that sequence in the exported CSS whatever its case.
- Serve a font in the OpenType format with the type the browser expects, instead of an opaque type that the browser refuses to load.
- Publish the captured directory with a single rename, so a reader never observes it half written.
- The markers that connect a capture to the validation of its result live in one module, and the validation reports an artifact that does not carry them instead of reading it as an empty one.
- Redact the message of a failure before it reaches any channel, in the readable output as well as in the JSON document.

## [0.1.2] — 2026-11-28

### Fixed
- Keep stdout clean: a capture or a validation writes exactly one JSON document, and anything a dependency prints meanwhile goes to the diagnostics channel.
- Preserve an unparsable `srcset` unchanged and report `SRCSET_INVALID`, instead of dropping the attribute silently and changing which image the browser picks.
- Report a selected root that renders nothing (`SECTION_NOT_VISIBLE`, `SECTION_EMPTY_AREA`) instead of waiting for a screenshot that cannot succeed, and refuse it during validation with an actionable message. A root that renders through its children — `display: contents`, a zero-sized wrapper, a parent whose visibility is overridden — is no longer reported as empty.
- Wait for the decoding of fonts and images after the network idle window, with its own budget, so a slow image is decoded before the source is compared with the export.
- Report the bytes read from the network and the bytes charged against the total budget separately, and enforce the budget across concurrent transfers instead of counting the bytes of a rejected transfer.
- Order the reported limitations independently of the locale of the machine.
- Document `INVALID_RESOURCE_URL` in the support matrix.

### Changed
- Accept a manual publication run only from the release tag, and abort when the registry check fails for a reason other than an unknown version.
- Download the resources referenced by a section concurrently, with a bounded pool of eight transfers. The total budget, the per-resource limit and the exported files stay the same; a capture of forty assets over a 100 ms round trip went from 8.1 s to 4.5 s.
- Compare the source and the export without copying pixels one by one: when both sides have the same size their decoded pixels are compared directly. Validating a 20-megapixel section went from 7.9 s to 7.0 s and from 618 MB to 529 MB of resident memory.
- Collect in the browser only what the export uses. The per-element computed styles, the custom property snapshot and the font list were collected for every element and never read.
- Wait for the network and for the fonts and images at the same time, and localize the assets of the document concurrently.

## [0.1.1] — 2026-10-01

### Fixed
- Avoid Playwright's misleading project-dependency warning when installing Chromium through `npx uiport`; report successful browser installation explicitly.
- Keep browser installation working when Node defaults to ES modules through `NODE_OPTIONS`.
- Clarify that the `npx` workflow works in an empty directory without `package.json` or `npm install`.

## [0.1.0] — 2026-09-30

### Added
- CLI capture, serve, validate and explicit browser installation; JSON diagnostics.
- Original responsive and CSS motion examples and coding-agent skill.
- Bounded downloads, optional source runtime omission, staged output and confined preview server.
- CSS import/resource localization, srcset, SVG fragments and observed WAAPI replay.
- Visual and network comparison, behavior limitations, cross-platform CI and package consumer tests.
- English/Portuguese documentation, MIT license, contribution and governance guides.

### Fixed
- Restore prototype migration parity: body/html captures, source scripts/handlers and recognized visual libraries, browser-response reuse, contextual CSS variables and pt-BR defaults.
- Validate existing prototype artifacts without rewriting them; restore WebAssembly MIME and case-insensitive preview extensions.
- Localize string candidates in CSS `image-set()` and `-webkit-image-set()`, including inline and imported styles.
- Apply operation deadlines and cancellation during browser startup and terminate the owned process tree.
- Redact URL credentials, queries and fragments from operational error output.

### Changed
- Standardize the agent guide as `uiport.md` and browser configuration as `UIPORT_BROWSER_PATH` before the first release.
