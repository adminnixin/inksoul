import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from './runner.mjs';
import { GLStampRasterizer } from '../src/backend/gl/gl-stamp.ts';
import { graphitePaper, graphiteDeposit, PAPER_SIZE } from '../src/backend/gl/graphite-paper.ts';
import { SoftGl2Port } from '../src/backend/soft-gl2-port.ts';
import { resolveBrush } from '../src/common/resolved-brush.ts';
import { makeBrush, brushFromJSON, brushToJSON } from '../src/brushes.ts';
import { FORMAT } from '../src/backend/format/migrate.ts';

const specs = JSON.parse(readFileSync(new URL('../builtin-brushes.json', import.meta.url), 'utf8'));
const material = { hardness: 0.8, color: [0.1, 0.2, 0.3], buildup: false, paperGrain: true };
const dabs = [248, 255, 262, 269].map(column => ({ x: column, y: 258, size: 38, alpha: 0.37 }));
function pixels(port, raster, stamps, shape, left, top, width, height, clip) {
  const frame = raster.rasterize(stamps, shape, left, top, width, height, clip);
  try { return port.readPixels(frame, 0, 0, width, height); }
  finally { port.returnFBO(frame); }
}

describe('材质铅笔', () => {
  it('指定的五支纸纹笔可通过 JSON 往返，原有普通铅笔和不支持的工具保持原样', () => {
    const grainIds = ['charcoal', 'dry-rake', 'graphite', 'mechanical', 'pastel'].map(id => 'default-brush-' + id);
    assert.deepEqual(specs.filter(entry => entry.args?.paperGrain === true).map(entry => entry.id).sort(), grainIds);
    for (const spec of specs) {
      const preset = makeBrush({ id: spec.id, name: spec.name, tool: spec.tool, ...spec.args });
      assert.equal(resolveBrush({ preset }).paperGrain, grainIds.includes(spec.id));
      if (!grainIds.includes(spec.id)) assert(!('paperGrain' in preset.shape));
      else {
        const json = brushToJSON(preset), copy = brushFromJSON(json);
        assert.equal(JSON.parse(json).minor, FORMAT.brush.minor);
        assert.equal(JSON.parse(brushToJSON({ ...preset, version: 1, minor: 8 })).minor, 8);
        assert.notEqual(copy.id, preset.id); assert.deepEqual(copy.shape, preset.shape);
        assert.equal(copy.opaCoeff, preset.opaCoeff); assert.equal(resolveBrush({ preset: copy }).paperGrain, true);
      }
    }
    for (const preset of [{ pixelMode: true, shape: { paperGrain: true } }, { tool: 'eraser', shape: { paperGrain: true } }, { shape: { paperGrain: 'true' } }]) assert.equal(resolveBrush({ preset }).paperGrain, false);
  });
  it('同一纸纹随落墨量单调填深，轻压保留纸白，重压仍有深浅', () => {
    const paper = graphitePaper(); assert.equal(paper.length, PAPER_SIZE ** 2);
    let exposed = 0, heavySum = 0, lightSum = 0, neighbors = 0, distant = 0;
    for (let index = 0; index < paper.length; index++) {
      const depth = paper[index] / 255, light = graphiteDeposit(0.344, depth), medium = graphiteDeposit(0.60, depth), heavy = graphiteDeposit(0.918, depth);
      assert(light >= 0 && light <= medium && medium <= heavy && heavy <= 1);
      assert.equal(graphiteDeposit(0, depth), 0);
      if (light === 0) exposed++;
      lightSum += light; heavySum += heavy;
      neighbors += Math.abs(paper[index] - paper[(index + 1) % paper.length]);
      distant += Math.abs(paper[index] - paper[(index + 1931) % paper.length]);
    }
    assert(exposed / paper.length > 0.18 && exposed / paper.length < 0.65);
    assert(heavySum > lightSum * 3); assert(neighbors < distant * 0.92);
    assert(graphiteDeposit(0.9, 0.85) < graphiteDeposit(0.9, 0.15));
  });
  it('跨越纹理接缝时，全页预览、局部提交、改变画框原点与剪裁的对应像素完全一致', () => {
    const port = new SoftGl2Port(), raster = new GLStampRasterizer(port);
    const full = pixels(port, raster, dabs, material, 0, 0, 300, 288, { x: 219, y: 229, w: 73, h: 56 });
    const part = pixels(port, raster, dabs, material, 226, 235, 64, 49);
    for (let row = 0; row < 49; row++) assert.deepEqual(part.slice(row * 256, (row + 1) * 256), full.slice(((235 + row) * 300 + 226) * 4, ((235 + row) * 300 + 290) * 4));
    assert(part.some(channel => channel > 0)); raster.releasePaper();
  });
  it('旧笔不分配纸纹；同一图形机房复用纹理，释放后重建不改变笔迹', () => {
    const port = new SoftGl2Port(), raster = new GLStampRasterizer(port);
    const upload = port.uploadTexture.bind(port), remove = port.deleteTexture.bind(port);
    let uploads = 0, deletes = 0;
    port.uploadTexture = (...args) => { uploads++; return upload(...args); };
    port.deleteTexture = handle => { deletes++; remove(handle); };
    const render = shape => pixels(port, raster, dabs, shape, 230, 237, 64, 48);
    const plain = { ...material, paperGrain: false };
    const before = render(plain); assert.equal(uploads, 0);
    const active = render(material); assert.notDeepEqual(active, before);
    assert.deepEqual(render(material), active); assert.equal(uploads, 1);
    assert.deepEqual(render(plain), before);
    raster.releasePaper(); raster.releasePaper(); assert.equal(deletes, 1);
    assert.deepEqual(render(material), active); assert.equal(uploads, 2); raster.releasePaper();
  });
});
