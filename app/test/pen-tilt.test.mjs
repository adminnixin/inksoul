import { readFileSync } from 'node:fs';
import { describe, it, assert, eq } from './runner.mjs';
import { penTiltRotation, penNibRotation } from '../src/common/pen-tilt.ts';
import { resolveBrush } from '../src/common/resolved-brush.ts';
import { makeBrush, brushToJSON, brushFromJSON } from '../src/brushes.ts';
import { BrushEngine } from '../src/backend/brush.ts';

const specs = JSON.parse(readFileSync(new URL('../builtin-brushes.json', import.meta.url), 'utf8'));
const spec = specs.find(entry => entry.id === 'default-brush-tilt-flat');
const preset = makeBrush({ id: spec.id, name: spec.name, tool: spec.tool, ...spec.args });
const radians = degrees => degrees * Math.PI / 180;
const near = (actual, expected) => assert(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);
const sample = (tiltX, tiltY, pointerType = 'pen') => ({ pointerType, tiltX, tiltY });

function stroke(config, first, last) {
  const engine = new BrushEngine();
  engine.beginStroke({ docW: 160, docH: 100 }, resolveBrush({ preset: config, size: 42 }), 20, 50, 1, 'brush', { tau: 0, deadzone: 0 }, 0, first);
  engine.extendStroke(70, 50, 1, 10, last);
  engine.extendStroke(120, 50, 1, 20, last);
  return engine.endStroke().stamps;
}

describe('侧锋扁笔', () => {
  it('平面投影、斜向、象限和画布旋转', () => {
    near(penTiltRotation(sample(55, 0)), 0);
    near(penTiltRotation(sample(0, 55), radians(30)), radians(60));
    near(penTiltRotation(sample(-55, 0)), Math.PI);
    near(penTiltRotation(sample(60, 30)), Math.atan(1 / 3));
    near(penTiltRotation(sample(0, -90)), -Math.PI / 2);
  });
  it('鼠标、触控、直立及不可用数值使用预设角度', () => {
    for (const value of [sample(45, 0, 'mouse'), sample(0, 45, 'touch'), sample(0, 0), sample(0, NaN), sample(undefined, 0), sample(91, -12)]) eq(penTiltRotation(value), undefined);
    for (const stamp of stroke(preset)) near(stamp.rotation, radians(25));
  });
  it('侧锋是明确选择，原有固定笔刷、圆头和像素笔不消费倾斜', () => {
    const tilted = specs.filter(entry => entry.args?.followTilt === true).map(entry => entry.id).sort();
    eq(tilted.join(','), ['default-brush-charcoal', 'default-brush-dry-rake', 'default-brush-tilt-flat'].join(','));
    const fixed = makeBrush({ name: '固定', tool: 'brush', shapeKind: 'ellipse', rotation: 25 });
    assert(!('followTilt' in fixed.shape));
    for (const stamp of stroke(fixed, 0, Math.PI / 2)) assert(!('rotation' in stamp));
    for (const other of [{ ...preset, pixelMode: true }, { ...preset, shape: { kind: 'round', followTilt: true } }]) eq(resolveBrush({ preset: other }).followTilt, false);
  });
  it('沿笔迹插值，跨正负半周仍走椭圆短轴向路径', () => {
    const stamps = stroke(preset, radians(85), radians(-85));
    assert(stamps.length > 12);
    near(stamps[0].rotation, radians(85));
    near(Math.abs(stamps.at(-1).rotation), radians(85));
    assert(stamps.some(stamp => Math.abs(stamp.rotation) > radians(88)));
    assert(stamps.every(stamp => Math.abs(Math.sin(stamp.rotation)) > 0.98));
  });
  it('单笔 JSON 导入生成新标识，保留侧锋开关和原有笔尖', () => {
    const imported = brushFromJSON(brushToJSON(preset));
    assert(imported.id !== spec.id);
    eq(imported.name, '侧锋扁笔'); eq(imported.shape.followTilt, true);
    eq(imported.shape.aspect, 0.25); near(resolveBrush({ preset: imported }).shapeRotation, radians(25));
  });
});

describe('笔杆旋转', () => {
  const flat = makeBrush({ name: '旋锋', tool: 'brush', shapeKind: 'ellipse', rotation: 25, aspect: 0.2, followTwist: true });
  const brush = resolveBrush({ preset: flat });
  it('顺时针叠加到笔尖角度，有侧倾时先将屏幕方位转回画布坐标', () => {
    near(penNibRotation({ ...sample(55, 0), twist: 90 }, brush, radians(30)), radians(115));
    const both = { ...brush, followTilt: true };
    near(penNibRotation({ ...sample(0, 55), twist: 75 }, both, radians(30)), radians(135));
    near(penNibRotation({ ...sample(0, 55), twist: 0 }, both, radians(30)), radians(60));
    near(penNibRotation({ ...sample(0, 0), twist: 75 }, both, radians(30)), radians(100));
  });
  it('无旋转轴、鼠标和触摸使用原预设；圆形、像素和未开启的旧笔忽略旋转', () => {
    for (const twist of [0, undefined, NaN, -1, 360, Infinity, '90']) eq(penNibRotation({ ...sample(0, 0), twist }, brush), undefined);
    for (const pointerType of ['mouse', 'touch']) eq(penNibRotation({ ...sample(0, 55, pointerType), twist: 90 }, brush), undefined);
    for (const other of [preset, { ...flat, pixelMode: true }, { ...flat, shape: { ...flat.shape, kind: 'round' } }]) {
      const resolved = resolveBrush({ preset: other });
      eq(resolved.followTwist, false);
      eq(penNibRotation({ ...sample(0, 0), twist: 90 }, resolved), undefined);
    }
  });
  it('359° 到 1° 跨零时沿短弧插值；橡皮、单笔 JSON 保留该选项', () => {
    const angle = twist => penNibRotation({ ...sample(0, 0), twist }, brush);
    const stamps = stroke(flat, angle(359), angle(1));
    assert(stamps.length > 12);
    assert(stamps.every(s => Math.abs(Math.sin(s.rotation - radians(25))) < 0.019));
    near(Math.sin(stamps[0].rotation), Math.sin(radians(24)));
    near(Math.sin(stamps.at(-1).rotation), Math.sin(radians(26)));
    const copy = brushFromJSON(brushToJSON({ ...flat, tool: 'eraser' }));
    eq(copy.tool, 'eraser'); eq(copy.shape.followTwist, true); eq(resolveBrush({ preset: copy }).followTwist, true);
    assert(!('followTwist' in preset.shape)); assert(stroke(preset).every(s => s.rotation === radians(25)));
  });
});
