import fs from "node:fs/promises";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { UiportError } from "./errors.mjs";
import { escapeHtml } from "./lib.mjs";

export const SCREENSHOT_PIXEL_LIMIT = 20_000_000;

/**
 * Copy a decoded PNG into a buffer of the comparison size, padding the rows
 * that the source does not cover with transparent pixels.
 */
function copyPadded(source, destination, width) {
  const bytesPerPixel = 4;
  const rowBytes = source.width * bytesPerPixel;
  for (let y = 0; y < source.height; y += 1) {
    const sourceStart = y * rowBytes;
    const destinationStart = y * width * bytesPerPixel;
    source.data.copy(
      destination,
      destinationStart,
      sourceStart,
      sourceStart + rowBytes,
    );
  }
  return destination;
}

/**
 * Compares two PNG buffers and optionally materializes a red pixel-diff PNG.
 */
export function comparePngs(
  leftBuffer,
  rightBuffer,
  { pixelThreshold = 0.1, createDiff = false } = {},
) {
  const left = PNG.sync.read(leftBuffer);
  const right = PNG.sync.read(rightBuffer);
  const width = Math.max(left.width, right.width);
  const height = Math.max(left.height, right.height);
  if (width * height > SCREENSHOT_PIXEL_LIMIT)
    throw new UiportError(
      "COMPARISON_TOO_LARGE",
      "The comparison exceeds the 20 megapixel limit",
    );
  // When both sides have the same size their decoded pixels are already
  // the comparison buffer: no padding copy is needed.
  const sameSize = left.width === right.width && left.height === right.height;
  const leftData = sameSize
    ? left.data
    : copyPadded(left, new Uint8Array(width * height * 4), width);
  const rightData = sameSize
    ? right.data
    : copyPadded(right, new Uint8Array(width * height * 4), width);
  const diffPng = createDiff ? new PNG({ width, height }) : null;
  const differentPixels = pixelmatch(
    leftData,
    rightData,
    diffPng?.data ?? null,
    width,
    height,
    {
      threshold: pixelThreshold,
      includeAA: false,
    },
  );
  return {
    width,
    height,
    leftWidth: left.width,
    leftHeight: left.height,
    rightWidth: right.width,
    rightHeight: right.height,
    sameSize,
    differentPixels,
    differenceRatio: differentPixels / (width * height),
    diffBuffer: diffPng ? PNG.sync.write(diffPng) : null,
  };
}

/**
 * Writes per-viewport PNG artifacts and renders a 3-column comparison sheet
 * using the open Chromium instance so no external image tool is required.
 */
export async function writeViewportEvidence(
  browser,
  stageDir,
  finalDir,
  {
    viewportName,
    leftLabel,
    rightLabel,
    leftBuffer,
    rightBuffer,
    diffBuffer,
    differenceRatio,
    dimensionsText,
    statusLabel,
  },
) {
  const leftKey = leftLabel.toLowerCase();
  const rightKey = rightLabel.toLowerCase();
  const leftFile = `${viewportName}-${leftKey}.png`;
  const rightFile = `${viewportName}-${rightKey}.png`;
  const diffFile = `${viewportName}-diff.png`;
  const compareFile = `${viewportName}-compare.png`;
  await Promise.all([
    fs.writeFile(path.join(stageDir, leftFile), leftBuffer),
    fs.writeFile(path.join(stageDir, rightFile), rightBuffer),
    fs.writeFile(path.join(stageDir, diffFile), diffBuffer),
  ]);
  const toDataUri = (buffer) =>
    `data:image/png;base64,${Buffer.from(buffer).toString("base64")}`;
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 16px;
    background: #0f1115;
    color: #e7eeff;
    font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  .header {
    margin: 0 0 12px;
    font-weight: 600;
    color: #e7eeff;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
    align-items: start;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    color: #9fb0cf;
    font-weight: 600;
  }
  .panel img {
    width: 100%;
    height: auto;
    display: block;
    border: 1px solid #2b303a;
    background: #181c23;
  }
</style>
</head>
<body>
  <p class="header">UIport · ${escapeHtml(viewportName)} · ${(differenceRatio * 100).toFixed(2)}% diff · ${escapeHtml(dimensionsText)} · ${escapeHtml(statusLabel)}</p>
  <div class="grid">
    <div class="panel">
      <div class="label">${escapeHtml(leftLabel)}</div>
      <img src="${toDataUri(leftBuffer)}" alt="${escapeHtml(leftLabel)}">
    </div>
    <div class="panel">
      <div class="label">${escapeHtml(rightLabel)}</div>
      <img src="${toDataUri(rightBuffer)}" alt="${escapeHtml(rightLabel)}">
    </div>
    <div class="panel">
      <div class="label">Diff</div>
      <img src="${toDataUri(diffBuffer)}" alt="Diff">
    </div>
  </div>
</body>
</html>`;
  const context = await browser.newContext({
    viewport: { width: 1520, height: 900 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", (route) =>
      route.request().url().startsWith("data:")
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() =>
      Promise.all(
        [...document.images].map((img) => img.decode?.().catch(() => {})),
      ),
    );
    const sheet = await page.screenshot({ fullPage: true });
    await fs.writeFile(path.join(stageDir, compareFile), sheet);
  } finally {
    await context.close();
  }
  return {
    [leftKey]: path.join(finalDir, leftFile),
    [rightKey]: path.join(finalDir, rightFile),
    diff: path.join(finalDir, diffFile),
    compare: path.join(finalDir, compareFile),
  };
}
