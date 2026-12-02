import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from './runner.mjs';
import { GLStampRasterizer } from '../src/backend/gl/gl-stamp.ts';
import { SoftGl2Port } from '../src/backend/soft-gl2-port.ts';
import { resolveBrush } from '../src/common/resolved-brush.ts';
import { makeBrush, brushToJSON, brushFromJSON } from '../src/brushes.ts';
import { FORMAT } from '../src/backend/format/migrate.ts';

const specs = JSON.parse(readFileSync(new URL('../builtin-brushes.json', import.meta.url), 'utf8'));
const preset = specs.find(spec => spec.id === 'default-brush-watercolor');
const wash = { hardness: 0.34, color: [0.18, 0.40, 0.56], buildup: false, wetEdge: true };
const dab = (x, y, alpha = 1) => ({ x, y, size: 34, alpha });
const strip = (y, alpha) => Array.from({ length: 37 }, (_, index) => dab(219 + index * 2, y, alpha));
function render(stamps, shape = wash, bounds = [201, 220, 110, 68], clip) {
  const port = new SoftGl2Port(), raster = new GLStampRasterizer(port);
  const [ox, oy, w, h] = bounds, frame = raster.rasterize(stamps, shape, ox, oy, w, h, clip);
  try { return port.readPixels(frame, 0, 0, w, h); }
  finally { port.returnFBO(frame); raster.releasePaper(); }
}
const alphaAt = (bytes, x, y) => bytes[((y - 220) * 110 + x - 201) * 4 + 3];

describe('湿边水彩', () => {
  it('内置笔、未盖拍的旧笔草稿与较新预设均可往返，擦除和像素笔使用常规合成', () => {
    assert.equal(specs.filter(spec => spec.args.compositeMode === 'watercolor').length, 1);
    const source = makeBrush({ id: preset.id, name: preset.name, tool: preset.tool, ...preset.args });
    const json = brushToJSON(source), clone = brushFromJSON(json);
    assert.equal(JSON.parse(json).minor, FORMAT.brush.minor); assert.notEqual(source.id, clone.id);
    assert.equal(resolveBrush({ preset: clone }).compositeMode, 'watercolor');
    assert.equal(JSON.parse(brushToJSON({ ...source, version: 1, minor: 8 })).minor, 8);
    for (const incompatible of [{ pixelMode: true }, { tool: 'eraser' }, { tool: 'smudge' }]) {
      assert.equal(resolveBrush({ preset: { ...source, ...incompatible } }).compositeMode, 'wash');
    }
    assert.equal(resolveBrush({ preset: { version: 1, minor: 1, shape: { paperGrain: true } } }).compositeMode, 'wash');
  });
  it('一道水洗的外沿深于中心，浅压减淡，抬笔前原路折返不会留下连续印圈', () => {
    const one = strip(252, 0.8), pixels = render(one);
    const center = alphaAt(pixels, 256, 252), rim = alphaAt(pixels, 256, 262);
    assert(center > 40 && center < 90); assert(rim > center * 1.7); assert.equal(alphaAt(pixels, 256, 271), 0);
    assert.deepEqual(render([...one, ...one.toReversed()]), pixels);
    const light = render(strip(252, 0.32)); assert(alphaAt(light, 256, 252) < center * 0.5);
    const ordinary = render(one, { ...wash, wetEdge: false });
    assert(alphaAt(ordinary, 256, 252) > alphaAt(ordinary, 256, 262));
  });
  it('连笔铺色会消除内部旧水痕，裁切、局部写回和跨越纸纹接缝逐像素一致', () => {
    const top = strip(250, 0.8), bottom = strip(261, 0.8);
    const one = render(top), joined = render([...top, ...bottom]);
    assert(alphaAt(joined, 254, 260) < alphaAt(one, 254, 260) * 0.72);
    const full = render([...top, ...bottom], wash, [0, 0, 320, 288], { x: 201, y: 220, w: 110, h: 68 });
    for (let y = 0; y < 68; y++) {
      const i = ((y + 220) * 320 + 201) * 4;
      assert.deepEqual(joined.subarray(y * 440, (y + 1) * 440), full.subarray(i, i + 440));
    }
  });
});
