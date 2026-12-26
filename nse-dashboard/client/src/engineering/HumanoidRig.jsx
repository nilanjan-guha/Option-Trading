import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { findOfficePath } from "./officeNav.js";
import { getFabricTexture } from "./officeTextures.js";

/**
 * Distinct Rigged Skinned Humanoid Character System (`HumanoidRig.jsx`)
 *
 * - Builds 20 genuinely distinct anatomical humanoid profiles (height, build, skin tone,
 *   hair style/color, facial details, hands with thumb/fingers, garments & accessories).
 * - Uses genuine THREE.Bone + THREE.Skeleton + THREE.SkinnedMesh with smooth vertex skin weights
 *   (no simple box-and-sphere stick people!).
 * - Supports optional studio-authored CC0/MIT .glb/.gltf overrides placed in
 *   `client/public/models/` and listed in `client/public/models/manifest.json` (zero 404 spam).
 * - Animations respond strictly to real backend work statuses & active meeting gatherings.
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
  CHIEF_ORCHESTRATOR: { h: 1.82, build: 1.0, skin: "#c68e65", hair: "#1f1916", hairStyle: "executive_part", outfit: "blazer", suit: "#1b2a4a", shirt: "#f8fafc", tie: "#8c6d46", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  MARKET_ANALYST: { h: 1.77, build: 0.96, skin: "#d9a27b", hair: "#2b1d14", hairStyle: "short_fade", outfit: "blazer", suit: "#334e68", shirt: "#eef4f8", tie: "#1b2a4a", pants: "#1f2630", shoes: "#291d16", glasses: false, headset: true, lanyard: true, beard: true },
  MACRO_NEWS_ANALYST: { h: 1.70, build: 0.9, skin: "#e6b894", hair: "#4a2c18", hairStyle: "bob", outfit: "cardigan", suit: "#8c735b", shirt: "#f8fafc", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: true, lanyard: true, tablet: true, beard: false },
  OPTIONS_FLOW_ANALYST: { h: 1.80, build: 1.02, skin: "#a96e4b", hair: "#141110", hairStyle: "curly_crop", outfit: "polo", suit: "#2b3441", shirt: "#dbe7f2", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: false, headset: true, watch: true, beard: true },
  SMC_ANALYST: { h: 1.74, build: 0.94, skin: "#cf966c", hair: "#1c1512", hairStyle: "swept_wave", outfit: "jacket", suit: "#36493d", shirt: "#f3f6f4", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: true, watch: true, lanyard: true, beard: false },
  STRATEGY_RESEARCHER: { h: 1.69, build: 0.88, skin: "#ecc3a1", hair: "#2d1e15", hairStyle: "ponytail", outfit: "turtleneck", suit: "#3f4754", shirt: "#e2e8f0", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: true, tablet: true, lanyard: true, beard: false },
  STRATEGY_OPTIMIZER: { h: 1.84, build: 0.98, skin: "#b87f58", hair: "#171311", hairStyle: "side_part", outfit: "vest", suit: "#334e68", shirt: "#f8fafc", tie: "#52242c", pants: "#1f2630", shoes: "#291d16", glasses: false, watch: true, lanyard: true, beard: false },
  BACKTEST_ENGINEER: { h: 1.79, build: 1.08, skin: "#d7a37e", hair: "#3d2b1f", hairStyle: "buzz", outfit: "hoodie", suit: "#3f4754", shirt: "#d8dee6", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: false, headset: true, beard: true },
  ML_SCIENTIST: { h: 1.68, build: 0.87, skin: "#c9926b", hair: "#16110e", hairStyle: "bun", outfit: "labcoat", suit: "#e5e7eb", shirt: "#334e68", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: true, tablet: true, lanyard: true, beard: false },
  INDEPENDENT_VALIDATOR: { h: 1.81, build: 0.95, skin: "#9f6948", hair: "#23201e", hairStyle: "short_fade", outfit: "blazer", suit: "#2b3441", shirt: "#eef2f6", tie: "#334e68", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  RISK_OFFICER: { h: 1.76, build: 1.04, skin: "#c48b63", hair: "#322823", hairStyle: "executive_part", outfit: "blazer", suit: "#52242c", shirt: "#f8fafc", tie: "#2b3441", pants: "#161e2b", shoes: "#291d16", glasses: true, watch: true, lanyard: true, beard: true },
  PAPER_TRADING_SUPERVISOR: { h: 1.71, build: 0.91, skin: "#e0b08a", hair: "#5a3825", hairStyle: "layered_mid", outfit: "cardigan", suit: "#2b3441", shirt: "#f1f5f9", tie: null, pants: "#33302b", shoes: "#291d16", glasses: false, headset: true, lanyard: true, beard: false },
  DATA_ENGINEER: { h: 1.78, build: 0.97, skin: "#b67c55", hair: "#181311", hairStyle: "side_part", outfit: "polo", suit: "#36493d", shirt: "#e6efe9", tie: null, pants: "#2a2724", shoes: "#14171d", glasses: true, watch: true, lanyard: true, beard: false },
  SRE_MONITOR: { h: 1.85, build: 1.03, skin: "#d9a57f", hair: "#2a1f18", hairStyle: "curly_crop", outfit: "jacket", suit: "#3f4754", shirt: "#edf2f7", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: false, headset: true, watch: true, beard: true },
  SECURITY_AUDITOR: { h: 1.73, build: 0.92, skin: "#8d5b3e", hair: "#141110", hairStyle: "bob", outfit: "turtleneck", suit: "#1b2a4a", shirt: "#e2e8f0", tie: null, pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  SOFTWARE_ARCHITECT: { h: 1.83, build: 1.0, skin: "#c9926b", hair: "#47423e", hairStyle: "executive_part", outfit: "blazer", suit: "#1b2a4a", shirt: "#f8fafc", tie: "#5c4738", pants: "#161e2b", shoes: "#291d16", glasses: true, watch: true, tablet: true, beard: true },
  BACKEND_DEVELOPER: { h: 1.79, build: 0.99, skin: "#d8a37d", hair: "#201713", hairStyle: "swept_wave", outfit: "hoodie", suit: "#2b3441", shirt: "#e8eef2", tie: null, pants: "#1f2630", shoes: "#14171d", glasses: true, headset: true, beard: false },
  FRONTEND_DEVELOPER: { h: 1.67, build: 0.86, skin: "#e9be9a", hair: "#6b3e26", hairStyle: "ponytail", outfit: "jacket", suit: "#8c735b", shirt: "#f8fafc", tie: null, pants: "#2a2724", shoes: "#291d16", glasses: false, watch: true, tablet: true, beard: false },
  QA_SECURITY_REVIEWER: { h: 1.75, build: 0.95, skin: "#b07651", hair: "#1d1715", hairStyle: "layered_mid", outfit: "vest", suit: "#3f4754", shirt: "#f8fafc", tie: "#334e68", pants: "#161e2b", shoes: "#14171d", glasses: true, lanyard: true, tablet: true, beard: false },
  GITOPS_RELEASE_ENGINEER: { h: 1.77, build: 0.98, skin: "#cf9972", hair: "#2b1e16", hairStyle: "short_fade", outfit: "polo", suit: "#334e68", shirt: "#edf2f7", tie: null, pants: "#33302b", shoes: "#291d16", glasses: false, headset: true, watch: true, beard: false },
};

const DYNAMIC_SKIN_POOL = ["#dfa983", "#c9926b", "#e6b995", "#be865f", "#d6a078", "#a96e4b"];
const DYNAMIC_HAIR_POOL = ["short_fade", "bob", "layered_mid", "ponytail", "swept_wave", "curly_crop"];
const DYNAMIC_SUIT_POOL = ["#1e293b", "#1e3a5f", "#334155", "#3f4f44", "#5c4738", "#2d3748"];

export function getAvatarProfileForAgent(agent) {
  if (AVATAR_PROFILES[agent?.id]) return AVATAR_PROFILES[agent.id];
  if (agent?.avatarProfile && typeof agent.avatarProfile === "object") return agent.avatarProfile;
  const seed = String(agent?.id || agent?.name || "x").split("").reduce((s, ch) => s + ch.charCodeAt(0), 0);
  return {
    h: 1.7 + (seed % 14) * 0.01,
    build: 0.9 + (seed % 12) * 0.012,
    skin: DYNAMIC_SKIN_POOL[seed % DYNAMIC_SKIN_POOL.length],
    hair: "#241913",
    hairStyle: DYNAMIC_HAIR_POOL[seed % DYNAMIC_HAIR_POOL.length],
    outfit: "blazer",
    suit: DYNAMIC_SUIT_POOL[seed % DYNAMIC_SUIT_POOL.length],
    shirt: "#f1f5f9",
    tie: "#334e68",
    pants: "#161e2b",
    shoes: "#14171d",
    glasses: seed % 2 === 0,
    lanyard: true,
    tablet: seed % 3 === 0,
    beard: seed % 4 === 0,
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
 * Create a smooth organically-lofted limb/torso segment as a BufferGeometry with skin indices/weights.
 */
function buildSculptedTorsoGeometry(build = 1.0) {
  const pts = [
    new THREE.Vector2(0.01, 0.0),
    new THREE.Vector2(0.14 * build, 0.03),
    new THREE.Vector2(0.155 * build, 0.13),
    new THREE.Vector2(0.13 * build, 0.28),
    new THREE.Vector2(0.155 * build, 0.42),
    new THREE.Vector2(0.185 * build, 0.56),
    new THREE.Vector2(0.15 * build, 0.64),
    new THREE.Vector2(0.06, 0.67),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.scale(1.12, 1.0, 0.64);
  const pos = geo.attributes.position;
  const skinIndices = [];
  const skinWeights = [];
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    // Blend cleanly across pelvis(0) -> spine(1) -> chest(2)
    if (y < 0.2) {
      const t = Math.max(0, Math.min(1, y / 0.2));
      skinIndices.push(0, 1, 0, 0);
      skinWeights.push(1 - t, t, 0, 0);
    } else if (y < 0.45) {
      const t = Math.max(0, Math.min(1, (y - 0.2) / 0.25));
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

function buildSkinnedHumanoid(profile) {
  const bScale = profile.build || 1.0;
  const hScale = (profile.h || 1.76) / 1.76;

  // 15-bone anatomical hierarchy
  const hips = new THREE.Bone(); hips.name = "hips"; hips.position.set(0, 0.90, 0);
  const spine = new THREE.Bone(); spine.name = "spine"; spine.position.set(0, 0.16, 0);
  const chest = new THREE.Bone(); chest.name = "chest"; chest.position.set(0, 0.24, 0);
  const neck = new THREE.Bone(); neck.name = "neck"; neck.position.set(0, 0.26, 0);
  const head = new THREE.Bone(); head.name = "head"; head.position.set(0, 0.12, 0);

  const lUpperArm = new THREE.Bone(); lUpperArm.name = "lUpperArm"; lUpperArm.position.set(-0.22 * bScale, 0.20, 0);
  const lForearm = new THREE.Bone(); lForearm.name = "lForearm"; lForearm.position.set(0, -0.27, 0);
  const lHand = new THREE.Bone(); lHand.name = "lHand"; lHand.position.set(0, -0.25, 0);

  const rUpperArm = new THREE.Bone(); rUpperArm.name = "rUpperArm"; rUpperArm.position.set(0.22 * bScale, 0.20, 0);
  const rForearm = new THREE.Bone(); rForearm.name = "rForearm"; rForearm.position.set(0, -0.27, 0);
  const rHand = new THREE.Bone(); rHand.name = "rHand"; rHand.position.set(0, -0.25, 0);

  const lThigh = new THREE.Bone(); lThigh.name = "lThigh"; lThigh.position.set(-0.105 * bScale, -0.02, 0);
  const lCalf = new THREE.Bone(); lCalf.name = "lCalf"; lCalf.position.set(0, -0.43, 0);
  const lFoot = new THREE.Bone(); lFoot.name = "lFoot"; lFoot.position.set(0, -0.41, 0.04);

  const rThigh = new THREE.Bone(); rThigh.name = "rThigh"; rThigh.position.set(0.105 * bScale, -0.02, 0);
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

  const skinMat = new THREE.MeshStandardMaterial({ color: profile.skin, roughness: 0.52, metalness: 0.02 });
  const suitTex = getFabricTexture(profile.suit);
  const pantsTex = getFabricTexture(profile.pants);
  const suitMat = new THREE.MeshStandardMaterial({ color: suitTex ? "#ffffff" : profile.suit, map: suitTex || null, roughness: 0.72, metalness: 0.06 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: profile.shirt, roughness: 0.74, metalness: 0.03 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsTex ? "#ffffff" : profile.pants, map: pantsTex || null, roughness: 0.8, metalness: 0.03 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: profile.shoes, roughness: 0.36, metalness: 0.22 });
  const hairMat = new THREE.MeshStandardMaterial({ color: profile.hair, roughness: 0.86, metalness: 0.04 });

  // Skinned Torso bound to [hips, spine, chest]
  const torsoGeo = buildSculptedTorsoGeometry(bScale);
  const torsoSkel = new THREE.Skeleton([hips, spine, chest]);
  const torsoMesh = new THREE.SkinnedMesh(torsoGeo, suitMat);
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoMesh.position.set(0, -0.02, 0);
  hips.add(torsoMesh);
  torsoMesh.bind(torsoSkel);

  // Shirt collar / lapels / tie detail attached to chest
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.085, 0.07, 14), shirtMat);
  collar.position.set(0, 0.24, 0.01);
  chest.add(collar);
  if (profile.outfit === "blazer" || profile.outfit === "labcoat") {
    const lapelL = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.22, 0.02), suitMat);
    lapelL.position.set(-0.048, 0.13, 0.095); lapelL.rotation.z = -0.22;
    const lapelR = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.22, 0.02), suitMat);
    lapelR.position.set(0.048, 0.13, 0.095); lapelR.rotation.z = 0.22;
    const vShirt = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.22, 0.015), shirtMat);
    vShirt.position.set(0, 0.12, 0.092);
    chest.add(lapelL, lapelR, vShirt);
    if (profile.tie) {
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.22, 0.016), new THREE.MeshStandardMaterial({ color: profile.tie, roughness: 0.4 }));
      tie.position.set(0, 0.10, 0.102);
      chest.add(tie);
    }
  }
  if (profile.lanyard) {
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.006, 6, 18, Math.PI), new THREE.MeshStandardMaterial({ color: "#38bdf8" }));
    strap.position.set(0, 0.21, 0.045); strap.rotation.x = 0.6;
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.06, 0.006), new THREE.MeshStandardMaterial({ color: "#f8fafc" }));
    badge.position.set(0.03, 0.05, 0.108);
    chest.add(strap, badge);
  }

  // Neck + Sculpted Head (tapered organic oval with nose, brow, eyes, ears, lips)
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.12, 12), skinMat);
  neckMesh.position.set(0, 0.05, 0);
  neck.add(neckMesh);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.118, 20, 20), skinMat);
  headMesh.scale.set(0.86, 1.07, 0.94);
  headMesh.position.set(0, 0.09, 0);
  headMesh.castShadow = true;
  head.add(headMesh);

  const earGeo = new THREE.SphereGeometry(0.022, 10, 10);
  const lEar = new THREE.Mesh(earGeo, skinMat); lEar.position.set(-0.098, 0.085, -0.005); lEar.scale.set(0.55, 1, 0.75);
  const rEar = new THREE.Mesh(earGeo, skinMat); rEar.position.set(0.098, 0.085, -0.005); rEar.scale.set(0.55, 1, 0.75);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.042, 8), skinMat); nose.position.set(0, 0.082, 0.114); nose.rotation.x = Math.PI / 2 - 0.18;
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.01, 0.012), new THREE.MeshStandardMaterial({ color: "#7f4135", roughness: 0.6 }));
  mouth.position.set(0, 0.042, 0.104);
  head.add(lEar, rEar, nose, mouth);

  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.145 * bScale, 0.148 * bScale, 0.038, 16), new THREE.MeshStandardMaterial({ color: "#1c1917", roughness: 0.4, metalness: 0.2 }));
  belt.scale.set(1.12, 1, 0.66);
  belt.position.set(0, 0.02, 0);
  hips.add(belt);
  // Contoured shoulders
  [-0.205 * bScale, 0.205 * bScale].forEach((sx) => {
    const sh = new THREE.Mesh(new THREE.SphereGeometry(0.068 * bScale, 12, 10), suitMat);
    sh.position.set(sx, 0.20, 0);
    chest.add(sh);
  });

  // Eyes (sclera + dark iris + blinking eyelids)
  const scleraMat = new THREE.MeshBasicMaterial({ color: "#f8fafc" });
  const irisMat = new THREE.MeshBasicMaterial({ color: "#1e1b18" });
  const lids = [];
  [-0.036, 0.036].forEach((ex) => {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.015, 10, 10), scleraMat);
    eye.position.set(ex, 0.102, 0.097); eye.scale.set(1.1, 0.85, 0.6);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 8), irisMat);
    iris.position.set(ex, 0.102, 0.105);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.031, 0.022, 0.008), skinMat);
    lid.position.set(ex, 0.114, 0.106);
    lid.scale.y = 0.05;
    lids.push(lid);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.007, 0.01), hairMat);
    brow.position.set(ex, 0.123, 0.099);
    head.add(eye, iris, lid, brow);
  });
  bones.lLid = lids[0];
  bones.rLid = lids[1];
  bones.mouth = mouth;

  if (profile.beard) {
    const beard = new THREE.Mesh(new THREE.SphereGeometry(0.094, 14, 10, 0, Math.PI * 2, Math.PI * 0.56, Math.PI * 0.4), hairMat);
    beard.scale.set(0.92, 0.9, 0.95); beard.position.set(0, 0.072, 0.02);
    head.add(beard);
  }
  if (profile.glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: "#111827", metalness: 0.7, roughness: 0.25 });
    const lRim = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.003, 6, 16), frameMat); lRim.position.set(-0.036, 0.102, 0.108);
    const rRim = new THREE.Mesh(new THREE.TorusGeometry(0.023, 0.003, 6, 16), frameMat); rRim.position.set(0.036, 0.102, 0.108);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.004, 0.004), frameMat); bridge.position.set(0, 0.104, 0.109);
    head.add(lRim, rRim, bridge);
  }
  if (profile.headset) {
    const hsMat = new THREE.MeshStandardMaterial({ color: "#0f172a", metalness: 0.5, roughness: 0.35 });
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.009, 6, 20, Math.PI), hsMat);
    arc.position.set(0, 0.115, -0.005);
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.09, 6), hsMat);
    mic.position.set(-0.08, 0.052, 0.068); mic.rotation.z = 1.1; mic.rotation.y = 0.6;
    head.add(arc, mic);
  }

  // Distinct Hair Styles per Employee
  const hs = profile.hairStyle || "short_fade";
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.123, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
  cap.scale.set(0.89, 1.04, 0.97); cap.position.set(0, 0.098, -0.008);
  head.add(cap);
  if (hs === "ponytail") {
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.13, 6, 10), hairMat);
    tail.position.set(0, 0.05, -0.125); tail.rotation.x = 0.38; head.add(tail);
  } else if (hs === "bun") {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 12), hairMat);
    bun.position.set(0, 0.155, -0.108); head.add(bun);
  } else if (hs === "bob" || hs === "layered_mid") {
    const len = hs === "layered_mid" ? 0.17 : 0.12;
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.116, len, 14), hairMat);
    back.position.set(0, 0.065, -0.032); head.add(back);
  } else if (hs === "swept_wave" || hs === "executive_part" || hs === "side_part") {
    const quiff = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.09, 6, 10), hairMat);
    quiff.position.set(0.015, 0.19, 0.042); quiff.rotation.z = Math.PI / 2 - 0.16; head.add(quiff);
  } else if (hs === "curly_crop") {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), hairMat);
      puff.position.set(Math.cos(a) * 0.058, 0.18, Math.sin(a) * 0.05 - 0.01);
      head.add(puff);
    }
  }

  // Articulated Arms + Hands (palm + thumb + finger block)
  const addArm = (uBone, fBone, hBone, isLeft) => {
    const uMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.046 * bScale, 0.19, 8, 12), suitMat);
    uMesh.position.set(0, -0.135, 0); uMesh.castShadow = true; uBone.add(uMesh);
    const fMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.038 * bScale, 0.18, 8, 12), profile.outfit === "polo" ? skinMat : suitMat);
    fMesh.position.set(0, -0.125, 0); fMesh.castShadow = true; fBone.add(fMesh);
    if (profile.watch && isLeft) {
      const watch = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.008, 6, 14), new THREE.MeshStandardMaterial({ color: "#facc15", metalness: 0.7, roughness: 0.25 }));
      watch.position.set(0, -0.22, 0); watch.rotation.x = Math.PI / 2; fBone.add(watch);
    }
    if (profile.outfit === "blazer" || profile.outfit === "labcoat" || profile.outfit === "jacket") {
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036 * bScale, 0.035 * bScale, 0.032, 10), shirtMat);
      cuff.position.set(0, -0.232, 0);
      fBone.add(cuff);
    }
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.068, 0.022), skinMat);
    palm.position.set(0, -0.03, 0); hBone.add(palm);
    const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.048, 0.016), skinMat);
    fingers.position.set(0, -0.08, 0.004); fingers.rotation.x = 0.25; hBone.add(fingers);
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.03, 4, 6), skinMat);
    thumb.position.set(isLeft ? 0.028 : -0.028, -0.045, 0.012); thumb.rotation.z = isLeft ? -0.45 : 0.45; hBone.add(thumb);
  };
  addArm(lUpperArm, lForearm, lHand, true);
  addArm(rUpperArm, rForearm, rHand, false);

  if (profile.tablet) {
    const tab = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.01), new THREE.MeshStandardMaterial({ color: "#0f172a", emissive: "#0284c7", emissiveIntensity: 0.35 }));
    tab.position.set(0, -0.05, 0.08); tab.rotation.x = -0.8;
    rHand.add(tab);
  }

  // Articulated Legs + Tailored Shoes
  const addLeg = (tBone, cBone, fBone) => {
    const tMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.069 * bScale, 0.30, 8, 12), pantsMat);
    tMesh.position.set(0, -0.21, 0); tMesh.castShadow = true; tBone.add(tMesh);
    const cMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.054 * bScale, 0.29, 8, 12), pantsMat);
    cMesh.position.set(0, -0.20, 0); cMesh.castShadow = true; cBone.add(cMesh);
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.115, 6, 10), shoeMat);
    shoe.rotation.x = Math.PI / 2;
    shoe.scale.set(1.22, 1, 0.85);
    shoe.position.set(0, -0.016, 0.044); shoe.castShadow = true; fBone.add(shoe);
  };
  addLeg(lThigh, lCalf, lFoot);
  addLeg(rThigh, rCalf, rFoot);

  return { root, bones, disposables: [torsoGeo] };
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
    if (!wrap) return;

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
    const { hips, spine, chest, head, lUpperArm, lForearm, rUpperArm, rForearm, lThigh, lCalf, rThigh, rCalf } = built.bones;

    const atDesk = !walking && !inMeeting && !collaboratePos && agent.room !== "EXECUTIVE_HQ";

    // Compute target posture scalars & smoothly lerp bones across states (no snapping!)
    let tHipsY = 0.90;
    let tSpineX = 0;
    let tChestX = 0;
    let tHeadX = 0;
    let tHeadY = 0;
    let tLThighX = 0;
    let tRThighX = 0;
    let tLCalfX = 0;
    let tRCalfX = 0;
    let tLUAX = -0.04;
    let tLUAY = 0;
    let tLUAZ = 0.07;
    let tRUAX = -0.04;
    let tRUAY = 0;
    let tRUAZ = -0.07;
    let tLFX = -0.12;
    let tRFX = -0.12;

    if (status === "PAUSED") {
      // Truly halted posture — seated calmly if at desk, otherwise standing still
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
      tHipsY = 0.90 + Math.abs(Math.cos(t * 7.2)) * 0.035;
      tLThighX = w * 0.45; tLCalfX = Math.max(0, -w * 0.42);
      tRThighX = -w * 0.45; tRCalfX = Math.max(0, w * 0.42);
      tLUAX = -w * 0.35; tLUAZ = 0.06;
      tRUAX = w * 0.35; tRUAZ = -0.06;
      tLFX = -0.25; tRFX = -0.25;
    } else if (inMeeting) {
      // Active discussion / presentation around conference table
      const g = Math.sin(t * 2.8 + posRef.current.x);
      tSpineX = 0.05;
      tHeadY = Math.sin(t * 1.4 + posRef.current.z) * 0.28;
      tLUAX = -0.55 + g * 0.2; tLUAZ = 0.16;
      tRUAX = -0.72 - g * 0.24; tRUAZ = -0.14;
      tLFX = -0.75 + g * 0.15; tRFX = -0.85;
    } else if (status === "CODING") {
      // Seated focused typing posture over dual monitors
      tHipsY = 0.56;
      tLThighX = -1.48; tRThighX = -1.48;
      tLCalfX = 1.44; tRCalfX = 1.44;
      tSpineX = 0.14;
      tHeadX = 0.08;
      tHeadY = Math.sin(t * 0.85 + homePos[0]) * 0.16;
      tLUAX = -0.76; tLUAY = 0.16; tLUAZ = 0.08;
      tRUAX = -0.76; tRUAY = -0.16; tRUAZ = -0.08;
      tLFX = -0.88 + Math.sin(t * 11.5 + homePos[0]) * 0.075;
      tRFX = -0.88 + Math.cos(t * 12.2 + homePos[2]) * 0.075;
    } else if (status === "RESEARCHING" || status === "BACKTESTING" || status === "ANALYZING") {
      // Seated monitor scanning + subtle mouse operation
      tHipsY = 0.56;
      tLThighX = -1.48; tRThighX = -1.48;
      tLCalfX = 1.44; tRCalfX = 1.44;
      tSpineX = 0.10;
      tHeadY = Math.sin(t * 1.1 + homePos[0]) * 0.24;
      tHeadX = 0.06;
      tLUAX = -0.66; tLUAY = 0.1; tLUAZ = 0.1;
      tRUAX = -0.72; tRUAY = -0.14; tRUAZ = -0.08;
      tLFX = -0.76;
      tRFX = -0.80 + Math.sin(t * 2.4 + homePos[0]) * 0.05;
    } else if (status === "REVIEWING") {
      // Standing review / inspecting tablet
      tHeadX = 0.16;
      tLUAX = -0.18; tLUAZ = 0.1;
      tRUAX = -0.78; tRUAY = -0.15; tRUAZ = -0.12;
      tRFX = -0.92; tLFX = -0.22;
    } else if (status === "BLOCKED") {
      // Alert caution stance
      tLUAX = -0.4; tLUAY = 0.35; tLUAZ = 0.12;
      tRUAX = -0.4; tRUAY = -0.35; tRUAZ = -0.12;
      tLFX = -1.1; tRFX = -1.1;
      tHeadY = Math.sin(t * 3.2) * 0.16;
    } else if (atDesk) {
      // Seated comfortably upright at workstation — calm breathing, zero fake frantic typing
      tHipsY = 0.57;
      tLThighX = -1.45; tRThighX = -1.45;
      tLCalfX = 1.42; tRCalfX = 1.42;
      tSpineX = 0.04;
      tChestX = Math.sin(t * 1.2 + homePos[0]) * 0.015;
      tHeadY = Math.sin(t * 0.35 + homePos[2]) * 0.08;
      tLUAX = -0.52; tLUAY = 0.06; tLUAZ = 0.08;
      tRUAX = -0.52; tRUAY = -0.06; tRUAZ = -0.08;
      tLFX = -0.68;
      tRFX = -0.68;
    } else {
      // Calm standing IDLE breathing in Executive HQ
      tChestX = Math.sin(t * 1.4 + homePos[0]) * 0.018;
    }

    const k = Math.min(1, dt * 10);
    hips.position.y = THREE.MathUtils.lerp(hips.position.y, tHipsY, k);
    spine.rotation.x = THREE.MathUtils.lerp(spine.rotation.x, tSpineX, k);
    chest.rotation.x = THREE.MathUtils.lerp(chest.rotation.x, tChestX, k);
    head.rotation.x = THREE.MathUtils.lerp(head.rotation.x, tHeadX, k);
    head.rotation.y = THREE.MathUtils.lerp(head.rotation.y, tHeadY, k);
    lThigh.rotation.x = THREE.MathUtils.lerp(lThigh.rotation.x, tLThighX, k);
    rThigh.rotation.x = THREE.MathUtils.lerp(rThigh.rotation.x, tRThighX, k);
    lCalf.rotation.x = THREE.MathUtils.lerp(lCalf.rotation.x, tLCalfX, k);
    rCalf.rotation.x = THREE.MathUtils.lerp(rCalf.rotation.x, tRCalfX, k);
    lUpperArm.rotation.x = THREE.MathUtils.lerp(lUpperArm.rotation.x, tLUAX, k);
    lUpperArm.rotation.y = THREE.MathUtils.lerp(lUpperArm.rotation.y, tLUAY, k);
    lUpperArm.rotation.z = THREE.MathUtils.lerp(lUpperArm.rotation.z, tLUAZ, k);
    rUpperArm.rotation.x = THREE.MathUtils.lerp(rUpperArm.rotation.x, tRUAX, k);
    rUpperArm.rotation.y = THREE.MathUtils.lerp(rUpperArm.rotation.y, tRUAY, k);
    rUpperArm.rotation.z = THREE.MathUtils.lerp(rUpperArm.rotation.z, tRUAZ, k);
    lForearm.rotation.x = THREE.MathUtils.lerp(lForearm.rotation.x, tLFX, k);
    rForearm.rotation.x = THREE.MathUtils.lerp(rForearm.rotation.x, tRFX, k);

    // Natural blinking + talking mouth animation driven by real speech state
    const blinkPhase = (t + Math.abs(homePos[0]) * 1.7 + Math.abs(homePos[2])) % 4.6;
    const lidScale = blinkPhase > 4.44 ? 1.0 : 0.05;
    if (built.bones.lLid) built.bones.lLid.scale.y = THREE.MathUtils.lerp(built.bones.lLid.scale.y, lidScale, 0.45);
    if (built.bones.rLid) built.bones.rLid.scale.y = THREE.MathUtils.lerp(built.bones.rLid.scale.y, lidScale, 0.45);
    if (built.bones.mouth) {
      const talkY = latestSpeech && status !== "PAUSED" ? 1.0 + Math.abs(Math.sin(t * 15)) * 1.4 : 1.0;
      built.bones.mouth.scale.y = THREE.MathUtils.lerp(built.bones.mouth.scale.y, talkY, 0.4);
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
