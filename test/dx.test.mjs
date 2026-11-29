import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { captureArgs, cli, fixture, local, result } from "./helpers.mjs";

const page = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>#hero{width:200px;height:80px;background:#0aa}</style><section id="hero">hero</section>`;

test(
  "a dry run reports the selector without writing anything",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "index.html"), page);
    const source = await local(t, sourceDir);
    const run = await cli([
      "capture",
      "--url",
      source.url,
      "--selector",
      "#hero",
      "--dry-run",
    ]);
    assert.equal(run.code, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /#hero matches one element/);
    await assert.rejects(fs.access(path.join(temp, "out")));
  },
);

test(
  "a dry run refuses a selector that does not resolve to one element",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `${page}<section id="other">other</section>`,
    );
    const source = await local(t, sourceDir);
    const run = await cli([
      "capture",
      "--url",
      source.url,
      "--selector",
      "section",
      "--dry-run",
      "--json",
    ]);
    assert.equal(run.code, 1, run.stdout + run.stderr);
    assert.equal(result(run).error.code, "SELECTOR_AMBIGUOUS");
    assert.match(result(run).error.hint, /exactly one element|narrow it/i);
  },
);

test(
  "an exported section can be inspected without a browser",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `${page}<script>window.sentinel=1</script>`,
    );
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const captured = await cli(captureArgs(source.url, out));
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    const inspected = await cli(["inspect", "--dir", out, "--json"]);
    assert.equal(inspected.code, 2, inspected.stdout + inspected.stderr);
    const parsed = result(inspected);
    assert.equal(parsed.command, "inspect");
    assert.ok(
      parsed.limitations.some(
        (entry) => entry.code === "SOURCE_RUNTIME_UNVERIFIED",
      ),
      inspected.stdout,
    );
    assert.equal(parsed.elements, 1);
  },
);

test(
  "the result is readable by a person and machine readable with --json",
  { timeout: 45000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "index.html"), page);
    const source = await local(t, sourceDir),
      out = path.join(temp, "out");
    const human = await cli([
      "capture",
      "--url",
      source.url,
      "--selector",
      "#hero",
      "--out",
      out,
      "--viewports",
      "800x600",
    ]);
    assert.equal(human.code, 0, human.stdout + human.stderr);
    assert.match(human.stdout, /UIport: captured/);
    assert.match(human.stdout, /elements/);
    assert.doesNotMatch(human.stdout, /^\{/m);
    const machine = await cli(captureArgs(source.url, path.join(temp, "out2")));
    assert.equal(machine.code, 0, machine.stdout + machine.stderr);
    assert.equal(result(machine).command, "capture");
  },
);

test(
  "two exports are compared by what they render",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "index.html"), page);
    const source = await local(t, sourceDir),
      before = path.join(temp, "before"),
      after = path.join(temp, "after");
    const captured = await cli(captureArgs(source.url, before));
    assert.equal(captured.code, 0, captured.stdout + captured.stderr);
    await fs.cp(before, after, { recursive: true });
    const same = await cli([
      "diff",
      "--before",
      before,
      "--after",
      after,
      "--viewports",
      "800x600",
      "--json",
    ]);
    assert.equal(same.code, 0, same.stdout + same.stderr);
    assert.equal(result(same).identical, true, same.stdout);
    const file = path.join(after, "index.html");
    const html = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      html.replace("rgb(0, 170, 170)", "rgb(255, 0, 0)"),
    );
    const changed = await cli([
      "diff",
      "--before",
      before,
      "--after",
      after,
      "--viewports",
      "800x600",
      "--json",
    ]);
    assert.equal(changed.code, 2, changed.stdout + changed.stderr);
    assert.equal(result(changed).identical, false);
    assert.ok(result(changed).results[0].differenceRatio > 0);
  },
);

test(
  "a comparison refuses a damaged export instead of calling it identical",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(path.join(sourceDir, "index.html"), page);
    const source = await local(t, sourceDir),
      before = path.join(temp, "before"),
      after = path.join(temp, "after");
    const captured = await cli(captureArgs(source.url, before));
    assert.equal(captured.code, 0, captured.stdout + captured.stderr);
    await fs.cp(before, after, { recursive: true });
    const file = path.join(after, "index.html");
    const html = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      html.replace(
        /<script type="application\/json" id="uiport-metadata">[\s\S]*?<\/script>/,
        "",
      ),
    );
    const run = await cli([
      "diff",
      "--before",
      before,
      "--after",
      after,
      "--viewports",
      "800x600",
      "--json",
    ]);
    assert.equal(run.code, 1, run.stdout + run.stderr);
    assert.equal(result(run).error.code, "ARTIFACT_DAMAGED");
  },
);

test(
  "a comparison reports a limitation that only one side has",
  { timeout: 60000 },
  async (t) => {
    const temp = await fixture(t),
      sourceDir = path.join(temp, "source");
    await fs.mkdir(sourceDir);
    await fs.writeFile(
      path.join(sourceDir, "index.html"),
      `${page}<script>window.sentinel=1</script>`,
    );
    const source = await local(t, sourceDir),
      before = path.join(temp, "before"),
      after = path.join(temp, "after");
    const captured = await cli(captureArgs(source.url, before));
    assert.equal(captured.code, 2, captured.stdout + captured.stderr);
    await fs.cp(before, after, { recursive: true });
    const file = path.join(after, "index.html");
    const html = await fs.readFile(file, "utf8");
    await fs.writeFile(
      file,
      html.replace(/"limitations":\[[^\]]*\]/, '"limitations":[]'),
    );
    const run = await cli([
      "diff",
      "--before",
      before,
      "--after",
      after,
      "--viewports",
      "800x600",
      "--json",
    ]);
    assert.equal(run.code, 2, run.stdout + run.stderr);
    assert.equal(result(run).limitations.removed.length, 1);
    assert.equal(
      result(run).limitations.removed[0].code,
      "SOURCE_RUNTIME_UNVERIFIED",
    );
  },
);

test(
  "the agent skill tells what to do with every code the runtime emits",
  { timeout: 20000 },
  async () => {
    const skill = await fs.readFile(
      path.join(import.meta.dirname, "..", "skills", "uiport", "SKILL.md"),
      "utf8",
    );
    const errors = await fs.readFile(
      path.join(import.meta.dirname, "..", "scripts", "errors.mjs"),
      "utf8",
    );
    const report = await fs.readFile(
      path.join(import.meta.dirname, "..", "scripts", "report.mjs"),
      "utf8",
    );
    const codes = (text, start) =>
      [
        ...text
          .split(start)[1]
          .split("\n};")[0]
          .matchAll(/^\s*([A-Z_]+):/gm),
      ].map((match) => match[1]);
    for (const code of codes(errors, "CODES = {"))
      assert.ok(
        skill.includes(`\`${code}\``),
        `the skill does not tell what to do with ${code}`,
      );
    for (const code of codes(report, "const LIMITATION_ACTION = {"))
      assert.ok(
        skill.includes(`\`${code}\``),
        `the skill does not tell what to do with ${code}`,
      );
  },
);

test(
  "an error carries a code and a hint that tells what to do",
  { timeout: 20000 },
  async (t) => {
    const temp = await fixture(t);
    const run = await cli([
      "capture",
      "--url",
      "http://127.0.0.1:1/",
      "--selector",
      "#hero",
      "--out",
      path.join(temp, "out"),
      "--json",
    ]);
    assert.equal(run.code, 1, run.stdout + run.stderr);
    const error = result(run).error;
    assert.ok(error.code, "the error must carry a code");
    assert.ok(error.hint, "the error must carry a hint");
  },
);
