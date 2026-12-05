import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  allowed,
  parseArgs,
  optionsFor,
  parseViewports,
} from "../scripts/options.mjs";
import {
  stageOutput,
  startStaticServer,
  lifecycle,
  launchChromium,
  safeErrorMessage,
} from "../scripts/lib.mjs";
import { guardStdout } from "../scripts/stdout.mjs";
import { inspect } from "../scripts/inspect.mjs";
import { report } from "../scripts/report.mjs";

test("the stdout guard routes writes to the diagnostics channel and restores stdout", () => {
  const original = process.stdout.write;
  const stdout = [];
  const diagnostics = [];
  process.stdout.write = (chunk) => {
    stdout.push(String(chunk));
    return true;
  };
  try {
    const restore = guardStdout({
      write: (chunk) => {
        diagnostics.push(String(chunk));
        return true;
      },
    });
    process.stdout.write("noise\n");
    restore();
    process.stdout.write("result\n");
  } finally {
    process.stdout.write = original;
  }
  assert.deepEqual(stdout, ["result\n"]);
  assert.deepEqual(diagnostics, ["noise\n"]);
});

test("arguments reject unknown, duplicated, missing and non-finite values", async () => {
  for (const argv of [
    ["--wat"],
    ["--url"],
    ["--json=true"],
    ["--json", "--json"],
    ["stray"],
  ])
    assert.throws(() => parseArgs(argv, allowed.capture));
  const base = {
    url: "http://localhost:4173/",
    selector: "#hero",
    out: "output",
  };
  for (const url of [
    "file:///tmp/index.html",
    "https://user:password@example.org/",
  ])
    await assert.rejects(() => optionsFor("capture", { ...base, url }));
  for (const [key, value] of [
    ["timeout", "NaN"],
    ["wait", "Infinity"],
    ["max-resource-mb", "0"],
    ["max-total-mb", "501"],
    ["max-scroll-steps", "1.5"],
    ["port", "2.5"],
    ["max-diff-ratio", "NaN"],
    ["pixel-threshold", "-0.1"],
    ["pixel-threshold", "1.5"],
    ["pixel-threshold", "NaN"],
    ["color-scheme", "sepia"],
    ["reduced-motion", "always"],
  ])
    await assert.rejects(() =>
      optionsFor("capture", { ...base, [key]: value }),
    );
  assert.throws(() => parseViewports("10x20"));
  assert.throws(() => parseViewports("800x600,wat"));
  assert.deepEqual(
    parseViewports("800x600,800x600").map((v) => v.name),
    ["800x600"],
  );
  assert.equal(
    (
      await optionsFor(
        "capture",
        parseArgs(
          [
            "--url=http://localhost",
            "--selector",
            "#hero",
            "--out",
            "output",
            "--reduced-motion",
            "reduce",
          ],
          allowed.capture,
        ),
      )
    ).reducedMotion,
    "reduce",
  );
  const probeNoSel = await optionsFor(
    "probe",
    parseArgs(["--url", "http://localhost"], allowed.probe),
  );
  assert.equal(probeNoSel.selector, "");
  assert.equal(probeNoSel.reducedMotion, "no-preference");
  const probeWithSel = await optionsFor(
    "probe",
    parseArgs(
      ["--url", "http://localhost", "--selector", "#hero"],
      allowed.probe,
    ),
  );
  assert.equal(probeWithSel.selector, "#hero");
});

test("pre-js and evidence-dir boundaries reject invalid or overlapping inputs", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "uiport-opts-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const base = {
    url: "http://localhost:4173/",
    selector: "#hero",
    out: path.join(temp, "out"),
  };
  const preFile = path.join(temp, "setup.js");
  await fs.writeFile(preFile, "document.body.dataset.ready = '1';");
  const fromFile = await optionsFor("capture", {
    ...base,
    "pre-js-file": preFile,
  });
  assert.match(fromFile.preJs, /dataset\.ready/);
  await assert.rejects(
    () =>
      optionsFor("capture", {
        ...base,
        "pre-js": "void 0;",
        "pre-js-file": preFile,
      }),
    /not both/,
  );
  await assert.rejects(
    () => optionsFor("capture", { ...base, "pre-js": "   " }),
    /must not be empty/,
  );
  await assert.rejects(
    () =>
      optionsFor("capture", {
        ...base,
        "pre-js-file": path.join(temp, "missing.js"),
      }),
    /could not be read/,
  );
  const emptyFile = path.join(temp, "empty.js");
  await fs.writeFile(emptyFile, "   \n");
  await assert.rejects(
    () => optionsFor("capture", { ...base, "pre-js-file": emptyFile }),
    /is empty/,
  );
  const bigFile = path.join(temp, "big.js");
  await fs.writeFile(bigFile, "x".repeat(256 * 1024 + 1));
  await assert.rejects(
    () => optionsFor("capture", { ...base, "pre-js-file": bigFile }),
    /256 KiB/,
  );
  const exportDir = path.join(temp, "export");
  const afterDir = path.join(temp, "after");
  for (const overlap of [exportDir, path.join(exportDir, "evidence"), temp]) {
    await assert.rejects(
      () =>
        optionsFor("validate", {
          url: "http://localhost:4173/",
          selector: "#hero",
          dir: exportDir,
          "evidence-dir": overlap,
        }),
      /must be separate/,
    );
    await assert.rejects(
      () =>
        optionsFor("diff", {
          before: exportDir,
          after: afterDir,
          "evidence-dir": overlap,
        }),
      /must be separate/,
    );
  }
  await assert.rejects(
    () =>
      optionsFor("validate", {
        url: "http://localhost:4173/",
        selector: "#hero",
        dir: exportDir,
        "evidence-dir": "   ",
      }),
    /must not be empty/,
  );
  const validDiff = await optionsFor("diff", {
    before: exportDir,
    after: afterDir,
    "evidence-dir": path.join(temp, "diff-evidence"),
    "pixel-threshold": "0.25",
  });
  assert.equal(validDiff.pixelThreshold, 0.25);
  assert.equal(validDiff.evidenceDir, path.join(temp, "diff-evidence"));

  await assert.rejects(
    () =>
      optionsFor("probe", { url: "http://localhost:4173/", selector: "   " }),
    /must not be empty/,
  );
  await assert.rejects(
    () => optionsFor("probe", { url: "not-a-valid-url" }),
    /valid HTTP\(S\) URL/,
  );
  await assert.rejects(
    () =>
      optionsFor("validate", {
        url: "http://localhost:4173/",
        selector: "#hero",
        dir: exportDir,
        "pixel-threshold": "   ",
      }),
    /finite number/,
  );
  await assert.rejects(
    () =>
      optionsFor("capture", {
        ...base,
        "pre-js": "x".repeat(256 * 1024 + 1),
      }),
    /256 KiB/,
  );
  const subDir = path.join(temp, "pre-dir");
  await fs.mkdir(subDir);
  await assert.rejects(
    () => optionsFor("capture", { ...base, "pre-js-file": subDir }),
    /could not be read/,
  );
  const badUtf8 = path.join(temp, "bad-utf8.js");
  await fs.writeFile(badUtf8, Buffer.from([0xff, 0xfe, 0xfd]));
  await assert.rejects(
    () => optionsFor("capture", { ...base, "pre-js-file": badUtf8 }),
    /valid UTF-8/,
  );
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = path.join(temp, "locked.js");
    await fs.writeFile(locked, "void 0;");
    await fs.chmod(locked, 0o000);
    try {
      const err = await optionsFor("capture", {
        ...base,
        "pre-js-file": locked,
      }).catch((e) => e);
      assert.equal(err.code, "USAGE_INVALID");
      assert.doesNotMatch(err.message, /locked\.js/);
    } finally {
      await fs.chmod(locked, 0o600);
    }
  }
  if (process.platform !== "win32") {
    const fifo = path.join(temp, "pre.fifo");
    execFileSync("mkfifo", [fifo]);
    const err = await optionsFor("capture", {
      ...base,
      "pre-js-file": fifo,
    }).catch((e) => e);
    assert.equal(err.code, "USAGE_INVALID");
    assert.match(err.message, /could not be read/);
    assert.doesNotMatch(err.message, /pre\.fifo/);
  }
  await fs.mkdir(exportDir, { recursive: true });
  await fs.mkdir(afterDir, { recursive: true });
  if (process.platform !== "win32") {
    const symlinkExport = path.join(temp, "export-link");
    await fs.symlink(exportDir, symlinkExport);
    await assert.rejects(
      () =>
        optionsFor("validate", {
          url: "http://localhost:4173/",
          selector: "#hero",
          dir: exportDir,
          "evidence-dir": path.join(symlinkExport, "ev"),
        }),
      /must be separate/,
    );
  }
  if (process.platform === "darwin" || process.platform === "win32") {
    await assert.rejects(
      () =>
        optionsFor("diff", {
          before: exportDir,
          after: afterDir,
          "evidence-dir": path.join(temp, "AFTER", "ev"),
        }),
      /must be separate/,
    );
  }
});

test("safeErrorMessage redacts HTTP(S)/WS/FTP credentials, queries and fragments including apostrophes", () => {
  const msg = safeErrorMessage(
    new Error(
      "boom at https://app.example/cb#state='1'&access_token=SECRET and wss://user:pass@ws.example/live?token=XYZ and ftp://u:p@files.example/a?k=1",
    ),
  );
  assert.equal(
    msg,
    "boom at https://app.example/cb and wss://ws.example/live and ftp://files.example/a",
  );
  const ansi = safeErrorMessage(
    new Error(
      "failed \u001b[31mhttps://user:pass@app.example/cb?token=SECRET\u001b[0m and https://user:pass@app.example/plain\u001b[0m and \u009b2J",
    ),
  );
  // eslint-disable-next-line no-control-regex
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(ansi));
  assert.doesNotMatch(ansi, /pass|SECRET|%1B/i);
  assert.match(ansi, /https:\/\/app\.example\/cb/);
  assert.match(ansi, /https:\/\/app\.example\/plain/);
  assert.equal(
    safeErrorMessage(new Error(`https://a.example/${"?".repeat(100000)}a`)),
    "https://a.example/",
  );
});

test("staging preserves nonempty destinations and cleans failed temporary output", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "uiport-unit-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const protectedDir = path.join(temp, "protected");
  await fs.mkdir(protectedDir);
  await fs.writeFile(path.join(protectedDir, "keep"), "mine");
  await assert.rejects(stageOutput(protectedDir), /new or empty/);
  await assert.rejects(stageOutput(path.parse(temp).root), /root/);
  const output = path.join(temp, "output");
  const stage = await stageOutput(output);
  await fs.writeFile(path.join(stage.directory, "index.html"), "hello");
  await stage.commit();
  await stage.cleanup();
  assert.equal(
    await fs.readFile(path.join(output, "index.html"), "utf8"),
    "hello",
  );
  assert.equal(
    await fs.readFile(path.join(protectedDir, "keep"), "utf8"),
    "mine",
  );
  const empty = path.join(temp, "empty");
  await fs.mkdir(empty);
  const failed = await stageOutput(empty);
  await failed.cleanup();
  assert.deepEqual(await fs.readdir(empty), []);
  assert.ok(
    !(await fs.readdir(temp)).some((name) => name.startsWith(".uiport-")),
  );
});

test("loopback server rejects traversal, methods, symlink files and directory indexes", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "uiport-server-"));
  const root = path.join(temp, "public");
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, "index.html"), "home");
  await fs.writeFile(path.join(temp, "secret"), "private");
  const server = await startStaticServer(root);
  t.after(async () => {
    await server.close();
    await fs.rm(temp, { recursive: true, force: true });
  });
  assert.equal(await (await fetch(server.url)).text(), "home");
  assert.equal((await fetch(server.url, { method: "POST" })).status, 405);
  assert.notEqual((await fetch(`${server.url}/..%2fsecret`)).status, 200);
  assert.equal((await fetch(`${server.url}/missing`)).status, 404);
  assert.equal((await fetch(server.url, { method: "HEAD" })).status, 200);
  if (process.platform !== "win32") {
    await fs.symlink(path.join(temp, "secret"), path.join(root, "link"));
    await fs.mkdir(path.join(root, "nested"));
    await fs.symlink(
      path.join(temp, "secret"),
      path.join(root, "nested", "index.html"),
    );
    for (const suffix of ["/link", "/nested/"])
      assert.equal((await fetch(server.url + suffix)).status, 403);
  }
});

test("deadline aborts and cleanup also handles late registered resources", async () => {
  let closed = 0;
  const life = lifecycle(10);
  life.add(async () => {
    closed++;
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.throws(() => life.check(), /exceeded/);
  life.add(async () => {
    closed++;
  });
  await life.close();
  assert.equal(closed, 2);
  assert.ok(life.signal.aborted);
});

test("browser failures give actionable instructions", async () => {
  const current = process.env.UIPORT_BROWSER_PATH;
  process.env.UIPORT_BROWSER_PATH = path.join(
    os.tmpdir(),
    "uiport-missing-browser-executable",
  );
  try {
    await assert.rejects(launchChromium({}), /does not exist/);
  } finally {
    if (current === undefined) delete process.env.UIPORT_BROWSER_PATH;
    else process.env.UIPORT_BROWSER_PATH = current;
  }
});

test("report formats diff width-only and height dimension mismatches distinctly", () => {
  const out = report({
    command: "diff",
    results: [
      {
        viewport: "800x600",
        identical: false,
        differenceRatio: 0.1,
        dimensionsMatch: false,
        heightDifference: 0,
      },
      {
        viewport: "390x844",
        identical: false,
        differenceRatio: 0.2,
        dimensionsMatch: false,
        heightDifference: 24,
      },
      {
        viewport: "1024x768",
        identical: false,
        differenceRatio: 0.05,
      },
    ],
    limitations: { added: [], removed: [] },
  });
  assert.match(
    out,
    /800x600 — 10\.0% of the pixels differ, and the dimensions differ/,
  );
  assert.doesNotMatch(out, /by 0 px/);
  assert.match(
    out,
    /390x844 — 20\.0% of the pixels differ, and the height differs by 24 px/,
  );
  assert.match(out, /1024x768 — 5\.0% of the pixels differ$/m);
  const protoOut = report({
    command: "inspect",
    outputDirectory: "out",
    elements: 1,
    assets: 0,
    limitations: [{ code: "constructor", message: "custom note" }],
  });
  assert.match(protoOut, /constructor — custom note/);
  assert.doesNotMatch(protoOut, /function Object/);
});

test("inspect rejects non-object or malformed metadata JSON with ARTIFACT_DAMAGED", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "uiport-inspect-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const payloads = [
    "null",
    "[]",
    '"text"',
    "42",
    '{"limitations":"not-array"}',
    '{"limitations":[null]}',
    '{"assets":"bad"}',
    '{"assets":-1}',
    '{"elements":{"toString":null,"valueOf":null}}',
  ];
  for (const [index, payload] of payloads.entries()) {
    const dir = path.join(temp, `${index}-meta`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "index.html"),
      `<!doctype html><script type="application/json" id="uiport-metadata">${payload}</script>`,
    );
    const err = await inspect({ directory: dir }).catch((e) => e);
    assert.equal(err.code, "ARTIFACT_DAMAGED", payload);
  }
});
