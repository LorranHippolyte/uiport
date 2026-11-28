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

async function readMetadata(directory) {
  try {
    const html = await fs.readFile(path.join(directory, "index.html"), "utf8");
    const match = html.match(
      new RegExp(
        `<script type="application/json" id="${METADATA_ID}">([\\s\\S]*?)</script>`,
      ),
    );
    if (!match) return null;
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

const rootSelector = `[${ROOT_ATTR}="${ROOT_VALUE}"]`;
const legacyRootSelector = `[${LEGACY_ROOT_ATTR}="${ROOT_VALUE}"]`;

/** Compares two exported sections: the pixels they render and what they report. */
export async function diff(options) {
  const before = path.resolve(options.before);
  const after = path.resolve(options.after);
  for (const directory of [before, after])
    await fs.access(path.join(directory, "index.html"));
  const life = lifecycle(options.timeoutMs);
  try {
    const beforeServer = await startStaticServer(before);
    const afterServer = await startStaticServer(after);
    life.add(beforeServer.close);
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
            throw new Error(
              "An exported section is missing its extraction root",
            );
          shots.push(await root.screenshot({ animations: "disabled" }));
        }
        const left = PNG.sync.read(shots[0]);
        const right = PNG.sync.read(shots[1]);
        const width = Math.max(left.width, right.width);
        const height = Math.max(left.height, right.height);
        if (width * height > 20_000_000)
          throw new Error("Comparison exceeds screenshot limit");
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
          dimensionsMatch:
            left.width === right.width && left.height === right.height,
        });
      } finally {
        await context.close();
      }
    }
    const beforeMetadata = await readMetadata(before);
    const afterMetadata = await readMetadata(after);
    const codes = (metadata) =>
      (metadata?.limitations || []).map((entry) => entry.code).sort();
    const added = codes(afterMetadata).filter(
      (code) => !codes(beforeMetadata).includes(code),
    );
    const removed = codes(beforeMetadata).filter(
      (code) => !codes(afterMetadata).includes(code),
    );
    const changed = results.some((entry) => !entry.identical);
    return {
      command: "diff",
      status: changed || added.length ? "partial" : "complete",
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
