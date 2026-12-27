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

/**
 * Cached crisp 3D CanvasTexture badge (replaces heavy Drei <Html> DOM portals).
 * Returns { texture, aspect } or null in headless/jsdom environments.
 */
export function getLabelBadgeTexture(text = "", accentColor = "#38bdf8", bgColor = "rgba(15,23,42,0.88)") {
  const cleanText = String(text || "").trim().slice(0, 64);
  if (!cleanText) return null;
  const key = `badge:${cleanText}:${accentColor}:${bgColor}`;
  if (!getLabelBadgeTexture._badgeCache) getLabelBadgeTexture._badgeCache = new Map();
  const badgeCache = getLabelBadgeTexture._badgeCache;
  if (badgeCache.has(key)) {
    const existing = badgeCache.get(key);
    badgeCache.delete(key);
    badgeCache.set(key, existing);
    return existing;
  }

  const made = makeCanvas(512, 80);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const padX = 24;
  ctx.font = "700 32px Inter, system-ui, -apple-system, sans-serif";
  const measured = ctx.measureText(cleanText).width;
  const dotSpace = accentColor ? 34 : 0;
  const boxW = Math.min(canvas.width - 8, Math.max(120, Math.ceil(measured + padX * 2 + dotSpace)));
  const boxH = 62;
  const x = (canvas.width - boxW) / 2;
  const y = (canvas.height - boxH) / 2;
  const r = 16;

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + boxW, y, x + boxW, y + boxH, r);
  ctx.arcTo(x + boxW, y + boxH, x, y + boxH, r);
  ctx.arcTo(x, y + boxH, x, y, r);
  ctx.arcTo(x, y, x + boxW, y, r);
  ctx.closePath();

  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = accentColor || "rgba(255,255,255,0.22)";
  ctx.stroke();

  if (accentColor) {
    ctx.beginPath();
    ctx.arc(x + padX + 4, y + boxH / 2, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = accentColor;
    ctx.fill();
  }

  ctx.fillStyle = "#f1f5f9";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(cleanText, x + padX + dotSpace - 4, y + boxH / 2 + 1, boxW - padX * 2 - dotSpace + 4);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  const entry = { texture, aspect: canvas.width / canvas.height };
  if (badgeCache.size >= 120) {
    const firstKey = badgeCache.keys().next().value;
    const oldVal = badgeCache.get(firstKey);
    oldVal?.texture?.dispose?.();
    oldVal?.dispose?.();
    badgeCache.delete(firstKey);
  }
  badgeCache.set(key, entry);
  return entry;
}

function hexToRgb(hex = "#c9926b") {
  const clean = String(hex).replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "8");
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [201, 146, 107];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeHex(hex, amt = 0) {
  const [r, g, b] = hexToRgb(hex);
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${clamp(r + amt)}, ${clamp(g + amt)}, ${clamp(b + amt)})`;
}

export function getSkinTexture(hexColor = "#c9926b") {
  const key = `skin:${hexColor}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(128, 128);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, 128, 128);

  const grad = ctx.createRadialGradient(64, 52, 8, 64, 64, 72);
  grad.addColorStop(0, shadeHex(hexColor, 12));
  grad.addColorStop(1, shadeHex(hexColor, -14));
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle organic skin micro-variation (no flat plastic look)
  ctx.globalAlpha = 0.055;
  for (let i = 0; i < 420; i++) {
    const x = (i * 53) % 128;
    const y = (i * 97 + (i % 7) * 11) % 128;
    ctx.fillStyle = i % 2 === 0 ? shadeHex(hexColor, 16) : shadeHex(hexColor, -18);
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  _cache.set(key, tex);
  return tex;
}

export function getHairTexture(hexColor = "#241913") {
  const key = `hair:${hexColor}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(128, 128);
  if (!made) return null;
  const { canvas, ctx } = made;

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, 128, 128);

  // Anisotropic layered fine hair strands with soft root-to-tip sheen
  for (let x = 0; x < 128; x += 2) {
    const v = Math.sin(x * 0.7) * 18;
    ctx.fillStyle = x % 4 === 0 ? shadeHex(hexColor, 18 + v * 0.4) : shadeHex(hexColor, -16);
    ctx.globalAlpha = 0.36;
    ctx.fillRect(x, 0, 1.5, 128);
  }
  const sheen = ctx.createLinearGradient(0, 0, 0, 128);
  sheen.addColorStop(0, "rgba(0,0,0,0.22)");
  sheen.addColorStop(0.35, "rgba(255,245,230,0.12)");
  sheen.addColorStop(0.75, "rgba(0,0,0,0.08)");
  sheen.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.globalAlpha = 1;
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  _cache.set(key, tex);
  return tex;
}

export function getFaceTexture({ skin = "#c9926b", hair = "#241913", beard = false, gender = "M" } = {}) {
  const key = `face:${skin}:${hair}:${beard ? 1 : 0}:${gender}`;
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 256);
  if (!made) return null;
  const { canvas, ctx } = made;
  const isF = gender === "F";

  // 1. Warm skin base + soft contour shading
  ctx.fillStyle = skin;
  ctx.fillRect(0, 0, 256, 256);

  const cheekGlow = (cx, cy, r, col, a) => {
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = a;
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  };

  // Forehead & nose bridge soft highlight
  cheekGlow(128, 86, 36, shadeHex(skin, 22), 0.34);
  cheekGlow(128, 134, 22, shadeHex(skin, 18), 0.28);
  // Warm natural cheek blush
  cheekGlow(98, 144, 22, isF ? "#d97a72" : "#c86d5f", isF ? 0.26 : 0.14);
  cheekGlow(158, 144, 22, isF ? "#d97a72" : "#c86d5f", isF ? 0.26 : 0.14);
  // Subtle under-eye & under-jaw soft shadow
  cheekGlow(110, 127, 13, shadeHex(skin, -28), 0.22);
  cheekGlow(146, 127, 13, shadeHex(skin, -28), 0.22);
  cheekGlow(128, 198, 42, shadeHex(skin, -36), 0.32);

  // Subtle scalp/hairline framing shadow along top edge
  ctx.globalAlpha = 0.24;
  ctx.fillStyle = shadeHex(hair, -10);
  ctx.fillRect(0, 0, 256, 54);
  ctx.globalAlpha = 1;

  // 2. Groomed natural beard/stubble gradient (when enabled)
  if (beard) {
    const bg = ctx.createRadialGradient(128, 178, 10, 128, 176, 48);
    bg.addColorStop(0, shadeHex(hair, 4));
    bg.addColorStop(0.65, shadeHex(hair, -4));
    bg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = 0.56;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.ellipse(128, 176, 36, 32, 0, 0, Math.PI * 2);
    ctx.fill();
    // Subtle mustache arch
    ctx.globalAlpha = 0.62;
    ctx.strokeStyle = hair;
    ctx.lineWidth = 4.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(114, 159);
    ctx.quadraticCurveTo(128, 153, 142, 159);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 3. Arched natural eyebrows with soft hair strokes
  ctx.strokeStyle = shadeHex(hair, -8);
  ctx.lineWidth = isF ? 2.8 : 3.8;
  ctx.lineCap = "round";
  ctx.globalAlpha = 0.86;
  ctx.beginPath();
  ctx.moveTo(100, 107);
  ctx.quadraticCurveTo(111, isF ? 99 : 102, 122, 106);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(134, 106);
  ctx.quadraticCurveTo(145, isF ? 99 : 102, 156, 107);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // 4. Realistic almond human eyes (crease, lash line, ivory sclera, rich iris, pupil, catchlight)
  const drawEye = (ex) => {
    // Upper eyelid crease
    ctx.strokeStyle = shadeHex(skin, -42);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ex - 9.5, 117);
    ctx.quadraticCurveTo(ex, 112.2, ex + 9.5, 117);
    ctx.stroke();

    // Almond sclera
    ctx.fillStyle = "#f4efe9";
    ctx.beginPath();
    ctx.moveTo(ex - 9, 120.5);
    ctx.quadraticCurveTo(ex, 114.2, ex + 9, 120.5);
    ctx.quadraticCurveTo(ex, 126.2, ex - 9, 120.5);
    ctx.closePath();
    ctx.fill();

    // Soft radial iris (deep warm brown/hazel)
    const irisGrad = ctx.createRadialGradient(ex, 120.2, 1, ex, 120.2, 4.9);
    irisGrad.addColorStop(0, "#1c120c");
    irisGrad.addColorStop(0.5, "#593822");
    irisGrad.addColorStop(1, "#2b1910");
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, 120.2, 4.6, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = "#0b0908";
    ctx.beginPath();
    ctx.arc(ex, 120.2, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Corneal catchlight glint (gives instant human life!)
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.arc(ex + 1.4, 118.6, 1.05, 0, Math.PI * 2);
    ctx.fill();

    // Natural upper lash line
    ctx.strokeStyle = isF ? "#1a1310" : "#281c17";
    ctx.lineWidth = isF ? 2.1 : 1.5;
    ctx.beginPath();
    ctx.moveTo(ex - 9.2, 120.5);
    ctx.quadraticCurveTo(ex, 114.1, ex + 9.2, 120.5);
    ctx.stroke();

    // Gentle lower eyelid shadow
    ctx.strokeStyle = shadeHex(skin, -28);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(ex - 7.5, 121.6);
    ctx.quadraticCurveTo(ex, 125.6, ex + 7.5, 121.6);
    ctx.stroke();
  };
  drawEye(111);
  drawEye(145);

  // 5. Soft nose bridge shadow & subtle nostrils
  cheekGlow(124, 138, 9, shadeHex(skin, -24), 0.25);
  cheekGlow(132, 138, 9, shadeHex(skin, -24), 0.25);
  ctx.fillStyle = shadeHex(skin, -52);
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.ellipse(123.5, 149.2, 2.1, 1.2, 0.2, 0, Math.PI * 2);
  ctx.ellipse(132.5, 149.2, 2.1, 1.2, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = shadeHex(skin, -28);
  ctx.fillRect(126.8, 152, 2.4, 7.5);
  ctx.globalAlpha = 1;

  // 6. Sculpted natural human lips with gentle calm smile
  const upperLip = isF ? "#a85250" : shadeHex(skin, -42);
  const lowerLip = isF ? "#be6764" : shadeHex(skin, -28);
  ctx.fillStyle = upperLip;
  ctx.beginPath();
  ctx.moveTo(114, 166.2);
  ctx.quadraticCurveTo(123, 161.8, 128, 163.6);
  ctx.quadraticCurveTo(133, 161.8, 142, 166.2);
  ctx.quadraticCurveTo(128, 168.4, 114, 166.2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = lowerLip;
  ctx.beginPath();
  ctx.moveTo(115, 166.5);
  ctx.quadraticCurveTo(128, 168.8, 141, 166.5);
  ctx.quadraticCurveTo(128, 174.4, 115, 166.5);
  ctx.closePath();
  ctx.fill();

  // Gentle lip parting line
  ctx.strokeStyle = shadeHex(skin, -64);
  ctx.lineWidth = 0.9;
  ctx.globalAlpha = 0.65;
  ctx.beginPath();
  ctx.moveTo(114.5, 166.2);
  ctx.quadraticCurveTo(128, 168.8, 141.5, 166.2);
  ctx.stroke();
  ctx.globalAlpha = 1;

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

export function getFloorRoughnessMap() {
  const key = "pbr:floor_rough";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 256);
  if (!made) return null;
  const { canvas, ctx } = made;
  // Matte grout lines (bright = rough) + glossy travertine tiles (dark = smooth)
  ctx.fillStyle = "#e6e6e6";
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const base = (row + col) % 2 === 0 ? 78 : 92;
      ctx.fillStyle = `rgb(${base},${base},${base})`;
      ctx.fillRect(col * 64 + 2, row * 64 + 2, 60, 60);
      ctx.fillStyle = "rgba(130,130,130,0.45)";
      ctx.fillRect(col * 64 + 8, row * 64 + 14 + ((row * 9 + col * 11) % 30), 34, 2);
      ctx.fillStyle = "rgba(55,55,55,0.4)";
      ctx.fillRect(col * 64 + 20, row * 64 + 34, 22, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 5);
  _cache.set(key, tex);
  return tex;
}

export function getFloorBumpMap() {
  const key = "pbr:floor_bump";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 256);
  if (!made) return null;
  const { canvas, ctx } = made;
  ctx.fillStyle = "#222222";
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = "#d8d8d8";
      ctx.fillRect(col * 64 + 2, row * 64 + 2, 60, 60);
      ctx.fillStyle = "rgba(180,180,180,0.5)";
      ctx.fillRect(col * 64 + 10, row * 64 + 18 + (col * 9 % 26), 28, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 5);
  _cache.set(key, tex);
  return tex;
}

export function getWoodRoughnessMap() {
  const key = "pbr:wood_rough";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(256, 128);
  if (!made) return null;
  const { canvas, ctx } = made;
  ctx.fillStyle = "#7a7a7a";
  ctx.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y += 2) {
    const shade = 92 + Math.round(Math.sin(y * 0.24) * 28);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(0, y, 256, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  _cache.set(key, tex);
  return tex;
}

export function getFabricBumpMap() {
  const key = "pbr:fabric_bump";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(64, 64);
  if (!made) return null;
  const { canvas, ctx } = made;
  ctx.fillStyle = "#686868";
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 2) {
    for (let x = 0; x < 64; x += 2) {
      const bright = ((x + y) / 2) % 2 === 0;
      ctx.fillStyle = bright ? "#9e9e9e" : "#505050";
      ctx.fillRect(x, y, 1.5, 1.5);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  _cache.set(key, tex);
  return tex;
}

export function getSkinMicroBumpMap() {
  const key = "pbr:skin_bump";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(64, 64);
  if (!made) return null;
  const { canvas, ctx } = made;
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 180; i++) {
    const x = (i * 37) % 64;
    const y = (i * 53) % 64;
    const v = 112 + (i % 30);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  _cache.set(key, tex);
  return tex;
}

export function getSoftShadowTexture() {
  const key = "sprite:soft_shadow";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(128, 128);
  if (!made) return null;
  const { canvas, ctx } = made;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  grad.addColorStop(0, "rgba(2, 6, 23, 0.65)");
  grad.addColorStop(0.45, "rgba(2, 6, 23, 0.28)");
  grad.addColorStop(0.8, "rgba(2, 6, 23, 0.06)");
  grad.addColorStop(1, "rgba(2, 6, 23, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  _cache.set(key, tex);
  return tex;
}

export function getParticleGlowTexture() {
  const key = "sprite:particle_glow";
  if (_cache.has(key)) return _cache.get(key);
  const made = makeCanvas(64, 64);
  if (!made) return null;
  const { canvas, ctx } = made;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
  grad.addColorStop(0.35, "rgba(255, 255, 255, 0.55)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  _cache.set(key, tex);
  return tex;
}
