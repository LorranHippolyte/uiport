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
  result,
  validateArgs,
} from "./helpers.mjs";
import { startStaticServer } from "../scripts/lib.mjs";

const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<section id="hero"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/%3E" srcset="a.svg 1x a.svg 2x" alt="x"></section>`;

test(
  "stdout carries exactly one JSON document when a dependency prints to stdout",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "index.html"), page);
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out));
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    const parsed = result(captured);
    assert.equal(parsed.status, "partial");
    assert.ok(
      parsed.limitations.some((l) => l.code === "SRCSET_INVALID"),
      parsed.stdout,
    );
    // An unparsable descriptor list is preserved, not silently dropped.
    const html = await fs.readFile(path.join(out, "index.html"), "utf8");
    assert.match(html, /srcset="a\.svg 1x a\.svg 2x"/);
    // Source page content never reaches the diagnostics channel.
    assert.doesNotMatch(captured.stderr, /a\.svg 1x a\.svg 2x/);
  },
);

test(
  "a root that does not render is reported instead of waiting for a screenshot",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<section id="hidden" style="display:none">hidden</section>
<section id="empty" style="width:0;height:0;overflow:hidden">empty</section>`,
    );
    const source = await local(t, sourceDir);
    for (const [selector, code] of [
      ["#hidden", "SECTION_NOT_VISIBLE"],
      ["#empty", "SECTION_EMPTY_AREA"],
    ]) {
      const out = path.join(temp, `out-${code}`);
      const captured = await cli(captureArgs(source.url, out, selector));
      assert.equal(captured.code, 2, captured.stdout + captured.stderr);
      const parsed = result(captured);
      assert.ok(
        parsed.limitations.some((l) => l.code === code),
        parsed.stdout,
      );
      assert.doesNotMatch(captured.stderr, /Timeout/);
    }
  },
);

test(
  "a root that renders through its children is not reported as empty",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
       .panel{position:absolute;width:200px;height:80px;background:rgb(255,102,0)}
       </style>
       <section id="contents" style="display:contents"><p style="width:300px;height:40px">contents child</p></section>
       <section id="wrapper" style="width:0;height:0;overflow:hidden"><div class="panel"></div></section>`,
    );
    const source = await local(t, sourceDir);
    for (const selector of ["#contents", "#wrapper"]) {
      const out = path.join(temp, `out-${selector.slice(1)}`);
      const captured = await cli(captureArgs(source.url, out, selector));
      assert.equal(captured.code, 0, captured.stdout + captured.stderr);
      assert.deepEqual(result(captured).limitations, []);
    }
  },
);

test(
  "a root that displays nothing is reported, and a shadow root is not mistaken for one",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
       <section id="transparent" style="opacity:0;width:200px;height:50px">invisible</section>
       <div id="host"></div>
       <script>
       const shadow=document.getElementById('host').attachShadow({mode:'open'});
       shadow.innerHTML='<section id="inside" style="width:320px;height:120px;background:rgb(0,170,255)">shadow section</section>';
       </script>`,
    );
    const source = await local(t, sourceDir);
    const transparent = await cli(
      captureArgs(
        source.url,
        path.join(temp, "out-transparent"),
        "#transparent",
      ),
    );
    assert.equal(transparent.code, 2, transparent.stdout + transparent.stderr);
    assert.ok(
      result(transparent).limitations.some(
        (l) => l.code === "SECTION_NOT_VISIBLE",
      ),
      transparent.stdout,
    );
    // A root inside an open shadow tree is not supported by the selector yet.
    // It must fail with that reason, not be reported as a root that displays
    // nothing.
    const shadowed = await cli(
      captureArgs(source.url, path.join(temp, "out-shadow"), "#inside"),
    );
    assert.equal(shadowed.code, 1, shadowed.stdout + shadowed.stderr);
    assert.match(
      result(shadowed).error.message,
      /Target disappeared before capture/,
    );
  },
);

test(
  "the published directory can be read by another account",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><section id="hero">hero</section>',
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out));
    assert.equal(captured.code, 0, captured.stdout + captured.stderr);
    const mode = (await fs.stat(out)).mode & 0o777;
    // The staging directory is private; the published one must not be.
    assert.ok(
      mode & 0o044,
      `the published directory must be readable, got ${mode.toString(8)}`,
    );
  },
);

test(
  "a slow image is decoded before the source is compared with the export",
  { timeout: 90000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>#hero{width:200px;height:200px;background:#fff}</style><section id="hero"><img src="/slow.svg" width="200" height="200"></section>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="rgb(0,170,255)"/></svg>`;
    const server = http.createServer(async (req, res) => {
      if (req.url === "/slow.svg") {
        // Later than the window that follows the network idle wait, so only a
        // decoding wait with its own budget can still catch the image before
        // the source is compared with the export.
        await new Promise((resolve) => setTimeout(resolve, 5000));
        res.writeHead(200, { "content-type": "image/svg+xml" });
        res.end(svg);
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(page);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(
      () =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        }),
    );
    const url = `http://127.0.0.1:${server.address().port}/`;
    const out = path.join(temp, "out");
    const captured = await cli(captureArgs(url, out));
    assert.equal(captured.code, 0, captured.stdout + captured.stderr);
    const validated = await cli(validateArgs(url, out));
    assert.equal(validated.code, 0, validated.stdout + validated.stderr);
    assert.equal(result(validated).results[0].visual.differentPixels, 0);
  },
);

test(
  "a contextual property is bound to the exported element, not to another viewport's",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>
       #trigger + #hero .item{--accent:rgb(255,0,0)}
       #hero .item{background:var(--accent,blue)}
       </style><div id="trigger"></div><section id="hero"><span class="item">item</span></section>
       <script>
       if (innerWidth < 600) {
         const extra = document.createElement('div');
         extra.className = 'extra';
         document.querySelector('#hero').prepend(extra);
       }
       </script>`,
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(
      captureArgs(source.url, out, "#hero", "1440x900,375x812"),
    );
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    const html = await fs.readFile(path.join(out, "index.html"), "utf8");
    const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
    const item = html.match(/class="item"[^>]*data-uiport-id="([^"]+)"/);
    assert.ok(item, "the exported item must carry its identifier");
    const bound = [...style.matchAll(/\[data-uiport-id="([^"]+)"\]/g)].map(
      (match) => match[1],
    );
    assert.ok(bound.includes(item[1]), "the property must reach the item");
    // The narrow viewport has an extra element, so its identifiers point to
    // different elements. Only the identifiers of the exported DOM may be used.
    assert.deepEqual(bound, [item[1]]);
  },
);

test(
  "a style created by a script survives a closing tag inside its text",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><section id="hero">hero</section>
       <script>
       const style=document.createElement('style');
       style.textContent='#hero::after{content:"</style><b>markup</b>"}';
       document.getElementById('hero').appendChild(style);
       </script>`,
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out));
    // The fixture keeps its script, so the capture is partial. What matters is
    // that it does not fail while reading the style.
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    assert.ok(
      result(captured).limitations.every(
        (entry) => entry.code === "SOURCE_RUNTIME_UNVERIFIED",
      ),
      captured.stdout,
    );
    const html = await fs.readFile(path.join(out, "index.html"), "utf8");
    // The style must survive as one element, with its whole text inside it.
    const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(
      (match) => match[1],
    );
    const inline = styles.find((text) => /<\\\/style>/.test(text));
    assert.ok(inline, "the style element must keep the escaped closing tag");
    assert.match(inline, /markup/);
    assert.match(inline, /#hero::after/);
  },
);

test(
  "the preview serves a font with the type the browser expects",
  { timeout: 20000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "font.otf"), "otf-bytes");
    const server = await startStaticServer(sourceDir);
    t.after(server.close);
    const response = await fetch(`${server.url}/font.otf`);
    assert.equal(response.headers.get("content-type"), "font/otf");
  },
);

test(
  "an export whose metadata was removed is reported instead of read as clean",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><section id="hero">hero</section>',
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out));
    assert.equal(captured.code, 0, captured.stdout + captured.stderr);
    const file = path.join(out, "index.html");
    const html = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      html.replace(
        /<script type="application\/json" id="uiport-metadata">[\s\S]*?<\/script>/,
        "",
      ),
    );
    const validated = await cli(validateArgs(source.url, out));
    assert.equal(validated.code, 1, validated.stdout + validated.stderr);
    assert.match(result(validated).error.message, /no UIport metadata/);
  },
);

test(
  "validation refuses a root that does not render with an actionable message",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><section id="empty" style="width:0;height:0;overflow:hidden">empty</section>',
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out, "#empty"));
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    const validated = await cli(validateArgs(source.url, out, "#empty"));
    assert.equal(validated.code, 1, validated.stdout + validated.stderr);
    assert.match(
      result(validated).error.message,
      /does not render a visible box/,
    );
    assert.doesNotMatch(validated.stderr, /Timeout/);
  },
);
