import { memo, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { findOfficePath } from "./officeNav.js";
import {
  getFabricBumpMap,
  getFabricTexture,
  getFaceTexture,
  getHairTexture,
  getLabelBadgeTexture,
  getSkinMicroBumpMap,
  getSkinTexture,
  getSoftShadowTexture,
} from "./officeTextures.js";

/**
 * Lifelike Articulated Humanoid Character System (`HumanoidRig.jsx`)
 *
 * Key upgrades:
 *   - Cleanly articulated pelvis / waist / chest / collar / open-front blazer anatomy attached
 *     directly to bone nodes (fixes the SkinnedMesh bind-matrix wrapping/explosion bug over heads).
 *   - True seated chair alignment (hips y=0.49 matching chair seat top) with natural knee bend.
 *   - Expressive 4-beat conversational talking & body-language gestures (upper arms, forearms,
 *     hands/wrists, spine lean, chest/neck turn toward audience, head nods/tilts, talking mouth).
 *   - Lightweight cached 3D Sprite nameplate for idle unselected staff (reduces Drei <Html> DOM
 *     portals from 20 to only active speakers / selected / busy agents for smooth 60fps rendering).
 *   - Wrapped in React.memo for minimal re-renders.
 */

const STATUS_COLORS = {
  IDLE: "#64748b",
  PENDING: "#94a3b8",
  RESEARCHING: "#60a5fa",
  ANALYZING: "#38bdf8",
  CODING: "#10b981",
  BACKTESTING: "#a78bfa",
  REVIEWING: "#facc15",
  PAUSING: "#fbbf24",
  PAUSED: "#f59e0b",
  BLOCKED: "#fb7185",
  COMPLETED: "#2dd4bf",
  CANCELLED: "#ef4444",
};

export function formatStatusBadge(status = "IDLE", inMeeting = false) {
  if (inMeeting) return "MEETING";
  switch (String(status || "IDLE").toUpperCase()) {
    case "ANALYZING": return "SCANNING";
    case "RESEARCHING": return "RESEARCH";
    case "CODING": return "CODING";
    case "BACKTESTING": return "BACKTEST";
    case "REVIEWING": return "REVIEW";
    case "COMPLETED": return "DONE";
    case "BLOCKED": return "BLOCKED";
    case "PAUSED": return "PAUSED";
    case "PAUSING": return "PAUSING";
    case "PENDING": return "QUEUED";
    case "CANCELLED": return "STOPPED";
    default: return "READY";
  }
}

export const AVATAR_PROFILES = {
  CHIEF_ORCHESTRATOR: { gender: "M", h: 1.82, build: 1.0, skin: "#c68e65", hair: "#1f1916", hairStyle: "executive_part", outfit: "blazer", suit: "#1b2a4a", shirt: "#f8fafc", tie: "#8c6d46", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  MARKET_ANALYST: { gender: "M", h: 1.77, build: 0.96, skin: "#d9a27b", hair: "#2b1d14", hairStyle: "short_fade", outfit: "blazer", suit: "#334e68", shirt: "#eef4f8", tie: "#1b2a4a", pants: "#1f2630", shoes: "#291d16", glasses: false, headset: true, lanyard: true, beard: true },
  MACRO_NEWS_ANALYST: { gender: "F", h: 1.70, build: 0.9, skin: "#e6b894", hair: "#4a2c18", hairStyle: "bob", outfit: "cardigan", suit: "#8c735b", shirt: "#f8fafc", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: true, lanyard: true, tablet: true, beard: false },
  OPTIONS_FLOW_ANALYST: { gender: "M", h: 1.80, build: 1.02, skin: "#a96e4b", hair: "#141110", hairStyle: "curly_crop", outfit: "polo", suit: "#2b3441", shirt: "#dbe7f2", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: false, headset: true, watch: true, beard: true },
  SMC_ANALYST: { gender: "M", h: 1.74, build: 0.94, skin: "#cf966c", hair: "#1c1512", hairStyle: "swept_wave", outfit: "jacket", suit: "#36493d", shirt: "#f3f6f4", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: true, watch: true, lanyard: true, beard: false },
  STRATEGY_RESEARCHER: { gender: "F", h: 1.69, build: 0.88, skin: "#ecc3a1", hair: "#2d1e15", hairStyle: "ponytail", outfit: "turtleneck", suit: "#3f4754", shirt: "#e2e8f0", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: true, tablet: true, lanyard: true, beard: false },
  STRATEGY_OPTIMIZER: { gender: "M", h: 1.84, build: 0.98, skin: "#b87f58", hair: "#171311", hairStyle: "side_part", outfit: "vest", suit: "#334e68", shirt: "#f8fafc", tie: "#52242c", pants: "#1f2630", shoes: "#291d16", glasses: false, watch: true, lanyard: true, beard: false },
  BACKTEST_ENGINEER: { gender: "M", h: 1.79, build: 1.06, skin: "#d7a37e", hair: "#3d2b1f", hairStyle: "buzz", outfit: "hoodie", suit: "#3f4754", shirt: "#d8dee6", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: false, headset: true, beard: true },
  ML_SCIENTIST: { gender: "F", h: 1.68, build: 0.87, skin: "#c9926b", hair: "#16110e", hairStyle: "bun", outfit: "labcoat", suit: "#e5e7eb", shirt: "#334e68", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: true, tablet: true, lanyard: true, beard: false },
  INDEPENDENT_VALIDATOR: { gender: "M", h: 1.81, build: 0.95, skin: "#9f6948", hair: "#23201e", hairStyle: "short_fade", outfit: "blazer", suit: "#2b3441", shirt: "#eef2f6", tie: "#334e68", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  RISK_OFFICER: { gender: "M", h: 1.76, build: 1.04, skin: "#c48b63", hair: "#322823", hairStyle: "executive_part", outfit: "blazer", suit: "#52242c", shirt: "#f8fafc", tie: "#2b3441", pants: "#161e2b", shoes: "#291d16", glasses: true, watch: true, lanyard: true, beard: true },
  PAPER_TRADING_SUPERVISOR: { gender: "F", h: 1.71, build: 0.91, skin: "#e0b08a", hair: "#5a3825", hairStyle: "layered_mid", outfit: "cardigan", suit: "#2b3441", shirt: "#f1f5f9", tie: null, pants: "#33302b", shoes: "#291d16", glasses: false, headset: true, lanyard: true, beard: false },
  DATA_ENGINEER: { gender: "M", h: 1.78, build: 0.97, skin: "#b67c55", hair: "#181311", hairStyle: "side_part", outfit: "polo", suit: "#36493d", shirt: "#e6efe9", tie: null, pants: "#2a2724", shoes: "#14171d", glasses: true, watch: true, lanyard: true, beard: false },
  SRE_MONITOR: { gender: "M", h: 1.85, build: 1.03, skin: "#d9a57f", hair: "#2a1f18", hairStyle: "curly_crop", outfit: "jacket", suit: "#3f4754", shirt: "#edf2f7", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: false, headset: true, watch: true, beard: true },
  SECURITY_AUDITOR: { gender: "F", h: 1.73, build: 0.92, skin: "#8d5b3e", hair: "#141110", hairStyle: "bob", outfit: "turtleneck", suit: "#1b2a4a", shirt: "#e2e8f0", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  SOFTWARE_ARCHITECT: { gender: "M", h: 1.83, build: 1.0, skin: "#c9926b", hair: "#47423e", hairStyle: "executive_part", outfit: "blazer", suit: "#1b2a4a", shirt: "#f8fafc", tie: "#5c4738", pants: "#161e2b", shoes: "#291d16", glasses: true, watch: true, tablet: true, beard: true },
  BACKEND_DEVELOPER: { gender: "M", h: 1.79, build: 0.99, skin: "#d8a37d", hair: "#201713", hairStyle: "swept_wave", outfit: "hoodie", suit: "#2b3441", shirt: "#e8eef2", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: true, headset: true, beard: false },
  FRONTEND_DEVELOPER: { gender: "F", h: 1.67, build: 0.86, skin: "#e9be9a", hair: "#6b3e26", hairStyle: "ponytail", outfit: "jacket", suit: "#8c735b", shirt: "#f8fafc", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: false, watch: true, tablet: true, beard: false },
  QA_SECURITY_REVIEWER: { gender: "F", h: 1.75, build: 0.94, skin: "#b07651", hair: "#1d1715", hairStyle: "layered_mid", outfit: "vest", suit: "#3f4754", shirt: "#f8fafc", tie: "#334e68", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  GITOPS_RELEASE_ENGINEER: { gender: "M", h: 1.77, build: 0.98, skin: "#cf9972", hair: "#2b1e16", hairStyle: "short_fade", outfit: "polo", suit: "#334e68", shirt: "#edf2f7", tie: null, pants: "#33302b", shoes: "#291d16", glasses: false, headset: true, watch: true, beard: false },
};

const DYNAMIC_SKIN_POOL = ["#dfa983", "#c9926b", "#e6b995", "#be865f", "#d6a078", "#a96e4b"];
const DYNAMIC_HAIR_POOL = ["short_fade", "bob", "layered_mid", "ponytail", "swept_wave", "curly_crop"];
const DYNAMIC_SUIT_POOL = ["#1e293b", "#1e3a5f", "#334155", "#3f4f44", "#5c4738", "#2d3748"];

export function getAvatarProfileForAgent(agent) {
  if (AVATAR_PROFILES[agent?.id]) return AVATAR_PROFILES[agent.id];
  if (agent?.avatarProfile && typeof agent.avatarProfile === "object") return agent.avatarProfile;
  const seed = String(agent?.id || agent?.name || "x").split("").reduce((s, ch) => s + ch.charCodeAt(0), 0);
  const hairStyle = DYNAMIC_HAIR_POOL[seed % DYNAMIC_HAIR_POOL.length];
  const isF = ["bob", "layered_mid", "ponytail"].includes(hairStyle);
  return {
    gender: isF ? "F" : "M",
    h: 1.69 + (seed % 14) * 0.01,
    build: isF ? 0.89 + (seed % 8) * 0.01 : 0.95 + (seed % 10) * 0.01,
    skin: DYNAMIC_SKIN_POOL[seed % DYNAMIC_SKIN_POOL.length],
    hair: "#241913",
    hairStyle,
    outfit: "blazer",
    suit: DYNAMIC_SUIT_POOL[seed % DYNAMIC_SUIT_POOL.length],
    shirt: "#f1f5f9",
    tie: isF ? null : "#334e68",
    pants: "#161e2b",
    shoes: "#14171d",
    glasses: seed % 2 === 0,
    lanyard: true,
    tablet: seed % 3 === 0,
    beard: !isF && seed % 4 === 0,
  };
}

let _manifestPromise = null;
const _gltfCache = new Map();

function loadModelsManifestOnce() {
  if (_manifestPromise) return _manifestPromise;
  _manifestPromise = fetch("/models/manifest.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return _manifestPromise;
}

function buildTaperedLimbGeometry(profilePairs, radialSegs = 12) {
  const pts = profilePairs.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.computeVertexNormals();
  return geo;
}

function buildSculptedHeadGeometry(isFemale = false) {
  const geo = new THREE.SphereGeometry(0.118, 24, 20, -Math.PI / 2, Math.PI * 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= isFemale ? 0.83 : 0.86;
    y *= 1.09;
    z *= 0.96;

    if (y < 0.01) {
      const t = Math.min(1, Math.abs(y) / 0.128);
      const jawTaper = isFemale ? 0.72 : 0.79;
      x *= 1 - t * (1 - jawTaper);
      if (z > 0) z += t * (1 - t * 0.55) * 0.012;
      else z *= 1 - t * 0.18;
    }

    if (y > -0.028 && y < 0.02 && z > 0.02) {
      const cheek = Math.exp(-Math.pow((y + 0.005) / 0.026, 2)) * Math.exp(-Math.pow((Math.abs(x) - 0.048) / 0.032, 2));
      z += cheek * 0.008;
      x *= 1 + cheek * 0.04;
    }

    if (y > 0.002 && y < 0.036 && z > 0.04) {
      const sock = Math.exp(-Math.pow((y - 0.019) / 0.016, 2)) * Math.exp(-Math.pow((Math.abs(x) - 0.035) / 0.02, 2));
      z -= sock * 0.0065;
    }

    if (z > 0.06 && y > -0.034 && y < 0.028 && Math.abs(x) < 0.026) {
      const nx = Math.exp(-Math.pow(x / 0.013, 2));
      const ny = Math.exp(-Math.pow((y + 0.008) / 0.022, 2));
      const tipBoost = Math.exp(-Math.pow((y + 0.018) / 0.011, 2)) * 0.008;
      z += nx * (ny * 0.015 + tipBoost);
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildLayeredHairGroup(profile, hairMat) {
  const g = new THREE.Group();
  const hs = profile.hairStyle || "short_fade";

  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.123, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
  crown.scale.set(profile.gender === "F" ? 0.87 : 0.90, 1.06, 0.99);
  crown.position.set(0, 0.092, -0.008);
  crown.castShadow = true;
  g.add(crown);

  const nape = new THREE.Mesh(new THREE.SphereGeometry(0.106, 14, 10, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.34, Math.PI * 0.52), hairMat);
  nape.scale.set(0.88, 1.02, 0.94);
  nape.position.set(0, 0.082, -0.014);
  nape.rotation.y = Math.PI / 2;
  g.add(nape);

  if (hs === "ponytail") {
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.007, 6, 12), new THREE.MeshStandardMaterial({ color: "#27272a", roughness: 0.5 }));
    tie.position.set(0, 0.105, -0.108); tie.rotation.x = 0.5;
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.16, 6, 10), hairMat);
    tail.position.set(0, 0.03, -0.132); tail.rotation.x = 0.28; tail.scale.set(1.05, 1, 0.86);
    g.add(tie, tail);
    [-0.082, 0.082].forEach((sx) => {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.09, 5, 8), hairMat);
      lock.position.set(sx, 0.075, 0.035); lock.rotation.z = sx < 0 ? 0.18 : -0.18;
      g.add(lock);
    });
  } else if (hs === "bun") {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.052, 14, 12), hairMat);
    bun.scale.set(1.08, 0.94, 0.95);
    bun.position.set(0, 0.15, -0.108);
    g.add(bun);
  } else if (hs === "bob" || hs === "layered_mid") {
    const len = hs === "layered_mid" ? 0.21 : 0.145;
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.116, len, 14, 1, false, -Math.PI * 0.72, Math.PI * 1.44), hairMat);
    back.rotation.y = Math.PI;
    back.position.set(0, hs === "layered_mid" ? 0.033 : 0.063, -0.02);
    g.add(back);
    [-0.088, 0.088].forEach((sx) => {
      const side = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, len * 0.62, 5, 8), hairMat);
      side.position.set(sx, hs === "layered_mid" ? 0.03 : 0.06, 0.018);
      g.add(side);
    });
  } else if (hs === "swept_wave" || hs === "executive_part" || hs === "side_part") {
    const sweep = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.105, 6, 10), hairMat);
    sweep.position.set(0.014, 0.184, 0.04);
    sweep.rotation.z = Math.PI / 2 - 0.18;
    sweep.scale.set(0.95, 1.0, 0.85);
    g.add(sweep);
    [-0.09, 0.09].forEach((sx) => {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.058, 0.024), hairMat);
      sb.position.set(sx, 0.085, 0.022);
      g.add(sb);
    });
  } else if (hs === "curly_crop") {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), hairMat);
      puff.position.set(Math.cos(a) * 0.056, 0.175 + (i % 2) * 0.009, Math.sin(a) * 0.048 - 0.008);
      g.add(puff);
    }
  } else if (hs === "short_fade") {
    const crest = new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10), hairMat);
    crest.scale.set(1.22, 0.52, 1.15);
    crest.position.set(0, 0.183, 0.018);
    g.add(crest);
  }
  return g;
}

function buildSculptedHand(hBone, skinMat, isLeft) {
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.029, 10, 8), skinMat);
  palm.scale.set(0.9, 1.24, 0.5);
  palm.position.set(0, -0.032, 0);
  hBone.add(palm);

  const fingerOffsets = [-0.017, -0.0055, 0.006, 0.017];
  const fingerLens = [0.037, 0.045, 0.042, 0.033];
  fingerOffsets.forEach((fx, i) => {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0052, fingerLens[i], 3, 5), skinMat);
    f.position.set(fx, -0.068 - fingerLens[i] * 0.35, 0.007);
    f.rotation.x = 0.24 + i * 0.03;
    hBone.add(f);
  });

  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0062, 0.027, 3, 5), skinMat);
  thumb.position.set(isLeft ? 0.025 : -0.025, -0.042, 0.012);
  thumb.rotation.z = isLeft ? -0.48 : 0.48;
  thumb.rotation.x = 0.22;
  hBone.add(thumb);
}

/**
 * Cleanly articulated corporate human anatomy — zero SkinnedMesh inverse-bind wrapping bugs!
 * Pelvis/belt live on `hips`, waist lives on `spine`, broad chest/shoulders/lapels live on `chest`.
 */
function buildArticulatedHumanoid(profile) {
  const isF = profile.gender === "F";
  const bScale = profile.build || 1.0;
  const hScale = (profile.h || 1.76) / 1.76;
  const shHalf = (isF ? 0.194 : 0.214) * bScale;
  const hipHalf = (isF ? 0.104 : 0.100) * bScale;

  const hips = new THREE.Group(); hips.name = "hips"; hips.position.set(0, 0.90, 0);
  const spine = new THREE.Group(); spine.name = "spine"; spine.position.set(0, 0.14, 0);
  const chest = new THREE.Group(); chest.name = "chest"; chest.position.set(0, 0.19, 0);
  const neck = new THREE.Group(); neck.name = "neck"; neck.position.set(0, 0.23, 0);
  const head = new THREE.Group(); head.name = "head"; head.position.set(0, 0.088, 0);

  const lUpperArm = new THREE.Group(); lUpperArm.name = "lUpperArm"; lUpperArm.position.set(-shHalf, 0.175, 0);
  const lForearm = new THREE.Group(); lForearm.name = "lForearm"; lForearm.position.set(0, -0.255, 0);
  const lHand = new THREE.Group(); lHand.name = "lHand"; lHand.position.set(0, -0.235, 0);

  const rUpperArm = new THREE.Group(); rUpperArm.name = "rUpperArm"; rUpperArm.position.set(shHalf, 0.175, 0);
  const rForearm = new THREE.Group(); rForearm.name = "rForearm"; rForearm.position.set(0, -0.255, 0);
  const rHand = new THREE.Group(); rHand.name = "rHand"; rHand.position.set(0, -0.235, 0);

  const lThigh = new THREE.Group(); lThigh.name = "lThigh"; lThigh.position.set(-hipHalf, -0.02, 0);
  const lCalf = new THREE.Group(); lCalf.name = "lCalf"; lCalf.position.set(0, -0.42, 0);
  const lFoot = new THREE.Group(); lFoot.name = "lFoot"; lFoot.position.set(0, -0.40, 0.035);

  const rThigh = new THREE.Group(); rThigh.name = "rThigh"; rThigh.position.set(hipHalf, -0.02, 0);
  const rCalf = new THREE.Group(); rCalf.name = "rCalf"; rCalf.position.set(0, -0.42, 0);
  const rFoot = new THREE.Group(); rFoot.name = "rFoot"; rFoot.position.set(0, -0.40, 0.035);

  hips.add(spine, lThigh, rThigh);
  spine.add(chest);
  chest.add(neck, lUpperArm, rUpperArm);
  neck.add(head);
  lUpperArm.add(lForearm); lForearm.add(lHand);
  rUpperArm.add(rForearm); rForearm.add(rHand);
  lThigh.add(lCalf); lCalf.add(lFoot);
  rThigh.add(rCalf); rCalf.add(rFoot);

  const bones = { hips, spine, chest, neck, head, lUpperArm, lForearm, lHand, rUpperArm, rForearm, rHand, lThigh, lCalf, lFoot, rThigh, rCalf, rFoot };
  const root = new THREE.Group();
  root.scale.setScalar(hScale);
  root.add(hips);

  const skinTex = getSkinTexture(profile.skin);
  const faceTex = getFaceTexture(profile);
  const hairTex = getHairTexture(profile.hair);
  const suitTex = getFabricTexture(profile.suit);
  const pantsTex = getFabricTexture(profile.pants);
  const fabricBump = getFabricBumpMap();
  const skinBump = getSkinMicroBumpMap();

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: skinTex ? "#ffffff" : profile.skin,
    map: skinTex || null,
    bumpMap: skinBump || null,
    bumpScale: 0.0025,
    roughness: 0.52,
    metalness: 0.01,
    sheen: 0.35,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#ffc8aa"),
    clearcoat: 0.08,
    clearcoatRoughness: 0.55,
    envMapIntensity: 0.85,
  });
  const faceMat = new THREE.MeshPhysicalMaterial({
    color: faceTex ? "#ffffff" : profile.skin,
    map: faceTex || skinTex || null,
    bumpMap: skinBump || null,
    bumpScale: 0.0022,
    roughness: 0.5,
    metalness: 0.01,
    sheen: 0.35,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color("#ffc8aa"),
    clearcoat: 0.08,
    clearcoatRoughness: 0.55,
    envMapIntensity: 0.85,
  });
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: hairTex ? "#ffffff" : profile.hair,
    map: hairTex || null,
    roughness: 0.56,
    metalness: 0.06,
    clearcoat: 0.34,
    clearcoatRoughness: 0.36,
    envMapIntensity: 0.95,
  });
  const suitMat = new THREE.MeshPhysicalMaterial({
    color: suitTex ? "#ffffff" : profile.suit,
    map: suitTex || null,
    bumpMap: fabricBump || null,
    bumpScale: 0.007,
    roughness: 0.76,
    metalness: 0.04,
    sheen: 0.58,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color("#e2e8f0"),
    envMapIntensity: 0.7,
  });
  const shirtMat = new THREE.MeshPhysicalMaterial({
    color: profile.shirt,
    bumpMap: fabricBump || null,
    bumpScale: 0.004,
    roughness: 0.72,
    metalness: 0.02,
    sheen: 0.35,
    sheenRoughness: 0.72,
    envMapIntensity: 0.72,
  });
  const pantsMat = new THREE.MeshPhysicalMaterial({
    color: pantsTex ? "#ffffff" : profile.pants,
    map: pantsTex || null,
    bumpMap: fabricBump || null,
    bumpScale: 0.006,
    roughness: 0.8,
    metalness: 0.02,
    sheen: 0.42,
    sheenRoughness: 0.8,
    envMapIntensity: 0.62,
  });
  const shoeMat = new THREE.MeshPhysicalMaterial({
    color: profile.shoes,
    roughness: 0.32,
    metalness: 0.16,
    clearcoat: 0.65,
    clearcoatRoughness: 0.22,
    envMapIntensity: 1.0,
  });

  const disposables = [];

  // 1. Pelvis & tailored belt (on hips bone)
  const pelvisGeo = buildTaperedLimbGeometry([
    [0.132 * bScale * (isF ? 1.04 : 0.99), -0.05],
    [0.150 * bScale * (isF ? 1.06 : 1.00), 0.03],
    [0.146 * bScale * (isF ? 1.02 : 0.98), 0.11],
    [0.132 * bScale * (isF ? 0.95 : 0.96), 0.15],
  ], 16);
  pelvisGeo.scale(1.12, 1.0, isF ? 0.68 : 0.66);
  disposables.push(pelvisGeo);
  const pelvisMesh = new THREE.Mesh(pelvisGeo, pantsMat);
  pelvisMesh.castShadow = true;
  pelvisMesh.receiveShadow = true;
  hips.add(pelvisMesh);

  [-hipHalf * 0.94, hipHalf * 0.94].forEach((hx) => {
    const hipCap = new THREE.Mesh(new THREE.SphereGeometry(0.082 * bScale, 10, 8), pantsMat);
    hipCap.scale.set(1.0, 0.92, 0.96);
    hipCap.position.set(hx, -0.015, 0);
    hips.add(hipCap);
  });

  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.142 * bScale * (isF ? 0.99 : 0.97), 0.145 * bScale * (isF ? 1.01 : 0.98), 0.032, 16),
    new THREE.MeshStandardMaterial({ color: "#1c1917", roughness: 0.38, metalness: 0.22 })
  );
  belt.scale.set(1.12, 1, 0.68);
  belt.position.set(0, 0.12, 0);
  hips.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.03, 0.014), new THREE.MeshStandardMaterial({ color: "#d4af37", metalness: 0.8, roughness: 0.25 }));
  buckle.position.set(0, 0.12, 0.098 * bScale);
  hips.add(buckle);

  // 2. Sculpted tapered waist / mid-torso (on spine bone)
  const waistGeo = buildTaperedLimbGeometry([
    [0.130 * bScale * (isF ? 0.93 : 0.96), -0.03],
    [0.126 * bScale * (isF ? 0.88 : 0.95), 0.09],
    [0.148 * bScale * (isF ? 0.92 : 0.99), 0.21],
  ], 16);
  waistGeo.scale(1.13, 1.0, isF ? 0.66 : 0.64);
  disposables.push(waistGeo);
  const isOpenJacket = profile.outfit === "blazer" || profile.outfit === "labcoat" || profile.outfit === "cardigan";
  const waistMesh = new THREE.Mesh(waistGeo, isOpenJacket ? shirtMat : suitMat);
  waistMesh.castShadow = true;
  waistMesh.receiveShadow = true;
  spine.add(waistMesh);

  if (isOpenJacket) {
    // Open tailored jacket side panels framing the crisp shirt front
    [-0.088, 0.088].forEach((jx) => {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.115 * bScale, 0.24, 0.18 * bScale), suitMat);
      panel.position.set(jx * bScale, 0.09, -0.012);
      panel.castShadow = true;
      spine.add(panel);
    });
    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(0.28 * bScale, 0.24, 0.07 * bScale), suitMat);
    backPanel.position.set(0, 0.09, -0.068 * bScale);
    spine.add(backPanel);
  }

  // 3. Broad sculpted upper chest & ribcage (on chest bone)
  const wScale = isF ? 0.91 : 1.0;
  const chestGeo = buildTaperedLimbGeometry([
    [0.144 * bScale * wScale, -0.03],
    [0.168 * bScale * wScale, 0.08],
    [0.190 * bScale * wScale, 0.18],
    [0.152 * bScale * wScale, 0.23],
    [0.062, 0.255],
  ], 18);
  chestGeo.scale(1.14, 1.0, isF ? 0.68 : 0.65);
  disposables.push(chestGeo);
  const chestMesh = new THREE.Mesh(chestGeo, suitMat);
  chestMesh.castShadow = true;
  chestMesh.receiveShadow = true;
  chest.add(chestMesh);

  // Rounded deltoid shoulder caps bridging seamlessly into upper arms
  [-shHalf * 0.92, shHalf * 0.92].forEach((sx) => {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.062 * bScale, 10, 8), suitMat);
    cap.scale.set(1.05, 0.92, 0.96);
    cap.position.set(sx, 0.17, 0);
    chest.add(cap);
  });

  // Crisp shirt collar, tailored lapels & tie cleanly positioned on chest front
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.060, 0.078, 0.056, 14), shirtMat);
  collar.position.set(0, 0.232, 0.006);
  chest.add(collar);
  if (isOpenJacket) {
    const vShirt = new THREE.Mesh(new THREE.ConeGeometry(0.058, 0.22, 8), shirtMat);
    vShirt.rotation.x = Math.PI;
    vShirt.scale.set(1.0, 1, 0.30);
    vShirt.position.set(0, 0.125, 0.106 * bScale);
    const lapelL = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.185, 5, 8), suitMat);
    lapelL.position.set(-0.048 * bScale, 0.118, 0.108 * bScale); lapelL.rotation.z = -0.24; lapelL.scale.set(1.2, 1, 0.48);
    const lapelR = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.185, 5, 8), suitMat);
    lapelR.position.set(0.048 * bScale, 0.118, 0.108 * bScale); lapelR.rotation.z = 0.24; lapelR.scale.set(1.2, 1, 0.48);
    chest.add(vShirt, lapelL, lapelR);
    if (profile.tie) {
      const tieMat = new THREE.MeshStandardMaterial({ color: profile.tie, roughness: 0.4 });
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), tieMat);
      knot.position.set(0, 0.195, 0.116 * bScale);
      const tie = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.21, 6), tieMat);
      tie.scale.set(1, 1, 0.32);
      tie.position.set(0, 0.085, 0.118 * bScale);
      chest.add(knot, tie);
    }
  }
  if (profile.lanyard) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.0052, 5, 18, Math.PI), new THREE.MeshStandardMaterial({ color: "#38bdf8" }));
    strap.position.set(0, 0.20, 0.055); strap.rotation.x = 0.62;
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.054, 0.005), new THREE.MeshStandardMaterial({ color: "#f8fafc" }));
    badge.position.set(0.036, 0.045, 0.115 * bScale);
    chest.add(strap, badge);
  }

  // 4. Clean human neck & sculpted head fully above collar/shoulders
  const neckGeo = buildTaperedLimbGeometry([[0.054, 0], [0.046, 0.04], [0.044, 0.08], [0.050, 0.11]], 12);
  disposables.push(neckGeo);
  const neckMesh = new THREE.Mesh(neckGeo, skinMat);
  neckMesh.position.set(0, -0.004, 0);
  neck.add(neckMesh);

  const headGeo = buildSculptedHeadGeometry(isF);
  disposables.push(headGeo);
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.position.set(0, 0.085, 0);
  headMesh.castShadow = true;
  head.add(headMesh);

  const earGeo = new THREE.SphereGeometry(0.021, 8, 8);
  disposables.push(earGeo);
  const lEar = new THREE.Mesh(earGeo, skinMat); lEar.position.set(isF ? -0.092 : -0.096, 0.082, -0.004); lEar.scale.set(0.45, 1.05, 0.72);
  const rEar = new THREE.Mesh(earGeo, skinMat); rEar.position.set(isF ? 0.092 : 0.096, 0.082, -0.004); rEar.scale.set(0.45, 1.05, 0.72);
  head.add(lEar, rEar);

  // Blinking eyelid shells
  const lids = [];
  [-0.036, 0.036].forEach((ex) => {
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 6), skinMat);
    lid.position.set(ex, 0.099, 0.103);
    lid.scale.set(1.0, 0.05, 0.36);
    lids.push(lid);
    head.add(lid);
  });
  bones.lLid = lids[0];
  bones.rLid = lids[1];

  // Expressive talking mouth (clearly visible lip/jaw opening while speaking)
  const talkMouth = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8), new THREE.MeshStandardMaterial({ color: "#4a1b18", roughness: 0.72 }));
  talkMouth.position.set(0, 0.038, 0.109);
  talkMouth.scale.set(1.38, 0.04, 0.32);
  head.add(talkMouth);
  bones.mouth = talkMouth;

  if (profile.glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: "#1c222d", metalness: 0.75, roughness: 0.22 });
    const lRim = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0024, 5, 16), frameMat); lRim.position.set(-0.036, 0.099, 0.112);
    const rRim = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0024, 5, 16), frameMat); rRim.position.set(0.036, 0.099, 0.112);
    const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.026, 6), frameMat);
    bridge.rotation.z = Math.PI / 2; bridge.position.set(0, 0.101, 0.113);
    head.add(lRim, rRim, bridge);
  }
  if (profile.headset) {
    const hsMat = new THREE.MeshStandardMaterial({ color: "#0f172a", metalness: 0.55, roughness: 0.32 });
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.113, 0.0075, 5, 18, Math.PI), hsMat);
    arc.position.set(0, 0.110, -0.005);
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.088, 6), hsMat);
    mic.position.set(-0.078, 0.047, 0.068); mic.rotation.z = 1.1; mic.rotation.y = 0.6;
    head.add(arc, mic);
  }

  head.add(buildLayeredHairGroup(profile, hairMat));

  // 5. Tapered muscular arms + 5-digit curved human hands
  const uArmGeo = buildTaperedLimbGeometry([
    [0.038 * bScale, -0.255],
    [0.043 * bScale, -0.17],
    [0.048 * bScale, -0.085],
    [0.055 * bScale, -0.015],
    [0.048 * bScale, 0.032],
  ], 12);
  const fArmGeo = buildTaperedLimbGeometry([
    [0.026 * bScale, -0.235],
    [0.030 * bScale, -0.18],
    [0.039 * bScale, -0.085],
    [0.040 * bScale, -0.02],
    [0.034 * bScale, 0.016],
  ], 12);
  disposables.push(uArmGeo, fArmGeo);

  const addArm = (uBone, fBone, hBone, isLeft) => {
    const uMesh = new THREE.Mesh(uArmGeo, suitMat);
    uMesh.castShadow = true; uBone.add(uMesh);
    const fMesh = new THREE.Mesh(fArmGeo, profile.outfit === "polo" ? skinMat : suitMat);
    fMesh.castShadow = true; fBone.add(fMesh);
    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.024 * bScale, 0.022 * bScale, 0.03, 10), skinMat);
    wrist.position.set(0, -0.228, 0); fBone.add(wrist);
    if (profile.outfit === "blazer" || profile.outfit === "labcoat" || profile.outfit === "jacket") {
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.031 * bScale, 0.030 * bScale, 0.026, 10), shirtMat);
      cuff.position.set(0, -0.212, 0); fBone.add(cuff);
    }
    if (profile.watch && isLeft) {
      const watch = new THREE.Mesh(new THREE.TorusGeometry(0.026 * bScale, 0.0052, 5, 14), new THREE.MeshStandardMaterial({ color: "#d4af37", metalness: 0.78, roughness: 0.24 }));
      watch.position.set(0, -0.222, 0); watch.rotation.x = Math.PI / 2; fBone.add(watch);
    }
    buildSculptedHand(hBone, skinMat, isLeft);
  };
  addArm(lUpperArm, lForearm, lHand, true);
  addArm(rUpperArm, rForearm, rHand, false);

  if (profile.tablet) {
    const tab = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.118, 0.009), new THREE.MeshStandardMaterial({ color: "#0f172a", emissive: "#0284c7", emissiveIntensity: 0.35 }));
    tab.position.set(0, -0.045, 0.072); tab.rotation.x = -0.82;
    lHand.add(tab); // hold tablet naturally in left hand so right hand stays free to gesture!
  }

  // 6. Tapered sculpted legs + contoured leather shoes
  const thighGeo = buildTaperedLimbGeometry([
    [0.055 * bScale, -0.42],
    [0.064 * bScale, -0.31],
    [0.076 * bScale, -0.15],
    [0.082 * bScale, -0.02],
    [0.074 * bScale, 0.03],
  ], 12);
  const calfGeo = buildTaperedLimbGeometry([
    [0.035 * bScale, -0.40],
    [0.042 * bScale, -0.31],
    [0.056 * bScale, -0.17],
    [0.057 * bScale, -0.075],
    [0.052 * bScale, 0.015],
  ], 12);
  disposables.push(thighGeo, calfGeo);

  const addLeg = (tBone, cBone, fBone) => {
    const tMesh = new THREE.Mesh(thighGeo, pantsMat);
    tMesh.castShadow = true; tBone.add(tMesh);
    const cMesh = new THREE.Mesh(calfGeo, pantsMat);
    cMesh.castShadow = true; cBone.add(cMesh);
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.11, 5, 10), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.set(1.16, 1.0, 0.82);
    shoe.position.set(0, -0.016, 0.046); shoe.castShadow = true; fBone.add(shoe);
    const heel = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.017, 0.042), new THREE.MeshStandardMaterial({ color: "#0b0d12", roughness: 0.55 }));
    heel.position.set(0, -0.032, -0.012); fBone.add(heel);
  };
  addLeg(lThigh, lCalf, lFoot);
  addLeg(rThigh, rCalf, rFoot);

  return { root, bones, disposables };
}

function HumanoidRigInner({
  agent,
  homePos = [0, 0, 0],
  meetingPos = null,
  collaboratePos = null,
  talkTargetPos = null,
  inMeeting = false,
  latestSpeech = null,
  onPositionUpdate = null,
  selected = false,
  onSelect,
  paused = false,
}) {
  const containerRef = useRef(null);
  const ringRef = useRef(null);
  const gltfSlotRef = useRef(null);
  const bonesRef = useRef(null);
  const posRef = useRef(new THREE.Vector3(homePos[0], 0, homePos[2]));
  const waypointsRef = useRef([]);
  const lastGoalKeyRef = useRef("");
  const profile = useMemo(
    () => getAvatarProfileForAgent(agent),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agent?.id, agent?.name, agent?.department, agent?.title, agent?.gender, agent?.avatarSeed, agent?.roleSeed]
  );

  useEffect(() => {
    if (agent?.isDynamic && agent?.spawnedAt) {
      const ageMs = Date.now() - Date.parse(agent.spawnedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 90_000) {
        posRef.current.set(0, 0, 11.0);
      }
    }
  }, [agent?.id, agent?.isDynamic, agent?.spawnedAt]);

  const built = useMemo(() => buildArticulatedHumanoid(profile), [profile]);
  const status = agent.state?.status || "IDLE";
  const ringColor = selected ? "#facc15" : (STATUS_COLORS[status] || agent.accentColor || "#64748b");
  const isBusy = ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(status);
  const isSpeaking = Boolean(latestSpeech) && !paused && status !== "PAUSED";
  const useDomBadge = selected || Boolean(latestSpeech) || inMeeting || isBusy;

  const spriteBadge = useMemo(() => {
    if (useDomBadge) return null;
    const label = `${agent.name}${agent.isDynamic ? " · NEW" : ""}`;
    return getLabelBadgeTexture(label, ringColor, "rgba(15,23,42,0.82)");
  }, [useDomBadge, agent.name, agent.isDynamic, ringColor]);

  useEffect(() => {
    bonesRef.current = built.bones;
    return () => {
      bonesRef.current = null;
    };
  }, [built]);

  useEffect(() => {
    let alive = true;
    const slot = gltfSlotRef.current;
    loadModelsManifestOnce().then(async (manifest) => {
      const url = manifest?.[agent.id];
      if (!url || !alive || !slot) return;
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      const load = _gltfCache.get(url) || new Promise((res, rej) => new GLTFLoader().load(url, res, undefined, rej));
      _gltfCache.set(url, load);
      load.then((gltf) => {
        if (!alive || !slot) return;
        slot.clear();
        slot.add(gltf.scene.clone());
        built.root.visible = false;
      }).catch(() => {});
    });
    return () => {
      alive = false;
      if (slot) {
        slot.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose?.();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m?.dispose?.();
        });
        slot.clear();
      }
    };
  }, [agent.id, built.root]);

  useEffect(() => () => {
    built.disposables.forEach((d) => d.dispose?.());
    built.root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose?.();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        m?.dispose?.();
      }
    });
  }, [built]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(0.05, rawDelta || 0.016);
    const wrap = containerRef.current;
    const bones = bonesRef.current;
    if (!wrap || !bones) return;

    const targetArr = inMeeting && meetingPos ? meetingPos : collaboratePos || homePos;
    const goalKey = `${targetArr[0].toFixed(1)},${targetArr[2].toFixed(1)}`;
    if (goalKey !== lastGoalKeyRef.current) {
      const wasAtHome = lastGoalKeyRef.current === `${homePos[0].toFixed(1)},${homePos[2].toFixed(1)}` && agent.room !== "EXECUTIVE_HQ";
      lastGoalKeyRef.current = goalKey;
      const aStarPath = findOfficePath([posRef.current.x, posRef.current.z], [targetArr[0], targetArr[2]]);
      // Slide cleanly behind chair before walking away from desk so agent never clips desk!
      if (wasAtHome && Math.hypot(targetArr[0] - homePos[0], targetArr[2] - homePos[2]) > 0.6) {
        aStarPath.unshift([homePos[0], homePos[2] + 0.48]);
      }
      waypointsRef.current = aStarPath;
    }

    const activeWp = waypointsRef.current[0] || [targetArr[0], targetArr[2]];
    const dx = activeWp[0] - posRef.current.x;
    const dz = activeWp[1] - posRef.current.z;
    const dist = Math.hypot(dx, dz);
    const totalRemaining = Math.hypot(targetArr[0] - posRef.current.x, targetArr[2] - posRef.current.z);
    const walking = totalRemaining > 0.14 && !paused && status !== "PAUSED";

    let bodyTargetYaw = Math.PI;
    if (walking) {
      if (dist <= 0.18 && waypointsRef.current.length > 1) {
        waypointsRef.current.shift();
      } else if (dist > 0.01) {
        const step = Math.min(dist, dt * 2.15);
        posRef.current.x += (dx / dist) * step;
        posRef.current.z += (dz / dist) * step;
        bodyTargetYaw = Math.atan2(dx, dz);
        wrap.rotation.y += Math.atan2(Math.sin(bodyTargetYaw - wrap.rotation.y), Math.cos(bodyTargetYaw - wrap.rotation.y)) * 0.16;
      }
    } else if (isSpeaking && talkTargetPos) {
      waypointsRef.current = [];
      bodyTargetYaw = Math.atan2(talkTargetPos[0] - posRef.current.x, talkTargetPos[1] - posRef.current.z);
      wrap.rotation.y += Math.atan2(Math.sin(bodyTargetYaw - wrap.rotation.y), Math.cos(bodyTargetYaw - wrap.rotation.y)) * 0.1;
    } else if (inMeeting && meetingPos) {
      waypointsRef.current = [];
      bodyTargetYaw = Math.atan2(0 - posRef.current.x, 7.6 - posRef.current.z);
      wrap.rotation.y += Math.atan2(Math.sin(bodyTargetYaw - wrap.rotation.y), Math.cos(bodyTargetYaw - wrap.rotation.y)) * 0.12;
    } else if (agent.room === "EXECUTIVE_HQ" && !collaboratePos) {
      waypointsRef.current = [];
      // Astra at west executive head faces +X toward conference table & team
      bodyTargetYaw = Math.atan2(0 - posRef.current.x, 7.6 - posRef.current.z);
      wrap.rotation.y += Math.atan2(Math.sin(bodyTargetYaw - wrap.rotation.y), Math.cos(bodyTargetYaw - wrap.rotation.y)) * 0.1;
    } else if (isSpeaking) {
      waypointsRef.current = [];
      // Slightly open posture toward front/room center when broadcasting
      bodyTargetYaw = Math.atan2(-posRef.current.x * 0.25, 1.0);
      wrap.rotation.y += Math.atan2(Math.sin(bodyTargetYaw - wrap.rotation.y), Math.cos(bodyTargetYaw - wrap.rotation.y)) * 0.06;
    } else {
      waypointsRef.current = [];
      wrap.rotation.y += Math.atan2(Math.sin(Math.PI - wrap.rotation.y), Math.cos(Math.PI - wrap.rotation.y)) * 0.1;
    }

    const isSeatedNow = !walking && (
      (inMeeting && Boolean(meetingPos)) ||
      (!collaboratePos && agent.room !== "EXECUTIVE_HQ") ||
      (!collaboratePos && agent.room === "EXECUTIVE_HQ")
    );
    const deskAnchorZ = isSeatedNow && !inMeeting && !collaboratePos && agent.room !== "EXECUTIVE_HQ"
      ? posRef.current.z + 0.06
      : posRef.current.z;
    wrap.position.set(posRef.current.x, 0, deskAnchorZ);
    if (onPositionUpdate) onPositionUpdate(agent.id, posRef.current.x, posRef.current.z);

    if (paused) return;
    const t = clock.getElapsedTime();
    const { hips, spine, chest, neck, head, lUpperArm, lForearm, lHand, rUpperArm, rForearm, rHand, lThigh, lCalf, rThigh, rCalf, lFoot, rFoot } = bones;
    const atDesk = !walking && !inMeeting && !collaboratePos && agent.room !== "EXECUTIVE_HQ";
    const phase = homePos[0] * 0.73 + homePos[2] * 0.41;

    // Chair seat top in OfficeArchitecture is y=0.472 -> seated hips y=0.49 fits cleanly!
    const seatedY = 0.49;
    let tHipsY = 0.90;
    let tHipsRotY = 0;
    let tHipsRotZ = 0;
    let tSpineX = 0;
    let tSpineY = 0;
    let tChestX = 0;
    let tChestY = 0;
    let tNeckX = 0;
    let tNeckY = 0;
    let tNeckZ = 0;
    let tHeadX = 0;
    let tHeadY = 0;
    let tHeadZ = 0;
    let tLThighX = 0;
    let tRThighX = 0;
    let tLCalfX = 0;
    let tRCalfX = 0;
    let tLFootX = 0;
    let tRFootX = 0;
    let tLUAX = -0.04, tLUAY = 0, tLUAZ = 0.08;
    let tRUAX = -0.04, tRUAY = 0, tRUAZ = -0.08;
    let tLFX = -0.14, tLFZ = 0;
    let tRFX = -0.14, tRFZ = 0;
    let tLHX = 0, tLHY = 0, tLHZ = 0;
    let tRHX = 0, tRHY = 0, tRHZ = 0;

    if (status === "PAUSED") {
      if (atDesk) {
        tHipsY = seatedY;
        tLThighX = -1.42; tRThighX = -1.42;
        tLCalfX = 1.38; tRCalfX = 1.38;
      }
      tLUAX = -0.18; tLUAZ = 0.08;
      tRUAX = -0.18; tRUAZ = -0.08;
      tLFX = -0.45; tRFX = -0.45;
    } else if (walking) {
      const w = Math.sin(t * 7.2);
      const cw = Math.cos(t * 7.2);
      tHipsY = 0.90 + Math.abs(cw) * 0.032;
      tHipsRotY = w * 0.08;
      tHipsRotZ = cw * 0.032;
      tChestY = -w * 0.11;
      tLThighX = w * 0.44; tLCalfX = Math.max(0, -w * 0.46); tLFootX = w * 0.16;
      tRThighX = -w * 0.44; tRCalfX = Math.max(0, w * 0.46); tRFootX = -w * 0.16;
      tLUAX = -w * 0.36; tLUAZ = 0.08;
      tRUAX = w * 0.36; tRUAZ = -0.08;
      tLFX = -0.26 - Math.max(0, w) * 0.18;
      tRFX = -0.26 - Math.max(0, -w) * 0.18;
      tLHX = -0.08; tRHX = -0.08;
    } else if (isSpeaking) {
      // Expressive 4-beat asymmetric conversational gestures (works standing, collaborating, meeting, OR seated at desk!)
      if (atDesk) {
        tHipsY = seatedY;
        tLThighX = -1.42; tRThighX = -1.42;
        tLCalfX = 1.38; tRCalfX = 1.38;
      }
      const cycle = (t * 0.48 + Math.abs(phase)) % 4;
      const beat = Math.floor(cycle);
      const g1 = Math.sin(t * 3.1 + phase);
      const g2 = Math.cos(t * 2.4 + phase * 1.3);
      const nod = Math.sin(t * 4.6 + phase);

      tSpineX = 0.08 + g2 * 0.025;
      tSpineY = g1 * 0.06;
      tChestX = Math.sin(t * 1.6 + phase) * 0.022;
      tChestY = -g2 * 0.08;
      tNeckX = nod * 0.04;
      tHeadX = 0.04 + nod * 0.09;
      tHeadY = g1 * 0.16;
      tHeadZ = g2 * 0.07;

      if (beat === 0) {
        // Beat 1: Right open-palm explanation
        tLUAX = -0.34; tLUAY = 0.12; tLUAZ = 0.12; tLFX = -0.68; tLFZ = 0.08; tLHY = 0.15;
        tRUAX = -0.82 + g1 * 0.14; tRUAY = -0.18; tRUAZ = -0.22; tRFX = -0.95 + g2 * 0.18; tRFZ = -0.12;
        tRHX = -0.32 + g1 * 0.18; tRHY = -0.35; tRHZ = -0.18;
      } else if (beat === 1) {
        // Beat 2: Two-hand emphasis framing
        tLUAX = -0.74 + g1 * 0.1; tLUAY = 0.16; tLUAZ = 0.22; tLFX = -0.92 + g2 * 0.14; tLFZ = 0.12;
        tRUAX = -0.76 - g1 * 0.1; tRUAY = -0.16; tRUAZ = -0.22; tRFX = -0.94 - g2 * 0.14; tRFZ = -0.12;
        tLHX = -0.25; tLHY = 0.42; tRHX = -0.25; tRHY = -0.42;
      } else if (beat === 2) {
        // Beat 3: Left-hand point / count with right poised
        tLUAX = -0.90 + g2 * 0.14; tLUAY = 0.12; tLUAZ = 0.16; tLFX = -0.84 + g1 * 0.18; tLFZ = 0.06;
        tLHX = -0.38; tLHY = 0.28; tLHZ = 0.16;
        tRUAX = -0.44; tRUAY = -0.08; tRUAZ = -0.12; tRFX = -0.76; tRHY = -0.12;
      } else {
        // Beat 4: Thoughtful lean-in & gentle palm lift
        tSpineX = 0.11;
        tLUAX = -0.58 + g1 * 0.08; tLUAZ = 0.16; tLFX = -0.88 + g1 * 0.1; tLHY = 0.32;
        tRUAX = -0.68 + g2 * 0.12; tRUAZ = -0.16; tRFX = -1.04 + g2 * 0.12; tRHX = -0.22; tRHY = -0.32;
      }
    } else if (inMeeting) {
      // Seated cleanly ON conference chair facing table center with attentive nods
      tHipsY = seatedY;
      tLThighX = -1.38; tRThighX = -1.38;
      tLCalfX = 1.36; tRCalfX = 1.36;
      const agree = Math.max(0, Math.sin(t * 0.9 + phase)) > 0.72 ? Math.sin(t * 5.2 + phase) * 0.11 : 0;
      tSpineX = 0.05;
      tChestX = Math.sin(t * 1.25 + phase) * 0.018;
      tHeadY = Math.sin(t * 0.7 + phase) * 0.18;
      tHeadX = agree + Math.sin(t * 1.1 + phase) * 0.03;
      tLUAX = -0.34; tLUAZ = 0.12; tLFX = -0.68;
      tRUAX = -0.38; tRUAZ = -0.12; tRFX = -0.72;
    } else if (status === "CODING") {
      tHipsY = seatedY;
      tLThighX = -1.42; tRThighX = -1.42;
      tLCalfX = 1.38; tRCalfX = 1.38;
      tSpineX = 0.14;
      tChestX = Math.sin(t * 1.4 + phase) * 0.015;
      tHeadX = 0.09 + Math.sin(t * 0.8 + phase) * 0.025;
      tHeadY = Math.sin(t * 0.65 + phase) * 0.16;
      tLUAX = -0.84; tLUAY = 0.16; tLUAZ = 0.08;
      tRUAX = -0.84; tRUAY = -0.16; tRUAZ = -0.08;
      tLFX = -0.78 + Math.sin(t * 12.0 + phase) * 0.045;
      tRFX = -0.78 + Math.cos(t * 13.0 + phase) * 0.045;
      tLHX = Math.sin(t * 15.0 + phase) * 0.14;
      tRHX = Math.cos(t * 14.0 + phase) * 0.14;
    } else if (status === "RESEARCHING" || status === "BACKTESTING" || status === "ANALYZING") {
      tHipsY = seatedY;
      tLThighX = -1.42; tRThighX = -1.42;
      tLCalfX = 1.38; tRCalfX = 1.38;
      tSpineX = 0.09;
      tChestX = Math.sin(t * 1.25 + phase) * 0.015;
      tHeadY = Math.sin(t * 0.9 + phase) * 0.24;
      tHeadX = 0.05;
      tLUAX = -0.72; tLUAY = 0.1; tLUAZ = 0.09;
      tRUAX = -0.78; tRUAY = -0.14; tRUAZ = -0.08;
      tLFX = -0.74;
      tRFX = -0.78 + Math.sin(t * 2.4 + phase) * 0.05;
      tRHX = Math.sin(t * 2.4 + phase) * 0.08;
    } else if (status === "REVIEWING") {
      tHeadX = 0.14;
      tHeadY = Math.sin(t * 0.65 + phase) * 0.14;
      tChestX = Math.sin(t * 1.2 + phase) * 0.018;
      tLUAX = -0.22; tLUAZ = 0.1; tLFX = -0.35;
      tRUAX = -0.78; tRUAY = -0.18; tRUAZ = -0.12; tRFX = -0.96; tRHX = -0.2;
    } else if (status === "BLOCKED") {
      tLUAX = -0.42; tLUAY = 0.34; tLUAZ = 0.14; tLFX = -1.12;
      tRUAX = -0.42; tRUAY = -0.34; tRUAZ = -0.14; tRFX = -1.12;
      tHeadY = Math.sin(t * 2.8) * 0.18;
      tHeadZ = Math.sin(t * 1.6) * 0.06;
    } else if (atDesk) {
      tHipsY = seatedY;
      tLThighX = -1.38; tRThighX = -1.38;
      tLCalfX = 1.36; tRCalfX = 1.36;
      const microCycle = (t + Math.abs(phase) * 3.7) % 22;
      if (microCycle > 18.2 && microCycle < 21.4) {
        // Realistic periodic coffee sip
        const sipWave = Math.sin(((microCycle - 18.2) / 3.2) * Math.PI);
        tSpineX = 0.04;
        tHeadX = -0.14 * sipWave;
        tLUAX = -0.54; tLUAY = 0.08; tLUAZ = 0.09; tLFX = -0.66;
        tRUAX = -0.92 * sipWave - 0.54 * (1 - sipWave);
        tRUAY = -0.26 * sipWave;
        tRUAZ = -0.1;
        tRFX = -1.55 * sipWave - 0.66 * (1 - sipWave);
        tRHX = -0.22 * sipWave;
      } else if (microCycle > 10.5 && microCycle < 14.0) {
        // Active dual-monitor typing burst
        tSpineX = 0.11;
        tHeadY = Math.sin(t * 0.9 + phase) * 0.18;
        tHeadX = 0.07;
        tLUAX = -0.78; tLUAY = 0.14; tLUAZ = 0.08;
        tRUAX = -0.78; tRUAY = -0.14; tRUAZ = -0.08;
        tLFX = -0.74 + Math.sin(t * 10.0 + phase) * 0.035;
        tRFX = -0.74 + Math.cos(t * 11.0 + phase) * 0.035;
        tLHX = Math.sin(t * 13.0 + phase) * 0.11;
        tRHX = Math.cos(t * 12.0 + phase) * 0.11;
      } else {
        // Calm relaxed reading / posture breathing
        tSpineX = 0.03 + Math.sin(t * 0.55 + phase) * 0.015;
        tChestX = Math.sin(t * 1.15 + phase) * 0.02;
        tHeadY = Math.sin(t * 0.42 + phase) * 0.14;
        tHeadX = Math.sin(t * 0.5 + phase) * 0.025;
        tLUAX = -0.58; tLUAY = 0.06; tLUAZ = 0.08;
        tRUAX = -0.58; tRUAY = -0.06; tRUAZ = -0.08;
        tLFX = -0.68; tRFX = -0.68;
      }
    } else {
      tChestX = Math.sin(t * 1.25 + phase) * 0.02;
      tHeadY = Math.sin(t * 0.38 + phase) * 0.12;
    }

    const k = 1 - Math.exp(-10 * dt);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, tHipsY, k);
    hips.rotation.y = THREE.MathUtils.lerp(hips.rotation.y, tHipsRotY, k);
    hips.rotation.z = THREE.MathUtils.lerp(hips.rotation.z, tHipsRotZ, k);
    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, tSpineX, k);
    spine.rotation.y = THREE.MathUtils.lerp(spine.rotation.y, tSpineY, k);
    chest.rotation.x = THREE.MathUtils.lerp(chest.rotation.x, tChestX, k);
    chest.rotation.y = THREE.MathUtils.lerp(chest.rotation.y, tChestY, k);
    neck.rotation.x = THREE.MathUtils.lerp(neck.rotation.x, tNeckX, k);
    neck.rotation.y = THREE.MathUtils.lerp(neck.rotation.y, tNeckY, k);
    neck.rotation.z = THREE.MathUtils.lerp(neck.rotation.z, tNeckZ, k);
    head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, tHeadX, k);
    head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, tHeadY, k);
    head.rotation.z = THREE.MathUtils.lerp(head.rotation.z, tHeadZ, k);
    lThigh.rotation.x = THREE.MathUtils.lerp(lThigh.rotation.x, tLThighX, k);
    rThigh.rotation.x = THREE.MathUtils.lerp(rThigh.rotation.x, tRThighX, k);
    lCalf.rotation.x = THREE.MathUtils.lerp(lCalf.rotation.x, tLCalfX, k);
    rCalf.rotation.x = THREE.MathUtils.lerp(rCalf.rotation.x, tRCalfX, k);
    lFoot.rotation.x = THREE.MathUtils.lerp(lFoot.rotation.x, tLFootX, k);
    rFoot.rotation.x = THREE.MathUtils.lerp(rFoot.rotation.x, tRFootX, k);
    lUpperArm.rotation.x = THREE.MathUtils.lerp(lUpperArm.rotation.x, tLUAX, k);
    lUpperArm.rotation.y = THREE.MathUtils.lerp(lUpperArm.rotation.y, tLUAY, k);
    lUpperArm.rotation.z = THREE.MathUtils.lerp(lUpperArm.rotation.z, tLUAZ, k);
    rUpperArm.rotation.x = THREE.MathUtils.lerp(rUpperArm.rotation.x, tRUAX, k);
    rUpperArm.rotation.y = THREE.MathUtils.lerp(rUpperArm.rotation.y, tRUAY, k);
    rUpperArm.rotation.z = THREE.MathUtils.lerp(rUpperArm.rotation.z, tRUAZ, k);
    lForearm.rotation.x = THREE.MathUtils.lerp(lForearm.rotation.x, tLFX, k);
    lForearm.rotation.z = THREE.MathUtils.lerp(lForearm.rotation.z, tLFZ, k);
    rForearm.rotation.x = THREE.MathUtils.lerp(rForearm.rotation.x, tRFX, k);
    rForearm.rotation.z = THREE.MathUtils.lerp(rForearm.rotation.z, tRFZ, k);
    lHand.rotation.x = THREE.MathUtils.lerp(lHand.rotation.x, tLHX, k);
    lHand.rotation.y = THREE.MathUtils.lerp(lHand.rotation.y, tLHY, k);
    lHand.rotation.z = THREE.MathUtils.lerp(lHand.rotation.z, tLHZ, k);
    rHand.rotation.x = THREE.MathUtils.lerp(rHand.rotation.x, tRHX, k);
    rHand.rotation.y = THREE.MathUtils.lerp(rHand.rotation.y, tRHY, k);
    rHand.rotation.z = THREE.MathUtils.lerp(rHand.rotation.z, tRHZ, k);

    // Natural human blinking & clear syllable-driven talking mouth
    const blinkPhase = (t + Math.abs(phase) * 1.9) % 4.4;
    const lidScale = blinkPhase > 4.26 ? 0.92 : 0.04;
    if (bones.lLid) bones.lLid.scale.y = THREE.MathUtils.lerp(bones.lLid.scale.y, lidScale, 0.45);
    if (bones.rLid) bones.rLid.scale.y = THREE.MathUtils.lerp(bones.rLid.scale.y, lidScale, 0.45);
    if (bones.mouth) {
      const syllable = Math.abs(Math.sin(t * 14.5 + phase)) * 0.65 + Math.abs(Math.cos(t * 7.8)) * 0.35;
      const talkY = isSpeaking ? 0.16 + syllable * 0.56 : 0.03;
      bones.mouth.scale.y = THREE.MathUtils.lerp(bones.mouth.scale.y, talkY, 0.42);
    }

    if (ringRef.current) {
      const s = status === "BLOCKED" ? 1 + Math.sin(t * 7) * 0.14 : isSpeaking ? 1 + Math.sin(t * 4.5) * 0.1 : isBusy ? 1 + Math.sin(t * 2.5) * 0.06 : 1;
      ringRef.current.scale.set(s, s, 1);
    }
  });

  const compactSpeech = latestSpeech
    ? (String(latestSpeech).trim().length > 52 ? `${String(latestSpeech).trim().slice(0, 51)}…` : String(latestSpeech).trim())
    : null;
  const isTypicallySeated = !collaboratePos && (inMeeting || agent.room !== "EXECUTIVE_HQ");
  const labelY = isTypicallySeated ? 1.56 : (profile.h || 1.76) + 0.24;

  return (
    <group
      ref={containerRef}
      position={[homePos[0], 0, homePos[2]]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent.id);
      }}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.014, 0]}>
        <circleGeometry args={[0.42, 20]} />
        <meshBasicMaterial
          color="#020617"
          map={getSoftShadowTexture() || undefined}
          transparent
          opacity={getSoftShadowTexture() ? 0.65 : 0.3}
          depthWrite={false}
        />
      </mesh>
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
        <ringGeometry args={[0.32, 0.45, 24]} />
        <meshBasicMaterial color={ringColor} transparent opacity={selected ? 0.96 : isSpeaking ? 0.9 : isBusy || inMeeting ? 0.78 : 0.26} />
      </mesh>
      <primitive object={built.root} />
      <group ref={gltfSlotRef} />

      {/* Fast zero-DOM 3D Sprite nameplate for idle unselected staff */}
      {!useDomBadge && spriteBadge && (
        <sprite position={[0, labelY, 0]} scale={[1.18, 1.18 / spriteBadge.aspect, 1]}>
          <spriteMaterial map={spriteBadge.texture} transparent depthWrite={false} />
        </sprite>
      )}

      {/* Rich HTML badge only for active speakers / busy / meeting / selected agents */}
      {useDomBadge && (
        <Html position={[0, labelY, 0]} center distanceFactor={14} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
            {compactSpeech && (
              <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  fontSize: 6.2,
                  fontWeight: 600,
                  maxWidth: 128,
                  color: "#f8fafc",
                  background: "rgba(15,23,42,0.92)",
                  border: `1px solid ${ringColor}`,
                  borderRadius: 10,
                  padding: "2px 6px",
                  lineHeight: 1.24,
                  boxShadow: "0 4px 12px rgba(0,0,0,0.38)",
                  whiteSpace: "normal",
                  textAlign: "center",
                  display: "flex",
                  alignItems: "center",
                  gap: 3,
                }}>
                  <span style={{ width: 4, height: 4, borderRadius: "50%", background: ringColor, flexShrink: 0 }} />
                  <span>{compactSpeech}</span>
                </div>
                <div style={{ width: 0, height: 0, borderLeft: "3px solid transparent", borderRight: "3px solid transparent", borderTop: `3.5px solid ${ringColor}` }} />
              </div>
            )}
            <div style={{
              fontFamily: "Inter, system-ui, sans-serif",
              fontSize: 6.6,
              fontWeight: 800,
              color: selected ? "#060913" : "#f1f5f9",
              background: selected ? "#facc15" : "rgba(15,23,42,0.86)",
              border: selected ? "1px solid #fde047" : `1px solid ${ringColor}99`,
              padding: "1px 5px",
              borderRadius: 999,
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              whiteSpace: "nowrap",
            }}>
              <span style={{ width: 4, height: 4, borderRadius: "50%", background: selected ? "#060913" : ringColor, flexShrink: 0 }} />
              <span>
                {agent.name} · {formatStatusBadge(status, inMeeting)}
                {agent.isDynamic ? " · NEW" : ""}
              </span>
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}

const HumanoidRig = memo(HumanoidRigInner, (prev, next) => (
  prev.agent?.id === next.agent?.id &&
  prev.agent?.name === next.agent?.name &&
  prev.agent?.room === next.agent?.room &&
  prev.agent?.state?.status === next.agent?.state?.status &&
  prev.agent?.isDynamic === next.agent?.isDynamic &&
  prev.selected === next.selected &&
  prev.inMeeting === next.inMeeting &&
  prev.paused === next.paused &&
  prev.latestSpeech === next.latestSpeech &&
  prev.homePos?.[0] === next.homePos?.[0] &&
  prev.homePos?.[2] === next.homePos?.[2] &&
  prev.meetingPos?.[0] === next.meetingPos?.[0] &&
  prev.meetingPos?.[2] === next.meetingPos?.[2] &&
  prev.collaboratePos?.[0] === next.collaboratePos?.[0] &&
  prev.collaboratePos?.[2] === next.collaboratePos?.[2] &&
  prev.talkTargetPos?.[0] === next.talkTargetPos?.[0] &&
  prev.talkTargetPos?.[1] === next.talkTargetPos?.[1] &&
  prev.onSelect === next.onSelect &&
  prev.onPositionUpdate === next.onPositionUpdate
));

export default HumanoidRig;
