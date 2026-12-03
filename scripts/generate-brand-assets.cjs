// Deterministic vector and Windows icon generation; no image service or dependencies.
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const brand = require("../branding/brand.json");
const folder = path.resolve(__dirname, "../branding");
const shapes = [
  { type: "round", x: 8, y: 8, w: 240, h: 240, r: 52, color: brand.navy },
  {
    type: "polygon",
    points: [
      [38, 104],
      [128, 62],
      [218, 104],
      [128, 146],
    ],
    color: brand.gold,
  },
  {
    type: "polygon",
    points: [
      [70, 132],
      [128, 160],
      [186, 132],
      [186, 172],
      [128, 198],
      [70, 172],
    ],
    color: brand.gold,
  },
  {
    type: "polygon",
    points: [
      [213, 108],
      [220, 108],
      [220, 164],
      [213, 164],
    ],
    color: brand.gold,
  },
  { type: "circle", x: 216.5, y: 172, r: 9, color: brand.gold },
];
function svg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">${shapes.map((s) => (s.type === "round" ? `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="${s.r}" fill="${s.color}"/>` : s.type === "circle" ? `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${s.color}"/>` : `<polygon points="${s.points.map((p) => p.join(",")).join(" ")}" fill="${s.color}"/>`)).join("")}</svg>\n`;
}
function inside(s, x, y) {
  if (s.type === "circle") return (x - s.x) ** 2 + (y - s.y) ** 2 <= s.r ** 2;
  if (s.type === "round") {
    if (x < s.x || x > s.x + s.w || y < s.y || y > s.y + s.h) return false;
    const cx = Math.max(s.x + s.r, Math.min(x, s.x + s.w - s.r)),
      cy = Math.max(s.y + s.r, Math.min(y, s.y + s.h - s.r));
    return (x - cx) ** 2 + (y - cy) ** 2 <= s.r ** 2;
  }
  let hit = false;
  for (let i = 0, j = s.points.length - 1; i < s.points.length; j = i++) {
    const [a, b] = s.points[i],
      [c, d] = s.points[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
  }
  return hit;
}
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type),
    head = Buffer.alloc(4),
    tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  tail.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([head, name, data, tail]);
}
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const colors = new Map(
    shapes.map((s) => [
      s.color,
      [1, 3, 5].map((i) => parseInt(s.color.slice(i, i + 2), 16)),
    ]),
  );
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let samples = 0;
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++) {
          const px = ((x + (sx + 0.5) / 4) * 256) / size,
            py = ((y + (sy + 0.5) / 4) * 256) / size;
          const shape = shapes.findLast((s) => inside(s, px, py));
          if (shape) {
            const c = colors.get(shape.color);
            c.forEach((v, i) => (sum[i] += v));
            samples++;
          }
        }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      sum.forEach(
        (v, i) => (raw[offset + i] = samples ? Math.round(v / samples) : 0),
      );
      raw[offset + 3] = Math.round((samples / 16) * 255);
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const sizes = [16, 32, 48, 64, 128, 256],
  images = sizes.map(png),
  header = Buffer.alloc(6),
  entries = [];
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
sizes.forEach((size, i) => {
  const row = Buffer.alloc(16);
  row[0] = row[1] = size === 256 ? 0 : size;
  row.writeUInt16LE(1, 4);
  row.writeUInt16LE(32, 6);
  row.writeUInt32LE(images[i].length, 8);
  row.writeUInt32LE(offset, 12);
  offset += images[i].length;
  entries.push(row);
});
fs.writeFileSync(path.join(folder, "icon.svg"), svg());
fs.writeFileSync(path.join(folder, "icon.png"), images.at(-1));
fs.writeFileSync(
  path.join(folder, "icon.ico"),
  Buffer.concat([header, ...entries, ...images]),
);
