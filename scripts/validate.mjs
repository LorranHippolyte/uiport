import fs from "node:fs/promises";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { chromium } from "playwright-core";
import { UiportError } from "./errors.mjs";
import {
  BEHAVIOR,
  LEGACY_ROOT_ATTR,
  METADATA_ID,
  ROOT_ATTR,
  ROOT_VALUE,
} from "./contract.mjs";
import {
  launchChromium,
  lifecycle,
  log,
  redactedUrl,
  scrollForLazyContent,
  startStaticServer,
  navigationError,
  runPreJs,
  waitForPageStable,
} from "./lib.mjs";
// Copy a decoded PNG into a buffer of the comparison size, padding the rows
// that the source does not cover with transparent pixels. The copy happens one
// row at a time: a per-pixel copy costs one Buffer.copy call per pixel.
function copy(source, destination, width) {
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

export async function validate(options) {
  const index = path.join(options.directory, "index.html");
  try {
    await fs.access(index);
  } catch (error) {
    throw new UiportError(
      "ARTIFACT_MISSING",
      `The directory has no exported section: ${index}`,
      { cause: error },
    );
  }
  const life = lifecycle(options.timeoutMs);
  const results = [];
  try {
    const server = await startStaticServer(options.directory);
    life.add(server.close);
    life.check();
    const { browser, selected } = await launchChromium(chromium, life);
    life.check();
    for (const viewport of options.viewports) {
      life.check();
      log(`Validating ${viewport.name}…`);
      const settings = {
        viewport,
        deviceScaleFactor: 1,
        locale: options.locale,
        colorScheme: options.colorScheme,
        reducedMotion: options.reducedMotion,
        serviceWorkers: "block",
      };
      // Separate contexts ensure the exported page cannot inherit source cookies/storage.
      // The session is used on the source only: the exported page must open
      // without it, exactly as a reader would receive it.
      const sourceContext = await browser.newContext({
        ...settings,
        ...(options.storageState ? { storageState: options.storageState } : {}),
      });
      const localContext = await browser.newContext(settings);
      try {
        const source = await sourceContext.newPage();
        source.setDefaultTimeout(10000);
        await source
          .goto(options.sourceUrl, {
            waitUntil: "domcontentloaded",
            timeout: Math.min(options.timeoutMs, 60000),
          })
          .catch((error) => {
            throw life.failure() || navigationError(error, options.sourceUrl);
          });
        await waitForPageStable(source, options.settleMs);
        await runPreJs(source, options.preJs, options.settleMs, life);
        const scrollLimited = await scrollForLazyContent(
          source,
          options.maxScrollSteps,
        );
        await waitForPageStable(source, options.settleMs);
        const root = source.locator(options.selector);
        if ((await root.count()) !== 1)
          throw new UiportError(
            "SELECTOR_AMBIGUOUS",
            "The source selector matched no element or more than one",
          );
        const box = await root.boundingBox();
        if (!box || box.width <= 0 || box.height <= 0)
          throw new Error(
            "The source selector does not render a visible box; choose a selector that matches a visible element",
          );
        if (box.width * box.height > 20_000_000)
          throw new Error(
            "Source section exceeds the 20 megapixel screenshot limit",
          );
        const sourceBuffer = await root.screenshot({
          animations: "disabled",
          caret: "hide",
        });
        const externalRequests = [],
          failedRequests = [],
          errors = [];
        await localContext.route("**/*", async (route) => {
          const url = new URL(route.request().url());
          if (
            ["http:", "https:"].includes(url.protocol) &&
            url.origin !== server.url
          ) {
            if (externalRequests.length < 100)
              externalRequests.push(redactedUrl(url.href));
            if (!options.allowExternal) {
              await route.abort();
              return;
            }
          }
          await route.continue();
        });
        const local = await localContext.newPage();
        local.setDefaultTimeout(10000);
        local.on("pageerror", () => {
          if (errors.length < 100)
            errors.push("Exported page raised a JavaScript error");
        });
        local.on("console", (message) => {
          if (message.type() === "error" && errors.length < 100)
            errors.push("Exported page logged an error");
        });
        local.on("requestfailed", (request) => {
          if (failedRequests.length < 100)
            failedRequests.push(redactedUrl(request.url()));
        });
        local.on("response", (response) => {
          if (response.status() >= 400 && failedRequests.length < 100)
            failedRequests.push(redactedUrl(response.url()));
        });
        await local.goto(`${server.url}/index.html`, {
          waitUntil: "domcontentloaded",
        });
        await waitForPageStable(local, options.settleMs);
        // Legacy root markers remain supported for existing user exports.
        const isCurrent =
          (await local.locator(`[${ROOT_ATTR}="${ROOT_VALUE}"]`).count()) > 0;
        const rootSelector = isCurrent
          ? `[${ROOT_ATTR}="${ROOT_VALUE}"]`
          : `[${LEGACY_ROOT_ATTR}="${ROOT_VALUE}"]`;
        const localRoot = local.locator(rootSelector);
        if ((await localRoot.count()) !== 1)
          throw new Error("UIport extraction root is missing or ambiguous");
        // An export of this version carries its metadata. Without it the
        // artifact was changed after the capture, and the result would report
        // no limitation at all.
        if (isCurrent && !(await local.locator(`#${METADATA_ID}`).count()))
          throw new Error(
            "The exported section has no UIport metadata; capture it again",
          );
        const localBox = await localRoot.boundingBox();
        if (!localBox || localBox.width <= 0 || localBox.height <= 0)
          throw new Error(
            "The exported section does not render a visible box; the capture may have exported a hidden or empty root",
          );
        if (localBox.width * localBox.height > 20_000_000)
          throw new Error("Exported section exceeds screenshot limit");
        const localBuffer = await localRoot.screenshot({
          animations: "disabled",
          caret: "hide",
        });
        const sourcePng = PNG.sync.read(sourceBuffer),
          localPng = PNG.sync.read(localBuffer);
        const width = Math.max(sourcePng.width, localPng.width),
          height = Math.max(sourcePng.height, localPng.height);
        if (width * height > 20_000_000)
          throw new Error("Comparison exceeds screenshot limit");
        // When both sides have the same size their decoded pixels are already
        // the comparison buffer: no padding copy is needed.
        const sameSize =
          sourcePng.width === localPng.width &&
          sourcePng.height === localPng.height;
        let left, right;
        if (sameSize) {
          left = sourcePng.data;
          right = localPng.data;
        } else {
          left = copy(sourcePng, new Uint8Array(width * height * 4), width);
          right = copy(localPng, new Uint8Array(width * height * 4), width);
        }
        const differentPixels = pixelmatch(left, right, null, width, height, {
          threshold: 0.1,
          includeAA: false,
        });
        const differenceRatio = differentPixels / (width * height);
        const dimensionsMatch =
          sourcePng.width === localPng.width &&
          Math.abs(sourcePng.height - localPng.height) <= 5;
        const visualPass =
          dimensionsMatch && differenceRatio <= options.maximumDifferenceRatio;
        const networkPass =
          failedRequests.length === 0 &&
          (options.allowExternal || externalRequests.length === 0);
        const captureLimitations = (await local
          .locator(`#${METADATA_ID}`)
          .count())
          ? await local
              .locator(`#${METADATA_ID}`)
              .evaluate((el) => JSON.parse(el.textContent).limitations)
          : [];
        results.push({
          viewport: viewport.name,
          pass: visualPass && networkPass && !errors.length && !scrollLimited,
          visual: {
            pass: visualPass,
            dimensionsMatch,
            differentPixels,
            differenceRatio,
            maximumDifferenceRatio: options.maximumDifferenceRatio,
            animations: "disabled",
          },
          network: {
            pass: networkPass,
            externalRequests,
            failedRequests,
            externalBlocked: !options.allowExternal,
          },
          behavior: BEHAVIOR,
          captureLimitations,
          errors,
          scrollLimited,
        });
      } finally {
        await sourceContext.close();
        await localContext.close();
      }
    }
    life.check();
    return {
      command: "validate",
      status: results.every((r) => r.pass) ? "complete" : "failed",
      browser: { selected, version: browser.version() },
      behavior: BEHAVIOR,
      results,
    };
  } catch (error) {
    // A cancellation is reported with its own code, even when the browser
    // rejected the pending operation first.
    throw life.failure() || error;
  } finally {
    await life.close();
  }
}
