// Draws the placeholder app icon (brand gradient, rounded square) and the
// monochrome menu-bar template icon, then runs `tauri icon` to make the set.
//
//   cd apps/desktop && bun src-tauri/scripts/make-icons.ts
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ICONS = join(import.meta.dir, "..", "icons");

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}

/** Signed distance to a rounded rectangle centred at (cx, cy). */
function roundRectDist(x: number, y: number, cx: number, cy: number, hw: number, hh: number, r: number) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const hex = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const STOPS = ["#7FD8F5", "#9FA8FF", "#E7A6E0", "#FFC59E"].map(hex);

function gradient(t: number): number[] {
  const seg = Math.min(STOPS.length - 2, Math.floor(t * (STOPS.length - 1)));
  const f = t * (STOPS.length - 1) - seg;
  return STOPS[seg]!.map((a, i) => a + (STOPS[seg + 1]![i]! - a) * f);
}

// App icon: 1024², macOS grid (824 px body, 185 px corner radius), diagonal gradient,
// three white "lane" bars.
function appIcon(size = 1024): Buffer {
  const px = new Uint8Array(size * size * 4);
  const c = size / 2;
  const half = (size * 824) / 1024 / 2;
  const radius = (size * 185) / 1024;
  const bars = [
    { y: -0.22, w: 0.5 },
    { y: 0, w: 0.34 },
    { y: 0.22, w: 0.42 },
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = roundRectDist(x + 0.5, y + 0.5, c, c, half, half, radius);
      const a = Math.min(1, Math.max(0, 0.5 - d));
      if (a <= 0) continue;
      const t = Math.min(1, Math.max(0, ((x - (c - half)) + (y - (c - half))) / (4 * half)));
      let [r, g, b] = gradient(t);
      // bars
      for (const bar of bars) {
        const bw = half * bar.w;
        const bh = half * 0.075;
        const bx = c - half * 0.5 + bw; // bars share a left edge
        const by = c + half * bar.y * 2;
        const bd = roundRectDist(x + 0.5, y + 0.5, bx, by, bw, bh, bh);
        const ba = Math.min(1, Math.max(0, 0.5 - bd)) * 0.92;
        r = r! + (255 - r!) * ba;
        g = g! + (255 - g!) * ba;
        b = b! + (255 - b!) * ba;
      }
      const i = (y * size + x) * 4;
      px[i] = r!;
      px[i + 1] = g!;
      px[i + 2] = b!;
      px[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, size, px);
}

// Tray template: black + alpha only (macOS tints it). Three left-aligned bars.
function trayIcon(size: number): Buffer {
  const px = new Uint8Array(size * size * 4);
  const s = size / 22;
  const bars = [
    { y: 6, w: 14 },
    { y: 11, w: 9 },
    { y: 16, w: 12 },
  ];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let a = 0;
      for (const bar of bars) {
        const hw = (bar.w * s) / 2;
        const hh = 1.25 * s;
        const d = roundRectDist(x + 0.5, y + 0.5, 4 * s + hw, bar.y * s, hw, hh, hh);
        a = Math.max(a, Math.min(1, Math.max(0, 0.5 - d)));
      }
      px[(y * size + x) * 4 + 3] = Math.round(a * 255);
    }
  }
  return png(size, size, px);
}

mkdirSync(ICONS, { recursive: true });
const src = join(ICONS, "source.png");
writeFileSync(src, appIcon());
writeFileSync(join(ICONS, "tray.png"), trayIcon(22));
writeFileSync(join(ICONS, "tray@2x.png"), trayIcon(44));

const proc = Bun.spawnSync(["bunx", "tauri", "icon", src, "-o", ICONS], {
  cwd: join(import.meta.dir, "..", ".."),
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(proc.exitCode ?? 0);
