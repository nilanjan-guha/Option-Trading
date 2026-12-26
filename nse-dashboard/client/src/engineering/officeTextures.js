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
    CORPORATE_DAYLIGHT: { base: "#cfc8be", alt: "#c5bdb2", grout: "#b2a99c", vein: "rgba(255,252,245,0.22)", speck: "rgba(90,78,64,0.06)" },
    WARM_ARCHITECTURAL: { base: "#8b6d52", alt: "#806349", grout: "#684e38", vein: "rgba(255,228,196,0.12)", speck: "rgba(40,26,16,0.08)" },
    SUNSET_TRADING_FLOOR: { base: "#575566", alt: "#4e4c5c", grout: "#3d3b49", vein: "rgba(255,214,170,0.07)", speck: "rgba(18,16,28,0.1)" },
    SLATE_EXECUTIVE: { base: "#384354", alt: "#313b4b", grout: "#262f3d", vein: "rgba(200,220,245,0.06)", speck: "rgba(10,14,22,0.1)" },
  };
  const pal = palettes[theme] || palettes.CORPORATE_DAYLIGHT;

  ctx.fillStyle = pal.grout;
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? pal.base : pal.alt;
      ctx.fillRect(col * 64 + 1.5, row * 64 + 1.5, 61, 61);
      // subtle travertine stone veining & micro-speckle
      ctx.fillStyle = pal.vein;
      ctx.fillRect(col * 64 + 6, row * 64 + 12 + ((row * 9 + col * 13) % 34), 38, 1.5);
      ctx.fillRect(col * 64 + 18, row * 64 + 28 + ((row * 5 + col * 7) % 22), 24, 1);
      ctx.fillStyle = pal.speck;
      ctx.fillRect(col * 64 + 14, row * 64 + 34, 18, 1.5);
      ctx.fillRect(col * 64 + 42, row * 64 + 20, 8, 1.5);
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

export function getWoodDeskTexture() {
  const key = "wood_desk_walnut";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 128);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = "#7b5336";
  ctx.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y += 2) {
    const wave = Math.sin(y * 0.22) * 0.5 + 0.5;
    ctx.fillStyle = y % 6 === 0
      ? "rgba(92,59,35,0.52)"
      : wave > 0.62
        ? "rgba(186,134,88,0.16)"
        : "rgba(92,59,35,0.18)";
    ctx.fillRect(0, y, 256, y % 8 === 0 ? 2 : 1);
  }
  // Subtle organic cathedral streaks
  ctx.strokeStyle = "rgba(92,59,35,0.28)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    const by = 14 + i * 20;
    ctx.beginPath();
    ctx.moveTo(0, by);
    ctx.bezierCurveTo(75, by - 5 + (i % 2) * 10, 175, by + 6 - (i % 2) * 10, 256, by);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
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
  for (let y = 0; y < 64; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? "rgba(255,255,255,0.032)" : "rgba(0,0,0,0.045)";
    ctx.fillRect(0, y, 64, 1);
  }
  for (let x = 0; x < 64; x += 2) {
    ctx.fillStyle = (x + 2) % 4 === 0 ? "rgba(255,255,255,0.022)" : "rgba(0,0,0,0.028)";
    ctx.fillRect(x, 0, 1, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  _cache.set(key, tex);
  return tex;
}

export function getMonitorTexture(variant = "TRADING") {
  const key = `mon:${variant}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 144);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = "#07101f";
  ctx.fillRect(0, 0, 256, 144);

  // Dark-glass terminal header
  ctx.fillStyle = "#111f36";
  ctx.fillRect(0, 0, 256, 16);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(8, 5, 36, 6);
  ctx.fillStyle = "#10b981";
  ctx.fillRect(218, 5, 28, 6);
  ctx.fillStyle = "#334155";
  ctx.fillRect(52, 6, 44, 4);

  if (variant === "CODE") {
    // IDE file tree sidebar
    ctx.fillStyle = "#0c1729";
    ctx.fillRect(0, 16, 48, 128);
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(48, 16, 1, 128);
    for (let s = 0; s < 7; s++) {
      ctx.fillStyle = s === 2 ? "#38bdf8" : "#475569";
      ctx.fillRect(8, 26 + s * 13, 22 + ((s * 9) % 14), 4);
    }
    const colors = ["#38bdf8", "#34d399", "#c084fc", "#fbbf24", "#cbd5e1"];
    for (let i = 0; i < 12; i++) {
      const y = 26 + i * 9.5;
      const indent = (i % 3) * 12;
      ctx.fillStyle = "#334155";
      ctx.fillRect(56, y, 8, 4);
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(72 + indent, y, 36 + ((i * 31) % 108), 4.5);
    }
  } else if (variant === "STUDIO") {
    // Crisp 3D viewport wireframe grid + highlighted model + inspector bar
    ctx.fillStyle = "#0b1626";
    ctx.fillRect(204, 16, 52, 128);
    ctx.strokeStyle = "rgba(56,189,248,0.28)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 11; i++) {
      ctx.beginPath();
      ctx.moveTo(12 + i * 16, 28);
      ctx.lineTo(12 + i * 16, 126);
      ctx.stroke();
    }
    for (let j = 0; j <= 6; j++) {
      ctx.beginPath();
      ctx.moveTo(12, 28 + j * 16);
      ctx.lineTo(188, 28 + j * 16);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(52,211,153,0.42)";
    ctx.fillRect(76, 52, 56, 44);
    ctx.strokeStyle = "#5eead4";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(76, 52, 56, 44);
    for (let p = 0; p < 5; p++) {
      ctx.fillStyle = p % 2 === 0 ? "#64748b" : "#34d399";
      ctx.fillRect(212, 30 + p * 18, 34, 6);
    }
  } else {
    // TRADING candlesticks + VWAP + depth bars
    ctx.strokeStyle = "rgba(148,163,184,0.12)";
    ctx.lineWidth = 1;
    for (let gy = 34; gy <= 110; gy += 24) {
      ctx.beginPath(); ctx.moveTo(6, gy); ctx.lineTo(208, gy); ctx.stroke();
    }
    let py = 78;
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(10, 82);
    for (let i = 0; i < 19; i++) {
      const x = 10 + i * 10.2;
      const delta = ((i * 17) % 15) - 7;
      const up = delta >= 0;
      const nextY = Math.max(26, Math.min(104, py - delta));
      ctx.fillStyle = up ? "#10b981" : "#f43f5e";
      ctx.fillRect(x + 2.4, Math.min(py, nextY) - 5, 1.4, Math.abs(nextY - py) + 10);
      ctx.fillRect(x, Math.min(py, nextY), 6.2, Math.max(3.5, Math.abs(nextY - py)));
      ctx.fillStyle = up ? "rgba(16,185,129,0.52)" : "rgba(244,63,94,0.52)";
      const vh = 7 + ((i * 11) % 18);
      ctx.fillRect(x, 140 - vh, 6.2, vh);
      py = nextY;
      ctx.lineTo(x + 2.8, py + 4);
    }
    ctx.stroke();
    // Side DOM depth bars
    for (let b = 0; b < 8; b++) {
      const w = 12 + ((b * 13) % 26);
      ctx.fillStyle = b < 4 ? "rgba(244,63,94,0.68)" : "rgba(16,185,129,0.68)";
      ctx.fillRect(250 - w, 26 + b * 14, w, 9);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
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
