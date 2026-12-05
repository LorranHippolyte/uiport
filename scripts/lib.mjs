import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import http from "node:http";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { startBrowser } from "./browser-process.mjs";
import { UiportError } from "./errors.mjs";

export const sha256 = (buffer) =>
  crypto.createHash("sha256").update(buffer).digest("hex");
export const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const serializeAttributes = (attributes) =>
  attributes
    .map(({ name, value }) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
export const jsonForInlineScript = (value) =>
  JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
export function normalizeUrl(value) {
  const url = new URL(value);
  url.hash = "";
  return url.href;
}
export function redactedUrl(value) {
  try {
    const u = new URL(value);
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";
    return u.href;
  } catch {
    return "(invalid URL)";
  }
}
export function safeErrorMessage(error) {
  // Keep the useful first line, excluding Playwright's verbose call log and
  // source snippets. Strip C0/C1 controls before URL redaction so embedded
  // escape bytes cannot attach to a URL match, then redact every URL.
  return (
    String(error?.message || "Operation failed")
      .split(/[\r\n]/, 1)[0]
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/(?:https?|wss?|ftp):\/\/[^\s<>"]+/gi, (match) => {
        let end = match.length;
        while (end > 0 && "`'),.;:!?".includes(match[end - 1])) end--;
        const trimmed = match.slice(0, end);
        const suffix = match.slice(end);
        return `${redactedUrl(trimmed)}${suffix}`;
      })
      .trim() || "Operation failed"
  );
}
export function limitation(list, code, message) {
  if (!list.some((item) => item.code === code && item.message === message))
    list.push({ code, message });
}
export const log = (message) => process.stderr.write(`${message}\n`);

export function extensionFor(url, contentType = "") {
  const mime = contentType.split(";")[0].toLowerCase();
  const extension = new Map([
    ["text/css", ".css"],
    ["text/javascript", ".js"],
    ["application/javascript", ".js"],
    ["application/ecmascript", ".js"],
    ["text/ecmascript", ".js"],
    ["image/svg+xml", ".svg"],
    ["image/png", ".png"],
    ["image/jpeg", ".jpg"],
    ["image/webp", ".webp"],
    ["image/avif", ".avif"],
    ["image/gif", ".gif"],
    ["font/woff2", ".woff2"],
    ["font/woff", ".woff"],
    ["font/ttf", ".ttf"],
    ["font/otf", ".otf"],
    ["video/mp4", ".mp4"],
    ["video/webm", ".webm"],
  ]).get(mime);
  if (extension) return extension;
  const ext = path.extname(new URL(url).pathname).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ".bin";
}

export async function inspectOutput(directory) {
  const destination = path.resolve(directory);
  if (destination === path.parse(destination).root)
    throw new UiportError(
      "USAGE_INVALID",
      "Refusing a filesystem root as output",
    );
  let existing = false;
  try {
    const stat = await fs.lstat(destination);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      (await fs.readdir(destination)).length
    )
      throw new UiportError(
        "OUTPUT_NOT_EMPTY",
        "Output must be a new or empty directory (not a symlink)",
      );
    existing = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return { destination, existing };
}

/** Stage alongside the destination; never delete or overwrite a user's existing output. */
export async function stageOutput(directory) {
  const { destination, existing } = await inspectOutput(directory);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  // The staging directory is created private by mkdtemp. The published
  // directory keeps the mode a plain mkdir would have given it, so that the
  // export can be read by the user's web server or by another account.
  const permission = existing
    ? (await fs.stat(destination)).mode & 0o777
    : 0o777 & ~process.umask();
  const temporary = await fs.mkdtemp(
    path.join(path.dirname(destination), ".uiport-"),
  );
  let committed = false;
  return {
    directory: temporary,
    async commit() {
      // Recheck immediately before moving. The directory is published with a
      // single rename, so a reader never observes it half written.
      await fs.chmod(temporary, permission);
      if (existing) await fs.rmdir(destination); // only succeeds when still empty
      try {
        await fs.rename(temporary, destination);
      } catch (error) {
        if (existing)
          await fs
            .mkdir(destination, { recursive: true, mode: permission })
            .catch(() => {});
        throw error;
      }
      committed = true;
    },
    async cleanup() {
      await fs.rm(temporary, { recursive: true, force: true });
      if (existing && !committed)
        await fs.mkdir(destination, { recursive: true }).catch(() => {});
    },
  };
}

export async function canonicalPath(targetPath) {
  let current = path.resolve(targetPath);
  const tail = [];
  while (true) {
    try {
      const resolved = await fs.realpath(current);
      return tail.length ? path.join(resolved, ...tail) : resolved;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(targetPath);
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

export function isSameOrWithin(parent, child) {
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return process.platform === "darwin" || process.platform === "win32"
      ? resolved.toLowerCase()
      : resolved;
  };
  const rel = path.relative(normalize(parent), normalize(child));
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  );
}

export async function runPreJs(page, code, settleMs, life) {
  if (!code) return;
  try {
    await page.evaluate(`(async () => {\n${code}\n})().then(() => undefined)`);
  } catch (error) {
    throw (
      life?.failure() ||
      new UiportError(
        "PRE_JS_FAILED",
        `The --pre-js script failed: ${safeErrorMessage(error)}`,
        { cause: error },
      )
    );
  }
  await waitForPageStable(page, settleMs);
}

export async function waitForPageStable(page, settleMs) {
  await page.waitForLoadState("domcontentloaded");
  // The two waits keep their own budget: the network idle window first, then
  // the fonts and decoded images. Sharing one budget would start the capture
  // while a slow image is still loading, which the export — served locally —
  // would not show, producing a false visual difference.
  await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => {});
  await page.evaluate(async () => {
    const protoGetter = (proto, prop) => {
      for (let p = proto; p; p = Object.getPrototypeOf(p)) {
        const desc = Object.getOwnPropertyDescriptor(p, prop);
        if (desc?.get) return desc.get;
      }
      return null;
    };
    const docProto = Object.getPrototypeOf(document);
    const fonts = protoGetter(docProto, "fonts")?.call(document);
    const fontsReady = fonts
      ? Promise.resolve()
          .then(() => {
            const readyGetter = protoGetter(
              Object.getPrototypeOf(fonts),
              "ready",
            );
            return readyGetter ? readyGetter.call(fonts) : fonts.ready;
          })
          .catch(() => {})
      : undefined;
    const images = protoGetter(docProto, "images")?.call(document) || [];
    const decodeFn = HTMLImageElement.prototype.decode;
    await Promise.race([
      Promise.all([
        fontsReady,
        ...[...images].map((img) =>
          typeof decodeFn === "function"
            ? Promise.resolve()
                .then(() => decodeFn.call(img))
                .catch(() => {})
            : undefined,
        ),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  });
  await page.waitForTimeout(settleMs);
}

export async function scrollForLazyContent(page, maxSteps = 80) {
  return page.evaluate(async (maxSteps) => {
    const protoGetter = (proto, prop) => {
      for (let p = proto; p; p = Object.getPrototypeOf(p)) {
        const desc = Object.getOwnPropertyDescriptor(p, prop);
        if (desc?.get) return desc.get;
      }
      return null;
    };
    const protoMethod = (proto, prop) => {
      for (let p = proto; p; p = Object.getPrototypeOf(p)) {
        const desc = Object.getOwnPropertyDescriptor(p, prop);
        if (typeof desc?.value === "function") return desc.value;
      }
      return null;
    };
    const docProto = Object.getPrototypeOf(document);
    const elProto = Element.prototype;
    const root =
      protoGetter(docProto, "scrollingElement")?.call(document) ||
      protoGetter(docProto, "documentElement")?.call(document);
    if (!root) return false;
    const scrollHeightGetter = protoGetter(elProto, "scrollHeight");
    const scrollToFn = protoMethod(elProto, "scrollTo");
    const scrollHeightOf = () =>
      scrollHeightGetter ? scrollHeightGetter.call(root) : 0;
    const scrollTo = (x, y) => {
      if (scrollToFn) scrollToFn.call(root, x, y);
    };
    let vh;
    try {
      vh = Number(window.innerHeight);
    } catch {
      vh = 0;
    }
    const step =
      Number.isFinite(vh) && vh > 0 ? Math.max(240, Math.floor(vh * 0.7)) : 240;
    let position = 0,
      count = 0;
    while (position < scrollHeightOf() && count < maxSteps) {
      scrollTo(0, position);
      await new Promise((resolve) => setTimeout(resolve, 30));
      position += step;
      count++;
    }
    const truncated = position < scrollHeightOf();
    scrollTo(0, 0);
    return truncated;
  }, maxSteps);
}

export function mimeForFile(filePath) {
  return (
    new Map([
      [".html", "text/html; charset=utf-8"],
      [".css", "text/css; charset=utf-8"],
      [".js", "text/javascript"],
      [".mjs", "text/javascript"],
      [".svg", "image/svg+xml"],
      [".png", "image/png"],
      [".jpg", "image/jpeg"],
      [".jpeg", "image/jpeg"],
      [".webp", "image/webp"],
      [".avif", "image/avif"],
      [".gif", "image/gif"],
      [".woff2", "font/woff2"],
      [".woff", "font/woff"],
      [".ttf", "font/ttf"],
      [".otf", "font/otf"],
      [".mp4", "video/mp4"],
      [".webm", "video/webm"],
      [".json", "application/json"],
      [".wasm", "application/wasm"],
    ]).get(path.extname(filePath).toLowerCase()) || "application/octet-stream"
  );
}
const within = (root, file) => {
  const relative = path.relative(root, file);
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};
export async function startStaticServer(rootDirectory, requestedPort = 0) {
  const root = await fs.realpath(rootDirectory);
  if (!(await fs.stat(root)).isDirectory())
    throw new Error("Server root must be a directory");
  const server = http.createServer(async (request, response) => {
    try {
      if (!["GET", "HEAD"].includes(request.method)) {
        response.writeHead(405).end();
        return;
      }
      const pathname = decodeURIComponent(
        new URL(request.url || "/", "http://localhost").pathname,
      );
      if (pathname === "/favicon.ico") {
        response.writeHead(204).end();
        return;
      }
      let file = path.resolve(root, `.${pathname}`);
      if (!within(root, file)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      file = await fs.realpath(file);
      if ((await fs.stat(file)).isDirectory())
        file = await fs.realpath(path.join(file, "index.html"));
      if (!within(root, file)) {
        response.writeHead(403).end("Forbidden");
        return;
      }
      if (!(await fs.stat(file)).isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        "Content-Type": mimeForFile(file),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (request.method === "HEAD") response.end();
      else {
        const stream = fsSync.createReadStream(file);
        stream.on("error", () => response.destroy());
        stream.pipe(response);
      }
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

export async function launchChromium(chromium, life) {
  const override = process.env.UIPORT_BROWSER_PATH;
  const launch = (options) =>
    startBrowser(
      chromium,
      {
        headless: true,
        ...options,
        timeout: life?.remaining() ?? 30000,
      },
      life,
    );
  if (override) {
    if (!fsSync.existsSync(override))
      throw new UiportError(
        "BROWSER_NOT_FOUND",
        "UIPORT_BROWSER_PATH does not exist; set it to an executable, or run: uiport browser install",
      );
    return {
      ...(await launch({ executablePath: override }).catch((error) => {
        life?.check();
        throw new Error(
          "Could not start UIPORT_BROWSER_PATH; check the executable or run: uiport browser install",
          { cause: error },
        );
      })),
      selected: "explicit path",
    };
  }
  for (const channel of [undefined, "chrome", "msedge"]) {
    life?.check();
    try {
      return {
        ...(await launch(channel ? { channel } : {})),
        selected: channel || "Playwright Chromium",
      };
    } catch {
      life?.check();
      /* try next installed browser */
    }
  }
  throw new UiportError(
    "BROWSER_NOT_FOUND",
    "No supported browser found. Run: uiport browser install (or set UIPORT_BROWSER_PATH).",
  );
}

const UNREACHABLE = [
  "ERR_CONNECTION_REFUSED",
  "ERR_NAME_NOT_RESOLVED",
  "ERR_INTERNET_DISCONNECTED",
  "ERR_CONNECTION_CLOSED",
  "ERR_CONNECTION_RESET",
  "ERR_ADDRESS_UNREACHABLE",
  "ERR_EMPTY_RESPONSE",
  "ERR_UNSAFE_PORT",
];

/** Turns a navigation failure into the code that says what to do about it. */
export function navigationError(error, url) {
  if (error instanceof UiportError) return error;
  const message = String(error?.message || "");
  if (UNREACHABLE.some((code) => message.includes(code)))
    return new UiportError(
      "SOURCE_UNREACHABLE",
      `The page could not be reached: ${redactedUrl(url)}`,
      { cause: error },
    );
  return error;
}

/** Tracks resources so timeouts and SIGINT/SIGTERM also close failed runs. */
export function lifecycle(timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  const controller = new AbortController();
  const cleanups = [];
  let reason;
  let cleanupPromise;
  const cleanup = () =>
    (cleanupPromise ||= (async () => {
      for (const fn of [...cleanups].reverse()) await fn().catch(() => {});
    })());
  const cancel = (message) => {
    reason ||= new UiportError(
      message.startsWith("Operation exceeded") ? "TIMEOUT" : "CANCELLED",
      message,
    );
    controller.abort(reason);
    void cleanup();
  };
  const interrupt = () => cancel("Operation cancelled");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const timer = setTimeout(
    () => cancel(`Operation exceeded ${timeoutMs} ms`),
    timeoutMs,
  );
  return {
    signal: controller.signal,
    add(fn) {
      cleanups.push(fn);
      if (controller.signal.aborted) void fn().catch(() => {});
    },
    check() {
      if (!reason && performance.now() >= deadline)
        cancel(`Operation exceeded ${timeoutMs} ms`);
      if (reason) throw reason;
    },
    // The reason of a cancellation, when there is one. A pending browser
    // operation rejects with the error of the browser before this one is
    // noticed, and the reason is the one the caller should see.
    failure() {
      return reason;
    },
    remaining() {
      this.check();
      return Math.max(1, Math.ceil(deadline - performance.now()));
    },
    async close() {
      clearTimeout(timer);
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
      await cleanup();
    },
  };
}
