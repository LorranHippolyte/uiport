# UIport ↗

**Bring any web section into your next project as real HTML, CSS and local assets.**

[![npm version](https://img.shields.io/npm/v/uiport?style=flat-square&color=171717)](https://www.npmjs.com/package/uiport)
[![Agent Skills compatible](https://img.shields.io/badge/Agent_Skills-compatible-171717?style=flat-square)](https://agentskills.io)
[![Node.js 22.14+](https://img.shields.io/badge/node-%3E%3D22.14-171717?style=flat-square)](#quick-start)
[![MIT license](https://img.shields.io/badge/license-MIT-171717?style=flat-square)](LICENSE)

Ask a coding agent to recreate a section from a URL or screenshot and it guesses spacing, fonts, CSS and assets in the dark. UIport extracts the rendered DOM, original CSS and local assets in seconds, then proves what matches across viewports with pixel diffs and side-by-side comparison sheets.

[Português brasileiro](README.pt-BR.md) · [Support matrix](docs/support.md) · [Engineering review](docs/analysis.md) · [Contributing](CONTRIBUTING.md)

![An original responsive section created for UIport](docs/demo.png)

- **Assisted discovery (`probe`)**: list visible container candidates, unique selectors, loaded fonts, visual libraries, canvases and active animations before capturing.
- **Self-contained local export**: outputs clean `index.html` + `assets/` with images, fonts and CSS resources localized for offline preview.
- **Visual proof across viewports**: `validate --evidence-dir` and `diff --evidence-dir` generate per-viewport diff PNGs and `Source | Output | Diff` comparison sheets outside your export folder.
- **Real-world pages**: capture behind a login with Playwright `--storage-state` (never copied to output) and dismiss cookie banners or open tabs with `--pre-js` / `--pre-js-file`.
- **Local, deterministic and MIT**: runs on Node.js 22.14+ (macOS, Linux, Windows) with no account, API key, telemetry or hosted service.

## Quick start

Requires **Node.js 22.14+** (Node 24 LTS recommended). Chromium is installed explicitly, or UIport can use your installed Chrome/Edge. Existing browser profiles are never imported.

Run these commands in any directory, including an empty one (`npx` fetches UIport without needing a `package.json`):

```sh
npx uiport browser install
npx uiport probe --url "https://your-site.example"
npx uiport capture --url "https://your-site.example" --selector "#hero" --out ./my-section
npx uiport serve --dir ./my-section
npx uiport validate --url "https://your-site.example" --selector "#hero" --dir ./my-section --evidence-dir ./my-section-evidence
```

For repeated use: `npm install -g uiport`, then `uiport --help`. Pin a version with `npx uiport@<version>` when you need repeatable captures (`0.1.5` is the current published npm release; `probe`, `--evidence-dir`, `--pixel-threshold`, `--pre-js`, `--pre-js-file` and `--reduced-motion` are part of the upcoming `0.2.0` release and can be run from source below).

## Use with a coding agent

Install the bundled [UIport skill](skills/uiport/SKILL.md) globally:

```sh
npx skills add LorranHippolyte/uiport -g
```

Or read [uiport.md](uiport.md) directly. Then ask your agent naturally:

```text
Extract the hero section from https://your-site.example into ./my-section and validate it across viewports
Port the pricing section from https://your-site.example into components/Pricing.tsx using UIport as spec
Capture #dashboard from https://app.example using ./state.json and dismiss the cookie banner first
```

The agent uses `probe` to find the selector, `capture` to extract the ground-truth DOM/CSS/assets, `inspect` to check limitations, and `validate --evidence-dir` to inspect `*-compare.png` sheets before finishing. UIport itself calls no LLM API.

## What you get

```text
my-section/
├── index.html     # Rendered HTML, conservative original CSS and supported WAAPI replay
└── assets/        # Localized images, fonts, SVGs and referenced resources
```

## Scope and honest limits

UIport exports the first viewport's rendered DOM, keeps original CSS conservatively (including rules outside the selected section) and checks multiple viewports. Choose a selector matching exactly one visible container (`main`, `section`, `div`), `body` for the visible page, or `html` to include original head scripts. A root that displays nothing is reported as a partial result.

It does **not** crawl multiple URLs, automatically convert output into React/Vue/Tailwind components, or reconstruct arbitrary external application state. Source scripts inside the selection, inline event handlers and recognized visual library scripts are retained by default (`SOURCE_RUNTIME_UNVERIFIED`); pass `capture --omit-scripts` to omit them (`SOURCE_RUNTIME_OMITTED`). CSS motion and serializable Web Animations on `DocumentTimeline` can travel with the section; initialization outside the selection, canvases (static frame only), iframes (disabled) and structural DOM swaps across breakpoints still require manual review. Inspect the [support matrix](docs/support.md) before interpreting a passing result.

### Try the original examples from source

```sh
git clone https://github.com/LorranHippolyte/uiport.git
cd uiport
npm ci
node bin/cli.mjs browser install
node bin/cli.mjs serve --dir examples/responsive-hero --port 4173
```

In another terminal, from the same directory:

```sh
node bin/cli.mjs probe --url http://127.0.0.1:4173
node bin/cli.mjs capture --url http://127.0.0.1:4173 --selector '#hero' --out ./extractions/hero
node bin/cli.mjs validate --url http://127.0.0.1:4173 --selector '#hero' --dir ./extractions/hero --evidence-dir ./extractions/hero-evidence
node bin/cli.mjs serve --dir ./extractions/hero --port 4174
```

Open `http://127.0.0.1:4174`. The second example, `examples/css-motion`, uses selector `#motion` and includes hover/focus states and CSS animations. Both examples and their illustrations were created for UIport.

## Commands

| Command | Purpose |
|---|---|
| `probe --url URL [--selector CSS]` | Discover candidate selectors, fonts, libraries, canvases and animations without writing files |
| `capture --url URL --selector CSS --out DIR` | Capture one rendered section |
| `serve --dir DIR --port 4173` | Preview on loopback; stop with Ctrl+C |
| `validate --url URL --selector CSS --dir DIR` | Compare screenshots, observe resource/JS errors, and optionally write `--evidence-dir` sheets |
| `inspect --dir DIR` | Read the limitations of an exported section, without a browser |
| `diff --before DIR --after DIR` | Compare two exported sections: what they render, report, and optional `--evidence-dir` sheets |
| `examples` | Serve the original examples that ship with the package |
| `browser install` | Install Chromium matched to the bundled Playwright version |
| `--help` / `--version` | Inspect the CLI without starting a browser |

`probe`, `capture`, `validate` and `diff` share `--viewports` (`probe` uses the first viewport), `--wait`, `--timeout`, `--locale`, `--color-scheme`, `--reduced-motion` and `--json`. `probe`, `capture` and `validate` also share `--max-scroll-steps`, `--storage-state`, `--pre-js` and `--pre-js-file`. `validate` and `diff` share `--evidence-dir` and `--pixel-threshold`. `capture --dry-run` checks one selector against the page and writes nothing.

- **Authenticated sections (`--storage-state FILE`):** pass the session state file produced by Playwright/your browser. UIport reads it for the source page only and never copies it or writes its path to the output.
- **Source setup (`--pre-js CODE` / `--pre-js-file FILE`):** run JS on the source page before scrolling/capture to close cookie overlays or open tabs (up to 256 KiB; never copied to output; failures emit `PRE_JS_FAILED`).
- **Defaults:** four viewports (`1440x900,1024x768,768x1024,375x812`), 1200 ms settle time, 120 s deadline, 80 scroll steps, locale `pt-BR`, `--color-scheme light`, `--reduced-motion no-preference`, `--pixel-threshold 0.1`. Keep capture and validation flags consistent.
- **Resource budgets:** 20 MiB per file and 100 MiB total (`--max-resource-mb`, `--max-total-mb`), reusing fresh browser responses first and falling back to HTTP fetch (15 s request deadline). Budgets bound retained response bytes and exported downloads, not Playwright's full browser memory.
- **Browser selection:** set `UIPORT_BROWSER_PATH` to choose an executable explicitly; otherwise UIport tries bundled Chromium, then installed Chrome and Edge.

## Read the result

- **Capture exit 0:** artifact produced with no known reported limitations (not a guarantee of full behavioral equivalence).
- **Capture exit 2:** artifact produced with explicit `limitations`. Read them before using it.
- **Exit 1:** command failed (`code` + `hint`), or validation failed requested checks.
- **Validation exit 0:** observed visual/network checks passed; `behavior` remains `not-tested`.
- **Diff exit 0 / 2:** `0` when both exports match in pixels and limitations; `2` when either differs.

Without `--json` stdout prints a readable summary; with `--json` it prints one JSON document while progress goes to stderr. `inspect` exits `2` when an export reports a limitation and `1` when missing or damaged. `serve --json` emits one readiness document and stays running until stopped. An existing nonempty `--out` or `--evidence-dir` directory is never overwritten, and `--evidence-dir` cannot overlap `--dir`, `--before`, or `--after`.

Validation disables animations for screenshots and compares pixels with a default 2% difference allowance and up to 5 px height difference; this does not certify hover, clicks, scroll animations or framework state. External requests are blocked by default in the exported page (including another localhost port); `--allow-external` opts out of that offline check. Legacy prototype exports remain usable with `validate`.

Migration compatibility and intentional command/default changes: [migration notes](docs/migration.md).

What the engineering review found, what was changed, what was measured and what was deliberately left alone: [engineering review](docs/analysis.md).

## Contribute

Bug reports, reduced test cases, documentation and improvements to resource handling are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and our [architecture](docs/architecture.md). Use original local fixtures rather than committing captured client websites. Supported development checks are `npm run check` after browser installation.

## People and license

Created and maintained by **[Lorran Hippolyte](https://github.com/LorranHippolyte)**, with development and maintenance by **LuminaSoft**. Shared with the **AI Coders Academy** community.

UIport's original code and examples are [MIT licensed](LICENSE). Use pages you own or have permission to reuse. The license does not grant rights to third-party captured content; see [NOTICE](NOTICE). [Security reporting](SECURITY.md) · [Governance](GOVERNANCE.md) · [Code of conduct](CODE_OF_CONDUCT.md).
