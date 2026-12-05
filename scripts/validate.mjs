import fs from "node:fs/promises";
import path from "node:path";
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
  comparePngs,
  SCREENSHOT_PIXEL_LIMIT,
  writeViewportEvidence,
} from "./evidence.mjs";
import {
  launchChromium,
  lifecycle,
  log,
  redactedUrl,
  scrollForLazyContent,
  stageOutput,
  startStaticServer,
  navigationError,
  runPreJs,
  waitForPageStable,
} from "./lib.mjs";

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
  let evidenceStage;
  try {
    if (options.evidenceDir)
      evidenceStage = await stageOutput(options.evidenceDir);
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
      let viewportData;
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
        const sourceCount = await root.count();
        if (sourceCount !== 1)
          throw new UiportError(
            sourceCount === 0 ? "SELECTOR_NOT_FOUND" : "SELECTOR_AMBIGUOUS",
            `The source selector matched ${sourceCount === 0 ? "no element" : "more than one element"}`,
          );
        const box = await root.boundingBox();
        if (!box || box.width <= 0 || box.height <= 0)
          throw new Error(
            "The source selector does not render a visible box; choose a selector that matches a visible element",
          );
        if (box.width * box.height > SCREENSHOT_PIXEL_LIMIT)
          throw new UiportError(
            "COMPARISON_TOO_LARGE",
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
          throw new UiportError(
            "ARTIFACT_DAMAGED",
            "UIport extraction root is missing or ambiguous",
          );
        // An export of this version carries its metadata. Without it the
        // artifact was changed after the capture, and the result would report
        // no limitation at all.
        if (isCurrent && !(await local.locator(`#${METADATA_ID}`).count()))
          throw new UiportError(
            "ARTIFACT_DAMAGED",
            "The exported section has no UIport metadata; capture it again",
          );
        const localBox = await localRoot.boundingBox();
        if (!localBox || localBox.width <= 0 || localBox.height <= 0)
          throw new Error(
            "The exported section does not render a visible box; the capture may have exported a hidden or empty root",
          );
        if (localBox.width * localBox.height > SCREENSHOT_PIXEL_LIMIT)
          throw new UiportError(
            "COMPARISON_TOO_LARGE",
            "Exported section exceeds screenshot limit",
          );
        const localBuffer = await localRoot.screenshot({
          animations: "disabled",
          caret: "hide",
        });
        const comparison = comparePngs(sourceBuffer, localBuffer, {
          pixelThreshold: options.pixelThreshold,
          createDiff: Boolean(evidenceStage),
        });
        const dimensionsMatch =
          comparison.leftWidth === comparison.rightWidth &&
          Math.abs(comparison.leftHeight - comparison.rightHeight) <= 5;
        const visualPass =
          dimensionsMatch &&
          comparison.differenceRatio <= options.maximumDifferenceRatio;
        const networkPass =
          failedRequests.length === 0 &&
          (options.allowExternal || externalRequests.length === 0);
        let captureLimitations = [];
        if (await local.locator(`#${METADATA_ID}`).count()) {
          try {
            captureLimitations = await local
              .locator(`#${METADATA_ID}`)
              .evaluate((el) => {
                const parsed = JSON.parse(el.textContent);
                if (
                  !parsed ||
                  typeof parsed !== "object" ||
                  Array.isArray(parsed)
                )
                  throw new Error("Invalid metadata shape");
                return Array.isArray(parsed.limitations)
                  ? parsed.limitations
                  : [];
              });
          } catch {
            throw new UiportError(
              "ARTIFACT_DAMAGED",
              "The metadata of the exported section is not valid JSON",
            );
          }
        }
        const viewportPass =
          visualPass && networkPass && !errors.length && !scrollLimited;
        viewportData = {
          sourceBuffer,
          localBuffer,
          comparison,
          dimensionsMatch,
          visualPass,
          networkPass,
          captureLimitations,
          externalRequests,
          failedRequests,
          errors,
          scrollLimited,
          viewportPass,
        };
      } finally {
        await sourceContext.close();
        await localContext.close();
      }
      const evidence = evidenceStage
        ? await writeViewportEvidence(
            browser,
            evidenceStage.directory,
            options.evidenceDir,
            {
              viewportName: viewport.name,
              leftLabel: "Source",
              rightLabel: "Output",
              leftBuffer: viewportData.sourceBuffer,
              rightBuffer: viewportData.localBuffer,
              diffBuffer: viewportData.comparison.diffBuffer,
              differenceRatio: viewportData.comparison.differenceRatio,
              dimensionsText: viewportData.comparison.sameSize
                ? `${viewportData.comparison.leftWidth}x${viewportData.comparison.leftHeight}`
                : `source ${viewportData.comparison.leftWidth}x${viewportData.comparison.leftHeight} vs output ${viewportData.comparison.rightWidth}x${viewportData.comparison.rightHeight}`,
              statusLabel: viewportData.viewportPass ? "PASS" : "FAIL",
            },
          )
        : undefined;
      results.push({
        viewport: viewport.name,
        pass: viewportData.viewportPass,
        visual: {
          pass: viewportData.visualPass,
          dimensionsMatch: viewportData.dimensionsMatch,
          differentPixels: viewportData.comparison.differentPixels,
          differenceRatio: viewportData.comparison.differenceRatio,
          maximumDifferenceRatio: options.maximumDifferenceRatio,
          pixelThreshold: options.pixelThreshold,
          animations: "disabled",
        },
        network: {
          pass: viewportData.networkPass,
          externalRequests: viewportData.externalRequests,
          failedRequests: viewportData.failedRequests,
          externalBlocked: !options.allowExternal,
        },
        behavior: BEHAVIOR,
        captureLimitations: viewportData.captureLimitations,
        errors: viewportData.errors,
        scrollLimited: viewportData.scrollLimited,
        ...(evidence ? { evidence } : {}),
      });
    }
    life.check();
    if (evidenceStage) await evidenceStage.commit();
    return {
      command: "validate",
      status: results.every((r) => r.pass) ? "complete" : "failed",
      browser: { selected, version: browser.version() },
      behavior: BEHAVIOR,
      ...(options.evidenceDir
        ? { evidenceDirectory: options.evidenceDir }
        : {}),
      results,
    };
  } catch (error) {
    // A cancellation is reported with its own code, even when the browser
    // rejected the pending operation first.
    throw life.failure() || error;
  } finally {
    await life.close();
    await evidenceStage?.cleanup();
  }
}
