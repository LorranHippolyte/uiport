#!/usr/bin/env node
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import path from "node:path";
import { allowed, parseArgs, optionsFor } from "../scripts/options.mjs";
import { safeErrorMessage } from "../scripts/lib.mjs";
import { guardStdout } from "../scripts/stdout.mjs";
import { describeError, UiportError } from "../scripts/errors.mjs";
import { report, reportError } from "../scripts/report.mjs";
const require = createRequire(import.meta.url);
const { version } = require("../package.json");
const argv = process.argv.slice(2);
const json = argv.includes("--json");
const command = argv[0];
const help = `UIport ${version} — bring a web section into your next project.

Usage:
  uiport probe --url URL [--selector CSS] [options]
  uiport capture --url URL --selector CSS --out DIRECTORY [options]
  uiport validate --url URL --selector CSS --dir DIRECTORY [options]
  uiport serve --dir DIRECTORY [--port 4173] [--json]
  uiport inspect --dir DIRECTORY [--json]
  uiport diff --before DIRECTORY --after DIRECTORY [options]
  uiport examples [--port 4173] [--json]
  uiport browser install

Capture / validate / probe / diff:
  --viewports 1440x900,1024x768,768x1024,375x812  (probe uses the first)
  --wait 1200                 Settle time per navigation (ms, 0–60000)
  --timeout 120000            Whole operation deadline (ms, 1000–600000)
  --locale pt-BR              Browser locale
  --color-scheme light        light | dark
  --reduced-motion no-preference  no-preference | reduce
  --json                     One JSON result on stdout; progress on stderr
Capture / validate / probe:
  --max-scroll-steps 80       Bounded lazy-loading scroll (1–1000)
  --storage-state FILE        Session state you prepared; used on the source only
  --pre-js CODE               JS run on the source page before scrolling/capture (<= 256 KiB)
  --pre-js-file FILE          UTF-8 file with JS run on the source page (<= 256 KiB)
Capture:
  --omit-scripts             Omit source scripts and inline event handlers
  --dry-run                  Check the selector against the page and stop
  --max-resource-mb 20        Maximum copied resource size (0.001–100 MiB)
  --max-total-mb 100          Total resource download budget (0.001–500 MiB)
Validate:
  --max-diff-ratio 0.02       Maximum differing pixels (0–1)
  --pixel-threshold 0.1       Pixelmatch color threshold (0–1, also in diff)
  --evidence-dir DIR          Save diff PNGs and comparison sheets (also in diff)
  --allow-external            Allow remote requests; result is not an offline check

Exit codes: probe 0 = complete, 1 = error.
Capture 0 = complete, 2 = partial, 1 = error.
Validate 0 = requested visual/network checks passed, 1 = failed.
Inspect 0 = clean, 2 = partial, 1 = error.
Diff 0 = the exports are the same, 2 = they differ, 1 = error.
Visual checks do not certify behavior. Use pages you own or have permission to reuse.
Browser installation is explicit. Set UIPORT_BROWSER_PATH to choose an executable.
--help and --version work without a browser. Documentation: https://github.com/LorranHippolyte/uiport
`;
try {
  if (!command || command === "--help")
    console.log(
      json ? JSON.stringify({ command: "help", version, help }) : help,
    );
  else if (command === "--version")
    console.log(json ? JSON.stringify({ version }) : version);
  else {
    if (!Object.hasOwn(allowed, command))
      throw new UiportError("USAGE_INVALID", `Unknown command: ${command}`);
    const args = parseArgs(
      argv.slice(command === "browser" && argv[1] === "install" ? 2 : 1),
      allowed[command],
    );
    if (args.help)
      console.log(args.json ? JSON.stringify({ command, help }) : help);
    else if (args.version)
      console.log(args.json ? JSON.stringify({ version }) : version);
    else if (command === "browser") {
      if (argv[1] !== "install")
        throw new UiportError("USAGE_INVALID", "Usage: uiport browser install");
      const child = spawn(
        process.execPath,
        [
          "--input-type=commonjs",
          "--eval",
          // This is UIport's bundled installer, not a bare npx Playwright
          // invocation. Give the CLI our command name so its _npx path
          // heuristic does not tell users to create a local npm project.
          'const cli = process.argv[1]; process.argv[1] = "uiport"; require(cli);',
          path.join(
            path.dirname(require.resolve("playwright-core/package.json")),
            "cli.js",
          ),
          "install",
          "chromium",
        ],
        { stdio: ["inherit", json ? "pipe" : "inherit", "inherit"] },
      );
      if (json) child.stdout.pipe(process.stderr);
      const stop = () => child.kill("SIGTERM");
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      const code = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code) => resolve(code ?? 1));
      });
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      if (json)
        console.log(
          JSON.stringify({
            command: "browser",
            status: code === 0 ? "complete" : "failed",
          }),
        );
      else if (code === 0)
        console.log(
          "UIport: Chromium installation complete. Ready to capture.",
        );
      process.exitCode = Number(code);
    } else {
      const options = await optionsFor(command, args);
      // A capture or a validation writes exactly one JSON document to stdout.
      // The guard is installed before the command module is loaded, so that
      // anything printed while loading also goes to the diagnostics channel.
      const guarded =
        command === "capture" ||
        command === "validate" ||
        command === "diff" ||
        command === "probe";
      const restore = guarded ? guardStdout() : () => {};
      let result;
      try {
        const { [command]: run } = await import(`../scripts/${command}.mjs`);
        result = await run(options);
      } finally {
        restore();
      }
      if (command !== "serve" && command !== "examples")
        console.log(
          args.json ? JSON.stringify(result, null, undefined) : report(result),
        );
      process.exitCode =
        result.status === "partial" ? 2 : result.status === "failed" ? 1 : 0;
    }
  }
} catch (error) {
  const described = describeError(error);
  // The message of the failure is redacted before it reaches any channel.
  const message = safeErrorMessage(error);
  if (json)
    console.log(
      JSON.stringify({
        command: Object.hasOwn(allowed, command) ? command : "help",
        status: "failed",
        error: {
          code: described.code,
          message,
          hint: described.hint,
        },
      }),
    );
  else process.stderr.write(`${reportError({ ...described, message })}\n`);
  process.exitCode = 1;
}
