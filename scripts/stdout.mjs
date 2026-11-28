// Route whatever is written to stdout to another stream while the returned
// function has not been called. A capture or a validation writes exactly one
// JSON document to stdout, and the document itself is written after the
// restore. This is the safety net for the output contract; the diagnostics of
// the source are suppressed where they are produced.
export function guardStdout(target = process.stderr) {
  const original = process.stdout.write;
  process.stdout.write = (chunk, encoding, callback) =>
    target.write(chunk, encoding, callback);
  return () => {
    process.stdout.write = original;
  };
}
