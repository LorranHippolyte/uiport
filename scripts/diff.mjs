import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import {
  launchChromium,
  lifecycle,
  log,
  stageOutput,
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
import {
  comparePngs,
  SCREENSHOT_PIXEL_LIMIT,
  writeViewportEvidence,
} from "./evidence.mjs";

const rootSelector = `[${ROOT_ATTR}="${ROOT_VALUE}"]`;
const legacyRootSelector = `[${LEGACY_ROOT_ATTR}="${ROOT_VALUE}"]`;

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
    const parsed = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Invalid metadata shape");
    return {
      ...parsed,
      limitations: Array.isArray(parsed.limitations) ? parsed.limitations : [],
    };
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
  let evidenceStage;
  try {
    if (options.evidenceDir)
      evidenceStage = await stageOutput(options.evidenceDir);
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
      let shots;
      let comparison;
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        shots = [];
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
          if (!box || box.width <= 0 || box.height <= 0)
            throw new UiportError(
              "ARTIFACT_DAMAGED",
              "An exported section does not render a visible box",
            );
          if (box.width * box.height > SCREENSHOT_PIXEL_LIMIT)
            throw new UiportError(
              "COMPARISON_TOO_LARGE",
              "The section exceeds the 20 megapixel comparison limit",
            );
          shots.push(
            await root.screenshot({ animations: "disabled", caret: "hide" }),
          );
        }
        comparison = comparePngs(shots[0], shots[1], {
          pixelThreshold: options.pixelThreshold,
          createDiff: Boolean(evidenceStage),
        });
      } finally {
        await context.close();
      }
      const ratio = comparison.differenceRatio;
      const heightDifference = Math.abs(
        comparison.leftHeight - comparison.rightHeight,
      );
      const identical = comparison.sameSize && ratio === 0;
      const evidence = evidenceStage
        ? await writeViewportEvidence(
            browser,
            evidenceStage.directory,
            options.evidenceDir,
            {
              viewportName: viewport.name,
              leftLabel: "Before",
              rightLabel: "After",
              leftBuffer: shots[0],
              rightBuffer: shots[1],
              diffBuffer: comparison.diffBuffer,
              differenceRatio: ratio,
              dimensionsText: comparison.sameSize
                ? `${comparison.leftWidth}x${comparison.leftHeight}`
                : `before ${comparison.leftWidth}x${comparison.leftHeight} vs after ${comparison.rightWidth}x${comparison.rightHeight}`,
              statusLabel: identical ? "IDENTICAL" : "DIFF",
            },
          )
        : undefined;
      results.push({
        viewport: viewport.name,
        identical,
        differentPixels: comparison.differentPixels,
        differenceRatio: ratio,
        dimensionsMatch: comparison.sameSize,
        heightDifference,
        pixelThreshold: options.pixelThreshold,
        ...(evidence ? { evidence } : {}),
      });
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
    life.check();
    if (evidenceStage) await evidenceStage.commit();
    return {
      command: "diff",
      // Any difference leaves the result partial: a lost limitation is as
      // relevant as a new one.
      status: changed || limitationsDiffer ? "partial" : "complete",
      before,
      after,
      browser: { selected, version: browser.version() },
      identical: !changed,
      ...(options.evidenceDir
        ? { evidenceDirectory: options.evidenceDir }
        : {}),
      results,
      limitations: { added, removed },
      behavior: BEHAVIOR,
    };
  } catch (error) {
    throw life.failure() || error;
  } finally {
    await life.close();
    await evidenceStage?.cleanup();
  }
}
