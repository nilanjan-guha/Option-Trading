import * as THREE from "three";

/**
 * Cached Procedural Canvas PBR Textures for Realistic 3D Office Rendering
 * (`officeTextures.js`)
 *
 * Pure JS + HTML5 Canvas (zero external asset downloads or 404 errors).
 * Safely returns `null` when running in headless jsdom / non-DOM environments.
 */

const _cache = new Map();

function makeCanvas(w, h) {
  if (typeof document === "undefined") return null;
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext?.("2d");
    if (!ctx) return null;
    return { canvas: c, ctx };
  } catch {
    return null;
  }
}

export function getFloorTileTexture(theme = "CORPORATE_DAYLIGHT") {
  const key = `floor:${theme}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 256);
  if (!made) return null;
  const { canvas, ctx } = made;

  const palettes = {
    CORPORATE_DAYLIGHT: { base: "#243044", alt: "#29364d", grout: "#1a2333" },
    WARM_ARCHITECTURAL: { base: "#362d26", alt: "#3d332b", grout: "#261f1a" },
    SUNSET_TRADING_FLOOR: { base: "#2b2a3b", alt: "#333146", grout: "#1e1d2b" },
    SLATE_EXECUTIVE: { base: "#1d2633", alt: "#222c3c", grout: "#141a24" },
  };
  const pal = palettes[theme] || palettes.CORPORATE_DAYLIGHT;

  ctx.fillStyle = pal.grout;
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? pal.base : pal.alt;
      ctx.fillRect(col * 64 + 2, row * 64 + 2, 60, 60);
      // subtle travertine grain specks
      ctx.fillStyle = "rgba(255,255,255,0.025)";
      ctx.fillRect(col * 64 + 8, row * 64 + 14 + ((row * 7 + col * 11) % 30), 28, 2);
      ctx.fillStyle = "rgba(0,0,0,0.06)";
      ctx.fillRect(col * 64 + 16, row * 64 + 34, 22, 1.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 5);
  _cache.set(key, tex);
  return tex;
}

export function getWoodSlatTexture() {
  const key = "wood_slats";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 128);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = "#18120e";
  ctx.fillRect(0, 0, 256, 128);
  for (let x = 0; x < 256; x += 16) {
    const shade = (x / 16) % 2 === 0 ? "#6b472b" : "#5e3e26";
    ctx.fillStyle = shade;
    ctx.fillRect(x + 2, 0, 11, 128);
    ctx.fillStyle = "rgba(255,220,180,0.08)";
    ctx.fillRect(x + 3, 0, 2, 128);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  _cache.set(key, tex);
  return tex;
}

export function getFabricTexture(hexColor = "#1e293b") {
  const key = `fabric:${hexColor}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(64, 64);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(0, y, 64, 1);
  }
  for (let x = 0; x < 64; x += 4) {
    ctx.fillStyle = "rgba(255,255,255,0.025)";
    ctx.fillRect(x, 0, 1, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  _cache.set(key, tex);
  return tex;
}

export function getMonitorTexture(variant = "TRADING") {
  const key = `mon:${variant}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(192, 112);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = "#081224";
  ctx.fillRect(0, 0, 192, 112);

  // Subtle top bar
  ctx.fillStyle = "#0f203b";
  ctx.fillRect(0, 0, 192, 14);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(6, 4, 28, 5);

  if (variant === "CODE") {
    const colors = ["#38bdf8", "#34d399", "#c084fc", "#facc15", "#94a3b8"];
    for (let i = 0; i < 11; i++) {
      const y = 22 + i * 8;
      const indent = (i % 3) * 10;
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(10 + indent, y, 36 + ((i * 29) % 88), 4);
    }
  } else if (variant === "STUDIO") {
    // 3D viewport wireframe grid + teal cube highlight
    ctx.strokeStyle = "rgba(52,211,153,0.35)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 10; i++) {
      ctx.beginPath();
      ctx.moveTo(16 + i * 16, 28);
      ctx.lineTo(16 + i * 16, 98);
      ctx.stroke();
    }
    for (let j = 0; j <= 5; j++) {
      ctx.beginPath();
      ctx.moveTo(16, 28 + j * 14);
      ctx.lineTo(176, 28 + j * 14);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(56,189,248,0.55)";
    ctx.fillRect(72, 42, 46, 36);
    ctx.strokeStyle = "#5eead4";
    ctx.strokeRect(72, 42, 46, 36);
  } else {
    // TRADING candlesticks + VWAP line + volume bars
    let py = 62;
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(8, 66);
    for (let i = 0; i < 18; i++) {
      const x = 10 + i * 9.5;
      const delta = ((i * 17) % 13) - 6;
      const up = delta >= 0;
      const nextY = Math.max(24, Math.min(84, py - delta));
      ctx.fillStyle = up ? "#10b981" : "#fb7185";
      ctx.fillRect(x + 2, Math.min(py, nextY) - 4, 1.5, Math.abs(nextY - py) + 8);
      ctx.fillRect(x, Math.min(py, nextY), 5.5, Math.max(3, Math.abs(nextY - py)));
      // volume bar
      ctx.fillStyle = up ? "rgba(16,185,129,0.45)" : "rgba(251,113,133,0.45)";
      const vh = 6 + ((i * 11) % 14);
      ctx.fillRect(x, 108 - vh, 5.5, vh);
      py = nextY;
      ctx.lineTo(x + 2, py + 4);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  _cache.set(key, tex);
  return tex;
}

export function getWhiteboardTexture() {
  const key = "whiteboard";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 144);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = "#eef2f6";
  ctx.fillRect(0, 0, 256, 144);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(18, 22, 62, 34);
  ctx.strokeRect(98, 22, 62, 34);
  ctx.strokeRect(178, 22, 60, 34);
  ctx.beginPath();
  ctx.moveTo(80, 39); ctx.lineTo(98, 39);
  ctx.moveTo(160, 39); ctx.lineTo(178, 39);
  ctx.stroke();

  // trend sketch
  ctx.strokeStyle = "#10b981";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(22, 118); ctx.lineTo(68, 96); ctx.lineTo(106, 106); ctx.lineTo(168, 78); ctx.lineTo(230, 88);
  ctx.stroke();

  ctx.fillStyle = "#64748b";
  ctx.fillRect(22, 126, 90, 4);
  ctx.fillRect(130, 126, 70, 4);

  const tex = new THREE.CanvasTexture(canvas);
  _cache.set(key, tex);
  return tex;
}
