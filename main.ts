// main.ts — World News in One Image, 28 November 2026
// Draws a 1024x1024 newspaper front page summing up the day's world news.
// Pure Node 22+ standard library: no dependencies, no network.
// Run: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Writes a deterministic PNG to <output dir>/entry.png (same bytes every run).

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------- canvas
const W = 1024;
const H = 1024;
const px = new Uint8Array(W * H * 3);

type RGB = [number, number, number];

const PAPER: RGB = [246, 241, 231];
const INK: RGB = [20, 20, 20];
const BODY: RGB = [58, 58, 58];
const RED: RGB = [163, 29, 29];
const LABEL: RGB = [140, 31, 40];

function set(x: number, y: number, c: RGB): void {
  if (x < clip.x0 || y < clip.y0 || x >= clip.x1 || y >= clip.y1) return;
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

// Clipping box for scene art (scenes must never spill into card text).
let clip = { x0: 0, y0: 0, x1: W, y1: H };
function setClip(x0: number, y0: number, x1: number, y1: number): void {
  clip = { x0, y0, x1, y1 };
}
function clearClip(): void {
  clip = { x0: 0, y0: 0, x1: W, y1: H };
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  for (let j = y; j < y + h; j++) {
    for (let i = x; i < x + w; i++) set(i, j, c);
  }
}

function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  fillRect(x, y, w, 1, c);
  fillRect(x, y + h - 1, w, 1, c);
  fillRect(x, y, 1, h, c);
  fillRect(x + w - 1, y, 1, h, c);
}

function hline(x0: number, x1: number, y: number, c: RGB): void {
  for (let x = x0; x <= x1; x++) set(x, y, c);
}

function vline(x: number, y0: number, y1: number, c: RGB): void {
  for (let y = y0; y <= y1; y++) set(x, y, c);
}

// Bresenham line.
function line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    set(x, y, c);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function disc(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r * r) set(x, y, c);
    }
  }
}

function ring(cx: number, cy: number, r: number, c: RGB): void {
  for (let a = 0; a < 360; a += 2) {
    const t = (a * Math.PI) / 180;
    set(Math.round(cx + r * Math.cos(t)), Math.round(cy + r * Math.sin(t)), c);
  }
}

// Filled triangle (scanline).
function tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
  const minY = Math.min(y0, y1, y2);
  const maxY = Math.max(y0, y1, y2);
  for (let y = minY; y <= maxY; y++) {
    const xs: number[] = [];
    const edges: Array<[number, number, number, number]> = [
      [x0, y0, x1, y1],
      [x1, y1, x2, y2],
      [x2, y2, x0, y0],
    ];
    for (const [ax, ay, bx, by] of edges) {
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    if (xs.length >= 2) {
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      for (let x = Math.ceil(lo); x <= Math.floor(hi); x++) set(x, y, c);
    }
  }
}

function vgrad(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
  for (let j = 0; j < h; j++) {
    const t = h <= 1 ? 0 : j / (h - 1);
    const c: RGB = [
      Math.round(top[0] + (bot[0] - top[0]) * t),
      Math.round(top[1] + (bot[1] - top[1]) * t),
      Math.round(top[2] + (bot[2] - top[2]) * t),
    ];
    for (let i = 0; i < w; i++) set(x + i, y + j, c);
  }
}

// ---------------------------------------------------------------- PNG out
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function writePng(path: string): void {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    raw.set(px.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
}

// ---------------------------------------------------------------- 5x7 font
// Hand-drawn bitmap font, uppercase only. Each glyph is 7 rows of 5 cells.
// Text is uppercased before drawing; unknown glyphs render as blank.
const FONT: Record<string, string[]> = {
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "],
  D: ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
  F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "# ###", "#   #", "#   #", " ### "],
  H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "#####"],
  J: ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ##  "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"],
  L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"],
  N: ["#   #", "##  #", "##  #", "# # #", "#  ##", "#  ##", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
  R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
  T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
  V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "## ##", "#   #"],
  X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "],
  Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  "0": [" ### ", "#  ##", "# # #", "# # #", "##  #", "#   #", " ### "],
  "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  "2": [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"],
  "3": ["#### ", "    #", "    #", " ### ", "    #", "    #", "#### "],
  "4": ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "],
  "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  "6": [" ### ", "#    ", "#    ", "#### ", "#   #", "#   #", " ### "],
  "7": ["#####", "    #", "   # ", "  #  ", "  #  ", "  #  ", "  #  "],
  "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
  "9": [" ### ", "#   #", "#   #", " ####", "    #", "    #", " ### "],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "],
  ",": ["     ", "     ", "     ", "     ", " ##  ", " ##  ", " #   "],
  ".": ["     ", "     ", "     ", "     ", "     ", " ##  ", " ##  "],
  ";": ["     ", " ##  ", " ##  ", "     ", " ##  ", " ##  ", " #   "],
  ":": ["     ", " ##  ", " ##  ", "     ", " ##  ", " ##  ", "     "],
  "'": ["  #  ", "  #  ", "  #  ", "     ", "     ", "     ", "     "],
  "-": ["     ", "     ", "     ", " ### ", "     ", "     ", "     "],
  "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "],
  "(": ["   # ", "  #  ", " #   ", " #   ", " #   ", "  #  ", "   # "],
  ")": [" #   ", "  #  ", "   # ", "   # ", "   # ", "  #  ", " #   "],
  "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "],
  "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
  "%": ["##  #", "## # ", "   # ", "  #  ", " #   ", "# ## ", "#  ##"],
  "+": ["     ", "  #  ", "  #  ", " ### ", "  #  ", "  #  ", "     "],
  "=": ["     ", "     ", " ### ", "     ", " ### ", "     ", "     "],
  "&": [" ##  ", "#  # ", "#  # ", " #   ", "# # #", "#  # ", " ## #"],
};

function textWidth(s: string, scale: number): number {
  return s.length === 0 ? 0 : s.length * 6 * scale - scale;
}

function drawText(s: string, x: number, y: number, scale: number, c: RGB): void {
  const up = s.toUpperCase();
  for (let ci = 0; ci < up.length; ci++) {
    const g = FONT[up[ci]] ?? FONT[" "];
    const ox = x + ci * 6 * scale;
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if (g[r][col] === "#") {
          fillRect(ox + col * scale, y + r * scale, scale, scale, c);
        }
      }
    }
  }
}

function drawTextCentered(s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(s, cx - Math.floor(textWidth(s.toUpperCase(), scale) / 2), y, scale, c);
}

// Greedy word wrap, max chars per line, at most maxLines lines.
function wrap(s: string, maxChars: number, maxLines: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur === "") {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines.slice(0, maxLines);
}

// ---------------------------------------------------------------- scenes
// Each scene draws inside a 476x158 box at (ox, oy). All coordinates below
// are local to that box. Scenes are drawn with the clip set to the box.

// 1. KUWAIT — diplomatic fallout. Dusk skyline + Kuwait Towers, two flags
// kept apart by a formal protest document on a desk. No sun, no explosion:
// the low sun and the explosion glow merged into one blob in the prototype.
function kuwaitScene(ox: number, oy: number): void {
  vgrad(ox, oy, 476, 158, [43, 42, 85], [232, 135, 90]);
  // stars
  const stars: Array<[number, number]> = [
    [30, 18], [80, 10], [150, 24], [220, 12], [300, 20], [350, 8], [440, 16],
  ];
  for (const [sx, sy] of stars) set(ox + sx, oy + sy, [240, 235, 220]);
  // skyline silhouette
  const SKY: RGB = [28, 27, 51];
  fillRect(ox + 0, oy + 108, 60, 50, SKY);
  fillRect(ox + 60, oy + 96, 50, 62, SKY);
  fillRect(ox + 110, oy + 112, 44, 46, SKY);
  fillRect(ox + 300, oy + 104, 52, 54, SKY);
  // Kuwait Towers, right side
  fillRect(ox + 380, oy + 40, 10, 118, SKY);
  disc(ox + 385, oy + 55, 16, SKY);
  disc(ox + 385, oy + 88, 10, SKY);
  fillRect(ox + 408, oy + 70, 8, 88, SKY);
  disc(ox + 412, oy + 82, 9, SKY);
  fillRect(ox + 438, oy + 58, 4, 100, SKY);
  tri(ox + 436, oy + 58, ox + 444, oy + 58, ox + 440, oy + 44, SKY);
  // desk
  fillRect(ox, oy + 128, 476, 30, [107, 74, 47]);
  hline(ox, ox + 475, oy + 128, [150, 108, 66]);
  // protest document, centre
  fillRect(ox + 188, oy + 88, 100, 40, [244, 240, 230]);
  rect(ox + 188, oy + 88, 100, 40, [120, 110, 95]);
  fillRect(ox + 196, oy + 96, 84, 3, [150, 145, 135]);
  fillRect(ox + 196, oy + 104, 70, 3, [150, 145, 135]);
  fillRect(ox + 196, oy + 112, 84, 3, [150, 145, 135]);
  disc(ox + 272, oy + 120, 7, [163, 29, 29]);
  // Kuwait flag, left pole
  vline(ox + 124, oy + 58, oy + 128, [60, 50, 40]);
  fillRect(ox + 92, oy + 58, 32, 8, [0, 122, 61]);
  fillRect(ox + 92, oy + 66, 32, 8, [245, 245, 245]);
  fillRect(ox + 92, oy + 74, 32, 8, [206, 17, 38]);
  tri(ox + 92, oy + 58, ox + 104, oy + 70, ox + 92, oy + 82, [20, 20, 20]);
  // Iran flag, right pole
  vline(ox + 352, oy + 58, oy + 128, [60, 50, 40]);
  fillRect(ox + 352, oy + 58, 32, 8, [0, 128, 0]);
  fillRect(ox + 352, oy + 66, 32, 8, [245, 245, 245]);
  fillRect(ox + 352, oy + 74, 32, 8, [206, 17, 38]);
  fillRect(ox + 366, oy + 67, 5, 10, [206, 17, 38]);
}

// 2. KUNAR — school blast. Dusk mountain valley, one smoke column with a
// darker outline so it reads, rescue figures with a stretcher. Somber.
function kunarScene(ox: number, oy: number): void {
  vgrad(ox, oy, 476, 158, [58, 58, 82], [185, 138, 109]);
  const MT: RGB = [46, 44, 68];
  tri(ox + 0, oy + 158, ox + 140, oy + 40, ox + 290, oy + 158, MT);
  tri(ox + 190, oy + 158, ox + 340, oy + 66, ox + 476, oy + 158, MT);
  fillRect(ox, oy + 120, 476, 38, [74, 64, 56]);
  // school building
  fillRect(ox + 150, oy + 88, 130, 32, [216, 203, 178]);
  fillRect(ox + 146, oy + 82, 138, 8, [122, 106, 85]);
  fillRect(ox + 206, oy + 102, 18, 18, [60, 50, 44]);
  fillRect(ox + 162, oy + 96, 16, 12, [70, 66, 60]);
  fillRect(ox + 238, oy + 96, 16, 12, [70, 66, 60]);
  // one smoke column, dark-edged, near-vertical so it reads as smoke
  // rather than separate bubbles
  const SM: RGB = [143, 138, 130];
  const SMO: RGB = [95, 90, 82];
  disc(ox + 298, oy + 86, 13, SMO);
  disc(ox + 298, oy + 86, 11, SM);
  disc(ox + 300, oy + 64, 15, SMO);
  disc(ox + 300, oy + 64, 13, SM);
  disc(ox + 302, oy + 42, 17, SMO);
  disc(ox + 302, oy + 42, 15, SM);
  disc(ox + 304, oy + 22, 13, SMO);
  disc(ox + 304, oy + 22, 11, SM);
  // rescue figures carrying a stretcher
  fillRect(ox + 328, oy + 138, 48, 3, [40, 36, 32]);
  disc(ox + 332, oy + 128, 4, [40, 36, 32]);
  fillRect(ox + 329, oy + 132, 6, 12, [40, 36, 32]);
  disc(ox + 368, oy + 128, 4, [40, 36, 32]);
  fillRect(ox + 365, oy + 132, 6, 12, [40, 36, 32]);
}

// 3. DRONE WAR — night sky, drones, tracer fire, dark sea with a grain ship.
function droneScene(ox: number, oy: number): void {
  fillRect(ox, oy, 476, 110, [13, 21, 38]);
  const stars: Array<[number, number]> = [
    [20, 14], [60, 30], [120, 10], [200, 18], [280, 8], [360, 22], [420, 12], [450, 40],
  ];
  for (const [sx, sy] of stars) set(ox + sx, oy + sy, [200, 205, 220]);
  disc(ox + 64, oy + 26, 10, [232, 228, 208]);
  const TR: RGB = [255, 154, 60];
  const drones: Array<[number, number, number]> = [
    [180, 42, 70],
    [262, 58, 110],
    [330, 34, 150],
  ];
  for (const [dx, dy, tx] of drones) {
    line(ox + tx, oy + 110, ox + dx, oy + dy, TR);
    fillRect(ox + dx - 7, oy + dy - 2, 14, 4, [30, 42, 68]);
    hline(ox + dx - 11, ox + dx + 11, oy + dy - 6, [120, 140, 170]);
    set(ox + dx - 5, oy + dy, [255, 80, 80]);
    set(ox + dx + 5, oy + dy, [80, 255, 120]);
    disc(ox + dx, oy + dy, 3, [255, 180, 90]);
  }
  // sea
  fillRect(ox, oy + 110, 476, 48, [10, 32, 54]);
  for (let wx = 8; wx < 476; wx += 26) {
    hline(ox + wx, ox + wx + 12, oy + 120, [29, 74, 107]);
    hline(ox + wx + 6, ox + wx + 18, oy + 132, [29, 74, 107]);
  }
  hline(ox + 150, ox + 186, oy + 146, [120, 150, 180]);
  // grain ship
  fillRect(ox + 190, oy + 128, 140, 16, [16, 24, 32]);
  tri(ox + 330, oy + 128, ox + 354, oy + 136, ox + 330, oy + 144, [16, 24, 32]);
  fillRect(ox + 200, oy + 116, 24, 12, [122, 59, 46]);
  fillRect(ox + 228, oy + 116, 24, 12, [62, 107, 79]);
  fillRect(ox + 256, oy + 116, 24, 12, [176, 141, 46]);
  fillRect(ox + 310, oy + 112, 16, 16, [24, 36, 48]);
}

// 4. TAIWAN — ballot box and queue in front, island map behind, three
// warplanes above.
function taiwanScene(ox: number, oy: number): void {
  fillRect(ox, oy, 476, 158, [207, 227, 242]);
  // island map silhouette: one solid tilted shape, pointed at both ends
  const ISL: RGB = [63, 122, 78];
  tri(ox + 292, oy + 30, ox + 312, oy + 38, ox + 320, oy + 70, ISL);
  tri(ox + 292, oy + 30, ox + 320, oy + 70, ox + 312, oy + 105, ISL);
  tri(ox + 292, oy + 30, ox + 312, oy + 105, ox + 298, oy + 112, ISL);
  tri(ox + 292, oy + 30, ox + 298, oy + 112, ox + 288, oy + 80, ISL);
  tri(ox + 292, oy + 30, ox + 288, oy + 80, ox + 286, oy + 50, ISL);
  // warplanes
  const PL: RGB = [58, 63, 71];
  const planes: Array<[number, number]> = [
    [90, 28],
    [170, 18],
    [250, 30],
  ];
  for (const [px0, py0] of planes) {
    fillRect(ox + px0 - 2, oy + py0 - 6, 4, 12, PL);
    tri(ox + px0 - 2, oy + py0 - 2, ox + px0 - 14, oy + py0 + 6, ox + px0 - 2, oy + py0 + 4, PL);
    tri(ox + px0 + 2, oy + py0 - 2, ox + px0 + 14, oy + py0 + 6, ox + px0 + 2, oy + py0 + 4, PL);
  }
  // ground + queue
  fillRect(ox, oy + 118, 476, 40, [185, 169, 140]);
  const queue: Array<[number, RGB]> = [
    [120, [90, 90, 110]],
    [145, [110, 90, 80]],
    [170, [80, 100, 90]],
  ];
  for (const [qx, qc] of queue) {
    disc(ox + qx, oy + 106, 5, [210, 180, 150]);
    fillRect(ox + qx - 4, oy + 112, 8, 16, qc);
    fillRect(ox + qx - 4, oy + 128, 3, 10, [40, 40, 40]);
    fillRect(ox + qx + 1, oy + 128, 3, 10, [40, 40, 40]);
  }
  // ballot box
  fillRect(ox + 196, oy + 96, 72, 44, [242, 242, 242]);
  rect(ox + 196, oy + 96, 72, 44, [40, 40, 40]);
  fillRect(ox + 214, oy + 96, 36, 4, [40, 40, 40]);
  fillRect(ox + 226, oy + 84, 12, 14, [163, 29, 29]);
  drawText("VOTE", ox + 220, oy + 112, 1, [40, 40, 40]);
}

// 5. VICTORIA — dusk skyline, rising sun kept clear of the buildings,
// ballot box in front.
function victoriaScene(ox: number, oy: number): void {
  vgrad(ox, oy, 476, 158, [122, 74, 110], [242, 163, 94]);
  disc(ox + 400, oy + 42, 20, [247, 215, 116]);
  const BL: RGB = [36, 26, 46];
  fillRect(ox + 0, oy + 96, 54, 44, BL);
  fillRect(ox + 54, oy + 80, 44, 60, BL);
  fillRect(ox + 98, oy + 88, 40, 52, BL);
  fillRect(ox + 138, oy + 55, 22, 85, BL);
  tri(ox + 138, oy + 55, ox + 160, oy + 55, ox + 149, oy + 38, BL);
  fillRect(ox + 160, oy + 100, 52, 40, BL);
  fillRect(ox + 212, oy + 84, 44, 56, BL);
  fillRect(ox + 256, oy + 104, 48, 36, BL);
  fillRect(ox + 304, oy + 92, 40, 48, BL);
  fillRect(ox + 344, oy + 100, 60, 40, BL);
  fillRect(ox + 404, oy + 88, 72, 52, BL);
  fillRect(ox, oy + 140, 476, 18, [28, 20, 32]);
  fillRect(ox + 204, oy + 112, 68, 28, [242, 242, 242]);
  rect(ox + 204, oy + 112, 68, 28, [40, 40, 40]);
  fillRect(ox + 220, oy + 112, 36, 3, [40, 40, 40]);
  fillRect(ox + 232, oy + 100, 12, 14, [163, 29, 29]);
  drawText("VOTE", ox + 228, oy + 120, 1, [40, 40, 40]);
}

// 6. GERMANY — Reichstag, euro banknote and coins, thick rising bars.
function germanyScene(ox: number, oy: number): void {
  fillRect(ox, oy, 476, 158, [223, 232, 238]);
  // Reichstag
  fillRect(ox + 140, oy + 70, 200, 60, [154, 164, 143]);
  fillRect(ox + 136, oy + 64, 208, 8, [120, 130, 122]);
  disc(ox + 240, oy + 64, 32, [125, 138, 122]);
  vline(ox + 224, oy + 36, oy + 64, [100, 112, 100]);
  vline(ox + 240, oy + 32, oy + 64, [100, 112, 100]);
  vline(ox + 256, oy + 36, oy + 64, [100, 112, 100]);
  for (const cx of [156, 192, 228, 264, 300]) {
    fillRect(ox + cx, oy + 82, 10, 48, [210, 214, 205]);
  }
  fillRect(ox + 130, oy + 130, 220, 8, [140, 148, 140]);
  fillRect(ox + 124, oy + 138, 232, 8, [130, 138, 130]);
  // euro banknote
  fillRect(ox + 28, oy + 104, 104, 36, [58, 90, 156]);
  rect(ox + 28, oy + 104, 104, 36, [240, 240, 240]);
  drawText("500", ox + 71, oy + 118, 1, [245, 245, 245]);
  disc(ox + 118, oy + 112, 4, [245, 245, 245]);
  // coins, dark-edged so they read on the pale sky
  disc(ox + 150, oy + 132, 9, [160, 115, 40]);
  disc(ox + 150, oy + 132, 7, [217, 164, 65]);
  disc(ox + 168, oy + 136, 7, [160, 115, 40]);
  disc(ox + 168, oy + 136, 5, [217, 164, 65]);
  // rising bar chart, thick bars
  hline(ox + 372, ox + 452, oy + 138, [40, 40, 40]);
  fillRect(ox + 378, oy + 108, 18, 30, [46, 107, 79]);
  fillRect(ox + 402, oy + 88, 18, 50, [63, 143, 95]);
  fillRect(ox + 426, oy + 66, 18, 72, [87, 171, 114]);
}

// ---------------------------------------------------------------- layout
interface Card {
  label: string;
  headline: string;
  body: string;
  scene: (ox: number, oy: number) => void;
}

// Copy fitted to the v2 budgets: headline one line, max 25 chars;
// body max 50 chars, wrapped to at most two lines of 25.
const CARDS: Card[] = [
  {
    label: "MIDDLE EAST",
    headline: "KUWAIT SUMMONS IRAN ENVOY",
    body: "UN CONDEMNS DRONE ATTACK; TEHRAN DENIES ROLE.",
    scene: kuwaitScene,
  },
  {
    label: "CENTRAL ASIA",
    headline: "SCHOOL BLAST KILLS 10",
    body: "10 KILLED, 110 HURT IN KUNAR; DEPOT BLAMED.",
    scene: kunarScene,
  },
  {
    label: "EUROPE",
    headline: "DRONE WAR HITS RECORD",
    body: "RUSSIA CLAIMS 1,246 DOWNED; KYIV SEEKS TRUCE.",
    scene: droneScene,
  },
  {
    label: "EAST ASIA",
    headline: "TAIWAN VOTES UNDER THREAT",
    body: "33 WARPLANES CIRCLE ISLAND ON POLL DAY.",
    scene: taiwanScene,
  },
  {
    label: "OCEANIA",
    headline: "VICTORIA SWINGS RIGHT",
    body: "CONSERVATIVES END 12 YEARS OF LABOR RULE.",
    scene: victoriaScene,
  },
  {
    label: "WESTERN EUROPE",
    headline: "GERMANY'S RECORD BUDGET",
    body: "556BN EURO BUDGET PASSES; BORROWING SOARS.",
    scene: germanyScene,
  },
];

function drawMasthead(): void {
  fillRect(24, 10, 976, 3, INK);
  fillRect(24, 17, 976, 1, INK);
  drawTextCentered("THE WORLD IN ONE IMAGE", 512, 24, 5, INK);
  drawTextCentered("SATURDAY, 28 NOVEMBER 2026", 512, 66, 2, RED);
  fillRect(24, 90, 976, 1, INK);
  fillRect(24, 96, 976, 3, INK);
}

function drawCard(c: Card, x: number, y: number): void {
  rect(x, y, 480, 288, INK);
  rect(x + 1, y + 1, 478, 286, INK);
  setClip(x + 2, y + 2, x + 478, y + 160);
  c.scene(x + 2, y + 2);
  clearClip();
  fillRect(x + 2, y + 160, 476, 2, INK);
  drawText(c.label, x + 14, y + 170, 2, LABEL);
  drawText(c.headline, x + 14, y + 192, 3, INK);
  const lines = wrap(c.body, 25, 2);
  lines.forEach((ln, i) => drawText(ln, x + 14, y + 222 + i * 26, 3, BODY));
}

// ---------------------------------------------------------------- main
function main(): void {
  fillRect(0, 0, W, H, PAPER);
  drawMasthead();
  const positions: Array<[number, number]> = [
    [24, 104],
    [520, 104],
    [24, 408],
    [520, 408],
    [24, 712],
    [520, 712],
  ];
  CARDS.forEach((c, i) => drawCard(c, positions[i][0], positions[i][1]));
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "out";
  mkdirSync(outDir, { recursive: true });
  writePng(join(outDir, "entry.png"));
}

main();
