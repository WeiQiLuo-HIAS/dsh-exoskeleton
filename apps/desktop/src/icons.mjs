/**
 * Pure Node minimal geometric Exoskeleton icon renderer (PNG + Multi-size Windows ICO).
 * Zero external image dependencies; uses 4x4 supersampled SDF rendering for crisp monochrome edges
 * across 256x256, 64x64, 32x32, and 16x16 sizes plus 4-state live tray status badges.
 */
import { deflateSync } from "node:zlib";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([lenBuf, body, crcBuf]);
}

export function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type 0 (None)
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const outX = Math.max(qx, 0);
  const outY = Math.max(qy, 0);
  return Math.hypot(outX, outY) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0 ? Math.max(0, Math.min(1, (pax * bax + pay * bay) / denom)) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdHexagon(px, py, r) {
  // Flat-top / pointy-top symmetric vertical hexagon
  const kx = -0.866025404;
  const ky = 0.5;
  const kz = 0.577350269;
  let x = Math.abs(px);
  let y = Math.abs(py);
  const dot = 2 * Math.min(kx * x + ky * y, 0);
  x -= dot * kx;
  y -= dot * ky;
  x -= Math.max(-kz * r, Math.min(kz * r, x));
  y -= r;
  return Math.hypot(x, y) * Math.sign(y);
}

function blendOver(dst, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const a = sa / 255;
  const da = dst[3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  dst[0] = (sr * a + dst[0] * da * (1 - a)) / outA;
  dst[1] = (sg * a + dst[1] * da * (1 - a)) / outA;
  dst[2] = (sb * a + dst[2] * da * (1 - a)) / outA;
  dst[3] = outA * 255;
}

const BADGE_COLORS = {
  idle: null,
  busy: [34, 197, 94],      // green: actively working
  pending: [245, 158, 11],  // amber: waiting for human confirmation
  stopped: [239, 68, 68],   // red: emergency stopped
};

/**
 * Render the minimal geometric monochrome Exoskeleton icon as a PNG Buffer.
 * @param {number} size Square icon dimension in pixels (e.g. 16, 32, 64, 256).
 * @param {{ status?: "idle" | "busy" | "pending" | "stopped"; dark?: boolean }} [opts]
 */
export function renderAppIconPng(size = 256, opts = {}) {
  const s = Math.max(16, Math.min(512, Math.floor(size)));
  const status = typeof opts.status === "string" ? opts.status : "idle";
  const badgeRgb = BADGE_COLORS[status] || null;
  const rgba = Buffer.alloc(s * s * 4);

  // Subtle thickening on small icons (16px / 32px) so strokes never drop out
  const smallBoost = s <= 20 ? 1.38 : (s <= 36 ? 1.15 : 1.0);
  const frameStroke = 0.046 * smallBoost;
  const hexStroke = 0.036 * smallBoost;
  const spineStroke = 0.034 * smallBoost;
  const samples = s >= 128 ? 4 : 4;
  const invSamples = 1 / (samples * samples);

  // Palette: deep obsidian slate card + crisp white geometric exoskeleton mark
  const bgDark = [16, 17, 20];
  const borderCol = [62, 66, 74];
  const markWhite = [246, 247, 249];
  const markSubtle = [168, 173, 182];

  // Outer exoskeleton articulated bracket segments (mirrored across X)
  const segments = [
    // Left upper rib
    [-0.22, -0.33, -0.34, -0.22],
    [-0.34, -0.22, -0.34, -0.06],
    // Left lower rib
    [-0.34, 0.06, -0.34, 0.22],
    [-0.34, 0.22, -0.22, 0.33],
    // Right upper rib
    [0.22, -0.33, 0.34, -0.22],
    [0.34, -0.22, 0.34, -0.06],
    // Right lower rib
    [0.34, 0.06, 0.34, 0.22],
    [0.34, 0.22, 0.22, 0.33],
  ];

  // Articulated bridge struts linking ribs to the central core
  const struts = [
    [-0.34, 0.0, -0.21, 0.0],
    [0.21, 0.0, 0.34, 0.0],
    [0.0, -0.35, 0.0, -0.23],
    [0.0, 0.23, 0.0, 0.35],
  ];

  const badgeCx = 0.31;
  const badgeCy = 0.31;
  const badgeR = s <= 20 ? 0.17 : 0.145;
  const badgeRingR = badgeR + (s <= 20 ? 0.055 : 0.045);

  for (let y = 0; y < s; y += 1) {
    for (let x = 0; x < s; x += 1) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        const ny = ((y + (sy + 0.5) / samples) / s) - 0.5;
        for (let sx = 0; sx < samples; sx += 1) {
          const nx = ((x + (sx + 0.5) / samples) / s) - 0.5;
          const px = [0, 0, 0, 0];

          // 1. Rounded square base tile
          const dCard = sdRoundedBox(nx, ny, 0.455, 0.455, 0.115);
          if (dCard <= 0) {
            // Subtle vertical tonal shift for crisp monochrome depth (still strictly neutral)
            const tone = Math.round((0.5 - ny) * 10);
            blendOver(px, bgDark[0] + tone, bgDark[1] + tone, bgDark[2] + tone, 255);
            // Crisp hairline outer rim
            if (dCard >= -0.022 * smallBoost) {
              blendOver(px, borderCol[0], borderCol[1], borderCol[2], 235);
            }
          }

          // 2. Exoskeleton outer ribs
          let dRib = Infinity;
          for (let i = 0; i < segments.length; i += 1) {
            const seg = segments[i];
            const d = sdSegment(nx, ny, seg[0], seg[1], seg[2], seg[3]);
            if (d < dRib) dRib = d;
          }
          if (dRib <= frameStroke * 0.5) {
            blendOver(px, markWhite[0], markWhite[1], markWhite[2], 255);
          }

          // 3. Articulated struts (subtle silver-gray so silhouette reads cleanly)
          let dStrut = Infinity;
          for (let i = 0; i < struts.length; i += 1) {
            const st = struts[i];
            const d = sdSegment(nx, ny, st[0], st[1], st[2], st[3]);
            if (d < dStrut) dStrut = d;
          }
          if (dStrut <= spineStroke * 0.5) {
            blendOver(px, markSubtle[0], markSubtle[1], markSubtle[2], 240);
          }

          // 4. Central hexagonal core ring + solid nucleus
          const dHex = sdHexagon(nx, ny, 0.175);
          if (Math.abs(dHex) <= hexStroke * 0.5) {
            blendOver(px, markWhite[0], markWhite[1], markWhite[2], 255);
          }
          const dNucleus = Math.hypot(nx, ny) - 0.068 * smallBoost;
          if (dNucleus <= 0) {
            blendOver(px, markWhite[0], markWhite[1], markWhite[2], 255);
          }

          // 5. Optional live tray status indicator dot (bottom-right)
          if (badgeRgb) {
            const dDot = Math.hypot(nx - badgeCx, ny - badgeCy);
            if (dDot <= badgeRingR) {
              blendOver(px, 12, 13, 16, 255);
            }
            if (dDot <= badgeR) {
              blendOver(px, badgeRgb[0], badgeRgb[1], badgeRgb[2], 255);
            }
          }

          const aNorm = px[3] / 255;
          accR += px[0] * aNorm;
          accG += px[1] * aNorm;
          accB += px[2] * aNorm;
          accA += aNorm;
        }
      }

      const finalA = accA * invSamples;
      const idx = (y * s + x) * 4;
      if (finalA > 0.0001) {
        rgba[idx] = Math.max(0, Math.min(255, Math.round((accR * invSamples) / finalA)));
        rgba[idx + 1] = Math.max(0, Math.min(255, Math.round((accG * invSamples) / finalA)));
        rgba[idx + 2] = Math.max(0, Math.min(255, Math.round((accB * invSamples) / finalA)));
        rgba[idx + 3] = Math.max(0, Math.min(255, Math.round(finalA * 255)));
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }

  return encodeRgbaPng(s, s, rgba);
}

/**
 * Package multiple square PNG buffers into a standard Windows Multi-size ICO file.
 * Vista+ / Windows 10 / 11 natively decode PNG-compressed ICO entries with full alpha.
 * @param {Array<{ size: number; png: Buffer }>} entries
 */
export function buildMultiSizeIco(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("buildMultiSizeIco requires at least one PNG entry");
  }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = ICO
  header.writeUInt16LE(entries.length, 4);

  const dirBuffers = [];
  let offset = 6 + entries.length * 16;

  for (const entry of entries) {
    const dim = entry.size >= 256 ? 0 : entry.size;
    const dir = Buffer.alloc(16);
    dir[0] = dim; // width (0 means 256)
    dir[1] = dim; // height (0 means 256)
    dir[2] = 0;   // color palette count
    dir[3] = 0;   // reserved
    dir.writeUInt16LE(1, 4);  // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(entry.png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirBuffers.push(dir);
    offset += entry.png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...entries.map((e) => e.png)]);
}
