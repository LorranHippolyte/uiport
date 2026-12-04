import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "../scripts/lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The expected version comes from the package itself: a release bump must not
// require editing the tests.
const { version } = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "uiport-package-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
async function run(command, args, cwd, env = {}) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1", ...env },
    shell: process.platform === "win32" && command === npm,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (c) => (stdout += c));
  child.stderr.on("data", (c) => (stderr += c));
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  assert.equal(code, 0, `${command} ${args.join(" ")}\n${stdout}\n${stderr}`);
  assert.doesNotMatch(
    stderr,
    /without first[\s\S]*installing your project's dependencies/,
  );
  return stdout;
}
let server;
try {
  const [pack] = JSON.parse(
    await run(npm, ["pack", "--json", "--pack-destination", temporary], root),
  );
  assert.ok(pack.size < 2_000_000, `Unexpected tarball size: ${pack.size}`);
  for (const { path: file } of pack.files) {
    assert.match(
      file,
      /^(bin\/cli\.mjs|scripts\/[a-z-]+\.mjs|examples\/(responsive-hero|css-motion)\/(index\.html|section\.svg)|skills\/uiport\/(?:SKILL\.md|references\/[a-z-]+\.md)|docs\/(support\.md|architecture\.md|migration\.md|analysis\.md|demo\.png)|package\.json|uiport\.md|README(?:\.pt-BR)?\.md|(?:CONTRIBUTING|SECURITY|CODE_OF_CONDUCT|GOVERNANCE|CHANGELOG)\.md|LICENSE|NOTICE)$/,
    );
    assert.doesNotMatch(
      file,
      /node_modules|\.context|extractions|\.env|package-lock/,
    );
  }
  const shipped = new Set(pack.files.map((entry) => entry.path));
  for (const expected of [
    "scripts/probe.mjs",
    "scripts/evidence.mjs",
    "skills/uiport/references/porting.md",
    "skills/uiport/references/troubleshooting.md",
  ])
    assert.ok(
      shipped.has(expected),
      `Missing expected tarball file: ${expected}`,
    );
  // Reproduce the dependency location used by npx, including its _npx marker.
  const consumer = path.join(temporary, "_npx", "consumer");
  await fs.mkdir(consumer, { recursive: true });
  await run(
    npm,
    [
      "install",
      "--omit=dev",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      path.join(temporary, pack.filename),
    ],
    consumer,
  );
  const installed = path.join(consumer, "node_modules", "uiport");
  const cli = path.join(installed, "bin", "cli.mjs");
  const emptyProject = path.join(temporary, "empty-project");
  await fs.mkdir(emptyProject);
  const installEnvironments = [{}];
  // Node 22/24 support this option; newer runtimes may remove it.
  if (process.allowedNodeEnvironmentFlags.has("--experimental-default-type"))
    installEnvironments.push({
      NODE_OPTIONS:
        `${process.env.NODE_OPTIONS ?? ""} --experimental-default-type=module`.trim(),
    });
  for (const env of installEnvironments) {
    assert.match(
      await run(
        process.execPath,
        [cli, "browser", "install"],
        emptyProject,
        env,
      ),
      /Chromium installation complete/,
    );
    assert.deepEqual(
      JSON.parse(
        await run(
          process.execPath,
          [cli, "browser", "install", "--json"],
          emptyProject,
          env,
        ),
      ),
      { command: "browser", status: "complete" },
    );
  }
  console.log(
    `Browser installation passed in ${installEnvironments.length} Node environment(s), in text and JSON modes.`,
  );
  assert.deepEqual(await fs.readdir(emptyProject), []);
  assert.match(
    await run(process.execPath, [cli, "--help"], consumer),
    /UIport/,
  );
  assert.equal(
    (
      await run(
        npm,
        ["exec", "--offline", "--", "uiport", "--version"],
        consumer,
      )
    ).trim(),
    version,
  );
  server = await startStaticServer(
    path.join(installed, "examples", "responsive-hero"),
  );
  const out = path.join(consumer, "capture");
  const common = [
    "--url",
    server.url,
    "--selector",
    "#hero",
    "--viewports",
    "800x600",
    "--wait",
    "0",
    "--json",
  ];
  const probed = JSON.parse(
    await run(
      process.execPath,
      [
        cli,
        "probe",
        "--url",
        server.url,
        "--selector",
        "#hero",
        "--viewports",
        "800x600",
        "--wait",
        "0",
        "--json",
      ],
      consumer,
    ),
  );
  assert.equal(probed.status, "complete");
  assert.equal(probed.selected.selector, "#hero");
  const captured = JSON.parse(
    await run(
      process.execPath,
      [cli, "capture", ...common, "--out", out],
      consumer,
    ),
  );
  assert.equal(captured.status, "complete");
  const evidenceDir = path.join(consumer, "evidence");
  const validated = JSON.parse(
    await run(
      process.execPath,
      [cli, "validate", ...common, "--dir", out, "--evidence-dir", evidenceDir],
      consumer,
    ),
  );
  assert.equal(validated.status, "complete");
  await fs.access(path.join(evidenceDir, "800x600-compare.png"));
  const globalPrefix = path.join(temporary, "global");
  await run(
    npm,
    [
      "install",
      "--global",
      "--prefix",
      globalPrefix,
      "--omit=dev",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      path.join(temporary, pack.filename),
    ],
    temporary,
  );
  const globalCli = path.join(
    globalPrefix,
    process.platform === "win32" ? "node_modules" : "lib/node_modules",
    "uiport",
    "bin",
    "cli.mjs",
  );
  assert.equal(
    (await run(process.execPath, [globalCli, "--version"], temporary)).trim(),
    version,
  );
  console.log(
    `Tarball verified: ${pack.files.length} allowlisted files, ${pack.size} bytes; local/global install, npm exec, browser installation from an empty project, capture and offline validation passed outside the checkout.`,
  );
} finally {
  await server?.close();
  await fs.rm(temporary, { recursive: true, force: true });
}
