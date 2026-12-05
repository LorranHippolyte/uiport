// The contract between a capture and the validation of its result. The
// markers live here so that a rename cannot silently break one side: the
// validation reads the markers of the exported document, and an artifact that
// does not carry them is reported instead of being read as an empty one.
export const ROOT_ATTR = "data-uiport-root";
export const ROOT_VALUE = "true";
export const ID_ATTR = "data-uiport-id";
export const METADATA_ID = "uiport-metadata";
export const ANIMATIONS_ID = "uiport-animations";
export const BEHAVIOR = "not-tested";

// Artifacts exported before UIport used another marker. They are still
// accepted for validation, and the folder is never rewritten.
export const LEGACY_ROOT_ATTR = "data-effect-extractor-root";

/** Parses and validates the JSON payload carried in `#uiport-metadata`. */
export function parseExportMetadata(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Metadata must be a JSON object");
  if (parsed.limitations !== undefined) {
    if (
      !Array.isArray(parsed.limitations) ||
      !parsed.limitations.every(
        (item) =>
          item &&
          typeof item === "object" &&
          !Array.isArray(item) &&
          typeof item.code === "string" &&
          typeof item.message === "string",
      )
    )
      throw new Error(
        "Metadata limitations must be an array of code/message entries",
      );
  }
  if (
    parsed.assets !== undefined &&
    (!Number.isInteger(parsed.assets) || parsed.assets < 0)
  )
    throw new Error("Metadata assets must be a non-negative integer");
  if (
    parsed.elements !== undefined &&
    parsed.elements !== null &&
    (!Number.isInteger(parsed.elements) || parsed.elements < 0)
  )
    throw new Error("Metadata elements must be a non-negative integer");
  if (
    parsed.source !== undefined &&
    parsed.source !== null &&
    typeof parsed.source !== "string"
  )
    throw new Error("Metadata source must be a string");
  if (
    parsed.behavior !== undefined &&
    parsed.behavior !== null &&
    typeof parsed.behavior !== "string"
  )
    throw new Error("Metadata behavior must be a string");
  return {
    ...parsed,
    limitations: parsed.limitations
      ? parsed.limitations.map(({ code, message }) => ({ code, message }))
      : [],
  };
}
