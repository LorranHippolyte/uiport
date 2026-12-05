import { chromium } from "playwright-core";
import { measureRoot, probePage } from "./dom.mjs";
import { UiportError } from "./errors.mjs";
import {
  launchChromium,
  lifecycle,
  log,
  navigationError,
  redactedUrl,
  runPreJs,
  scrollForLazyContent,
  waitForPageStable,
} from "./lib.mjs";

/**
 * Inspects a live page without writing files: discovers section candidates,
 * fonts, visual libraries, canvases and active/declared animations.
 */
export async function probe(options) {
  const life = lifecycle(options.timeoutMs);
  const viewport = options.viewports[0];
  try {
    const { browser, selected, close } = await launchChromium(chromium, life);
    life.check();
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      locale: options.locale,
      colorScheme: options.colorScheme,
      reducedMotion: options.reducedMotion,
      serviceWorkers: "block",
      ...(options.storageState ? { storageState: options.storageState } : {}),
    });
    const page = await context.newPage();
    page.setDefaultTimeout(Math.min(10000, options.timeoutMs));
    log(`Probing ${viewport.name}…`);
    await page
      .goto(options.sourceUrl, {
        waitUntil: "domcontentloaded",
        timeout: Math.min(60000, options.timeoutMs),
      })
      .catch((error) => {
        throw life.failure() || navigationError(error, options.sourceUrl);
      });
    await waitForPageStable(page, options.settleMs);
    await runPreJs(page, options.preJs, options.settleMs, life);
    const scrollLimited = await scrollForLazyContent(
      page,
      options.maxScrollSteps,
    );
    await waitForPageStable(page, options.settleMs);

    let selectedInfo;
    if (options.selector) {
      const check = await page.evaluate((sel) => {
        try {
          let qsa = null;
          for (
            let p = Object.getPrototypeOf(document);
            p;
            p = Object.getPrototypeOf(p)
          ) {
            const desc = Object.getOwnPropertyDescriptor(p, "querySelectorAll");
            if (typeof desc?.value === "function") {
              qsa = desc.value;
              break;
            }
          }
          return { ok: true, count: qsa.call(document, sel).length };
        } catch (error) {
          return {
            ok: false,
            message: String(error?.message || "Invalid CSS selector"),
          };
        }
      }, options.selector);
      if (!check.ok)
        throw new UiportError(
          "USAGE_INVALID",
          `Invalid CSS selector: ${options.selector}`,
        );
      if (check.count !== 1)
        throw new UiportError(
          check.count === 0 ? "SELECTOR_NOT_FOUND" : "SELECTOR_AMBIGUOUS",
          `Selector must resolve to exactly one element; found ${check.count}`,
        );
      const handle = await page.evaluateHandle((sel) => {
        for (
          let p = Object.getPrototypeOf(document);
          p;
          p = Object.getPrototypeOf(p)
        ) {
          const desc = Object.getOwnPropertyDescriptor(p, "querySelector");
          if (typeof desc?.value === "function")
            return desc.value.call(document, sel);
        }
        return null;
      }, options.selector);
      let rendered;
      try {
        const element = handle.asElement();
        if (!element)
          throw new UiportError(
            "SELECTOR_NOT_FOUND",
            `Selector must resolve to an element: ${options.selector}`,
          );
        rendered = await element.evaluate(measureRoot);
      } finally {
        await handle.dispose().catch(() => {});
      }
      selectedInfo = {
        selector: options.selector,
        visible: rendered.visible,
        hidden: rendered.hidden,
        width: Math.round(rendered.width),
        height: Math.round(rendered.height),
      };
    }

    const probed = await page.evaluate(probePage, {
      selector: options.selector || null,
    });
    const version = browser.version();
    await close();
    life.check();
    return {
      command: "probe",
      status: "complete",
      source: redactedUrl(options.sourceUrl),
      viewport: viewport.name,
      browser: { selected, version },
      ...(selectedInfo ? { selected: selectedInfo } : {}),
      ...probed,
      scrollLimited,
    };
  } catch (error) {
    throw life.failure() || error;
  } finally {
    await life.close();
  }
}
