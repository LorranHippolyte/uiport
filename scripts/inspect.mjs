import fs from "node:fs/promises";
import path from "node:path";
import { UiportError } from "./errors.mjs";
import { BEHAVIOR, METADATA_ID } from "./contract.mjs";

/** Reads what an exported section carries, without opening a browser. */
export async function inspect(options) {
  const file = path.join(options.directory, "index.html");
  let html;
  try {
    html = await fs.readFile(file, "utf8");
  } catch (error) {
    throw new UiportError(
      "ARTIFACT_MISSING",
      `The directory has no exported section: ${file}`,
      { cause: error },
    );
  }
  const match = html.match(
    new RegExp(
      `<script type="application/json" id="${METADATA_ID}">([\\s\\S]*?)</script>`,
    ),
  );
  let metadata = {};
  if (match)
    try {
      metadata = JSON.parse(match[1]);
    } catch {
      metadata = {};
    }
  let assets;
  try {
    assets = (await fs.readdir(path.join(options.directory, "assets"))).length;
  } catch {
    assets = 0;
  }
  const limitations = Array.isArray(metadata.limitations)
    ? metadata.limitations
    : [];
  return {
    command: "inspect",
    status: limitations.length ? "partial" : "complete",
    outputDirectory: options.directory,
    assets,
    elements: metadata.elements ?? null,
    source: metadata.source ?? null,
    behavior: metadata.behavior ?? BEHAVIOR,
    limitations,
  };
}
