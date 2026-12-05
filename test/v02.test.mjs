import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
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
    await fs.writeFile(
      path.join(sourceDir, "gsap.min.js"),
      "window.gsap = {};",
    );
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

test(
  "probe handles human output, selector errors, canvas target, storage-state, clobbered forms and control-char sanitization",
  { timeout: 120000 },
  async (t) => {
    const temp = await fixture(t);
    const html = `<!doctype html>
<html>
<head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="min-height:1400px">
  <img name="querySelectorAll" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="querySelector" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="createRange" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="getAnimations" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="images" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="fonts" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="scrollingElement" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <img name="scrollingElement" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
  <iframe src="about:blank" style="width:400px;height:140px"></iframe>
  <form id="checkout" style="width:420px;height:120px">
    <input type="hidden" name="id" value="99">
    <input type="hidden" name="tagName" value="fake">
    <script>const SECRET_SCRIPT = "do-not-leak";</script>
    <textarea>SECRET_TEXTAREA</textarea>
    <div hidden>SECRET_HIDDEN</div>
    <span data-testid="x\u001b[31m">Checkout\u001b[31m Form</span>
  </form>
  <form id="clobber-form" style="width:280px;height:90px">
    <input type="hidden" name="children" value="1">
    <input type="hidden" name="getBoundingClientRect" value="1">
    <input type="hidden" name="textContent" value="1">
    <input type="hidden" name="checkVisibility" value="1">
    <span>Clobbered Form</span>
  </form>
  <form id="hidden-clobber-form" style="opacity:0;width:200px;height:80px">
    <input type="hidden" name="checkVisibility" value="1">
    <input type="hidden" name="getBoundingClientRect" value="1">
    <span>Hidden Form</span>
  </form>
  <section id="sec-hidden-headings" style="width:320px;height:120px">
    <div hidden><h2>SECRET_HIDDEN_HEADING</h2></div>
    <div style="display:none"><h3>SECRET_DISPLAY_NONE</h3></div>
    <div style="content-visibility:hidden"><h2>SECRET_CONTENT_VIS</h2></div>
    <div style="opacity:0"><h2>SECRET_OPACITY_ZERO</h2></div>
    <canvas width="80" height="40"><h2>SECRET_CANVAS_FALLBACK</h2></canvas>
    <video width="80" height="40"><h2>SECRET_VIDEO_FALLBACK</h2></video>
    <p>Visible Body Copy</p>
  </section>
  <section data-testid="card\u001b[31m" style="width:300px;height:100px"><h3>Card Label</h3></section>
  <section id="c1\u009bid" style="width:240px;height:80px"><h3>C1 Section</h3></section>
  <section id="sec-a" style="width:300px;height:120px"><h2>Alpha</h2></section>
  <section id="sec-b" style="width:300px;height:120px"><h2>Beta</h2></section>
  <canvas id="c" width="200" height="80" style="width:200px;height:80px"></canvas>
</body>
</html>`;
    const server = http.createServer((request, response) => {
      if (request.headers.cookie?.includes("session=probeok")) {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(html);
      } else {
        response.writeHead(401, { "content-type": "text/html; charset=utf-8" });
        response.end("<p>unauthorized</p>");
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`;
    const state = path.join(temp, "probe-state.json");
    await fs.writeFile(
      state,
      JSON.stringify({
        cookies: [
          {
            name: "session",
            value: "probeok",
            domain: "127.0.0.1",
            path: "/",
            expires: -1,
            httpOnly: false,
            secure: false,
            sameSite: "Lax",
          },
        ],
        origins: [],
      }),
    );

    const probedJson = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(probedJson.code, 0, probedJson.stdout + probedJson.stderr);
    assert.doesNotMatch(
      probedJson.stdout + probedJson.stderr,
      /probeok|probe-state\.json/,
    );
    const data = result(probedJson);
    assert.ok(!data.candidates.some((c) => c.tag === "iframe"));
    const formCandidate = data.candidates.find((c) => c.id === "checkout");
    assert.ok(formCandidate, probedJson.stdout);
    assert.equal(formCandidate.selector, "#checkout");
    assert.equal(formCandidate.label, "Checkout [31m Form");
    assert.doesNotMatch(
      formCandidate.label,
      /SECRET_SCRIPT|SECRET_TEXTAREA|SECRET_HIDDEN/,
    );
    const hiddenHeadings = data.candidates.find(
      (c) => c.id === "sec-hidden-headings",
    );
    assert.ok(hiddenHeadings, probedJson.stdout);
    assert.equal(hiddenHeadings.label, "Visible Body Copy");
    assert.doesNotMatch(
      hiddenHeadings.label,
      /SECRET_HIDDEN_HEADING|SECRET_DISPLAY_NONE|SECRET_CONTENT_VIS|SECRET_OPACITY_ZERO|SECRET_CANVAS_FALLBACK|SECRET_VIDEO_FALLBACK/,
    );
    const cardCandidate = data.candidates.find((c) => c.label === "Card Label");
    assert.ok(cardCandidate, probedJson.stdout);
    assert.equal(cardCandidate.id, null);
    assert.equal(
      cardCandidate.selector,
      'section[data-testid="card\\1b [31m"]',
    );
    assert.ok(!cardCandidate.selector.includes("\u001b"));
    const c1Candidate = data.candidates.find((c) => c.label === "C1 Section");
    assert.ok(c1Candidate, probedJson.stdout);
    assert.equal(c1Candidate.selector, "#c1\\9b id");
    assert.equal(c1Candidate.id, "c1 id");
    assert.ok(!probedJson.stdout.includes("\u001b"));
    assert.ok(!probedJson.stdout.includes("\u009b"));

    const probedHuman = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      "#sec-a",
      "--viewports",
      "800x600",
      "--wait",
      "0",
    ]);
    assert.equal(probedHuman.code, 0, probedHuman.stdout + probedHuman.stderr);
    assert.match(probedHuman.stdout, /UIport: probed/);
    assert.match(probedHuman.stdout, /selected #sec-a: .* visible/);
    assert.match(probedHuman.stdout, /candidates:/);
    assert.match(probedHuman.stdout, /fonts:/);
    assert.match(probedHuman.stdout, /libraries:/);
    assert.match(probedHuman.stdout, /canvases:/);
    assert.match(probedHuman.stdout, /animations:/);

    const clobbered = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      "#clobber-form",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(clobbered.code, 0, clobbered.stdout + clobbered.stderr);
    const clobberedData = result(clobbered);
    assert.equal(clobberedData.selected.selector, "#clobber-form");
    assert.equal(clobberedData.selected.visible, true);
    assert.equal(clobberedData.selected.width, 280);
    assert.equal(clobberedData.selected.height, 90);

    const hiddenClobbered = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      "#hidden-clobber-form",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(
      hiddenClobbered.code,
      0,
      hiddenClobbered.stdout + hiddenClobbered.stderr,
    );
    assert.equal(result(hiddenClobbered).selected.visible, false);
    assert.equal(result(hiddenClobbered).selected.hidden, true);

    const bodyless = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--pre-js",
      "const img = Element.prototype.querySelector.call(document.documentElement, 'img[name=getAnimations]'); document.body.remove(); document.documentElement.append(img); img.animate([{opacity:0.5},{opacity:1}], {duration:10000, iterations:Infinity});",
      "--json",
    ]);
    assert.equal(bodyless.code, 0, bodyless.stdout + bodyless.stderr);
    assert.ok(result(bodyless).animations.total >= 1);

    const scrollCheck = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--max-scroll-steps",
      "1",
      "--pre-js",
      "window.innerHeight = NaN;",
      "--json",
    ]);
    assert.equal(scrollCheck.code, 0, scrollCheck.stdout + scrollCheck.stderr);
    assert.equal(result(scrollCheck).scrollLimited, true);

    const canvasTarget = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      "#c",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(
      canvasTarget.code,
      0,
      canvasTarget.stdout + canvasTarget.stderr,
    );
    assert.equal(result(canvasTarget).canvases.length, 1);
    assert.equal(result(canvasTarget).canvases[0].selector, "#c");

    const ambiguous = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      "section",
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(ambiguous.code, 1);
    assert.equal(result(ambiguous).error.code, "SELECTOR_AMBIGUOUS");

    const invalidCss = await cli([
      "probe",
      "--url",
      url,
      "--storage-state",
      state,
      "--selector",
      ':has-text("Alpha")',
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(invalidCss.code, 1);
    assert.equal(result(invalidCss).error.code, "USAGE_INVALID");
  },
);

test(
  "pre-js supports await, strict CSP, and non-serializable returns while redacting errors across probe/capture/validate",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t);
    const server = http.createServer((_req, res) => {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'self'; script-src 'none'",
      });
      res.end(
        `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>#hero{display:none;width:240px;height:90px;background:#0a7}#hero.ready{display:block}</style><section id="hero">CSP ok</section>`,
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`;
    const goodCode =
      "await Promise.resolve(); document.getElementById('hero').classList.add('ready'); return window;";

    const dry = await cli([
      "capture",
      "--url",
      url,
      "--selector",
      "#hero",
      "--dry-run",
      "--pre-js",
      goodCode,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(dry.code, 0, dry.stdout + dry.stderr);
    assert.equal(result(dry).visible, true);

    const probed = await cli([
      "probe",
      "--url",
      url,
      "--selector",
      "#hero",
      "--pre-js",
      goodCode,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--json",
    ]);
    assert.equal(probed.code, 0, probed.stdout + probed.stderr);
    assert.equal(result(probed).selected.visible, true);

    const out = path.join(temp, "out");
    const cap = await cli([...captureArgs(url, out), "--pre-js", goodCode]);
    assert.equal(cap.code, 0, cap.stdout + cap.stderr);
    const val = await cli([...validateArgs(url, out), "--pre-js", goodCode]);
    assert.equal(val.code, 0, val.stdout + val.stderr);

    const badCode =
      "throw new Error('at https://user:pass@secret.example/cb?tok=123');";
    for (const args of [
      [
        "probe",
        "--url",
        url,
        "--pre-js",
        badCode,
        "--viewports",
        "800x600",
        "--wait",
        "0",
        "--json",
      ],
      [...validateArgs(url, out), "--pre-js", badCode],
    ]) {
      const failed = await cli(args);
      assert.equal(failed.code, 1);
      const err = result(failed).error;
      assert.equal(err.code, "PRE_JS_FAILED");
      assert.doesNotMatch(err.message, /user:pass|tok=123/);
    }
  },
);

test(
  "pixel-threshold, multi-viewport evidence, diff edge cases, and validate error codes work end-to-end",
  { timeout: 120000 },
  async (t) => {
    const temp = await fixture(t);
    const sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>#hero{width:260px;height:120px;background:rgb(100,100,100);color:#fff}</style><section id="hero">Threshold</section>`,
    );
    const source = await local(t, sourceDir);
    const baseDir = path.join(temp, "base");
    const cap = await cli(
      captureArgs(source.url, baseDir, "#hero", "800x600,375x812"),
    );
    assert.equal(cap.code, 0, cap.stdout + cap.stderr);

    // Multi-viewport evidence (2 viewports -> 8 PNGs)
    const multiEv = path.join(temp, "multi-evidence");
    const valMulti = await cli([
      ...validateArgs(source.url, baseDir, "#hero", "800x600,375x812"),
      "--evidence-dir",
      multiEv,
    ]);
    assert.equal(valMulti.code, 0, valMulti.stdout + valMulti.stderr);
    assert.equal((await fs.readdir(multiEv)).length, 8);

    // Subtle RGB delta passes with --pixel-threshold 0.5 and fails at default 0.1
    const subtleDir = path.join(temp, "subtle");
    await fs.cp(baseDir, subtleDir, { recursive: true });
    const subtleIndex = path.join(subtleDir, "index.html");
    const subtleHtml = await fs.readFile(subtleIndex, "utf8");
    const subtlyEdited = subtleHtml.replace(
      "rgb(100, 100, 100)",
      "rgb(150, 100, 100)",
    );
    assert.notEqual(subtlyEdited, subtleHtml);
    await fs.writeFile(subtleIndex, subtlyEdited);

    const strictVal = await cli(validateArgs(source.url, subtleDir));
    assert.equal(strictVal.code, 1);
    const looseVal = await cli([
      ...validateArgs(source.url, subtleDir),
      "--pixel-threshold",
      "0.5",
    ]);
    assert.equal(looseVal.code, 0, looseVal.stdout + looseVal.stderr);
    assert.equal(result(looseVal).results[0].visual.pixelThreshold, 0.5);

    const looseDiff = await cli([
      "diff",
      "--before",
      baseDir,
      "--after",
      subtleDir,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--pixel-threshold",
      "0.5",
      "--evidence-dir",
      path.join(temp, "diff-same-ev"),
      "--json",
    ]);
    assert.equal(looseDiff.code, 0, looseDiff.stdout + looseDiff.stderr);
    assert.equal(result(looseDiff).identical, true);
    assert.equal(result(looseDiff).results[0].pixelThreshold, 0.5);

    // Different dimensions must never report identical even with --pixel-threshold 1
    const tallDir = path.join(temp, "tall");
    await fs.cp(baseDir, tallDir, { recursive: true });
    const tallIndex = path.join(tallDir, "index.html");
    const tallHtml = await fs.readFile(tallIndex, "utf8");
    const tallEdited = tallHtml.replace("height: 120px", "height: 150px");
    assert.notEqual(tallEdited, tallHtml);
    await fs.writeFile(tallIndex, tallEdited);
    const tallDiff = await cli([
      "diff",
      "--before",
      baseDir,
      "--after",
      tallDir,
      "--viewports",
      "800x600",
      "--wait",
      "0",
      "--pixel-threshold",
      "1",
      "--evidence-dir",
      path.join(temp, "diff-tall-ev"),
    ]);
    assert.equal(tallDiff.code, 2, tallDiff.stdout + tallDiff.stderr);
    assert.match(tallDiff.stdout, /height differs by 30 px/);
    assert.match(tallDiff.stdout, /sheet:/);
    assert.match(tallDiff.stdout, /evidence:/);

    // CLI overlap check with --after
    const overlapCli = await cli([
      "diff",
      "--before",
      baseDir,
      "--after",
      tallDir,
      "--evidence-dir",
      path.join(tallDir, "ev"),
      "--json",
    ]);
    assert.equal(overlapCli.code, 1);
    assert.equal(result(overlapCli).error.code, "USAGE_INVALID");

    // validate error codes: SELECTOR_NOT_FOUND and ARTIFACT_DAMAGED
    const missingSel = await cli(validateArgs(source.url, baseDir, "#nope"));
    assert.equal(missingSel.code, 1);
    assert.equal(result(missingSel).error.code, "SELECTOR_NOT_FOUND");

    const damagedDir = path.join(temp, "damaged");
    await fs.cp(baseDir, damagedDir, { recursive: true });
    const damagedIndex = path.join(damagedDir, "index.html");
    await fs.writeFile(
      damagedIndex,
      (await fs.readFile(damagedIndex, "utf8")).replace(
        /<script type="application\/json" id="uiport-metadata">[\s\S]*?<\/script>/,
        "",
      ),
    );
    const damagedVal = await cli(validateArgs(source.url, damagedDir));
    assert.equal(damagedVal.code, 1);
    assert.equal(result(damagedVal).error.code, "ARTIFACT_DAMAGED");

    const baseHtml = await fs.readFile(
      path.join(baseDir, "index.html"),
      "utf8",
    );
    const malformedPayloads = [
      "[]",
      '{"limitations":"not-array"}',
      '{"limitations":[null]}',
    ];
    for (const [index, payload] of malformedPayloads.entries()) {
      const badMetaDir = path.join(temp, `bad-meta-${index}`);
      await fs.cp(baseDir, badMetaDir, { recursive: true });
      await fs.writeFile(
        path.join(badMetaDir, "index.html"),
        baseHtml.replace(
          /<script type="application\/json" id="uiport-metadata">[\s\S]*?<\/script>/,
          () =>
            `<script type="application/json" id="uiport-metadata">${payload}</script>`,
        ),
      );
      const badVal = await cli(validateArgs(source.url, badMetaDir));
      assert.equal(badVal.code, 1, payload);
      assert.equal(result(badVal).error.code, "ARTIFACT_DAMAGED", payload);
      const badDiff = await cli([
        "diff",
        "--before",
        baseDir,
        "--after",
        badMetaDir,
        "--json",
      ]);
      assert.equal(badDiff.code, 1, payload);
      assert.equal(result(badDiff).error.code, "ARTIFACT_DAMAGED", payload);
      const badInspect = await cli(["inspect", "--dir", badMetaDir, "--json"]);
      assert.equal(badInspect.code, 1, payload);
      assert.equal(result(badInspect).error.code, "ARTIFACT_DAMAGED", payload);
    }
  },
);
