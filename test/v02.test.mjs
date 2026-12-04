import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {
  captureArgs,
  cli,
  fixture,
  local,
  project,
  result,
  validateArgs,
} from "./helpers.mjs";

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

async function assertPng(file) {
  const bytes = await fs.readFile(file);
  assert.ok(bytes.length > 24, `PNG file too small: ${file}`);
  assert.deepEqual(bytes.subarray(0, 8), PNG_SIGNATURE);
}

test(
  "probe discovers candidates, fonts, libraries, canvases and animations without writing",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t);
    const sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.copyFile(
      path.join(project, "test", "fixtures", "uiport-test.ttf"),
      path.join(sourceDir, "uiport-test.ttf"),
    );
    await fs.writeFile(sourceDir + "/gsap.min.js", "window.gsap = {};");
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  @font-face {
    font-family: "ProbeFont";
    src: url("./uiport-test.ttf") format("truetype");
  }
  @keyframes pulse {
    from { opacity: 0.6; }
    to { opacity: 1; }
  }
  #hero {
    width: 600px;
    height: 220px;
    font-family: "ProbeFont", sans-serif;
    background: #14213d;
    color: #fff;
    padding: 16px;
  }
  .badge {
    display: inline-block;
    animation: pulse 1.2s ease-in-out infinite alternate;
  }
</style>
<script src="./gsap.min.js"></script>
</head>
<body>
  <header id="top" style="width:600px;height:60px">Top Nav</header>
  <section id="hero">
    <h1>Hero Title</h1>
    <span class="badge">Live</span>
    <canvas width="120" height="40"></canvas>
  </section>
</body>
</html>`,
    );
    const source = await local(t, sourceDir);
    const probed = await cli([
      "probe",
      "--url",
      source.url,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(probed.code, 0, probed.stdout + probed.stderr);
    const data = result(probed);
    assert.equal(data.command, "probe");
    const hero = data.candidates.find((c) => c.selector === "#hero");
    assert.ok(hero, probed.stdout);
    assert.equal(hero.label, "Hero Title");
    assert.equal(hero.features.canvas, true);
    assert.ok(hero.box.width >= 600 && hero.box.height >= 200);
    assert.ok(
      data.fonts.some((f) => f.family === "ProbeFont" && f.loaded),
      probed.stdout,
    );
    assert.ok(data.libraries.includes("gsap"), probed.stdout);
    assert.equal(data.canvases.length, 1);
    assert.ok(data.animations.keyframes >= 1, probed.stdout);
    assert.ok(data.animations.cssAnimation >= 1, probed.stdout);

    const withSelector = await cli([
      "probe",
      "--url",
      source.url,
      "--selector",
      "#hero",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(
      withSelector.code,
      0,
      withSelector.stdout + withSelector.stderr,
    );
    assert.equal(result(withSelector).selected.selector, "#hero");
    assert.equal(result(withSelector).selected.visible, true);

    const missing = await cli([
      "probe",
      "--url",
      source.url,
      "--selector",
      "#missing",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(missing.code, 1);
    assert.equal(result(missing).error.code, "SELECTOR_NOT_FOUND");
  },
);

test(
  "pre-js and pre-js-file prepare the source page without leaking into the export, and failures report PRE_JS_FAILED",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t);
    const sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  #hero { display: none; width: 300px; height: 120px; background: #0a7; color: #fff; }
  #hero.open { display: block; }
  #gate { position: fixed; inset: 0; background: #900; }
</style>
<div id="gate"><button id="accept">Accept</button></div>
<section id="hero">Prepared content</section>`,
    );
    const source = await local(t, sourceDir);

    const inlineCode =
      "/* uip_pre_js_marker */ document.getElementById('gate')?.remove(); document.getElementById('hero')?.classList.add('open');";
    const outInline = path.join(temp, "out-inline");
    const capInline = await cli([
      ...captureArgs(source.url, outInline),
      "--pre-js",
      inlineCode,
    ]);
    assert.equal(capInline.code, 0, capInline.stdout + capInline.stderr);
    const valInline = await cli([
      ...validateArgs(source.url, outInline),
      "--pre-js",
      inlineCode,
    ]);
    assert.equal(valInline.code, 0, valInline.stdout + valInline.stderr);
    assert.equal(result(valInline).results[0].visual.differentPixels, 0);

    const exportedHtml = await fs.readFile(
      path.join(outInline, "index.html"),
      "utf8",
    );
    assert.doesNotMatch(exportedHtml, /uip_pre_js_marker/);
    assert.deepEqual(await fs.readdir(path.join(outInline, "assets")), []);

    const scriptFile = path.join(temp, "dismiss-overlay-secret.js");
    await fs.writeFile(scriptFile, inlineCode);
    const outFile = path.join(temp, "out-file");
    const capFile = await cli([
      ...captureArgs(source.url, outFile),
      "--pre-js-file",
      scriptFile,
    ]);
    assert.equal(capFile.code, 0, capFile.stdout + capFile.stderr);
    const exportedFromFile = await fs.readFile(
      path.join(outFile, "index.html"),
      "utf8",
    );
    assert.doesNotMatch(exportedFromFile, /dismiss-overlay-secret\.js/);
    assert.doesNotMatch(exportedFromFile, /uip_pre_js_marker/);

    const failing = await cli([
      ...captureArgs(source.url, path.join(temp, "out-fail")),
      "--pre-js",
      "throw new Error('boom from pre-js');",
    ]);
    assert.equal(failing.code, 1, failing.stdout + failing.stderr);
    assert.equal(result(failing).error.code, "PRE_JS_FAILED");
  },
);

test(
  "reduced-motion reduce is honored in capture and validate",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t);
    const sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  #hero { width: 240px; height: 100px; background: #00aa88; }
</style>
<section id="hero">Motion preference</section>
<script>
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    document.getElementById("hero").style.background = "#2244cc";
  }
</script>`,
    );
    const source = await local(t, sourceDir);
    const out = path.join(temp, "out");
    const cap = await cli([
      ...captureArgs(source.url, out),
      "--omit-scripts",
      "--reduced-motion",
      "reduce",
    ]);
    assert.equal(cap.code, 2, cap.stdout + cap.stderr);
    const valReduce = await cli([
      ...validateArgs(source.url, out),
      "--reduced-motion",
      "reduce",
    ]);
    assert.equal(valReduce.code, 0, valReduce.stdout + valReduce.stderr);
    assert.equal(result(valReduce).results[0].visual.differentPixels, 0);

    // Validating against no-preference must see the difference, proving reduce was used.
    const valNormal = await cli([
      ...validateArgs(source.url, out),
      "--reduced-motion",
      "no-preference",
    ]);
    assert.equal(valNormal.code, 1, valNormal.stdout + valNormal.stderr);
    assert.ok(result(valNormal).results[0].visual.differentPixels > 0);
  },
);

test(
  "validate and diff --evidence-dir write diff PNGs and comparison sheets on both pass and fail without touching exports",
  { timeout: 90000 },
  async (t) => {
    const temp = await fixture(t);
    const sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>#hero{width:260px;height:120px;background:#0aa;color:#fff;padding:12px}</style><section id="hero">Visual check</section>`,
    );
    const source = await local(t, sourceDir);
    const exportDir = path.join(temp, "export");
    const cap = await cli(captureArgs(source.url, exportDir));
    assert.equal(cap.code, 0, cap.stdout + cap.stderr);

    const passEvidence = path.join(temp, "evidence-pass");
    const valPass = await cli([
      ...validateArgs(source.url, exportDir),
      "--evidence-dir",
      passEvidence,
    ]);
    assert.equal(valPass.code, 0, valPass.stdout + valPass.stderr);
    const passData = result(valPass);
    assert.equal(passData.evidenceDirectory, passEvidence);
    const passEv = passData.results[0].evidence;
    await assertPng(passEv.source);
    await assertPng(passEv.output);
    await assertPng(passEv.diff);
    await assertPng(passEv.compare);
    assert.deepEqual((await fs.readdir(exportDir)).sort(), [
      "assets",
      "index.html",
    ]);

    // Nonempty --evidence-dir must be refused cleanly.
    const reuseEvidence = await cli([
      ...validateArgs(source.url, exportDir),
      "--evidence-dir",
      passEvidence,
    ]);
    assert.equal(reuseEvidence.code, 1);
    assert.equal(result(reuseEvidence).error.code, "OUTPUT_NOT_EMPTY");

    // Mutate export so validation fails and diff reports pixel changes.
    const editedDir = path.join(temp, "edited");
    await fs.cp(exportDir, editedDir, { recursive: true });
    const editedIndex = path.join(editedDir, "index.html");
    const editedHtml = await fs.readFile(editedIndex, "utf8");
    const updatedHtml = editedHtml.replace(
      "rgb(0, 170, 170)",
      "rgb(200, 40, 40)",
    );
    assert.notEqual(updatedHtml, editedHtml);
    await fs.writeFile(editedIndex, updatedHtml);

    const failEvidence = path.join(temp, "evidence-fail");
    const valFail = await cli([
      "validate",
      "--url",
      source.url,
      "--selector",
      "#hero",
      "--dir",
      editedDir,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--evidence-dir",
      failEvidence,
    ]);
    assert.equal(valFail.code, 1, valFail.stdout + valFail.stderr);
    assert.match(valFail.stdout, /sheet:/);
    assert.match(valFail.stdout, /evidence:/);
    await assertPng(path.join(failEvidence, "800x600-source.png"));
    await assertPng(path.join(failEvidence, "800x600-output.png"));
    await assertPng(path.join(failEvidence, "800x600-diff.png"));
    await assertPng(path.join(failEvidence, "800x600-compare.png"));

    const diffEvidence = path.join(temp, "evidence-diff");
    const diffRun = await cli([
      "diff",
      "--before",
      exportDir,
      "--after",
      editedDir,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--evidence-dir",
      diffEvidence,
      "--json",
    ]);
    assert.equal(diffRun.code, 2, diffRun.stdout + diffRun.stderr);
    const diffData = result(diffRun);
    assert.equal(diffData.identical, false);
    assert.equal(diffData.evidenceDirectory, diffEvidence);
    const diffEv = diffData.results[0].evidence;
    await assertPng(diffEv.before);
    await assertPng(diffEv.after);
    await assertPng(diffEv.diff);
    await assertPng(diffEv.compare);
  },
);
