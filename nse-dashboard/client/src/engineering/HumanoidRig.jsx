import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { findOfficePath } from "./officeNav.js";
import { getFabricTexture, getFaceTexture, getHairTexture, getSkinTexture } from "./officeTextures.js";

/**
 * Lifelike Sculpted Skinned Humanoid Character System (`HumanoidRig.jsx`)
 *
 * - Builds 20 distinct anatomical corporate human professionals with sculpted head/jaw/nose,
 *   front-mapped realistic facial features (almond eyes, catchlights, eyebrows, sculpted lips,
 *   natural beard shading), layered hair textures, tapered muscular limbs, 5-digit curved hands,
 *   tailored jackets/collars, and contoured leather shoes.
 * - Uses THREE.Bone + THREE.Skeleton + THREE.SkinnedMesh torso binding (zero boxy stick robots!).
 * - Supports optional studio-authored CC0/MIT .glb/.gltf overrides in `client/public/models/`.
 * - Animations reflect real backend status strictly (calm READY breathing when idle).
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

/**
 * Anatomically tapered muscle-contoured limb geometry (bottom-to-top LatheGeometry).
 */
function buildTaperedLimbGeometry(profilePairs, radialSegs = 14) {
  const pts = profilePairs.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted anatomical human head geometry with UV seam hidden at back (-Z),
 * gentle cheekbones, tapered jaw/chin, subtle eye sockets & organic 3D nose bridge.
 */
function buildSculptedHeadGeometry(isFemale = false) {
  const geo = new THREE.SphereGeometry(0.118, 28, 24, -Math.PI / 2, Math.PI * 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Cranial & vertical human proportions
    x *= isFemale ? 0.83 : 0.86;
    y *= 1.09;
    z *= 0.96;

    // Gentle lower jawline taper & subtle forward chin
    if (y < 0.01) {
      const t = Math.min(1, Math.abs(y) / 0.128);
      const jawTaper = isFemale ? 0.72 : 0.79;
      x *= 1 - t * (1 - jawTaper);
      if (z > 0) z += t * (1 - t * 0.55) * 0.012;
      else z *= 1 - t * 0.18;
    }

    // Smooth cheekbones
    if (y > -0.028 && y < 0.02 && z > 0.02) {
      const cheek = Math.exp(-Math.pow((y + 0.005) / 0.026, 2)) * Math.exp(-Math.pow((Math.abs(x) - 0.048) / 0.032, 2));
      z += cheek * 0.008;
      x *= 1 + cheek * 0.04;
    }

    // Subtle sculpted eye sockets for natural light falloff
    if (y > 0.002 && y < 0.036 && z > 0.04) {
      const sock = Math.exp(-Math.pow((y - 0.019) / 0.016, 2)) * Math.exp(-Math.pow((Math.abs(x) - 0.035) / 0.02, 2));
      z -= sock * 0.0065;
    }

    // Organic sculpted 3D nose bridge + soft rounded tip (zero cone geometry!)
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

/**
 * Smooth organically-lofted torso with realistic shoulder slope, waist taper & pelvis skinning.
 */
function buildSculptedTorsoGeometry(build = 1.0, isFemale = false) {
  const wScale = isFemale ? 0.90 : 1.0;
  const pts = [
    new THREE.Vector2(0.01, -0.01),
    new THREE.Vector2(0.145 * build * (isFemale ? 1.03 : 0.98), 0.02),
    new THREE.Vector2(0.156 * build * (isFemale ? 1.04 : 0.99), 0.12),
    new THREE.Vector2(0.126 * build * (isFemale ? 0.87 : 0.94), 0.27),
    new THREE.Vector2(0.158 * build * wScale, 0.41),
    new THREE.Vector2(0.194 * build * wScale, 0.56),
    new THREE.Vector2(0.146 * build * wScale, 0.65),
    new THREE.Vector2(0.056, 0.68),
  ];
  const geo = new THREE.LatheGeometry(pts, 22);
  geo.scale(1.13, 1.0, isFemale ? 0.66 : 0.63);
  const pos = geo.attributes.position;
  const skinIndices = [];
  const skinWeights = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0.2) {
      const t = Math.max(0, Math.min(1, y / 0.2));
      skinIndices.push(0, 1, 0, 0);
      skinWeights.push(1 - t, t, 0, 0);
    } else if (y < 0.46) {
      const t = Math.max(0, Math.min(1, (y - 0.2) / 0.26));
      skinIndices.push(1, 2, 0, 0);
      skinWeights.push(1 - t, t, 0, 0);
    } else {
      skinIndices.push(2, 0, 0, 0);
      skinWeights.push(1, 0, 0, 0);
    }
  }
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.computeVertexNormals();
  return geo;
}

function buildLayeredHairGroup(profile, hairMat) {
  const g = new THREE.Group();
  const hs = profile.hairStyle || "short_fade";

  // Natural crown cap hugging cranium smoothly
  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.123, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
  crown.scale.set(profile.gender === "F" ? 0.87 : 0.90, 1.06, 0.99);
  crown.position.set(0, 0.097, -0.008);
  crown.castShadow = true;
  g.add(crown);

  // Subtle tapered back/nape coverage so no bald seam shows from behind
  const nape = new THREE.Mesh(new THREE.SphereGeometry(0.106, 16, 12, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.34, Math.PI * 0.52), hairMat);
  nape.scale.set(0.88, 1.02, 0.94);
  nape.position.set(0, 0.088, -0.014);
  nape.rotation.y = Math.PI / 2;
  g.add(nape);

  if (hs === "ponytail") {
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.007, 6, 14), new THREE.MeshStandardMaterial({ color: "#27272a", roughness: 0.5 }));
    tie.position.set(0, 0.11, -0.108); tie.rotation.x = 0.5;
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.16, 8, 12), hairMat);
    tail.position.set(0, 0.035, -0.132); tail.rotation.x = 0.28; tail.scale.set(1.05, 1, 0.86);
    tail.castShadow = true;
    g.add(tie, tail);
    // Soft face-framing side strands
    [-0.082, 0.082].forEach((sx) => {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.09, 6, 8), hairMat);
      lock.position.set(sx, 0.08, 0.035); lock.rotation.z = sx < 0 ? 0.18 : -0.18;
      g.add(lock);
    });
  } else if (hs === "bun") {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 14), hairMat);
    bun.scale.set(1.08, 0.94, 0.95);
    bun.position.set(0, 0.155, -0.108);
    bun.castShadow = true;
    g.add(bun);
  } else if (hs === "bob" || hs === "layered_mid") {
    const len = hs === "layered_mid" ? 0.21 : 0.145;
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.116, len, 18, 1, false, -Math.PI * 0.72, Math.PI * 1.44), hairMat);
    back.rotation.y = Math.PI;
    back.position.set(0, hs === "layered_mid" ? 0.038 : 0.068, -0.02);
    back.castShadow = true;
    g.add(back);
    [-0.088, 0.088].forEach((sx) => {
      const side = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, len * 0.62, 6, 10), hairMat);
      side.position.set(sx, hs === "layered_mid" ? 0.035 : 0.065, 0.018);
      g.add(side);
    });
  } else if (hs === "swept_wave" || hs === "executive_part" || hs === "side_part") {
    const sweep = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.105, 8, 12), hairMat);
    sweep.position.set(0.014, 0.19, 0.04);
    sweep.rotation.z = Math.PI / 2 - 0.18;
    sweep.scale.set(0.95, 1.0, 0.85);
    g.add(sweep);
    // Subtle tapered sideburns
    [-0.09, 0.09].forEach((sx) => {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.058, 0.024), hairMat);
      sb.position.set(sx, 0.09, 0.022);
      g.add(sb);
    });
  } else if (hs === "curly_crop") {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), hairMat);
      puff.position.set(Math.cos(a) * 0.056, 0.18 + (i % 2) * 0.009, Math.sin(a) * 0.048 - 0.008);
      g.add(puff);
    }
  } else if (hs === "short_fade") {
    const crest = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10), hairMat);
    crest.scale.set(1.22, 0.52, 1.15);
    crest.position.set(0, 0.188, 0.018);
    g.add(crest);
  }
  return g;
}

function buildSculptedHand(hBone, skinMat, isLeft) {
  // Rounded anatomical palm (zero boxy rectangle!)
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), skinMat);
  palm.scale.set(0.88, 1.25, 0.48);
  palm.position.set(0, -0.032, 0);
  hBone.add(palm);

  // 4 slender rounded individual fingers with gentle ergonomic curl
  const fingerOffsets = [-0.017, -0.0055, 0.006, 0.017];
  const fingerLens = [0.038, 0.046, 0.043, 0.034];
  fingerOffsets.forEach((fx, i) => {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.0052, fingerLens[i], 4, 6), skinMat);
    f.position.set(fx, -0.068 - fingerLens[i] * 0.35, 0.006);
    f.rotation.x = 0.24 + i * 0.03;
    hBone.add(f);
  });

  // Opposable angled thumb
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0062, 0.028, 4, 6), skinMat);
  thumb.position.set(isLeft ? 0.025 : -0.025, -0.042, 0.011);
  thumb.rotation.z = isLeft ? -0.48 : 0.48;
  thumb.rotation.x = 0.2;
  hBone.add(thumb);
}

function buildSkinnedHumanoid(profile) {
  const isF = profile.gender === "F";
  const bScale = profile.build || 1.0;
  const hScale = (profile.h || 1.76) / 1.76;
  const shHalf = (isF ? 0.196 : 0.218) * bScale;
  const hipHalf = (isF ? 0.106 : 0.102) * bScale;

  // 17-bone anatomical hierarchy
  const hips = new THREE.Bone(); hips.name = "hips"; hips.position.set(0, 0.90, 0);
  const spine = new THREE.Bone(); spine.name = "spine"; spine.position.set(0, 0.16, 0);
  const chest = new THREE.Bone(); chest.name = "chest"; chest.position.set(0, 0.24, 0);
  const neck = new THREE.Bone(); neck.name = "neck"; neck.position.set(0, 0.26, 0);
  const head = new THREE.Bone(); head.name = "head"; head.position.set(0, 0.12, 0);

  const lUpperArm = new THREE.Bone(); lUpperArm.name = "lUpperArm"; lUpperArm.position.set(-shHalf, 0.205, 0);
  const lForearm = new THREE.Bone(); lForearm.name = "lForearm"; lForearm.position.set(0, -0.27, 0);
  const lHand = new THREE.Bone(); lHand.name = "lHand"; lHand.position.set(0, -0.25, 0);

  const rUpperArm = new THREE.Bone(); rUpperArm.name = "rUpperArm"; rUpperArm.position.set(shHalf, 0.205, 0);
  const rForearm = new THREE.Bone(); rForearm.name = "rForearm"; rForearm.position.set(0, -0.27, 0);
  const rHand = new THREE.Bone(); rHand.name = "rHand"; rHand.position.set(0, -0.25, 0);

  const lThigh = new THREE.Bone(); lThigh.name = "lThigh"; lThigh.position.set(-hipHalf, -0.02, 0);
  const lCalf = new THREE.Bone(); lCalf.name = "lCalf"; lCalf.position.set(0, -0.43, 0);
  const lFoot = new THREE.Bone(); lFoot.name = "lFoot"; lFoot.position.set(0, -0.41, 0.04);

  const rThigh = new THREE.Bone(); rThigh.name = "rThigh"; rThigh.position.set(hipHalf, -0.02, 0);
  const rCalf = new THREE.Bone(); rCalf.name = "rCalf"; rCalf.position.set(0, -0.43, 0);
  const rFoot = new THREE.Bone(); rFoot.name = "rFoot"; rFoot.position.set(0, -0.41, 0.04);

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

  const skinMat = new THREE.MeshStandardMaterial({ color: skinTex ? "#ffffff" : profile.skin, map: skinTex || null, roughness: 0.56, metalness: 0.01 });
  const faceMat = new THREE.MeshStandardMaterial({ color: faceTex ? "#ffffff" : profile.skin, map: faceTex || skinTex || null, roughness: 0.54, metalness: 0.01 });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairTex ? "#ffffff" : profile.hair, map: hairTex || null, roughness: 0.68, metalness: 0.06 });
  const suitMat = new THREE.MeshStandardMaterial({ color: suitTex ? "#ffffff" : profile.suit, map: suitTex || null, roughness: 0.72, metalness: 0.05 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: profile.shirt, roughness: 0.74, metalness: 0.02 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsTex ? "#ffffff" : profile.pants, map: pantsTex || null, roughness: 0.8, metalness: 0.02 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: profile.shoes, roughness: 0.34, metalness: 0.2 });

  const disposables = [];

  // Skinned anatomical torso bound to [hips, spine, chest]
  const torsoGeo = buildSculptedTorsoGeometry(bScale, isF);
  disposables.push(torsoGeo);
  const torsoSkel = new THREE.Skeleton([hips, spine, chest]);
  const torsoMesh = new THREE.SkinnedMesh(torsoGeo, suitMat);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoMesh.position.set(0, -0.02, 0);
  hips.add(torsoMesh);
  torsoMesh.bind(torsoSkel);

  // Tailored shirt collar, smooth rounded lapels & subtle tie
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.082, 0.065, 16), shirtMat);
  collar.position.set(0, 0.242, 0.01);
  chest.add(collar);
  if (profile.outfit === "blazer" || profile.outfit === "labcoat") {
    const vShirt = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.21, 10), shirtMat);
    vShirt.rotation.x = Math.PI;
    vShirt.scale.set(0.95, 1, 0.28);
    vShirt.position.set(0, 0.145, 0.096);
    const lapelL = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.18, 6, 8), suitMat);
    lapelL.position.set(-0.044, 0.135, 0.098); lapelL.rotation.z = -0.24; lapelL.scale.set(1.2, 1, 0.45);
    const lapelR = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.18, 6, 8), suitMat);
    lapelR.position.set(0.044, 0.135, 0.098); lapelR.rotation.z = 0.24; lapelR.scale.set(1.2, 1, 0.45);
    chest.add(vShirt, lapelL, lapelR);
    if (profile.tie) {
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 8), new THREE.MeshStandardMaterial({ color: profile.tie, roughness: 0.38 }));
      knot.position.set(0, 0.208, 0.104);
      const tie = new THREE.Mesh(new THREE.ConeGeometry(0.019, 0.19, 6), new THREE.MeshStandardMaterial({ color: profile.tie, roughness: 0.42 }));
      tie.scale.set(1, 1, 0.32);
      tie.position.set(0, 0.11, 0.106);
      chest.add(knot, tie);
    }
  }
  if (profile.lanyard) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.0055, 6, 20, Math.PI), new THREE.MeshStandardMaterial({ color: "#38bdf8" }));
    strap.position.set(0, 0.21, 0.048); strap.rotation.x = 0.62;
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.056, 0.005), new THREE.MeshStandardMaterial({ color: "#f8fafc" }));
    badge.position.set(0.032, 0.055, 0.108);
    chest.add(strap, badge);
  }

  // Smooth belt at waistline
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.146 * bScale * (isF ? 1.0 : 0.98), 0.148 * bScale * (isF ? 1.02 : 0.98), 0.032, 20), new THREE.MeshStandardMaterial({ color: "#1c1917", roughness: 0.38, metalness: 0.22 }));
  belt.scale.set(1.13, 1, 0.66);
  belt.position.set(0, 0.025, 0);
  hips.add(belt);

  // Smooth tapered human neck
  const neckGeo = buildTaperedLimbGeometry([[0.056, 0], [0.048, 0.045], [0.044, 0.095], [0.052, 0.13]], 14);
  disposables.push(neckGeo);
  const neckMesh = new THREE.Mesh(neckGeo, skinMat);
  neckMesh.position.set(0, -0.005, 0);
  neck.add(neckMesh);

  // Sculpted anatomical head with front-mapped realistic face texture
  const headGeo = buildSculptedHeadGeometry(isF);
  disposables.push(headGeo);
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.position.set(0, 0.09, 0);
  headMesh.castShadow = true;
  head.add(headMesh);

  // Contoured human ears
  const earGeo = new THREE.SphereGeometry(0.022, 10, 10);
  disposables.push(earGeo);
  const lEar = new THREE.Mesh(earGeo, skinMat); lEar.position.set(isF ? -0.092 : -0.096, 0.086, -0.004); lEar.scale.set(0.45, 1.05, 0.72);
  const rEar = new THREE.Mesh(earGeo, skinMat); rEar.position.set(isF ? 0.092 : 0.096, 0.086, -0.004); rEar.scale.set(0.45, 1.05, 0.72);
  head.add(lEar, rEar);

  // Thin curved natural blinking eyelid shells (sit flush over eye texture!)
  const lids = [];
  [-0.036, 0.036].forEach((ex) => {
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), skinMat);
    lid.position.set(ex, 0.104, 0.103);
    lid.scale.set(1.0, 0.06, 0.36);
    lids.push(lid);
    head.add(lid);
  });
  bones.lLid = lids[0];
  bones.rLid = lids[1];

  // Subtle curved talking mouth mesh (visible gently only while actively speaking!)
  const talkMouth = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), new THREE.MeshStandardMaterial({ color: "#4a1f1c", roughness: 0.7 }));
  talkMouth.position.set(0, 0.044, 0.108);
  talkMouth.scale.set(1.3, 0.02, 0.25);
  head.add(talkMouth);
  bones.mouth = talkMouth;

  // Optional slim modern glasses & headset
  if (profile.glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: "#1c222d", metalness: 0.75, roughness: 0.22 });
    const lRim = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0024, 6, 18), frameMat); lRim.position.set(-0.036, 0.104, 0.111);
    const rRim = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0024, 6, 18), frameMat); rRim.position.set(0.036, 0.104, 0.111);
    const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.026, 6), frameMat);
    bridge.rotation.z = Math.PI / 2; bridge.position.set(0, 0.106, 0.112);
    head.add(lRim, rRim, bridge);
  }
  if (profile.headset) {
    const hsMat = new THREE.MeshStandardMaterial({ color: "#0f172a", metalness: 0.55, roughness: 0.32 });
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.113, 0.0075, 6, 22, Math.PI), hsMat);
    arc.position.set(0, 0.115, -0.005);
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.088, 6), hsMat);
    mic.position.set(-0.078, 0.052, 0.068); mic.rotation.z = 1.1; mic.rotation.y = 0.6;
    head.add(arc, mic);
  }

  // Layered hair geometry with anisotropic strand texture
  head.add(buildLayeredHairGroup(profile, hairMat));

  // Anatomically tapered sculpted arms + 5-digit curved human hands
  const uArmGeo = buildTaperedLimbGeometry([
    [0.039 * bScale, -0.27],
    [0.044 * bScale, -0.18],
    [0.049 * bScale, -0.09],
    [0.057 * bScale, -0.015],
    [0.051 * bScale, 0.035],
    [0.018 * bScale, 0.058],
  ], 14);
  const fArmGeo = buildTaperedLimbGeometry([
    [0.027 * bScale, -0.25],
    [0.031 * bScale, -0.19],
    [0.040 * bScale, -0.09],
    [0.041 * bScale, -0.02],
    [0.035 * bScale, 0.018],
  ], 14);
  disposables.push(uArmGeo, fArmGeo);

  const addArm = (uBone, fBone, hBone, isLeft) => {
    const uMesh = new THREE.Mesh(uArmGeo, suitMat);
    uMesh.castShadow = true; uBone.add(uMesh);
    const fMesh = new THREE.Mesh(fArmGeo, profile.outfit === "polo" ? skinMat : suitMat);
    fMesh.castShadow = true; fBone.add(fMesh);
    // Natural skin wrist bridge
    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.025 * bScale, 0.023 * bScale, 0.032, 10), skinMat);
    wrist.position.set(0, -0.242, 0); fBone.add(wrist);
    if (profile.outfit === "blazer" || profile.outfit === "labcoat" || profile.outfit === "jacket") {
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.032 * bScale, 0.031 * bScale, 0.028, 12), shirtMat);
      cuff.position.set(0, -0.226, 0); fBone.add(cuff);
    }
    if (profile.watch && isLeft) {
      const watch = new THREE.Mesh(new THREE.TorusGeometry(0.027 * bScale, 0.0055, 6, 16), new THREE.MeshStandardMaterial({ color: "#d4af37", metalness: 0.78, roughness: 0.24 }));
      watch.position.set(0, -0.236, 0); watch.rotation.x = Math.PI / 2; fBone.add(watch);
    }
    buildSculptedHand(hBone, skinMat, isLeft);
  };
  addArm(lUpperArm, lForearm, lHand, true);
  addArm(rUpperArm, rForearm, rHand, false);

  if (profile.tablet) {
    const tab = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.125, 0.009), new THREE.MeshStandardMaterial({ color: "#0f172a", emissive: "#0284c7", emissiveIntensity: 0.35 }));
    tab.position.set(0, -0.048, 0.078); tab.rotation.x = -0.8;
    rHand.add(tab);
  }

  // Anatomically tapered legs (quadricep -> knee -> calf curve -> slender ankle -> tailored shoe)
  const thighGeo = buildTaperedLimbGeometry([
    [0.056 * bScale, -0.43],
    [0.064 * bScale, -0.32],
    [0.078 * bScale, -0.15],
    [0.084 * bScale, -0.02],
    [0.076 * bScale, 0.03],
  ], 14);
  const calfGeo = buildTaperedLimbGeometry([
    [0.036 * bScale, -0.41],
    [0.042 * bScale, -0.32],
    [0.057 * bScale, -0.18],
    [0.058 * bScale, -0.08],
    [0.053 * bScale, 0.015],
  ], 14);
  disposables.push(thighGeo, calfGeo);

  const addLeg = (tBone, cBone, fBone) => {
    const tMesh = new THREE.Mesh(thighGeo, pantsMat);
    tMesh.castShadow = true; tBone.add(tMesh);
    const cMesh = new THREE.Mesh(calfGeo, pantsMat);
    cMesh.castShadow = true; cBone.add(cMesh);
    // Contoured leather shoe (heel + vamp + rounded toe)
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.033, 0.115, 6, 12), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.set(1.18, 1.0, 0.82);
    shoe.position.set(0, -0.016, 0.046); shoe.castShadow = true; fBone.add(shoe);
    const heel = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.018, 0.044), new THREE.MeshStandardMaterial({ color: "#0b0d12", roughness: 0.55 }));
    heel.position.set(0, -0.032, -0.012); fBone.add(heel);
  };
  addLeg(lThigh, lCalf, lFoot);
  addLeg(rThigh, rCalf, rFoot);

  return { root, bones, disposables };
}

export default function HumanoidRig({
  agent,
  homePos = [0, 0, 0],
  meetingPos = null,
  collaboratePos = null,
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
  const profile = useMemo(() => getAvatarProfileForAgent(agent), [agent]);

  useEffect(() => {
    if (agent?.isDynamic && agent?.spawnedAt) {
      const ageMs = Date.now() - Date.parse(agent.spawnedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 90_000) {
        posRef.current.set(0, 0, 11.0);
      }
    }
  }, [agent?.id, agent?.isDynamic, agent?.spawnedAt]);

  const built = useMemo(() => buildSkinnedHumanoid(profile), [profile]);
  const status = agent.state?.status || "IDLE";
  const ringColor = selected ? "#ffffff" : (STATUS_COLORS[status] || agent.accentColor || "#64748b");
  const isBusy = ["RESEARCHING", "ANALYZING", "CODING", "BACKTESTING", "REVIEWING"].includes(status);

  useEffect(() => {
    bonesRef.current = built.bones;
    return () => {
      bonesRef.current = null;
    };
  }, [built]);

  useEffect(() => {
    let alive = true;
    loadModelsManifestOnce().then((manifest) => {
      const url = manifest?.[agent.id];
      if (!url || !alive || !gltfSlotRef.current) return;
      const load = _gltfCache.get(url) || new Promise((res, rej) => new GLTFLoader().load(url, res, undefined, rej));
      _gltfCache.set(url, load);
      load.then((gltf) => {
        if (!alive || !gltfSlotRef.current) return;
        gltfSlotRef.current.clear();
        gltfSlotRef.current.add(gltf.scene.clone());
        built.root.visible = false;
      }).catch(() => {});
    });
    return () => { alive = false; };
  }, [agent.id, built.root]);

  useEffect(() => () => {
    built.disposables.forEach((d) => d.dispose?.());
  }, [built]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(0.05, rawDelta || 0.016);
    const wrap = containerRef.current;
    const bones = bonesRef.current;
    if (!wrap || !bones) return;

    const targetArr = inMeeting && meetingPos ? meetingPos : collaboratePos || homePos;
    const goalKey = `${targetArr[0].toFixed(1)},${targetArr[2].toFixed(1)}`;
    if (goalKey !== lastGoalKeyRef.current) {
      lastGoalKeyRef.current = goalKey;
      waypointsRef.current = findOfficePath([posRef.current.x, posRef.current.z], [targetArr[0], targetArr[2]]);
    }

    const activeWp = waypointsRef.current[0] || [targetArr[0], targetArr[2]];
    const dx = activeWp[0] - posRef.current.x;
    const dz = activeWp[1] - posRef.current.z;
    const dist = Math.hypot(dx, dz);
    const totalRemaining = Math.hypot(targetArr[0] - posRef.current.x, targetArr[2] - posRef.current.z);
    const walking = totalRemaining > 0.14 && !paused && status !== "PAUSED";

    if (walking) {
      if (dist <= 0.18 && waypointsRef.current.length > 1) {
        waypointsRef.current.shift();
      } else if (dist > 0.01) {
        const step = Math.min(dist, dt * 2.15);
        posRef.current.x += (dx / dist) * step;
        posRef.current.z += (dz / dist) * step;
        const targetYaw = Math.atan2(dx, dz);
        wrap.rotation.y += Math.atan2(Math.sin(targetYaw - wrap.rotation.y), Math.cos(targetYaw - wrap.rotation.y)) * 0.16;
      }
    } else if (inMeeting && meetingPos) {
      waypointsRef.current = [];
      const meetYaw = Math.atan2(0 - posRef.current.x, 7.6 - posRef.current.z);
      wrap.rotation.y += Math.atan2(Math.sin(meetYaw - wrap.rotation.y), Math.cos(meetYaw - wrap.rotation.y)) * 0.12;
    } else {
      waypointsRef.current = [];
      wrap.rotation.y += Math.atan2(Math.sin(Math.PI - wrap.rotation.y), Math.cos(Math.PI - wrap.rotation.y)) * 0.1;
    }
    wrap.position.set(posRef.current.x, 0, posRef.current.z);
    if (onPositionUpdate) onPositionUpdate(agent.id, posRef.current.x, posRef.current.z);

    if (paused) return;
    const t = clock.getElapsedTime();
    const { hips, spine, chest, head, lUpperArm, lForearm, rUpperArm, rForearm, lThigh, lCalf, rThigh, rCalf, lFoot, rFoot } = bones;
    const atDesk = !walking && !inMeeting && !collaboratePos && agent.room !== "EXECUTIVE_HQ";
    const phase = homePos[0] * 0.73 + homePos[2] * 0.41;

    let tHipsY = 0.90;
    let tHipsRotZ = 0;
    let tSpineX = 0;
    let tChestX = 0;
    let tHeadX = 0;
    let tHeadY = 0;
    let tLThighX = 0;
    let tRThighX = 0;
    let tLCalfX = 0;
    let tRCalfX = 0;
    let tLFootX = 0;
    let tRFootX = 0;
    let tLUAX = -0.04;
    let tLUAY = 0;
    let tLUAZ = 0.06;
    let tRUAX = -0.04;
    let tRUAY = 0;
    let tRUAZ = -0.06;
    let tLFX = -0.12;
    let tRFX = -0.12;

    if (status === "PAUSED") {
      if (atDesk) {
        tHipsY = 0.57;
        tLThighX = -1.45; tRThighX = -1.45;
        tLCalfX = 1.42; tRCalfX = 1.42;
      }
      tLUAX = -0.12; tLUAZ = 0.08;
      tRUAX = -0.12; tRUAZ = -0.08;
      tLFX = -0.35; tRFX = -0.35;
    } else if (walking) {
      const w = Math.sin(t * 7.2);
      tHipsY = 0.90 + Math.abs(Math.cos(t * 7.2)) * 0.032;
      tHipsRotZ = Math.cos(t * 7.2) * 0.035;
      tLThighX = w * 0.45; tLCalfX = Math.max(0, -w * 0.42); tLFootX = w * 0.14;
      tRThighX = -w * 0.45; tRCalfX = Math.max(0, w * 0.42); tRFootX = -w * 0.14;
      tLUAX = -w * 0.34; tLUAZ = 0.06;
      tRUAX = w * 0.34; tRUAZ = -0.06;
      tLFX = -0.25 - Math.max(0, w) * 0.16;
      tRFX = -0.25 - Math.max(0, -w) * 0.16;
    } else if (inMeeting) {
      const g = Math.sin(t * 2.5 + phase);
      tSpineX = 0.04;
      tChestX = Math.sin(t * 1.4 + phase) * 0.025;
      tHeadY = Math.sin(t * 1.3 + phase) * 0.28;
      tHeadX = Math.sin(t * 2.1 + phase) * 0.06;
      tLUAX = -0.48 + g * 0.18; tLUAZ = 0.15;
      tRUAX = -0.68 - g * 0.22; tRUAZ = -0.14;
      tLFX = -0.72 + g * 0.14; tRFX = -0.82;
    } else if (status === "CODING") {
      tHipsY = 0.56;
      tLThighX = -1.48; tRThighX = -1.48;
      tLCalfX = 1.44; tRCalfX = 1.44;
      tSpineX = 0.13;
      tChestX = Math.sin(t * 1.5 + phase) * 0.015;
      tHeadX = 0.08 + Math.sin(t * 0.9 + phase) * 0.025;
      tHeadY = Math.sin(t * 0.8 + phase) * 0.18;
      tLUAX = -0.76; tLUAY = 0.16; tLUAZ = 0.08;
      tRUAX = -0.76; tRUAY = -0.16; tRUAZ = -0.08;
      tLFX = -0.88 + Math.sin(t * 11.2 + phase) * 0.065;
      tRFX = -0.88 + Math.cos(t * 12.1 + phase) * 0.065;
    } else if (status === "RESEARCHING" || status === "BACKTESTING" || status === "ANALYZING") {
      tHipsY = 0.56;
      tLThighX = -1.48; tRThighX = -1.48;
      tLCalfX = 1.44; tRCalfX = 1.44;
      tSpineX = 0.09;
      tChestX = Math.sin(t * 1.3 + phase) * 0.015;
      tHeadY = Math.sin(t * 1.0 + phase) * 0.24;
      tHeadX = 0.05;
      tLUAX = -0.66; tLUAY = 0.1; tLUAZ = 0.09;
      tRUAX = -0.72; tRUAY = -0.14; tRUAZ = -0.08;
      tLFX = -0.76;
      tRFX = -0.80 + Math.sin(t * 2.2 + phase) * 0.045;
    } else if (status === "REVIEWING") {
      tHeadX = 0.14;
      tHeadY = Math.sin(t * 0.7 + phase) * 0.12;
      tChestX = Math.sin(t * 1.3 + phase) * 0.018;
      tLUAX = -0.18; tLUAZ = 0.09;
      tRUAX = -0.76; tRUAY = -0.15; tRUAZ = -0.11;
      tRFX = -0.9; tLFX = -0.22;
    } else if (status === "BLOCKED") {
      tLUAX = -0.38; tLUAY = 0.34; tLUAZ = 0.12;
      tRUAX = -0.38; tRUAY = -0.34; tRUAZ = -0.12;
      tLFX = -1.08; tRFX = -1.08;
      tHeadY = Math.sin(t * 2.8) * 0.15;
    } else if (atDesk) {
      // Calm seated breathing & subtle gaze (honest READY state)
      tHipsY = 0.57;
      tLThighX = -1.45; tRThighX = -1.45;
      tLCalfX = 1.42; tRCalfX = 1.42;
      tSpineX = 0.035;
      tChestX = Math.sin(t * 1.15 + phase) * 0.018;
      tHeadY = Math.sin(t * 0.38 + phase) * 0.1;
      tHeadX = Math.sin(t * 0.55 + phase) * 0.02;
      tLUAX = -0.5; tLUAY = 0.05; tLUAZ = 0.07;
      tRUAX = -0.5; tRUAY = -0.05; tRUAZ = -0.07;
      tLFX = -0.66; tRFX = -0.66;
    } else {
      tChestX = Math.sin(t * 1.25 + phase) * 0.02;
      tHeadY = Math.sin(t * 0.4 + phase) * 0.1;
    }

    const k = 1 - Math.exp(-10 * dt);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, tHipsY, k);
    hips.rotation.z = THREE.MathUtils.lerp(hips.rotation.z, tHipsRotZ, k);
    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, tSpineX, k);
    chest.rotation.x = THREE.MathUtils.lerp(chest.rotation.x, tChestX, k);
    head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, tHeadX, k);
    head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, tHeadY, k);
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
    rForearm.rotation.x = THREE.MathUtils.lerp(rForearm.rotation.x, tRFX, k);

    // Natural human blinking & gentle speaking lip motion
    const blinkPhase = (t + Math.abs(phase) * 1.9) % 4.4;
    const lidScale = blinkPhase > 4.26 ? 0.92 : 0.04;
    if (bones.lLid) bones.lLid.scale.y = THREE.MathUtils.lerp(bones.lLid.scale.y, lidScale, 0.45);
    if (bones.rLid) bones.rLid.scale.y = THREE.MathUtils.lerp(bones.rLid.scale.y, lidScale, 0.45);
    if (bones.mouth) {
      const talkY = latestSpeech && status !== "PAUSED" ? 0.12 + Math.abs(Math.sin(t * 13)) * 0.42 : 0.02;
      bones.mouth.scale.y = THREE.MathUtils.lerp(bones.mouth.scale.y, talkY, 0.38);
    }

    if (ringRef.current) {
      const s = status === "BLOCKED" ? 1 + Math.sin(t * 7) * 0.14 : isBusy ? 1 + Math.sin(t * 2.5) * 0.07 : 1;
      ringRef.current.scale.set(s, s, 1);
    }
  });

  const compactSpeech = latestSpeech
    ? (String(latestSpeech).trim().length > 52 ? `${String(latestSpeech).trim().slice(0, 51)}…` : String(latestSpeech).trim())
    : null;

  return (
    <group
      ref={containerRef}
      position={[homePos[0], 0, homePos[2]]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent.id);
      }}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
        <circleGeometry args={[0.31, 20]} />
        <meshBasicMaterial color="#020617" transparent opacity={0.34} depthWrite={false} />
      </mesh>
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]}>
        <ringGeometry args={[0.32, 0.45, 28]} />
        <meshBasicMaterial color={ringColor} transparent opacity={selected ? 0.96 : isBusy || inMeeting ? 0.8 : 0.28} />
      </mesh>
      <primitive object={built.root} />
      <group ref={gltfSlotRef} />
      <Html position={[0, (profile.h || 1.76) + 0.24, 0]} center distanceFactor={14} zIndexRange={[8, 1]} style={{ pointerEvents: "none" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
          {compactSpeech && (
            <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center" }}>
              <div style={{
                fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                fontSize: 6.2,
                fontWeight: 600,
                maxWidth: 126,
                color: "#f8fafc",
                background: "rgba(15,23,42,0.88)",
                backdropFilter: "blur(6px)",
                border: `1px solid ${ringColor}99`,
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
              <div style={{ width: 0, height: 0, borderLeft: "3px solid transparent", borderRight: "3px solid transparent", borderTop: `3.5px solid ${ringColor}99` }} />
            </div>
          )}
          <div style={{
            fontFamily: "Inter, system-ui, sans-serif",
            fontSize: 6.6,
            fontWeight: selected || isBusy || inMeeting ? 800 : 700,
            opacity: selected || isBusy || inMeeting || compactSpeech ? 1 : 0.78,
            color: selected ? "#060913" : "#f1f5f9",
            background: selected ? "#facc15" : "rgba(15,23,42,0.78)",
            backdropFilter: "blur(4px)",
            border: selected ? "1px solid #fde047" : `1px solid ${isBusy || inMeeting ? `${ringColor}88` : "rgba(255,255,255,0.14)"}`,
            padding: "1px 5px",
            borderRadius: 999,
            display: "inline-flex",
            alignItems: "center",
            gap: 3,
            whiteSpace: "nowrap",
          }}>
            <span style={{ width: 4, height: 4, borderRadius: "50%", background: selected ? "#060913" : ringColor, flexShrink: 0 }} />
            <span>
              {agent.name}
              {(selected || isBusy || inMeeting || compactSpeech) ? ` · ${formatStatusBadge(status, inMeeting)}` : ""}
              {agent.isDynamic ? " · NEW" : ""}
            </span>
          </div>
        </div>
      </Html>
    </group>
  );
}
