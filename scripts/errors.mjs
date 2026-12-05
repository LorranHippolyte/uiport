// The failures a caller can act on. Every error carries a stable code and a
// hint, so a script can branch on the code and a person knows what to do.
export const CODES = {
  USAGE_INVALID: "The arguments of the command are not valid.",
  BROWSER_NOT_FOUND:
    "No supported browser was found. Run `uiport browser install`, or set UIPORT_BROWSER_PATH.",
  OUTPUT_NOT_EMPTY:
    "The output directory already has files. Choose a new directory or empty it.",
  SELECTOR_NOT_FOUND:
    "The selector matched no element. Inspect the page and check the selector.",
  SELECTOR_AMBIGUOUS:
    "The selector matched more than one element. Narrow it, or capture the whole page with `--selector body`.",
  TIMEOUT:
    "The operation exceeded its deadline. Raise `--timeout` or reduce `--viewports`.",
  PRE_JS_FAILED:
    "The --pre-js script threw an error on the source page. Check the script or selector.",
  CANCELLED: "The operation was cancelled.",
  SOURCE_UNREACHABLE:
    "The source page could not be loaded. Check the address and that the page is reachable.",
  ARTIFACT_MISSING:
    "The directory has no exported section. Run `uiport capture` first.",
  ARTIFACT_DAMAGED:
    "The exported section is incomplete: it has no UIport metadata or no extraction root. Capture it again.",
  COMPARISON_TOO_LARGE:
    "The section exceeds the 20 megapixel comparison limit. Compare a narrower section or a single viewport.",
  INTERNAL: "The operation failed for an unexpected reason.",
};

export class UiportError extends Error {
  /**
   * @param {keyof typeof CODES} code
   * @param {string} message
   * @param {{cause?: unknown, hint?: string}} [options]
   */
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "UiportError";
    this.code = code;
    this.hint = options.hint || CODES[code];
  }
}

/**
 * @param {unknown} error
 * @returns {{code: string, message: string, hint: string}}
 */
export function describeError(error) {
  if (error instanceof UiportError)
    return {
      code: error.code,
      message: error.message,
      hint: error.hint,
    };
  const message = String(error?.message || error || "Operation failed").split(
    /[\r\n]/,
    1,
  )[0];
  return { code: "INTERNAL", message, hint: CODES.INTERNAL };
}
