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
  // An artifact without readable metadata is not read as an artifact without
  // limitations: the validation refuses it, and the inspection refuses it too.
  if (!match)
    throw new UiportError(
      "ARTIFACT_DAMAGED",
      `The exported section has no UIport metadata: ${file}`,
    );
  let metadata;
  try {
    metadata = JSON.parse(match[1]);
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
      throw new Error("Invalid metadata shape");
  } catch {
    throw new UiportError(
      "ARTIFACT_DAMAGED",
      `The metadata of the exported section is not valid JSON: ${file}`,
    );
  }
  // The metadata carries the number of assets the capture recorded; the
  // directory is the fallback for an artifact written before it did.
  let assets = Number.isInteger(metadata.assets) ? metadata.assets : undefined;
  if (assets === undefined)
    try {
      assets = (await fs.readdir(path.join(options.directory, "assets")))
        .length;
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
