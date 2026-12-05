# Architecture

UIport is one JavaScript ESM package with a CLI. No server backend, database, user accounts, telemetry or LLM provider is involved. The preview HTTP server binds only to loopback.

```mermaid
flowchart LR
  CLI[CLI and option validation] --> Probe[Page probe without writing]
  CLI --> Browser[Playwright source browser]
  Browser --> DOM[Rendered DOM and original styles]
  DOM --> Resources[Bounded asset and CSS processing]
  Resources --> Stage[Temporary output beside destination]
  Stage --> Output[index.html and assets]
  Output --> Preview[Local preview]
  Output --> Inspect[Artifact inspection, no browser]
  Output --> Diff[Comparison of two exports]
  Preview --> Validate[Visual and network comparison]
  Validate --> Evidence[Optional diff PNG and compare sheet]
  Diff --> Evidence
```

An exported artifact is also readable on its own: `inspect` reads the metadata and the recorded limitations without starting a browser, and `diff` compares two exports by what they render and what they report.

- `bin/cli.mjs`: dispatch, help, version, structured results, explicit browser install.
- `scripts/browser-process.mjs` / `browser-host.mjs`: own browser startup in a child process, allowing deadline/cancellation cleanup before Playwright returns a browser handle. Normal shutdown asks Playwright to close through IPC and waits for cleanup. Bounded signal/process-tree termination handles unresponsive browsers; the parent removes its dedicated temporary directory even after forced cancellation.
- `scripts/options.mjs`: strict arguments, URL/number/viewport validation.
- `scripts/capture.mjs`: capture orchestration, staged filesystem output, metadata and exact-data WAAPI replay.
- `scripts/probe.mjs`: read-only page discovery of visible container candidates, unique selectors, fonts, visual libraries, canvases and animations.
- `scripts/dom.mjs`: browser-side DOM serialization and page probing; preserves source scripts/handlers by default (explicit --omit-scripts opt-out), supports section/body/html roots, handles open shadow trees, records styles and animation data.
- `scripts/evidence.mjs`: unified pixelmatch PNG comparison and staged contact-sheet rendering (`Source | Output | Diff` or `Before | After | Diff`) using the open Chromium instance.
- `scripts/resources.mjs`: streamed size/deadline limits, hash-named assets, PostCSS import processing and URL rewriting. Responses from the capture browser are preferred; independent HTTP fetch is a fallback. Referenced assets are fetched concurrently through a bounded pool that shares the total budget. The tool imports no session of its own; when the user passes `--storage-state`, that file is used on the source context only and never reaches the output.
- `scripts/browser-resources.mjs`: bounded retention of response bodies and redirect aliases from the fresh source context; Playwright body materialization is not a streaming memory limit.
- `scripts/css-context.mjs`: restores custom-property declarations whose selectors lost structural context, preserving their specificity, order and enclosing conditions instead of freezing computed viewport values.
- `scripts/validate.mjs`: isolated source/output contexts, screenshot comparison, resource and execution diagnostics. Does not infer behavioral equivalence.
- `scripts/lib.mjs`: browser discovery, lifecycle cleanup, static server confinement, serialization and staging utilities.
- `scripts/errors.mjs`: the code and the hint of every failure, so a caller can branch on it.
- `scripts/report.mjs`: the readable summary of a result, and what each limitation asks for.
- `scripts/stdout.mjs`: keeps stdout to one document while a dependency prints.
- `scripts/contract.mjs`: the markers that connect a capture to the validation of its result.
- `scripts/inspect.mjs`: reads an exported artifact without a browser.
- `scripts/diff.mjs`: compares two exports by their pixels and their limitations.
- `scripts/examples.mjs`: serves the examples that ship with the package.
- `examples/`: original MIT-licensed material for onboarding and repeatable tests.

UIport separates browser serialization and pixel comparison into testable modules. CSS is deliberately conservative in this line. Complete CSS pruning, framework code generation and generic runtime isolation are not included.

The output transaction never overwrites a nonempty directory. Work happens in a sibling temporary folder and is moved only after serialization succeeds; temporary files are cleaned after failures. Concurrent edits to an originally empty destination cause commit to fail instead of replacing the new content.

`npm run typecheck` checks JSDoc-annotated argument and resource boundaries. It is not a claim of full static typing of browser-serialized DOM code. Syntax, ESLint and browser integration tests cover the remaining JavaScript. The package needs no transpilation.
