import { encodeFrozenOra, type FrozenOra, type WorkerReply } from "./frozen-ora.ts";

// Classic worker. Use the same local ZIP implementation as index.html.
const scope = globalThis as unknown as {
  importScripts(url: string): void;
  postMessage(reply: WorkerReply): void;
  onmessage: (message: MessageEvent<FrozenOra>) => void;
};
scope.importScripts("../vendor/zip-js/zip-full.min.js");
scope.onmessage = async ({ data }) => {
  try { scope.postMessage(await encodeFrozenOra(data)); }
  catch (err) { scope.postMessage({ error: String(err) }); }
};
scope.postMessage({ ready: true });
