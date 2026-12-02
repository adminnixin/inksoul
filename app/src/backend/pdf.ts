import { zlibSync } from "../../vendor/fflate/fflate.esm.js";
import type { RgbaPlane } from "./png-codec.ts";

// A single print page. Keep the artwork's pixels and place the image in PDF points.
const PT_PER_MM = 72 / 25.4;
const MARGIN = 10 * PT_PER_MM;
const points = (value: number) => value.toFixed(5);

function pdfStream(dictionary: string, data: Blob): Blob {
  return new Blob([`<< ${dictionary} /Length ${data.size} >>\nstream\n`, data, "\nendstream"]);
}

/** The export pipeline has already composited, cropped and flattened this plane. */
export async function encodeA4Pdf({ data, w, h }: RgbaPlane): Promise<Blob> {
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || data.length !== w * h * 4) {
    throw new RangeError("Invalid PDF image dimensions");
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let src = 0, dst = 0; src < data.length; src += 4, dst += 3) {
    rgb[dst] = data[src];
    rgb[dst + 1] = data[src + 1];
    rgb[dst + 2] = data[src + 2];
  }
  const compressed = typeof CompressionStream === "function"
    ? await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"))).blob()
    : new Blob([zlibSync(rgb)]);

  const pageW = (w > h ? 297 : 210) * PT_PER_MM;
  const pageH = (w > h ? 210 : 297) * PT_PER_MM;
  const scale = Math.min((pageW - 2 * MARGIN) / w, (pageH - 2 * MARGIN) / h);
  const drawW = w * scale, drawH = h * scale;
  const x = (pageW - drawW) / 2, y = (pageH - drawH) / 2;
  const draw = `q\n${points(drawW)} 0 0 ${points(drawH)} ${points(x)} ${points(y)} cm\n/Art Do\nQ\n`;
  // These five indirect objects are numbered in order. Only the image stream is binary.
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${points(pageW)} ${points(pageH)}] /Resources << /XObject << /Art 4 0 R >> >> /Contents 5 0 R >>`,
    pdfStream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, compressed),
    pdfStream("", new Blob([draw])),
  ];
  const header = new Blob(["%PDF-1.4\n%", new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3]), "\n"]);
  const parts: BlobPart[] = [header];
  const offsets = ["0000000000 65535 f \n"];
  let offset = header.size;
  for (const [index, body] of objects.entries()) {
    const object = new Blob([`${index + 1} 0 obj\n`, body, "\nendobj\n"]);
    offsets.push(`${String(offset).padStart(10, "0")} 00000 n \n`);
    parts.push(object);
    offset += object.size;
  }
  parts.push(`xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
