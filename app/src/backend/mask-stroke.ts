// A mask stroke owns one normal workpiece token. The live compositor uses
// the existing brush overlay but blends its coverage into the gray plane.
// The original leaf is never offered as a writable brush target.
import type { BrushEngine } from "./brush.ts";
import type { StampCollect } from "./stroke-session.ts";
import type { Selection } from "./selection.ts";
import { LayerPixels } from "./tiles/tile-layer.ts";
import type { ViewLeaf } from "./workpiece/painting-view.ts";
import type { PaintingWorkpiece } from "./workpiece/painting-workpiece.ts";
import type { WriteToken } from "./workpiece/workpiece.ts";

type MaskStamps = StampCollect & { maskGray: number; maskPixels?: Uint8ClampedArray };
interface MaskStrokeOptions {
  wp: PaintingWorkpiece;
  layer: ViewLeaf;
  engine: BrushEngine;
  gray: number;
  pixel: boolean;
  selection: Selection | null;
  rasterize: (cs: MaskStamps) => Uint8ClampedArray | null;
  invalidate: () => void;
  onFailure: () => void;
}

export function maskRegionAfterStroke(
  mask: Uint8Array, stride: number, x: number, y: number, w: number, h: number,
  pixels: Uint8ClampedArray, gray: number, opacity: number, selection: Uint8Array | null,
): Uint8Array | null {
  if (pixels.length !== w*h*4 || (selection && selection.length !== w*h)) throw new Error("Invalid mask stroke");
  let changed = false;
  const result = new Uint8Array(w*h);
  for (let row=0, i=0; row<h; row++) {
    const start = (y+row)*stride+x;
    for (let col=0; col<w; col++, i++) {
      const old = mask[start+col];
      const coverage = pixels[i*4+3] / 255 * opacity * (selection ? selection[i] / 255 : 1);
      result[i] = Math.round(old + (gray-old) * coverage);
      if (result[i] !== old) changed = true;
    }
  }
  return changed ? result : null;
}

export class MaskStroke {
  readonly inPlace = false;
  readonly targets: readonly ViewLeaf[];
  private readonly token: WriteToken;
  private readonly pixels?: LayerPixels;
  private readonly opts: MaskStrokeOptions;
  constructor(opts: MaskStrokeOptions) {
    const { layer, wp } = opts;
    if (!layer.mask || !wp.layerTree) throw new Error("Missing layer mask");
    this.opts = opts;
    if (opts.pixel) this.pixels = new LayerPixels(layer.docW, layer.docH);
    const pixels = this.pixels;
    this.targets = [{
      id: layer.id, docW: layer.docW, docH: layer.docH, lockAlpha: false,
      editRegionBytes(x:number, y:number, w:number, h:number, edit: (buf: Uint8ClampedArray, x:number, y:number) => void) {
        if (!pixels || w<=0 || h<=0) return;
        const region = pixels.getRegion(x,y,w,h);
        edit(region,x,y);
        pixels.putRegion(x,y,w,h,region);
      },
    } as ViewLeaf];
    this.token = wp.begin("paintMask");
  }
  extend(x:number, y:number, p:number, t:number, angle?:number) { this.opts.engine.extendStroke(x,y,p,t,angle); }
  flushDirty() { return this.opts.engine.flushDirty(); }

  private coverage(cs: StampCollect | null): MaskStamps | null {
    const { layer, gray: maskGray } = this.opts;
    if (!this.pixels) return cs && cs.bw>0 && cs.bh>0 && cs.stamps.length ? { ...cs, layer, maskGray } : null;
    const b = this.pixels.contentBounds(true);
    if (!b) return null;
    return {
      layer, maskGray, maskPixels:this.pixels.getRegion(b.x,b.y,b.w,b.h),
      bx:b.x, by:b.y, bw:b.w, bh:b.h, stamps:[], shape:{hardness:1,color:[0,0,0],buildup:false},
      mode:"brush", opacity:1, blendMode:"source-over",
    };
  }

  collectStamps() { return this.coverage(this.opts.engine.collectStamps()); }

  end() {
    const { engine, rasterize, wp, layer, selection, gray } = this.opts;
    try {
      const cs = this.coverage(engine.endStroke());
      if (!cs || !cs.opacity) { this.token.cancel(); return; }
      const rgba = rasterize(cs);
      const mask = wp.layerTree!.leafById(layer.id)?.mask;
      if (!rgba || !mask || mask !== layer.mask) throw new Error("Mask readback unavailable");
      const { bx:x, by:y, bw:w, bh:h } = cs;
      const sel = selection?.materializeMaskRegion(x,y,w,h) ?? null;
      const next = maskRegionAfterStroke(mask,layer.docW,x,y,w,h,rgba,gray,cs.opacity,sel);
      if (!next) { this.token.cancel(); return; }
      wp.layerTree!.paintMask(layer.id,x,y,w,h,next);
      this.token.commit();
    } catch {
      if (this.token.open) this.token.cancel();
      this.opts.onFailure();
    } finally {
      this.pixels?.dispose();
      this.opts.invalidate();
    }
  }

  cancel() {
    try { this.opts.engine.cancelStroke(); }
    finally {
      if (this.token.open) this.token.cancel();
      this.pixels?.dispose();
      this.opts.invalidate();
    }
  }
}
