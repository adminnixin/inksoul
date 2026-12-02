import { BrushEngine } from "./backend/brush.ts";
import { GlRoom } from "./backend/gl/gl-room.ts";
import { IndexTexture } from "./backend/gl/gpu-tile-pool.ts";
import { SoftGl2Port } from "./backend/soft-gl2-port.ts";
import type { ViewLeaf } from "./backend/workpiece/painting-view.ts";
import { DEFAULT_CONFIG } from "./common/current-brush-config.ts";
import type { Gl2Port } from "./common/gl2-port.ts";
import type { ResolvedBrush } from "./common/resolved-brush.ts";
import { resolveSmooth } from "./common/smooth-defaults.ts";
import { TILE_SIZE, tilesAcross, tilesDown } from "./common/tile-geometry.ts";
import { BrowserGl2Port } from "./shell/browser-gl2-port.ts";

type TrialTool = "brush" | "eraser";
type Stroke = NonNullable<ReturnType<BrushEngine["collectStamps"]>>;

// The trial has one local image and never registers a layer or an undo transaction.
const TRIAL_LAYER = 0;
const MAX_TRIAL_DIAMETER = 1000;

function finiteRange(value: number, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function trialSettings(brush: ResolvedBrush): ResolvedBrush {
  const defaults = DEFAULT_CONFIG;
  // Imported presets can contain invalid numbers. In particular, stepFor must stay finite.
  return {
    ...brush,
    size: finiteRange(brush.size, defaults.size, 1, MAX_TRIAL_DIAMETER),
    sizeCoeff: finiteRange(brush.sizeCoeff, defaults.sizeCoeff, -1, 1),
    spacing: finiteRange(brush.spacing, defaults.spacing, 0, 2),
    opacity: finiteRange(brush.opacity, defaults.opacity, 0, 1),
    flow: finiteRange(brush.flow, defaults.flow, 0, 1),
    opaCoeff: finiteRange(brush.opaCoeff, defaults.opaCoeff, -1, 1),
    flowCoeff: finiteRange(brush.flowCoeff, defaults.flowCoeff, -1, 1),
    pressureLPF: finiteRange(brush.pressureLPF, defaults.pressureLPF, 0, 200),
    shapeAspect: finiteRange(brush.shapeAspect, defaults.shapeAspect, 0.01, 1),
    shapeRotation: Number.isFinite(brush.shapeRotation) ? brush.shapeRotation : defaults.shapeRotation,
    hardness: finiteRange(brush.hardness, defaults.hardness, 0, 1),
    taperIn: finiteRange(brush.taperIn, defaults.taperIn, 0, 5),
    taperOut: finiteRange(brush.taperOut, defaults.taperOut, 0, 5),
    taperFloor: finiteRange(brush.taperFloor, defaults.taperFloor, 0, 1),
    streamline: finiteRange(brush.streamline, defaults.streamline, 0, 1),
    stabilization: finiteRange(brush.stabilization, defaults.stabilization, 0, 1),
  };
}

class TrialRasterizer {
  private readonly port: Gl2Port;
  private readonly width: number;
  private readonly height: number;
  private readonly room: GlRoom;
  private readonly index: IndexTexture;
  private readonly tileBytes = new Uint8Array(TILE_SIZE * TILE_SIZE * 4);
  private uploadedRevision = -1;

  constructor(port: Gl2Port, width: number, height: number) {
    this.port = port;
    this.width = width;
    this.height = height;
    this.room = new GlRoom(port, tilesAcross(width) * tilesDown(height));
    this.index = new IndexTexture(port, width, height);
    for (let ty = 0; ty < this.index.down; ty++) {
      for (let tx = 0; tx < this.index.across; tx++) {
        this.index.setSlice(tx, ty, ty * this.index.across + tx);
      }
    }
  }

  get contextUnavailable(): boolean {
    return this.port.isLost || this.port.generation !== 0
      || (this.port instanceof BrowserGl2Port && this.port.gl.isContextLost());
  }

  private uploadBase(pixels: Uint8ClampedArray, revision: number): void {
    if (this.uploadedRevision === revision) return;
    const { width, height, index, tileBytes } = this;
    for (let ty = 0; ty < index.down; ty++) {
      for (let tx = 0; tx < index.across; tx++) {
        const x = tx * TILE_SIZE, y = ty * TILE_SIZE;
        const rowBytes = Math.min(TILE_SIZE, width - x) * 4;
        for (let row = 0; row < Math.min(TILE_SIZE, height - y); row++) {
          const start = ((y + row) * width + x) * 4;
          tileBytes.set(pixels.subarray(start, start + rowBytes), row * TILE_SIZE * 4);
        }
        this.room.arena.uploadSlice(ty * index.across + tx, tileBytes);
      }
    }
    this.uploadedRevision = revision;
  }

  compose(base: Uint8ClampedArray, revision: number, stroke: Stroke): Uint8ClampedArray {
    this.uploadBase(base, revision);
    const { port, room, width, height } = this;
    try {
      // The same stamp raster, straight-alpha conversion and blend pass serve the document.
      room.setStampOverlay({
        ...stroke, layerId: TRIAL_LAYER, erase: stroke.mode === "erase", lockAlpha: false, selMask: null,
      }, width, height);
      const overlay = room.overlayDesc();
      if (!overlay) return base;
      const acc = room.comp.newAcc(width, height);
      try {
        room.comp.pass(room.arena, "overlay", this.index, null, "source-over", 1, null, acc, width, height, overlay);
        return new Uint8ClampedArray(port.readPixels(acc.read, 0, 0, width, height).buffer);
      } finally {
        port.returnFBO(acc.read);
        port.returnFBO(acc.write);
      }
    } finally {
      room.clearOverlay();
      room.releaseOverlayFBO();
    }
  }

  dispose(): void {
    this.index.dispose();
    this.room.dispose();
    this.port.clearPool();
    if (this.port instanceof BrowserGl2Port) {
      this.port.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  }
}

export class BrushTrialRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly width: number;
  private readonly height: number;
  private readonly context: CanvasRenderingContext2D;
  private readonly engine = new BrushEngine();
  private readonly target: ViewLeaf;
  private pixels: Uint8ClampedArray;
  private pixelStroke: Uint8ClampedArray | null = null;
  private stampBuffer = new Uint8ClampedArray(0);
  private rasterizer: TrialRasterizer | null = null;
  private strokeGutter = 0;
  private revision = 0;
  private disposed = false;

  /** The caller supplies the intrinsic pad dimensions before constructing the renderer. */
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.width = canvas.width;
    this.height = canvas.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The brush trial needs a 2D canvas.");
    this.context = context;
    this.pixels = new Uint8ClampedArray(this.width * this.height * 4);
    this.target = {
      docW: this.width,
      docH: this.height,
      lockAlpha: false,
      editRegionBytes: (x, y, w, h, edit) => this.editPixelStamp(x, y, w, h, edit),
    } as ViewLeaf;
  }

  reset(tool: TrialTool): void {
    if (this.disposed) return;
    this.cancel();
    this.pixels.fill(0);
    if (tool === "eraser") {
      const margin = Math.round(Math.min(this.width, this.height) / 24);
      for (let y = margin; y < this.height - margin; y++) {
        for (let x = margin; x < this.width - margin; x++) {
          const i = (y * this.width + x) * 4;
          this.pixels[i] = 62;
          this.pixels[i + 1] = 53;
          this.pixels[i + 2] = 50;
          this.pixels[i + 3] = 255;
        }
      }
    }
    this.revision++;
  }

  snapshot(): Uint8ClampedArray { return this.pixels.slice(); }

  restore(pixels: Uint8ClampedArray): void {
    if (this.disposed || pixels.length !== this.pixels.length) return;
    this.cancel();
    this.pixels.set(pixels);
    this.revision++;
  }

  begin(brush: ResolvedBrush, tool: TrialTool, x: number, y: number, pressure: number, time: number, nibAngle?: number): void {
    if (this.disposed || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this.cancel();
    const settings = trialSettings(brush);
    this.strokeGutter = Math.ceil(settings.size / 2) + 2;
    if (settings.pixelMode) this.pixelStroke = this.pixels.slice();
    const p = finiteRange(pressure, 0, 0, 1);
    this.engine.beginStroke(this.target, settings, this.clampPoint(x, this.width), this.clampPoint(y, this.height),
      p, tool === "eraser" ? "erase" : "brush", resolveSmooth(settings.streamline, settings.stabilization, 1),
      Number.isFinite(time) ? time : null, nibAngle);
  }

  move(x: number, y: number, pressure: number, time: number, nibAngle?: number): void {
    if (this.disposed || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const p = finiteRange(pressure, 0, 0, 1);
    this.engine.extendStroke(this.clampPoint(x, this.width), this.clampPoint(y, this.height), p,
      Number.isFinite(time) ? time : null, nibAngle);
  }

  end(): void {
    if (this.disposed) return;
    const stroke = this.engine.endStroke();
    const pixels = this.pixelStroke ?? (stroke ? this.compose(stroke) : this.pixels);
    if (pixels !== this.pixels) {
      this.pixels = pixels;
      this.revision++;
    }
    this.pixelStroke = null;
  }

  cancel(): void {
    this.engine.cancelStroke();
    this.pixelStroke = null;
  }

  paint(): void {
    if (this.disposed) return;
    const stroke = this.engine.collectStamps();
    const pixels = this.pixelStroke ?? (stroke ? this.compose(stroke) : this.pixels);
    this.context.putImageData(new ImageData(pixels, this.width, this.height), 0, 0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.rasterizer?.dispose();
    this.rasterizer = null;
    this.pixels = new Uint8ClampedArray(0);
    this.stampBuffer = new Uint8ClampedArray(0);
  }

  private clampPoint(value: number, size: number): number {
    // Allow a captured pointer to leave by a full radius before limiting its travel.
    return Math.max(-this.strokeGutter, Math.min(size + this.strokeGutter, value));
  }

  private editPixelStamp(x: number, y: number, w: number, h: number,
    edit: (bytes: Uint8ClampedArray, x: number, y: number) => void): void {
    const pixels = this.pixelStroke;
    if (!pixels) return;
    const x0 = Math.max(0, x), y0 = Math.max(0, y);
    const x1 = Math.min(this.width, x + w), y1 = Math.min(this.height, y + h);
    if (x0 >= x1 || y0 >= y1) return;
    const size = w * h * 4;
    // The engine expects its full stamp stride. Copy only the part on the pad.
    if (this.stampBuffer.length < size) this.stampBuffer = new Uint8ClampedArray(size);
    const stamp = this.stampBuffer, rowSize = (x1 - x0) * 4;
    for (let row = y0; row < y1; row++) {
      const src = (row * this.width + x0) * 4;
      stamp.set(pixels.subarray(src, src + rowSize), ((row - y) * w + x0 - x) * 4);
    }
    edit(stamp, x, y);
    for (let row = y0; row < y1; row++) {
      const src = ((row - y) * w + x0 - x) * 4;
      pixels.set(stamp.subarray(src, src + rowSize), (row * this.width + x0) * 4);
    }
  }

  private compose(stroke: Stroke): Uint8ClampedArray {
    if (!stroke.stamps.length || stroke.bw <= 0 || stroke.bh <= 0 || stroke.opacity === 0) return this.pixels;
    if (!this.rasterizer) {
      let port: Gl2Port;
      try { port = new BrowserGl2Port(this.canvas.ownerDocument.createElement("canvas")); }
      catch { port = new SoftGl2Port(); }
      this.rasterizer = new TrialRasterizer(port, this.width, this.height);
    }
    const rasterizer = this.rasterizer;
    if (!rasterizer.contextUnavailable) {
      try {
        const output = rasterizer.compose(this.pixels, this.revision, stroke);
        if (!rasterizer.contextUnavailable) return output;
      } catch (error) {
        if (!rasterizer.contextUnavailable) throw error;
      }
    }
    rasterizer.dispose();
    this.rasterizer = new TrialRasterizer(new SoftGl2Port(), this.width, this.height);
    return this.rasterizer.compose(this.pixels, this.revision, stroke);
  }
}
