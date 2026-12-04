// @ts-check
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { TextDecoder } from "node:util";
import { UiportError } from "./errors.mjs";
import { canonicalPath, isSameOrWithin } from "./lib.mjs";

const PRE_JS_MAX_BYTES = 256 * 1024;

export const common = ["json", "help", "version"];
export const browserOptions = [
  "url",
  "selector",
  "viewports",
  "wait",
  "locale",
  "color-scheme",
  "reduced-motion",
  "timeout",
];
export const allowed = {
  capture: [
    ...common,
    ...browserOptions,
    "out",
    "max-resource-mb",
    "max-total-mb",
    "omit-scripts",
    "max-scroll-steps",
    "dry-run",
    "storage-state",
    "pre-js",
    "pre-js-file",
  ],
  validate: [
    ...common,
    ...browserOptions,
    "dir",
    "max-diff-ratio",
    "pixel-threshold",
    "allow-external",
    "max-scroll-steps",
    "storage-state",
    "pre-js",
    "pre-js-file",
    "evidence-dir",
  ],
  serve: [...common, "dir", "port"],
  inspect: [...common, "dir"],
  examples: [...common, "port"],
  diff: [
    ...common,
    "before",
    "after",
    "viewports",
    "wait",
    "timeout",
    "locale",
    "color-scheme",
    "reduced-motion",
    "pixel-threshold",
    "evidence-dir",
  ],
  probe: [
    ...common,
    ...browserOptions,
    "max-scroll-steps",
    "storage-state",
    "pre-js",
    "pre-js-file",
  ],
  browser: common,
};
const booleans = new Set([
  "json",
  "help",
  "version",
  "allow-external",
  "omit-scripts",
  "dry-run",
]);

/** @param {string[]} argv @param {string[]} keys */
export function parseArgs(argv, keys) {
  /** @type {Record<string, string | boolean>} */
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--"))
      throw new UiportError("USAGE_INVALID", `Unexpected argument: ${token}`);
    const [key, ...parts] = token.slice(2).split("=");
    if (!keys.includes(key))
      throw new UiportError("USAGE_INVALID", `Unknown option: --${key}`);
    if (Object.hasOwn(result, key))
      throw new UiportError("USAGE_INVALID", `Repeated option: --${key}`);
    if (booleans.has(key)) {
      if (parts.length)
        throw new UiportError(
          "USAGE_INVALID",
          `--${key} does not accept a value`,
        );
      result[key] = true;
    } else {
      const value = parts.length ? parts.join("=") : argv[++i];
      if (!value || value.startsWith("--"))
        throw new UiportError("USAGE_INVALID", `Missing value for --${key}`);
      result[key] = value;
    }
  }
  return result;
}

/** @param {Record<string, string | boolean>} args @param {string} key */
export function required(args, key) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim())
    throw new UiportError("USAGE_INVALID", `Missing required --${key}`);
  return value.trim();
}

/**
 * Reads the session state the user prepared, when one is given. The file
 * belongs to the user and stays on their machine: it is read by the browser
 * and never copied into the output.
 * @param {string | boolean | undefined} value
 */
export async function storageState(value) {
  if (typeof value !== "string" || !value) return undefined;
  const file = path.resolve(value);
  let content;
  try {
    content = await fs.readFile(file, "utf8");
  } catch (error) {
    throw new UiportError(
      "USAGE_INVALID",
      `The session state file could not be read: ${file}`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new UiportError(
      "USAGE_INVALID",
      `The session state file is not valid JSON: ${file}`,
    );
  }
  if (typeof parsed !== "object" || parsed === null)
    throw new UiportError(
      "USAGE_INVALID",
      `The session state file is not a session state: ${file}`,
    );
  if (!Array.isArray(parsed.cookies) && !parsed.origins)
    throw new UiportError(
      "USAGE_INVALID",
      `The session state file has neither cookies nor origins: ${file}`,
    );
  return file;
}

/**
 * Reads an optional source-only setup script from inline code or a file.
 * @param {string | boolean | undefined} codeArg
 * @param {string | boolean | undefined} fileArg
 * @returns {Promise<string | undefined>}
 */
async function readPreJs(codeArg, fileArg) {
  if (typeof codeArg === "string" && typeof fileArg === "string")
    throw new UiportError(
      "USAGE_INVALID",
      "Use either --pre-js or --pre-js-file, not both",
    );
  if (typeof codeArg === "string") {
    if (!codeArg.trim())
      throw new UiportError("USAGE_INVALID", "--pre-js must not be empty");
    if (Buffer.byteLength(codeArg, "utf8") > PRE_JS_MAX_BYTES)
      throw new UiportError(
        "USAGE_INVALID",
        "--pre-js exceeds the 256 KiB limit",
      );
    return codeArg;
  }
  if (typeof fileArg === "string") {
    const file = path.resolve(fileArg);
    /** @type {import('node:fs/promises').FileHandle | undefined} */
    let handle;
    let buffer;
    let total = 0;
    try {
      handle = await fs.open(
        file,
        fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK || 0),
      );
      const stat = await handle.stat();
      if (!stat.isFile())
        throw new UiportError(
          "USAGE_INVALID",
          "The --pre-js-file could not be read",
        );
      if (stat.size > PRE_JS_MAX_BYTES)
        throw new UiportError(
          "USAGE_INVALID",
          "--pre-js-file exceeds the 256 KiB limit",
        );
      buffer = Buffer.allocUnsafe(PRE_JS_MAX_BYTES + 1);
      while (total <= PRE_JS_MAX_BYTES) {
        const { bytesRead } = await handle.read(
          buffer,
          total,
          PRE_JS_MAX_BYTES + 1 - total,
          null,
        );
        if (bytesRead === 0) break;
        total += bytesRead;
      }
    } catch (error) {
      if (error instanceof UiportError) throw error;
      throw new UiportError(
        "USAGE_INVALID",
        "The --pre-js-file could not be read",
        { cause: error },
      );
    } finally {
      await handle?.close().catch(() => {});
    }
    if (total > PRE_JS_MAX_BYTES)
      throw new UiportError(
        "USAGE_INVALID",
        "--pre-js-file exceeds the 256 KiB limit",
      );
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, total),
      );
    } catch {
      throw new UiportError(
        "USAGE_INVALID",
        "--pre-js-file must be valid UTF-8",
      );
    }
    if (!text.trim())
      throw new UiportError("USAGE_INVALID", "The --pre-js-file is empty");
    return text;
  }
  return undefined;
}

/** @param {unknown} value @param {string} key @param {number} fallback @param {number} min @param {number} max */
export function numeric(value, key, fallback, min, max) {
  if (typeof value === "string" && !value.trim())
    throw new UiportError(
      "USAGE_INVALID",
      `--${key} must be a finite number between ${min} and ${max}`,
    );
  const n = value === undefined ? fallback : Number(value);
  if (typeof value === "boolean" || !Number.isFinite(n) || n < min || n > max) {
    throw new UiportError(
      "USAGE_INVALID",
      `--${key} must be a finite number between ${min} and ${max}`,
    );
  }
  return n;
}

/** @param {string} [value] */
export function parseViewports(value = "1440x900,1024x768,768x1024,375x812") {
  const seen = new Set();
  const items = value
    .split(",")
    .map((item) => {
      const match = /^(\d{2,4})x(\d{2,4})$/i.exec(item.trim());
      if (!match)
        throw new UiportError(
          "USAGE_INVALID",
          `Invalid viewport '${item}'. Use WIDTHxHEIGHT.`,
        );
      const width = Number(match[1]),
        height = Number(match[2]);
      if (width < 200 || height < 200 || width > 3840 || height > 3840)
        throw new UiportError(
          "USAGE_INVALID",
          "Viewport dimensions must be between 200 and 3840",
        );
      return { width, height, name: `${width}x${height}` };
    })
    .filter((v) => !seen.has(v.name) && seen.add(v.name));
  if (!items.length || items.length > 8)
    throw new UiportError("USAGE_INVALID", "Use between 1 and 8 viewports");
  return items;
}

/** @param {string} value */
export function httpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UiportError("USAGE_INVALID", "--url must be a valid HTTP(S) URL");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new UiportError(
      "USAGE_INVALID",
      "--url must be HTTP(S) without embedded credentials",
    );
  return url.href;
}

/**
 * @typedef {object} Options
 * @property {boolean} json
 * @property {boolean} omitScripts
 * @property {boolean} dryRun
 * @property {string} sourceUrl
 * @property {string} selector
 * @property {string} before
 * @property {string} after
 * @property {string} directory
 * @property {string | undefined} storageState
 * @property {{width:number,height:number,name:string}[]} viewports
 * @property {number} settleMs
 * @property {number} timeoutMs
 * @property {string} locale
 * @property {'light' | 'dark'} colorScheme
 * @property {'no-preference' | 'reduce'} reducedMotion
 * @property {string | undefined} preJs
 * @property {string | undefined} evidenceDir
 * @property {number} maxResourceBytes
 * @property {number} maxTotalBytes
 * @property {number} maxScrollSteps
 * @property {number} maximumDifferenceRatio
 * @property {number} pixelThreshold
 * @property {boolean} allowExternal
 * @property {number} port
 */

/** @param {string} command @param {Record<string, string | boolean>} args @returns {Promise<Options>} */
export async function optionsFor(command, args) {
  /** @type {Options} */
  const options = {
    json: args.json === true,
    omitScripts: args["omit-scripts"] === true,
    dryRun: args["dry-run"] === true,
    sourceUrl: "",
    selector: "",
    before: "",
    after: "",
    directory: "",
    storageState: undefined,
    viewports: parseViewports(
      typeof args.viewports === "string" ? args.viewports : undefined,
    ),
    settleMs: numeric(args.wait, "wait", 1200, 0, 60000),
    timeoutMs: numeric(args.timeout, "timeout", 120000, 1000, 600000),
    locale: typeof args.locale === "string" ? args.locale : "pt-BR",
    colorScheme: /** @type {'light' | 'dark'} */ (
      args["color-scheme"] || "light"
    ),
    reducedMotion: /** @type {'no-preference' | 'reduce'} */ (
      args["reduced-motion"] || "no-preference"
    ),
    preJs: undefined,
    evidenceDir: undefined,
    maxResourceBytes:
      numeric(args["max-resource-mb"], "max-resource-mb", 20, 0.001, 100) *
      1024 *
      1024,
    maxTotalBytes:
      numeric(args["max-total-mb"], "max-total-mb", 100, 0.001, 500) *
      1024 *
      1024,
    maxScrollSteps: numeric(
      args["max-scroll-steps"],
      "max-scroll-steps",
      80,
      1,
      1000,
    ),
    maximumDifferenceRatio: numeric(
      args["max-diff-ratio"],
      "max-diff-ratio",
      0.02,
      0,
      1,
    ),
    pixelThreshold: numeric(
      args["pixel-threshold"],
      "pixel-threshold",
      0.1,
      0,
      1,
    ),
    allowExternal: args["allow-external"] === true,
    port: numeric(args.port, "port", 4173, 0, 65535),
  };
  if (!["light", "dark"].includes(options.colorScheme))
    throw new UiportError(
      "USAGE_INVALID",
      "--color-scheme must be light or dark",
    );
  if (!["no-preference", "reduce"].includes(options.reducedMotion))
    throw new UiportError(
      "USAGE_INVALID",
      "--reduced-motion must be no-preference or reduce",
    );
  if (
    !Number.isInteger(options.port) ||
    !Number.isInteger(options.maxScrollSteps)
  )
    throw new UiportError(
      "USAGE_INVALID",
      "--port and --max-scroll-steps must be integers",
    );
  if (command === "capture" || command === "validate" || command === "probe") {
    options.sourceUrl = httpUrl(required(args, "url"));
    if (command === "probe") {
      if (typeof args.selector === "string") {
        if (!args.selector.trim())
          throw new UiportError(
            "USAGE_INVALID",
            "--selector must not be empty",
          );
        options.selector = args.selector.trim();
      }
    } else {
      options.selector = required(args, "selector");
    }
    options.storageState = await storageState(args["storage-state"]);
    options.preJs = await readPreJs(args["pre-js"], args["pre-js-file"]);
  }
  if (command === "diff") {
    options.before = path.resolve(required(args, "before"));
    options.after = path.resolve(required(args, "after"));
  }
  if (command === "capture" && options.dryRun)
    // A dry run writes nothing, so it needs no destination.
    options.directory = path.resolve(
      typeof args.out === "string" ? args.out : ".uiport-dry-run",
    );
  else if (["capture", "validate", "serve", "inspect"].includes(command))
    options.directory = path.resolve(
      required(args, command === "capture" ? "out" : "dir"),
    );
  if (
    (command === "validate" || command === "diff") &&
    typeof args["evidence-dir"] === "string"
  ) {
    if (!args["evidence-dir"].trim())
      throw new UiportError(
        "USAGE_INVALID",
        "--evidence-dir must not be empty",
      );
    const evidenceDir = path.resolve(args["evidence-dir"].trim());
    const targets =
      command === "validate"
        ? [options.directory]
        : [options.before, options.after];
    const canonicalEvidence = await canonicalPath(evidenceDir);
    const canonicalTargets = await Promise.all(targets.map(canonicalPath));
    /** @param {string} a @param {string} b */
    const overlaps = (a, b) => isSameOrWithin(a, b) || isSameOrWithin(b, a);
    if (
      targets.some((target) => overlaps(target, evidenceDir)) ||
      canonicalTargets.some((target) => overlaps(target, canonicalEvidence))
    )
      throw new UiportError(
        "USAGE_INVALID",
        "--evidence-dir must be separate from the exported directory",
      );
    options.evidenceDir = evidenceDir;
  }
  return options;
}
