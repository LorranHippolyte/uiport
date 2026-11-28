import path from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticServer } from "./lib.mjs";

// The examples travel with the package, so a person can try the tool without
// choosing a page of their own first.
const directory = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples",
);

export async function examples(options) {
  const server = await startStaticServer(directory, options.port);
  const ready = {
    command: "examples",
    status: "ready",
    directory,
    url: server.url,
  };
  console.log(
    options.json
      ? JSON.stringify(ready)
      : `UIport serving the original examples at ${server.url}\nTry: uiport capture --url ${server.url}/responsive-hero/ --selector "#hero" --out ./hero\nPress Ctrl+C to stop.`,
  );
  await new Promise((resolve) => {
    const stop = async () => {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      await server.close();
      resolve();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return { command: "examples", status: "stopped" };
}
