import { memo, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import { getParticleGlowTexture } from "./officeTextures.js";

/**
 * Procedural HDRI Lighting Dome, Volumetric Light Shafts & GPU Particle System
 * (`StudioAtmosphere.jsx`)
 *
 * 100% local & procedural — zero external HDRI/texture CDN fetches.
 * Every transparent shader/particle keeps `depthWrite={false}` for flicker-free rendering.
 */

function getHdriPalette(studioTheme = "CORPORATE_DAYLIGHT", lightingMode = "AUTO_IST_CLOCK") {
  let effectiveMode = lightingMode;
  if (lightingMode === "AUTO_IST_CLOCK") {
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(new Date()));
    effectiveMode = h >= 18 || h < 6 ? "NIGHT_DESK" : h >= 16 ? "GOLDEN_HOUR" : "DAYLIGHT";
  }
  if (studioTheme === "WARM_ARCHITECTURAL" || effectiveMode === "GOLDEN_HOUR") {
    return { key: "#ffdcb0", fill: "#c7dbff", rim: "#ffe8c8", sky: "#fff4e0", shaft: "#ffd6a0" };
  }
  if (studioTheme === "SUNSET_TRADING_FLOOR") {
    return { key: "#ffb899", fill: "#9db4ff", rim: "#e0c3fc", sky: "#f5e1e8", shaft: "#ffbe9d" };
  }
  if (studioTheme === "SLATE_EXECUTIVE" || effectiveMode === "NIGHT_DESK") {
    return { key: "#93c5fd", fill: "#38bdf8", rim: "#c4b5fd", sky: "#cfe4ff", shaft: "#7dd3fc" };
  }
  return { key: "#fff5e6", fill: "#dbeafe", rim: "#e0f2fe", sky: "#f8fbff", shaft: "#fef3c7" };
}

export const StudioHdriLighting = memo(function StudioHdriLighting({
  studioTheme = "CORPORATE_DAYLIGHT",
  lightingMode = "AUTO_IST_CLOCK",
  intensity = 0.85,
}) {
  const pal = getHdriPalette(studioTheme, lightingMode);
  return (
    <Environment key={`${studioTheme}|${lightingMode}`} resolution={256} frames={1} environmentIntensity={intensity}>
      {/* Overhead architectural skylight softbox */}
      <Lightformer
        form="rect"
        intensity={2.4}
        color={pal.sky}
        position={[0, 14, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[22, 14, 1]}
      />
      {/* Warm golden key bounce wall */}
      <Lightformer
        form="rect"
        intensity={1.7}
        color={pal.key}
        position={[18, 7, 14]}
        rotation={[0, -Math.PI * 0.72, 0]}
        scale={[16, 9, 1]}
      />
      {/* Cool sky fill ring */}
      <Lightformer
        form="ring"
        intensity={1.35}
        color={pal.fill}
        position={[-16, 9, -12]}
        rotation={[0.25, Math.PI * 0.25, 0]}
        scale={14}
      />
      {/* Crisp rim strip along north glass facade */}
      <Lightformer
        form="rect"
        intensity={1.5}
        color={pal.rim}
        position={[0, 6, -18]}
        rotation={[0, 0, 0]}
        scale={[24, 3, 1]}
      />
      {/* Subtle floor bounce diffuser */}
      <Lightformer
        form="rect"
        intensity={0.45}
        color="#64748b"
        position={[0, -6, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[30, 24, 1]}
      />
    </Environment>
  );
});

const SHAFT_VERT = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SHAFT_FRAG = `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  void main() {
    vec3 viewDir = normalize(vViewPos);
    float edgeSoft = pow(abs(dot(normalize(vNormalView), viewDir)), 1.65);
    float vertFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
    float shimmer = 0.88 + 0.12 * sin(uTime * 0.65 + vUv.x * 6.283 + vUv.y * 3.14);
    float alpha = edgeSoft * vertFade * shimmer * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const SHAFT_PLACEMENTS = [
  { pos: [0, 3.2, 7.6], rot: [0.16, 0, 0.24], rTop: 1.5, rBot: 3.1, h: 6.8 },
  { pos: [0, 3.2, -3.95], rot: [0.12, 0, -0.22], rTop: 1.35, rBot: 2.8, h: 6.6 },
  { pos: [-5.8, 3.2, -5.8], rot: [0.18, 0, 0.26], rTop: 1.15, rBot: 2.4, h: 6.6 },
  { pos: [5.8, 3.2, -5.8], rot: [0.18, 0, -0.26], rTop: 1.15, rBot: 2.4, h: 6.6 },
];

export const VolumetricLightShafts = memo(function VolumetricLightShafts({
  studioTheme = "CORPORATE_DAYLIGHT",
  lightingMode = "AUTO_IST_CLOCK",
  visible = true,
}) {
  const pal = getHdriPalette(studioTheme, lightingMode);
  const material = useMemo(
    () => new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(pal.shaft) },
        uTime: { value: 0 },
        uOpacity: { value: 0.085 },
      },
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    material.uniforms.uColor.value.set(pal.shaft);
  }, [material, pal.shaft]);

  useEffect(() => () => {
    material.dispose();
  }, [material]);

  useFrame(({ clock }) => {
    if (!visible) return;
    material.uniforms.uTime.value = clock.getElapsedTime();
  });

  if (!visible) return null;
  return (
    <group>
      {SHAFT_PLACEMENTS.map((s, idx) => (
        <mesh key={idx} position={s.pos} rotation={s.rot} material={material}>
          <cylinderGeometry args={[s.rTop, s.rBot, s.h, 20, 1, true]} />
        </mesh>
      ))}
    </group>
  );
});

export const StudioParticleSystem = memo(function StudioParticleSystem({
  activeStaffCount = 0,
  studioTheme = "CORPORATE_DAYLIGHT",
  highQuality = true,
}) {
  const dustRef = useRef(null);
  const sparksRef = useRef(null);
  const glowTex = getParticleGlowTexture();
  const dustCount = highQuality ? 180 : 70;
  const sparkCount = 48;

  const dustData = useMemo(() => {
    const pos = new Float32Array(dustCount * 3);
    const seed = new Float32Array(dustCount);
    for (let i = 0; i < dustCount; i++) {
      // Deterministic pseudo-random distribution inside office volume
      const h1 = Math.sin(i * 12.9898) * 43758.5453;
      const h2 = Math.sin(i * 78.233) * 43758.5453;
      const h3 = Math.sin(i * 45.164) * 43758.5453;
      const r1 = h1 - Math.floor(h1);
      const r2 = h2 - Math.floor(h2);
      const r3 = h3 - Math.floor(h3);
      pos[i * 3] = (r1 - 0.5) * 25;
      pos[i * 3 + 1] = 0.5 + r2 * 3.8;
      pos[i * 3 + 2] = (r3 - 0.5) * 18.5;
      seed[i] = r1 * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return { geo, seed };
  }, [dustCount]);

  const sparkData = useMemo(() => {
    const pos = new Float32Array(sparkCount * 3);
    const phases = new Float32Array(sparkCount);
    for (let i = 0; i < sparkCount; i++) {
      const a = (i / sparkCount) * Math.PI * 2;
      const rad = 0.25 + (i % 5) * 0.14;
      pos[i * 3] = Math.cos(a) * rad;
      pos[i * 3 + 1] = 0.4 + ((i * 0.37) % 2.0);
      pos[i * 3 + 2] = -3.95 + Math.sin(a) * rad;
      phases[i] = i * 0.41;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return { geo, phases };
  }, [sparkCount]);

  useEffect(() => () => {
    dustData.geo.dispose();
    sparkData.geo.dispose();
  }, [dustData, sparkData]);

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(0.05, rawDelta || 0.016);
    const t = clock.getElapsedTime();
    if (dustRef.current) {
      const attr = dustData.geo.getAttribute("position");
      const arr = attr.array;
      for (let i = 0; i < dustCount; i++) {
        const s = dustData.seed[i];
        arr[i * 3 + 1] += Math.sin(t * 0.38 + s) * 0.08 * dt;
        if (arr[i * 3 + 1] > 4.4) arr[i * 3 + 1] = 0.5;
        if (arr[i * 3 + 1] < 0.4) arr[i * 3 + 1] = 4.2;
      }
      attr.needsUpdate = true;
    }
    if (sparksRef.current) {
      const speed = activeStaffCount > 0 ? 1.25 : 0.65;
      const attr = sparkData.geo.getAttribute("position");
      const arr = attr.array;
      for (let i = 0; i < sparkCount; i++) {
        const ph = sparkData.phases[i];
        const ang = t * 0.72 * speed + ph;
        const rad = 0.24 + ((i % 6) * 0.11) + Math.sin(t * 1.1 + ph) * 0.06;
        const y = 0.42 + ((t * 0.34 * speed + ph) % 2.05);
        arr[i * 3] = Math.cos(ang) * rad;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = -3.95 + Math.sin(ang) * rad;
      }
      attr.needsUpdate = true;
    }
  });

  const dustColor = studioTheme === "SLATE_EXECUTIVE" ? "#bae6fd" : "#fef3c7";
  const sparkColor = activeStaffCount > 0 ? "#2dd4bf" : "#38bdf8";

  return (
    <group>
      <points ref={dustRef} geometry={dustData.geo}>
        <pointsMaterial
          color={dustColor}
          map={glowTex || undefined}
          size={highQuality ? 0.11 : 0.09}
          sizeAttenuation
          transparent
          opacity={highQuality ? 0.44 : 0.32}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </points>
      <points ref={sparksRef} geometry={sparkData.geo}>
        <pointsMaterial
          color={sparkColor}
          map={glowTex || undefined}
          size={0.14}
          sizeAttenuation
          transparent
          opacity={activeStaffCount > 0 ? 0.78 : 0.52}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </points>
    </group>
  );
});
