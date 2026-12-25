/**
 * ラベルの PDF を組み立てる（仕様 9.3）。1ページに1枚、732 × 342 ドット（300 dpi）の白黒画像を実寸で置く。
 */
interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
export async function labelPdf(labels: Picture[]): Promise<Uint8Array<ArrayBuffer>> {
  const enc = new TextEncoder();
  const objects: Uint8Array[] = []; // 番号は 1 から
  const pageIds = labels.map((_, i) => 3 + i * 3);
  objects.push(enc.encode("<< /Type /Catalog /Pages 2 0 R >>"));
  objects.push(enc.encode(`<< /Type /Pages /Kids [${pageIds.map((n) => `${n} 0 R`).join(" ")}] /Count ${labels.length} >>`));
  for (const [i, image] of labels.entries()) {
    const id = pageIds[i]!;
    const w = (image.width / 300) * 72;
    const h = (image.height / 300) * 72;
    const bits = await deflate(toBits(image));
    const content = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /L Do Q`);
    objects.push(enc.encode(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /L ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`,
    ));
    objects.push(stream(
      `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode`,
      bits,
    ));
    objects.push(stream("", content));
  }
  return assemble(objects, enc);
}

/** 明るさ 140 を境に2値にし、1画素1ビットに詰める。1 が白。行はバイトの境目でそろえる。 */
function toBits({ width, height, data }: Picture): Uint8Array<ArrayBuffer> {
  const stride = Math.ceil(width / 8);
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const light = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
      if (light > 140) out[y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  return out;
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function stream(dict: string, bytes: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  return concat([enc.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`), bytes, enc.encode("\nendstream")]);
}

function assemble(objects: Uint8Array[], enc: TextEncoder): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [enc.encode("%PDF-1.4\n")];
  let at = parts[0]!.length;
  const offsets = objects.map((body, i) => {
    const start = at;
    const chunk = concat([enc.encode(`${i + 1} 0 obj\n`), body, enc.encode("\nendobj\n")]);
    parts.push(chunk);
    at += chunk.length;
    return start;
  });
  const n = objects.length + 1;
  const rows = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(enc.encode(
    `xref\n0 ${n}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`,
  ));
  return concat(parts);
}
