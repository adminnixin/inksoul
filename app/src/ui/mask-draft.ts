// Keep the modal's scratch history separate from the workpiece until Apply.
// A stroke visits each tile once. A sheet-wide change uses strips, never an RGBA snapshot.
type Region = { x: number; y: number; w: number; h: number; gray: Uint8Array };
type Change = { regions: Region[]; bytes: number };
const TILE = 128;
const BUDGET = 32 * 1024 * 1024;
const MAX_STEPS = 64;

export class MaskDraft {
  private readonly width: number;
  private readonly height: number;
  private readonly rows: number;
  private readonly past: Change[] = [];
  private readonly future: Change[] = [];
  private drawing: Map<number, Region> | null = null;

  private readonly pen: CanvasRenderingContext2D;
  constructor(pen: CanvasRenderingContext2D) {
    this.pen = pen;
    this.width = pen.canvas.width;
    this.height = pen.canvas.height;
    this.rows = Math.max(1, Math.min(this.height, Math.floor(1024 * 1024 / this.width)));
  }
  get canUndo(): boolean { return !this.drawing && this.past.length > 0; }
  get canRedo(): boolean { return !this.drawing && this.future.length > 0; }

  private read(x: number, y: number, w: number, h: number, gray = new Uint8Array(w * h)): Region {
    const { data } = this.pen.getImageData(x, y, w, h);
    for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4];
    return { x, y, w, h, gray };
  }
  private put(region: Region, scratch?: ImageData): void {
    const { x, y, w, h, gray } = region;
    const image = scratch ?? this.pen.createImageData(w, h);
    const rgba = image.data;
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
      rgba[j] = rgba[j + 1] = rgba[j + 2] = gray[i];
      rgba[j + 3] = 255;
    }
    this.pen.putImageData(image, x, y, 0, 0, w, h);
  }
  private strips(fn: (y: number, h: number) => void): void {
    for (let y = 0; y < this.height; y += this.rows) fn(y, Math.min(this.rows, this.height - y));
  }
  show(bytes: Uint8Array): void {
    const w = this.width, image = this.pen.createImageData(w, this.rows);
    this.strips((y, h) => this.put({ x: 0, y, w, h, gray: bytes.subarray(y * w, (y + h) * w) }, image));
  }
  snapshot(): Uint8Array {
    const w = this.width, bytes = new Uint8Array(w * this.height);
    this.strips((y, h) => this.read(0, y, w, h, bytes.subarray(y * w, (y + h) * w)));
    return bytes;
  }
  private push(regions: Region[]): void {
    if (!regions.length) return;
    this.future.length = 0;
    this.past.push({ regions, bytes: regions.reduce((n, r) => n + r.gray.byteLength, 0) });
    let used = this.past.reduce((n, c) => n + c.bytes, 0);
    while (this.past.length > 1 && (this.past.length > MAX_STEPS || used > BUDGET)) used -= this.past.shift()!.bytes;
  }
  checkpoint(): void {
    const regions: Region[] = [];
    this.strips((y, h) => regions.push(this.read(0, y, this.width, h)));
    this.push(regions);
  }
  begin(): void { this.drawing = new Map(); }
  touch(x0: number, y0: number, x1: number, y1: number, radius: number): void {
    if (!this.drawing) return;
    const halo = Math.ceil(radius) + 2;
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(1, Math.min(1024, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / TILE)));
    // Split long diagonal segments so that jumping across the page never reads its entire bounding box.
    for (let i = 1; i <= steps; i++) {
      const ax = x0 + dx * (i - 1) / steps, ay = y0 + dy * (i - 1) / steps;
      const bx = x0 + dx * i / steps, by = y0 + dy * i / steps;
      const left = Math.max(0, Math.floor((Math.min(ax, bx) - halo) / TILE) * TILE);
      const top = Math.max(0, Math.floor((Math.min(ay, by) - halo) / TILE) * TILE);
      const right = Math.min(this.width, Math.max(ax, bx) + halo);
      const bottom = Math.min(this.height, Math.max(ay, by) + halo);
      for (let y = top; y < bottom; y += TILE) for (let x = left; x < right; x += TILE) {
        const key = y * this.width + x;
        if (!this.drawing.has(key)) this.drawing.set(key, this.read(x, y, Math.min(TILE, this.width - x), Math.min(TILE, this.height - y)));
      }
    }
  }
  end(cancel = false): void {
    if (!this.drawing) return;
    if (cancel) this.drawing.forEach(region => this.put(region));
    else this.push([...this.drawing.values()]);
    this.drawing = null;
  }
  replay(redo: boolean): void {
    if (this.drawing) return;
    const from = redo ? this.future : this.past, to = redo ? this.past : this.future;
    const change = from.pop();
    if (!change) return;
    for (let i = 0; i < change.regions.length; i++) {
      const r = change.regions[i];
      change.regions[i] = this.read(r.x, r.y, r.w, r.h);
      this.put(r);
    }
    to.push(change);
  }
}
