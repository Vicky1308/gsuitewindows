"use strict";
// Generates assets/app.ico (multi-size 16/32/48/256 Windows icon) and registers
// "Google Suite" in the Windows Start Menu with matching AppUserModelID.
// Usage:
//   npx.cmd electron scripts/start-menu.js           # create/update Start Menu entry
//   npx.cmd electron scripts/start-menu.js --remove  # remove Start Menu entry

const { app, shell, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..");
const ICO_PATH = path.join(ROOT, "assets", "app.ico");
const APP_ID = "com.googlesuite.desktop";
const SHORTCUT_NAME = "Google Suite.lnk";

function encodePNG(size, rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = buf => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))
  ]);
}

function renderRingPNG(size) {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2, rO = size * 0.46, rI = size * 0.24, rBg = size * 0.49;
  const colors = { blue: [66, 133, 244], green: [52, 168, 83], yellow: [251, 188, 4], red: [234, 67, 53] };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = x + 0.5 - c, dy = y + 0.5 - c, d = Math.hypot(dx, dy);
    const i = (y * size + x) * 4;
    // Crisp white badge disc + 4-color Google ring on top
    const bgA = Math.max(0, Math.min(1, rBg - d + 0.5));
    if (bgA <= 0) continue;
    let r = 255, g = 255, b = 255, a = bgA;
    const ringA = Math.max(0, Math.min(1, Math.min(rO - d, d - rI) + 0.5));
    if (ringA > 0) {
      const deg = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
      const col = deg < 45 || deg >= 315 ? colors.blue : deg < 135 ? colors.green : deg < 225 ? colors.yellow : colors.red;
      r = Math.round(col[0] * ringA + r * (1 - ringA));
      g = Math.round(col[1] * ringA + g * (1 - ringA));
      b = Math.round(col[2] * ringA + b * (1 - ringA));
    }
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = Math.round(a * 255);
  }
  return encodePNG(size, buf);
}

function buildICO(sizes) {
  const pngs = sizes.map(renderRingPNG);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);

  let offset = 6 + sizes.length * 16;
  const entries = sizes.map((sz, idx) => {
    const e = Buffer.alloc(16);
    e[0] = sz >= 256 ? 0 : sz;
    e[1] = sz >= 256 ? 0 : sz;
    e[2] = 0; e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[idx].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[idx].length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...pngs]);
}

app.whenReady().then(() => {
  const startMenuDir = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
  const lnkPath = path.join(startMenuDir, SHORTCUT_NAME);

  if (process.argv.includes("--remove")) {
    if (fs.existsSync(lnkPath)) fs.unlinkSync(lnkPath);
    console.log("REMOVED:", lnkPath);
    app.exit(0);
    return;
  }

  fs.mkdirSync(path.dirname(ICO_PATH), { recursive: true });
  fs.writeFileSync(ICO_PATH, buildICO([16, 32, 48, 256]));
  const img = nativeImage.createFromPath(ICO_PATH);
  if (img.isEmpty()) throw new Error("Generated app.ico failed validation");

  fs.mkdirSync(startMenuDir, { recursive: true });
  const ok = shell.writeShortcutLink(lnkPath, fs.existsSync(lnkPath) ? "replace" : "create", {
    target: process.execPath,
    cwd: ROOT,
    args: `"${ROOT}"`,
    description: "Google Suite — All Google services in one desktop app",
    icon: ICO_PATH,
    iconIndex: 0,
    appUserModelId: APP_ID
  });
  if (!ok) throw new Error("shell.writeShortcutLink returned false");

  const verify = shell.readShortcutLink(lnkPath);
  console.log("CREATED_SHORTCUT:", lnkPath);
  console.log("SHORTCUT_DETAILS:", JSON.stringify(verify));
  app.exit(0);
}).catch(err => {
  console.error(err);
  app.exit(1);
});
