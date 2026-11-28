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
