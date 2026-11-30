# UIport engineering review

This document records a review of the 0.1.x line: what was examined, what was found, what was changed, what was deliberately left alone, and what stays outside the scope. It is written for the maintainer and for anyone reading the repository later and wondering why a particular behaviour exists.

The review ran over five waves, each one a pull request with its own review, and every published release carries the result. The numbers below were measured, not estimated.

## How the review was done

The starting point was the whole project: the capture pipeline, the resource handling, the visual comparison, the CLI contract, the tests, the documentation and the release procedure. Each wave ended with the full check — formatting, lint, the type check of the option and resource boundaries, the syntax check, the test suite and the packed-package consumer test — and with a comparison of the exported artifact against the previous one, which had to stay byte-identical unless the wave was about changing it.

Three independent reviewers examined the merged work afterwards, without the context of the person who wrote it. Their findings are in `.context/docs/reviews/`, and what they changed is in the 0.1.4 changelog.

## What was found and changed

### Wave 1 — what the tool said and what it did

- A capture or a validation wrote exactly one JSON document to stdout, but anything a dependency printed meanwhile broke it. The output is now protected, and the progress stays on the diagnostics channel.
- A root that renders nothing was waited on for ten seconds before the screenshot could not succeed. It is now reported as a partial result with a code and a hint.
- A `srcset` that could not be parsed was dropped silently, which changed the image the browser picked. The original value is preserved and reported as `SRCSET_INVALID`.

### Wave 2 — speed and memory

- Resources were downloaded one at a time. They now share a pool of eight transfers, and the total budget is charged against all of them, so a section with many assets cannot pass the limit together.
- The pixel comparison copied the image line by line. It compares directly when the sizes match.
- The DOM extraction called `getComputedStyle` four times per element and kept data nothing read. Both were removed.
- The network idle window and the decoding of fonts and images now overlap instead of running one after the other.

Measured on the same machine, before and after:

| Operation | Before | After |
|---|---|---|
| Capture, 40 assets, 100 ms round trip | 8.1 s | 4.5 s |
| Validation of a 20 megapixel section | 7.9 s, 618 MB | 7.0 s, 529 MB |
| Extraction of a section with 1602 elements | 310 ms | 250 ms |

### Wave 3 — fidelity of the export

- A contextual custom property was bound to an element by position, so an observation from another viewport could point it at a different element. The identifiers are assigned to the element itself now.
- A style element created by a script could be cut in half by a closing tag inside its text. It survives, and the sequence is escaped in the exported CSS whatever its case.
- A font in the OpenType format was served with an opaque type the browser refuses to load. It is served as `font/otf`.
- The captured directory was published by copying, so a reader could observe it half written. It is published with a single rename.
- The markers that connect a capture to the validation of its result lived in two places. They live in one module now.

### Wave 4 — the contract of the command

- Every failure carried the same code, so a script could not tell a missing browser from an occupied directory. Each failure now carries a stable code and a hint that says what to do.
- The result was always a JSON document, even without the flag that asks for it, and the documentation said otherwise. Without `--json` the result is a readable summary; with it, it stays one JSON document.
- `uiport inspect` reads the limitations of an exported section without opening a browser, and `uiport capture --dry-run` checks the selector and writes nothing.
- The agent skill tells what to do with each failure code and each limitation, and a test keeps its tables in step with the runtime.

### Wave 5 — the product

- `uiport diff` compares two exported sections: the pixels they render and the limitations they report. It answers the question a manual edit raises.
- `uiport examples` serves the examples that ship with the package, so the tool can be tried without choosing a page first.
- Dependabot watches the dependencies and the actions, `CODEOWNERS` names the maintainer, and the publication workflow creates the GitHub release from the section of the changelog that belongs to the tag.

### The session of the user

The tool imports no session of its own and handles no password. It accepts the standard mechanism of the browser — a state file the user prepares and controls — reads it, uses it on the source page only, and never copies it into the output or writes its path anywhere. The exported section opens without it, exactly as the person who receives it would open it.

### The dependencies themselves

Every update was reviewed before it was merged, not after. The two that mattered:

- **Chromium 151 → 159.** The whole suite was run against the new browser. The exported artifact is the same, except that a shorthand property may be written in another order by the browser.
- **TypeScript 5.9 → 7.** The native compiler reported twenty-one errors the previous one did not. They were real: the options of a command had no declared shape, and several lists in the resource layer had no type at all. Both are declared now, and the generated CSS is identical before and after.

The pixelmatch update replaced the colour measure. The counted pixels of a real screenshot with text differ by about one percent, and the outcome of a comparison does not change.

## What the independent reviews found

Three reviewers, working separately from the author, examined the fidelity work, the output contract and the product commands. Their verdicts were one approval and two requests for changes. What they found was not cosmetic:

- The published directory inherited the private mode of the staging folder, so an export could not be read by a web server or by another account.
- The comparison of two exports called a damaged artifact identical, because a missing metadata was read as an artifact without limitations.
- A run that was interrupted, or that ran out of time while the page was loading, reported an internal failure: the browser rejected the pending operation before the reason of the interruption was noticed.
- The check of a selector without a capture scrolled less than the capture does, measured the visibility by another rule and reported a result the capture would not give.
- The readable result of a validation attributed every failure to the pixels and hid the limitations of the exported section.
- The tables of the agent skill covered seven of the ten codes the runtime emits.

All of it is corrected and published in 0.1.4. The test suite went from fifteen tests to sixty-three.

## What was deliberately left alone

Two findings were measured before being decided against, and both are now stated in the [support matrix](support.md) instead of being fixed.

**A section that changes the class of an element across viewports.** The export is the DOM of the first viewport, and an observation that lands between the extraction and the measurement can bind a contextual property to the rule of another viewport. The obvious correction — including the attributes in the structure signature — was measured on a section that toggles a class by breakpoint: it exports faithfully today, with the validation reporting 0.0% of pixels different, and the wider signature would turn it into a partial result. A limitation that fires on correct exports teaches the user to ignore limitations. The consequence is reported by the validation when it happens.

**A secret carried in a path segment.** The redaction removes credentials, queries and fragments, and keeps the path, because the path is what identifies the resource in a diagnostic message. Masking it would degrade every error message without a threat model that says a path segment is the carrier.

## What stays outside the 0.1.x scope

The exclusions are deliberate and still hold: no export to React, Vue, Next or Tailwind; no visual selector, browser extension, graphical interface or hosted gallery; no crawling or batch capture; no generic isolation of GSAP, ScrollTrigger or Framer; no closed shadow roots, no dynamic WebGL or canvas fidelity, no Firefox or WebKit; no personal sessions or cookies; no public API and no paid artificial intelligence.

The one that deserved a second look was the personal session, and it was taken. The tool imports no session of its own and handles no password. It accepts the standard mechanism of the browser — a state file the user prepares and controls — reads it, uses it on the source page only, and never copies it into the output or writes its path anywhere. The exported section opens without it, exactly as the person who receives it would open it. What was excluded was the tool handling the credentials; what remains excluded is that.

## The state

The published line carries signed provenance tied to the tag. The suite runs on Linux, macOS and Windows. The examples, the documentation in two languages, the agent skill and the launch kit are in the repository.
