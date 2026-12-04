import fs from "node:fs/promises";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { chromium } from "playwright-core";
import {
  launchChromium,
  lifecycle,
  log,
  startStaticServer,
  waitForPageStable,
} from "./lib.mjs";
import {
  BEHAVIOR,
  LEGACY_ROOT_ATTR,
  METADATA_ID,
  ROOT_ATTR,
  ROOT_VALUE,
} from "./contract.mjs";
import { UiportError } from "./errors.mjs";

const rootSelector = `[${ROOT_ATTR}="${ROOT_VALUE}"]`;
const legacyRootSelector = `[${LEGACY_ROOT_ATTR}="${ROOT_VALUE}"]`;
const SCREENSHOT_PIXEL_LIMIT = 20_000_000;

/** Reads the metadata of an exported section, refusing a damaged artifact. */
async function readMetadata(directory) {
  const file = path.join(directory, "index.html");
  let html;
  try {
    html = await fs.readFile(file, "utf8");
  } catch (error) {
    throw new UiportError(
      "ARTIFACT_MISSING",
      `The directory has no exported section: ${file}`,
      { cause: error },
    );
  }
  const match = html.match(
    new RegExp(
      `<script type="application/json" id="${METADATA_ID}">([\\s\\S]*?)</script>`,
    ),
  );
  if (!match)
    throw new UiportError(
      "ARTIFACT_DAMAGED",
      `The exported section has no UIport metadata: ${file}`,
    );
  try {
    return JSON.parse(match[1]);
  } catch {
    throw new UiportError(
      "ARTIFACT_DAMAGED",
      `The metadata of the exported section is not valid JSON: ${file}`,
    );
  }
}

/** The multiset difference of two limitation lists, by code and message. */
function difference(left, right) {
  const counts = new Map();
  for (const entry of right) {
    const key = `${entry.code}|${entry.message}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const missing = [];
  for (const entry of left) {
    const key = `${entry.code}|${entry.message}`;
    const remaining = counts.get(key) || 0;
    if (remaining > 0) counts.set(key, remaining - 1);
    else missing.push(entry);
  }
  return missing;
}

/** Compares two exported sections: the pixels they render and what they report. */
export async function diff(options) {
  const before = path.resolve(options.before);
  const after = path.resolve(options.after);
  // The metadata is read first: a damaged artifact is reported before a browser
  // is started, and it is never read as an artifact without limitations.
  const beforeMetadata = await readMetadata(before);
  const afterMetadata = await readMetadata(after);
  const life = lifecycle(options.timeoutMs);
  try {
    const beforeServer = await startStaticServer(before);
    life.add(beforeServer.close);
    const afterServer = await startStaticServer(after);
    life.add(afterServer.close);
    const { browser, selected } = await launchChromium(chromium, life);
    const results = [];
    for (const viewport of options.viewports) {
      life.check();
      log(`Comparing ${viewport.name}…`);
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 1,
        locale: options.locale,
        colorScheme: options.colorScheme,
        reducedMotion: options.reducedMotion,
        serviceWorkers: "block",
      });
      try {
        const page = await context.newPage();
        const shots = [];
        for (const server of [beforeServer, afterServer]) {
          await page.goto(`${server.url}/index.html`, {
            waitUntil: "domcontentloaded",
          });
          await waitForPageStable(page, options.settleMs);
          const root = page.locator(
            (await page.locator(rootSelector).count())
              ? rootSelector
              : legacyRootSelector,
          );
          if ((await root.count()) !== 1)
            throw new UiportError(
              "ARTIFACT_DAMAGED",
              "An exported section is missing its extraction root",
            );
          // The size is checked before the screenshot, so an oversized section
          // is refused instead of being rendered and decoded first.
          const box = await root.boundingBox();
          if (box && box.width * box.height > SCREENSHOT_PIXEL_LIMIT)
            throw new UiportError(
              "COMPARISON_TOO_LARGE",
              "The section exceeds the 20 megapixel comparison limit",
            );
          shots.push(
            await root.screenshot({ animations: "disabled", caret: "hide" }),
          );
        }
        const left = PNG.sync.read(shots[0]);
        const right = PNG.sync.read(shots[1]);
        const width = Math.max(left.width, right.width);
        const height = Math.max(left.height, right.height);
        if (width * height > SCREENSHOT_PIXEL_LIMIT)
          throw new UiportError(
            "COMPARISON_TOO_LARGE",
            "The comparison exceeds the 20 megapixel limit",
          );
        const sameSize =
          left.width === right.width && left.height === right.height;
        const buffer = (source) => {
          if (sameSize) return source.data;
          const target = new Uint8Array(width * height * 4);
          const rowBytes = source.width * 4;
          for (let y = 0; y < source.height; y += 1)
            source.data.copy(
              target,
              y * width * 4,
              y * rowBytes,
              y * rowBytes + rowBytes,
            );
          return target;
        };
        const differentPixels = pixelmatch(
          buffer(left),
          buffer(right),
          null,
          width,
          height,
          { threshold: 0.1, includeAA: false },
        );
        const ratio = differentPixels / (width * height);
        results.push({
          viewport: viewport.name,
          identical: ratio === 0,
          differentPixels,
          differenceRatio: ratio,
          dimensionsMatch: sameSize,
          heightDifference: Math.abs(left.height - right.height),
        });
      } finally {
        await context.close();
      }
    }
    const added = difference(
      afterMetadata.limitations || [],
      beforeMetadata.limitations || [],
    );
    const removed = difference(
      beforeMetadata.limitations || [],
      afterMetadata.limitations || [],
    );
    const changed = results.some((entry) => !entry.identical);
    const limitationsDiffer = added.length > 0 || removed.length > 0;
    return {
      command: "diff",
      // Any difference leaves the result partial: a lost limitation is as
      // relevant as a new one.
      status: changed || limitationsDiffer ? "partial" : "complete",
      before,
      after,
      browser: { selected, version: browser.version() },
      identical: !changed,
      results,
      limitations: { added, removed },
      behavior: BEHAVIOR,
    };
  } finally {
    await life.close();
  }
}
