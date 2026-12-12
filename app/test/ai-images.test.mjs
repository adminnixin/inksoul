import assert from "node:assert/strict";
import { describe, it } from "./runner.mjs";
import { openAIProvider } from "../src/ai-images.ts";
import { prepareEdit, placeEdit } from "../src/ai-selection.ts";
import { decodePngToBytes } from "../src/backend/png-codec.ts";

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

describe("AI local selection boundaries", () => {
  const region = (x, y, w, h, coverage) => ({
    bboxX: x, bboxY: y, bboxW: w, bboxH: h,
    materializeMaskRegion(...rect) {
      assert.deepEqual(rect, [x, y, w, h]);
      return coverage.slice();
    },
  });
  it("strips padding and preserves exact offsets, protected holes, soft coverage and RGBA mask", async () => {
    const data = new Uint8ClampedArray(15 * 12 * 4).fill(255);
    const plane = { w: 15, h: 12, data };
    const coverage = new Uint8Array(32).fill(255);
    coverage[9] = 0; coverage[10] = 63;
    const sel = region(4, 5, 8, 4, coverage);
    const result = await prepareEdit(plane, sel, "1024x1024", false);
    assert.deepEqual(result.mapping.fitted, { x: 0, y: 256, w: 1024, h: 512 });
    const mask = Buffer.from(result.png.mask, "base64");
    assert.equal(mask[25], 6);
    const alpha = (await decodePngToBytes(mask)).data;
    assert.equal(alpha[3], 255);
    assert.equal(alpha[4 * (420 * 1024 + 175) + 3], 255);
    assert.equal(alpha[4 * (420 * 1024 + 345) + 3], 0);
    data.set([127, 19, 31, 255], 4 * (6 * 15 + 5));
    const changedSecret = await prepareEdit(plane, sel, "1024x1024", false);
    assert.deepEqual(changedSecret.png, result.png);
    const reply = new Uint8ClampedArray(1024 * 1024 * 4).fill(255);
    reply.fill(127, 1024 * 256 * 4, 1024 * 768 * 4);
    const placed = placeEdit({ w: 1024, h: 1024, data: reply }, result.mapping);
    assert.deepEqual(placed.rect, { x: 4, y: 5, w: 8, h: 4 });
    for (let i = 0; i < coverage.length; i++) {
      const rgb = coverage[i] ? 127 : 0;
      assert.deepEqual([...placed.bytes.slice(i * 4, i * 4 + 4)], [rgb, rgb, rgb, Math.round(127 * coverage[i] / 255)]);
    }
    assert.throws(() => placeEdit(plane, result.mapping), /invalid-image/);
  });
  it("redacts before shrinking and hides the RGB of transparent pixels, including within mixed samples", async () => {
    const data = new Uint8ClampedArray(2048 * 2 * 4);
    const plane = { w: 2048, h: 2, data };
    const coverage = new Uint8Array(4096);
    const sel = region(0, 0, 2048, 2, coverage);
    await assert.rejects(prepareEdit(plane, sel, "1024x1024", false), /invalid-request/);
    coverage[0] = coverage[2] = coverage[4095] = 255;
    data.set([27, 90, 210, 255]);
    const before = await prepareEdit(plane, sel, "1024x1024", false);
    data.set([1, 254, 45, 255, 223, 33, 128, 0], 4);
    const after = await prepareEdit(plane, sel, "1024x1024", false);
    assert.deepEqual(after.png, before.png);
    const rgba = (await decodePngToBytes(Buffer.from(after.png.image, "base64"))).data;
    const i = 4 * (511 * 1024);
    assert.deepEqual([...rgba.slice(i, i + 8)], [27, 90, 210, 255, 242, 242, 242, 255]);
  });
});
