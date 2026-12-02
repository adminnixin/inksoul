import assert from "node:assert/strict";
import { describe, it } from "./runner.mjs";
import { openAIProvider } from "../src/ai-images.ts";

const options = { prompt: "Ink on paper", size: "1024x1024", quality: "low", moderation: "auto" };
describe("AI provider cancellation", () => {
  it("cancelling during reservation releases it without submitting a generation", async () => {
    const controller = new AbortController(), calls = [];
    let reserved;
    const provider = openAIProvider(async (command, args) => {
      calls.push([command, args]);
      if (command === "ai_prepare") return new Promise(resolve => { reserved = resolve; });
    });
    const result = provider.generate(options, controller.signal);
    controller.abort(); reserved("old");
    await assert.rejects(result, { name: "AbortError" });
    assert.deepEqual(calls, [["ai_prepare", undefined], ["ai_cancel", { id: "old" }]]);
  });
  it("an aborted generation discards a late success and signals native cancellation", async () => {
    const controller = new AbortController(), calls = [];
    let respond;
    const provider = openAIProvider(async (command, args) => {
      calls.push([command, args]);
      if (command === "ai_prepare") return "active";
      if (command === "ai_generate") return new Promise(resolve => { respond = resolve; });
    });
    const result = provider.generate(options, controller.signal);
    await Promise.resolve();
    controller.abort();
    await assert.rejects(result, { name: "AbortError" });
    assert.deepEqual(calls.at(-1), ["ai_cancel", { id: "active" }]);
    respond(new ArrayBuffer(8));
    assert.equal(calls.filter(([command]) => command === "ai_generate").length, 1);
  });
});
