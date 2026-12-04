// The human reading of a result. The machine reading stays the JSON document;
// this is what a person sees when they did not ask for JSON.
const LIMITATION_ACTION = {
  SOURCE_RUNTIME_UNVERIFIED:
    "the source scripts are preserved; test the interactions before delivering",
  SOURCE_RUNTIME_OMITTED:
    "the source scripts were omitted; the behavior of the section is not reproduced",
  RESOURCE_UNAVAILABLE:
    "a resource could not be downloaded; check it in the output",
  INVALID_RESOURCE_URL:
    "a resource address could not be resolved; check it in the output",
  STYLESHEET_UNAVAILABLE:
    "a stylesheet could not be read; the section may be missing styles",
  SRCSET_INVALID:
    "a srcset descriptor list could not be parsed; check which image is used",
  SCROLL_LIMIT: "the lazy loading was cut short; raise --max-scroll-steps",
  RESPONSIVE_DOM_CHANGED:
    "the structure changes across viewports; the first viewport was exported",
  SECTION_NOT_VISIBLE: "the selected root is hidden; choose a visible element",
  SECTION_EMPTY_AREA:
    "the selected root has no size; choose an element that renders",
  CANVAS_STATIC: "a canvas was exported as a still image",
  CANVAS_UNREADABLE: "a canvas could not be read",
  EMBED_OMITTED: "an embedded document was disabled",
  ANIMATION_UNSUPPORTED: "an animation could not be replayed",
  SOURCE_REQUEST_FAILED: "a request of the source failed",
  SOURCE_SCRIPT_ERROR: "the source raised a JavaScript error",
  CSS_IMPORT_CYCLE: "a circular stylesheet import was omitted",
  CSS_IMPORT_UNSUPPORTED: "a stylesheet import could not be read",
};

const bytes = (value) => {
  if (!Number.isFinite(value)) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
};

const limitations = (list = []) =>
  list.map(
    (entry) =>
      `  ! ${entry.code} — ${LIMITATION_ACTION[entry.code] || entry.message}`,
  );

/** @param {any} result */
export function report(result) {
  if (!result) return "";
  const lines = [];
  if (result.command === "capture" && result.dryRun) {
    lines.push(`UIport: ${result.selector} matches one element`);
    lines.push(
      result.visible
        ? "  the element renders; run the capture without --dry-run"
        : "  the element does not render; it would be reported as partial",
    );
  } else if (result.command === "capture") {
    const partial = result.status === "partial";
    lines.push(
      `UIport: captured ${result.outputDirectory}${partial ? " (partial)" : ""}`,
    );
    lines.push(
      `  ${result.elements} elements · ${result.assets} asset${result.assets === 1 ? "" : "s"}${result.downloadedBytes ? ` (${bytes(result.downloadedBytes)})` : ""}`,
    );
    lines.push(...limitations(result.limitations));
    if (!partial)
      lines.push("  next: uiport serve --dir <directory> to inspect it");
  } else if (result.command === "validate") {
    const failed = result.results.filter((entry) => !entry.pass);
    lines.push(
      failed.length
        ? `UIport: validation failed in ${failed.length} of ${result.results.length} viewports`
        : `UIport: validation passed in ${result.results.length} viewports`,
    );
    // The limitations of the exported section are collected from every
    // viewport, because they belong to the artifact and not to one of them.
    const collected = new Map();
    for (const entry of result.results)
      for (const item of entry.captureLimitations || [])
        collected.set(`${item.code}|${item.message}`, item);
    for (const entry of failed) {
      const visual = entry.visual || {};
      // The pixels are only the reason when the pixels are the reason.
      if (visual.pass === false)
        lines.push(
          `  ! ${entry.viewport} — ${(visual.differenceRatio * 100).toFixed(1)}% of the pixels differ (limit ${(visual.maximumDifferenceRatio * 100).toFixed(0)}%)`,
        );
      if (entry.network && entry.network.pass === false)
        lines.push(
          `  ! ${entry.viewport} — the exported page made a request it could not satisfy`,
        );
      for (const error of entry.errors || []) lines.push(`    ${error}`);
      for (const url of entry.network?.failedRequests || [])
        lines.push(`    failed request: ${url}`);
      if (entry.evidence?.compare)
        lines.push(`    sheet: ${entry.evidence.compare}`);
    }
    if (result.evidenceDirectory)
      lines.push(`  evidence: ${result.evidenceDirectory}`);
    lines.push(...limitations([...collected.values()]));
    lines.push(...limitations(result.limitations));
    lines.push("  behavior: not tested; inspect the interactions yourself");
  } else if (result.command === "diff") {
    const changed = result.results.filter((entry) => !entry.identical);
    const views = result.results.length === 1 ? "viewport" : "viewports";
    const added = result.limitations.added || [];
    const removed = result.limitations.removed || [];
    if (!changed.length && !added.length && !removed.length)
      lines.push(
        `UIport: the two exports are identical in ${result.results.length} ${views}`,
      );
    else {
      lines.push(
        `UIport: the two exports differ — ${changed.length} of ${result.results.length} ${views} with different pixels, ${added.length} limitation(s) added and ${removed.length} removed`,
      );
      for (const entry of changed) {
        lines.push(
          `  ! ${entry.viewport} — ${(entry.differenceRatio * 100).toFixed(1)}% of the pixels differ${entry.dimensionsMatch ? "" : `, and the height differs by ${entry.heightDifference} px`}`,
        );
        if (entry.evidence?.compare)
          lines.push(`    sheet: ${entry.evidence.compare}`);
      }
      for (const entry of added)
        lines.push(`  + ${entry.code} — reported only by the second export`);
      for (const entry of removed)
        lines.push(`  - ${entry.code} — reported only by the first export`);
    }
    if (result.evidenceDirectory)
      lines.push(`  evidence: ${result.evidenceDirectory}`);
  } else if (result.command === "inspect") {
    lines.push(`UIport: ${result.outputDirectory}`);
    lines.push(
      `  ${result.elements ?? "?"} elements · ${result.assets ?? 0} asset${result.assets === 1 ? "" : "s"}`,
    );
    lines.push(...limitations(result.limitations));
  }
  return lines.join("\n");
}

/** @param {{code:string,message:string,hint:string}} error */
export function reportError(error) {
  return [`UIport: ${error.message}`, `  ${error.hint}`].join("\n");
}
