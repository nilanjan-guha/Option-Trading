import { useEffect, useRef, useState } from "react";
import { getApiBase, operatorFetch } from "./engineering/authClient.js";

const API_BASE = getApiBase();

const STATIONS = {
  API_GATE: { x: 0.11, y: 0.22, label: "API GATE", icon: "RACK", color: "#48DBFB", filter: "API" },
  SCANNER: { x: 0.37, y: 0.18, label: "5m SCAN", icon: "RADAR", color: "#00D68F", filter: "SCAN" },
  ORDERFLOW: { x: 0.63, y: 0.18, label: "L2 / OFI", icon: "BARS", color: "#7dd3fc", filter: "SCAN" },
  MACRO_GAP: { x: 0.89, y: 0.22, label: "WEB·MACRO", icon: "GLOBE", color: "#f472b6", filter: "SEARCH" },
  LEARN_LAB: { x: 0.13, y: 0.78, label: "VAULT·2Y", icon: "HEX", color: "#FECA57", filter: "LEARN" },
  JSON_VAULT: { x: 0.42, y: 0.54, label: "JSON LOG", icon: "DB", color: "#a29bfe", filter: "ALL" },
  AI_ROUTER: { x: 0.63, y: 0.82, label: "AI HUB", icon: "ORBIT", color: "#c4b5fd", filter: "AI" },
  PATCH_LAB: { x: 0.37, y: 0.82, label: "PATCH LAB", icon: "CHIP", color: "#38bdf8", filter: "PATCH" },
  FIX_BOARD: { x: 0.88, y: 0.76, label: "FIX BOARD", icon: "BOARD", color: "#34d399", filter: "ERR" },
};

const LINKS = [
  ["API_GATE", "SCANNER"],
  ["SCANNER", "ORDERFLOW"],
  ["ORDERFLOW", "MACRO_GAP"],
  ["API_GATE", "JSON_VAULT"],
  ["SCANNER", "JSON_VAULT"],
  ["ORDERFLOW", "JSON_VAULT"],
  ["MACRO_GAP", "JSON_VAULT"],
  ["MACRO_GAP", "AI_ROUTER"],
  ["LEARN_LAB", "JSON_VAULT"],
  ["LEARN_LAB", "PATCH_LAB"],
  ["JSON_VAULT", "AI_ROUTER"],
  ["JSON_VAULT", "PATCH_LAB"],
  ["PATCH_LAB", "AI_ROUTER"],
  ["PATCH_LAB", "API_GATE"],
  ["PATCH_LAB", "FIX_BOARD"],
  ["AI_ROUTER", "FIX_BOARD"],
];

function drawStationIcon(ctx, icon, cx, cy, col, sec, isAlert) {
  ctx.save();
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = 1.4;
  if (icon === "RADAR") {
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2); ctx.strokeStyle = `${col}55`; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy);
    const ang = sec * (isAlert ? 9 : 2.8);
    ctx.lineTo(cx + Math.cos(ang) * 10, cy + Math.sin(ang) * 10);
    ctx.strokeStyle = col; ctx.stroke();
  } else if (icon === "BARS") {
    for (let i = 0; i < 4; i++) {
      const h = 4 + Math.abs(Math.sin(sec * 3.5 + i * 1.1)) * 10;
      ctx.fillRect(cx - 10 + i * 6, cy + 7 - h, 4, h);
    }
  } else if (icon === "DB") {
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.ellipse(cx, cy + i * 5, 11, 3.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = `${col}${i === -1 ? "44" : "22"}`; ctx.fill(); ctx.stroke();
    }
  } else if (icon === "ORBIT") {
    ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = sec * 2.2 + i * (Math.PI * 2 / 3);
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 10, cy + Math.sin(a) * 6, 2.3, 0, Math.PI * 2); ctx.fill();
    }
  } else if (icon === "RACK") {
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = `${col}88`;
      ctx.strokeRect(cx - 10, cy - 8 + i * 6, 20, 4);
      ctx.fillStyle = Math.sin(sec * 6 + i * 2) > 0 ? "#00D68F" : "#FECA57";
      ctx.fillRect(cx + 5, cy - 7 + i * 6, 3, 2);
    }
  } else if (icon === "HEX") {
    ctx.translate(cx, cy); ctx.rotate(sec * 0.9);
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const px = Math.cos(a) * 9, py = Math.sin(a) * 9;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.stroke();
  } else if (icon === "GLOBE") {
    ctx.beginPath(); ctx.arc(cx, cy, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(Math.cos(sec)) * 8 + 1, 9, 0, 0, Math.PI * 2); ctx.stroke();
  } else if (icon === "CHIP") {
    ctx.strokeRect(cx - 7, cy - 7, 14, 14);
    ctx.fillStyle = `${col}55`; ctx.fillRect(cx - 4, cy - 4, 8, 8);
    if (Math.sin(sec * 8) > 0.3) {
      ctx.fillStyle = "#FECA57";
      ctx.beginPath(); ctx.arc(cx + 9, cy - 7, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    ctx.strokeRect(cx - 10, cy - 7, 20, 14);
    ctx.fillStyle = "#00D68F"; ctx.fillRect(cx - 7, cy - 4, 6, 3);
    ctx.fillStyle = "#FECA57"; ctx.fillRect(cx + 1, cy - 4, 6, 3);
    ctx.fillStyle = "#48DBFB"; ctx.fillRect(cx - 7, cy + 1, 14, 3);
  }
  ctx.restore();
}

export default function VirtualAgentWorld() {
  const canvasRef = useRef(null);
  const chatEndRef = useRef(null);
  const [snap, setSnap] = useState(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [leftTab, setLeftTab] = useState("LOG"); // LOG | ISSUES | PATCHES | MEMORY | EVAL
  const [filter, setFilter] = useState("ALL");
  const [worldPaused, setWorldPaused] = useState(false);
  const [turnBusy, setTurnBusy] = useState(false);
  const [patchBusyId, setPatchBusyId] = useState(null);
  const [memInput, setMemInput] = useState("");
  const [evalBusy, setEvalBusy] = useState(false);

  const worldRef = useRef({
    seenPacketIds: new Set(),
    orbs: [],
    sparks: [],
    bots: [
      { id: "SENTINEL", color: "#48DBFB", x: 0.42, y: 0.54, tx: 0.48, ty: 0.58, bubble: "", bubbleTs: 0, speed: 0.25, alert: false, trail: [] },
      { id: "SOLVER", color: "#c4b5fd", x: 0.63, y: 0.82, tx: 0.56, ty: 0.66, bubble: "", bubbleTs: 0, speed: 0.23, alert: false, trail: [] },
      { id: "SCAN-BOT", color: "#00D68F", x: 0.37, y: 0.18, tx: 0.11, ty: 0.22, bubble: "", bubbleTs: 0, speed: 0.26, alert: false, trail: [] },
      { id: "LEARN", color: "#FECA57", x: 0.13, y: 0.78, tx: 0.13, ty: 0.78, bubble: "", bubbleTs: 0, speed: 0.19, alert: false, trail: [] },
      { id: "WEB-BOT", color: "#f472b6", x: 0.89, y: 0.22, tx: 0.89, ty: 0.22, bubble: "", bubbleTs: 0, speed: 0.21, alert: false, trail: [] },
    ],
    snap: null,
    paused: false,
  });

  useEffect(() => { worldRef.current.paused = worldPaused; }, [worldPaused]);

  const dialogueMsgs = snap?.dialogue?.messages || [];
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [dialogueMsgs.length]);

  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sentinel/status?limit=120`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!alive || !json?.ok) return;
        setReconnecting(false);
        setSnap(json);
        worldRef.current.snap = json;

        const w = worldRef.current;
        const now = Date.now();
        const [bSent, bSol, bScan, bLearn, bWeb] = w.bots;

        // Bind real speech bubbles from live SENTINEL <-> SOLVER dialogue
        const msgs = json.dialogue?.messages || [];
        const lastSent = [...msgs].reverse().find((m) => m.sender === "SENTINEL");
        const lastSol = [...msgs].reverse().find((m) => m.sender === "SOLVER");
        if (lastSent) {
          bSent.bubble = `[${lastSent.stage}] ${lastSent.text.slice(0, 24)}`;
          bSent.bubbleTs = now;
        }
        if (lastSol) {
          bSol.bubble = `[${lastSol.stage}] ${lastSol.text.slice(0, 24)}`;
          bSol.bubbleTs = now;
        }

        const packets = json.sentinel?.worldPackets || [];
        for (const pk of packets) {
          if (w.seenPacketIds.has(pk.id)) continue;
          w.seenPacketIds.add(pk.id);
          if (w.seenPacketIds.size > 200) {
            const first = w.seenPacketIds.values().next().value;
            w.seenPacketIds.delete(first);
          }
          const A = STATIONS[pk.from] || STATIONS.API_GATE;
          const B = STATIONS[pk.to] || STATIONS.JSON_VAULT;
          const orbCol = !pk.ok
            ? "#FF6B6B"
            : pk.category === "SEARCH"
              ? "#f472b6"
              : pk.category === "PATCH" || pk.category === "RESTART"
                ? "#38bdf8"
                : pk.category === "DIALOGUE"
                  ? "#c4b5fd"
                  : pk.status === "WARN" || pk.status === "COOL"
                    ? "#FECA57"
                    : "#00D68F";
          w.orbs.push({ fx: A.x, fy: A.y, tx: B.x, ty: B.y, p: 0, color: orbCol });
          if (w.orbs.length > 36) w.orbs.shift();

          if (!pk.ok || pk.status === "STUCK") {
            bSent.tx = A.x; bSent.ty = A.y; bSent.alert = true;
            bSol.tx = STATIONS.AI_ROUTER.x; bSol.ty = STATIONS.AI_ROUTER.y;
          } else if (pk.category === "SEARCH") {
            bSol.tx = STATIONS.MACRO_GAP.x; bSol.ty = STATIONS.MACRO_GAP.y;
            bWeb.tx = STATIONS.AI_ROUTER.x; bWeb.ty = STATIONS.AI_ROUTER.y;
            bWeb.bubble = pk.label.slice(0, 22); bWeb.bubbleTs = now;
          } else if (pk.category === "PATCH" || pk.category === "RESTART") {
            bSol.tx = STATIONS.PATCH_LAB.x; bSol.ty = STATIONS.PATCH_LAB.y;
            bSent.tx = STATIONS.API_GATE.x; bSent.ty = STATIONS.API_GATE.y;
            for (let k = 0; k < 12; k++) {
              w.sparks.push({ x: STATIONS.PATCH_LAB.x, y: STATIONS.PATCH_LAB.y, vx: (Math.random() - 0.5) * 0.22, vy: (Math.random() - 0.5) * 0.22, life: 1, color: "#38bdf8" });
            }
          } else if (pk.category === "DIALOGUE") {
            bSent.tx = 0.48; bSent.ty = 0.62;
            bSol.tx = 0.58; bSol.ty = 0.62;
            bSent.alert = false;
          } else if (pk.category === "SCAN") {
            bScan.tx = STATIONS.ORDERFLOW.x; bScan.ty = STATIONS.ORDERFLOW.y;
            bScan.bubble = pk.label.slice(0, 22); bScan.bubbleTs = now;
          } else if (pk.category === "LEARN" || pk.category === "VAULT") {
            bLearn.tx = STATIONS.JSON_VAULT.x; bLearn.ty = STATIONS.JSON_VAULT.y;
            bLearn.bubble = pk.label.slice(0, 20); bLearn.bubbleTs = now;
          } else if (pk.category === "GAP" || pk.category === "NEWS") {
            bWeb.tx = STATIONS.MACRO_GAP.x; bWeb.ty = STATIONS.MACRO_GAP.y;
            bWeb.bubble = pk.label.slice(0, 20); bWeb.bubbleTs = now;
          } else if (pk.category === "API") {
            bScan.tx = STATIONS.API_GATE.x; bScan.ty = STATIONS.API_GATE.y;
            bSent.alert = false;
          }
        }

        const jobs = json.sentinel?.jobs || {};
        if (jobs.scanner?.status === "RUNNING") { bScan.tx = STATIONS.SCANNER.x; bScan.ty = STATIONS.SCANNER.y; }
        if (jobs.learner?.status === "RUNNING" || jobs.vault?.status === "RUNNING") { bLearn.tx = STATIONS.LEARN_LAB.x; bLearn.ty = STATIONS.LEARN_LAB.y; }
        if (json.dialogue?.phase === "WEB_SEARCHING") {
          bSol.tx = STATIONS.MACRO_GAP.x; bSol.ty = STATIONS.MACRO_GAP.y;
        } else if (json.dialogue?.phase === "PATCHING" || json.dialogue?.phase === "RESTARTING") {
          bSol.tx = STATIONS.PATCH_LAB.x; bSol.ty = STATIONS.PATCH_LAB.y;
        }
      } catch {
        if (alive) setReconnecting(true);
      }
    };
    pull();
    const t = setInterval(pull, 2500);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // 60fps Virtual Agent Arena Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let raf = 0;
    let lastT = performance.now();

    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(320, Math.round(rect.width));
      const H = Math.max(260, Math.round(rect.height));
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const s = worldRef.current.snap;
      const sent = s?.sentinel;
      const rag = s?.rag;
      const patches = s?.patches;
      const dlg = s?.dialogue;
      const stuckSet = new Set((sent?.stuckAlerts || []).map((a) => String(a.source || "").toUpperCase()));
      const sec = now / 1000;

      const bg = ctx.createRadialGradient(W * 0.48, H * 0.52, 20, W * 0.5, H * 0.5, W * 0.65);
      bg.addColorStop(0, "#0c1428");
      bg.addColorStop(1, "#050912");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = "rgba(72, 219, 251, 0.055)";
      ctx.lineWidth = 1;
      for (let gx = (sec * 10) % 30; gx < W; gx += 30) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
      }
      for (let gy = 0; gy < H; gy += 30) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
      }

      for (const [a, b] of LINKS) {
        const A = STATIONS[a], B = STATIONS[b];
        ctx.strokeStyle = "rgba(100, 116, 139, 0.22)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(A.x * W, A.y * H);
        ctx.lineTo(B.x * W, B.y * H);
        ctx.stroke();

        ctx.strokeStyle = "rgba(72, 219, 251, 0.22)";
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 14]);
        ctx.lineDashOffset = -sec * 24;
        ctx.beginPath();
        ctx.moveTo(A.x * W, A.y * H);
        ctx.lineTo(B.x * W, B.y * H);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Live comm laser between SENTINEL & SOLVER when discussing
      const bSent = worldRef.current.bots[0];
      const bSol = worldRef.current.bots[1];
      if (dlg?.activeThread || dlg?.busy) {
        ctx.save();
        ctx.strokeStyle = "rgba(196, 181, 253, 0.65)";
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 6]);
        ctx.lineDashOffset = -sec * 36;
        ctx.beginPath();
        ctx.moveTo(bSent.x * W, bSent.y * H);
        ctx.lineTo(bSol.x * W, bSol.y * H);
        ctx.stroke();
        ctx.restore();
      }

      if (!worldRef.current.paused) {
        worldRef.current.orbs = worldRef.current.orbs.filter((o) => { o.p += dt * 0.88; return o.p < 1; });
        worldRef.current.sparks = worldRef.current.sparks.filter((sp) => {
          sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.life -= dt * 1.8; return sp.life > 0;
        });
      }
      for (const o of worldRef.current.orbs) {
        const ox = (o.fx + (o.tx - o.fx) * o.p) * W;
        const oy = (o.fy + (o.ty - o.fy) * o.p) * H;
        ctx.fillStyle = o.color;
        ctx.shadowColor = o.color;
        ctx.shadowBlur = 12;
        ctx.beginPath(); ctx.arc(ox, oy, 4.3, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
      for (const sp of worldRef.current.sparks) {
        ctx.fillStyle = `rgba(56, 189, 248, ${sp.life})`;
        ctx.beginPath(); ctx.arc(sp.x * W, sp.y * H, 2.2, 0, Math.PI * 2); ctx.fill();
      }

      for (const [key, st] of Object.entries(STATIONS)) {
        const cx = st.x * W, cy = st.y * H;
        const isStuck = (key === "SCANNER" && stuckSet.has("SCANNER")) || (key === "LEARN_LAB" && (stuckSet.has("LEARNER") || stuckSet.has("VAULT")));
        const isAlert = key === "FIX_BOARD" && (rag?.openCount || 0) > 0;
        const col = isStuck ? "#FF6B6B" : isAlert ? "#FECA57" : st.color;

        if (isStuck || key === "JSON_VAULT" || key === "AI_ROUTER" || key === "PATCH_LAB") {
          const r = 34 + Math.sin(sec * (isStuck ? 9 : 2.6)) * 4;
          ctx.strokeStyle = `${col}${isStuck ? "bb" : "35"}`;
          ctx.lineWidth = isStuck ? 2.2 : 1.3;
          ctx.beginPath(); ctx.ellipse(cx, cy, r * 1.45, r * 0.85, 0, 0, Math.PI * 2); ctx.stroke();
        }

        const pw = 104, ph = 52;
        ctx.fillStyle = "rgba(9, 15, 30, 0.94)";
        ctx.strokeStyle = `${col}bb`;
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, 10); ctx.fill(); ctx.stroke();

        ctx.fillStyle = `${col}22`;
        ctx.fillRect(cx - pw / 2 + 2, cy - ph / 2 + 2, pw - 4, 13);
        ctx.fillStyle = col;
        ctx.font = "900 9px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(st.label, cx, cy - ph / 2 + 11.5);

        drawStationIcon(ctx, st.icon, cx - 28, cy + 8, col, sec, isStuck);

        let metric = "READY";
        if (key === "API_GATE" && sent?.counters) metric = `${sent.counters.apiOk}/${sent.counters.apiErr}`;
        else if (key === "SCANNER" && sent?.jobs?.scanner) metric = isStuck ? "STUCK!" : sent.jobs.scanner.lastDurationMs ? `${sent.jobs.scanner.lastDurationMs}ms` : sent.jobs.scanner.status;
        else if (key === "ORDERFLOW") metric = "5m·1m";
        else if (key === "MACRO_GAP") metric = dlg?.phase === "WEB_SEARCHING" ? "SEARCH!" : "WEB";
        else if (key === "LEARN_LAB" && sent?.jobs?.learner) metric = sent.jobs.learner.status === "RUNNING" ? "RUN" : "IDLE";
        else if (key === "JSON_VAULT" && sent?.counters) metric = `${sent.recentEvents?.length || 0}ev`;
        else if (key === "AI_ROUTER" && sent?.counters) metric = `${sent.counters.aiOk}/${sent.counters.aiErr}`;
        else if (key === "PATCH_LAB" && patches) metric = `P:${patches.pendingCount} A:${patches.appliedCount}`;
        else if (key === "FIX_BOARD" && rag) metric = `O:${rag.openCount} F:${rag.fixedCount}`;

        ctx.fillStyle = isStuck ? "#FCA5A5" : "#f8fafc";
        ctx.font = "900 10.5px ui-monospace, monospace";
        ctx.textAlign = "left";
        ctx.fillText(metric, cx - 10, cy + 12);
      }

      for (let i = 0; i < worldRef.current.bots.length; i++) {
        const b = worldRef.current.bots[i];
        const dx = b.tx - b.x, dy = b.ty - b.y;
        const dist = Math.hypot(dx, dy);
        if (!worldRef.current.paused && dist > 0.008) {
          const step = Math.min(dist, b.speed * dt);
          b.x += (dx / dist) * step;
          b.y += (dy / dist) * step;
          b.trail.push({ x: b.x, y: b.y, a: 0.7 });
          if (b.trail.length > 12) b.trail.shift();
        }
        b.trail.forEach((tr) => { tr.a *= 0.91; });
        const bc = b.alert ? "#FF6B6B" : b.color;
        for (const tr of b.trail) {
          if (tr.a < 0.08) continue;
          ctx.fillStyle = `${bc}${Math.round(tr.a * 70).toString(16).padStart(2, "0")}`;
          ctx.beginPath(); ctx.arc(tr.x * W, tr.y * H + 8, 2.5, 0, Math.PI * 2); ctx.fill();
        }

        const moving = dist > 0.01;
        const bob = moving ? Math.sin(sec * 13 + i) * 2.5 : Math.sin(sec * 3 + i) * 1;
        const bx = b.x * W, by = b.y * H + bob;
        const swing = moving ? Math.sin(sec * 14 + i) * 3 : 0;

        ctx.fillStyle = "rgba(0,0,0,0.48)";
        ctx.beginPath(); ctx.ellipse(bx, by + 15, 10, 3.8, 0, 0, Math.PI * 2); ctx.fill();

        ctx.strokeStyle = bc; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(bx - 3, by + 7); ctx.lineTo(bx - 4 - swing * 0.5, by + 14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(bx + 3, by + 7); ctx.lineTo(bx + 4 + swing * 0.5, by + 14); ctx.stroke();

        ctx.fillStyle = "#0f172a"; ctx.strokeStyle = bc; ctx.lineWidth = 1.9;
        ctx.shadowColor = bc; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.roundRect(bx - 7, by - 4, 14, 12, 4); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(bx, by - 9, 6.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.fillStyle = bc;
        ctx.fillRect(bx + (dx >= 0 ? -1 : -5), by - 11, 6, 3);

        ctx.fillStyle = "#f8fafc";
        ctx.font = "900 8px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(b.id, bx, by + 24);

        if (b.bubble && Date.now() - b.bubbleTs < 18_000) {
          const bw = Math.min(168, Math.max(54, b.bubble.length * 5.2 + 12));
          ctx.fillStyle = "rgba(6, 11, 24, 0.94)";
          ctx.strokeStyle = `${bc}99`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.roundRect(bx - bw / 2, by - 36, bw, 15, 4); ctx.fill(); ctx.stroke();
          ctx.fillStyle = bc;
          ctx.font = "800 8px ui-monospace, monospace";
          ctx.fillText(b.bubble.slice(0, 30), bx, by - 25.5);
        }
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const handleCanvasClick = (e) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const rx = (e.clientX - rect.left) / rect.width;
    const ry = (e.clientY - rect.top) / rect.height;
    for (const st of Object.values(STATIONS)) {
      if (Math.hypot(rx - st.x, ry - st.y) < 0.085) {
        setFilter(st.filter);
        setLeftTab(st.filter === "PATCH" ? "PATCHES" : st.filter === "ERR" ? "ISSUES" : "LOG");
        return;
      }
    }
  };

  const runNextAutonomousTurn = async () => {
    setTurnBusy(true);
    try {
      const res = await operatorFetch(`/api/sentinel/dialogue/step`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setTurnBusy(false);
    }
  };

  const toggleDialogueLoop = async () => {
    const next = !(snap?.dialogue?.enabled !== false);
    const res = await operatorFetch(`/api/sentinel/dialogue/toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const clearDialogue = async () => {
    const res = await operatorFetch(`/api/sentinel/dialogue/clear`, { method: "POST" }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const toggleAutoSafe = async () => {
    const next = !snap?.patches?.autoApplySafeEnabled;
    const res = await operatorFetch(`/api/sentinel/patch/auto-toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, patches: j.patches } : prev);
    }
  };

  const toggleAutoRestart = async () => {
    const next = !(snap?.lifecycle?.autoRestartEnabled !== false);
    const res = await operatorFetch(`/api/sentinel/lifecycle/auto-toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    }
  };

  const triggerManualRestart = async () => {
    setReconnecting(true);
    await operatorFetch(`/api/sentinel/lifecycle/restart`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Manual restart triggered from Ops War-Room" }),
    }).catch(() => null);
  };

  const makePatch = async (issueId = null, instruction = "") => {
    setPatchBusyId(issueId || "NEW");
    try {
      const res = await operatorFetch(`/api/sentinel/patch/propose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ issueId, instruction }),
      });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
      setLeftTab("PATCHES");
    } finally {
      setPatchBusyId(null);
    }
  };

  const applyPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const res = await operatorFetch(`/api/sentinel/patch/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId }),
      });
      const j = await res.json();
      if (j?.restartOut?.restarting) setReconnecting(true);
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setPatchBusyId(null);
    }
  };

  const rollbackPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const res = await operatorFetch(`/api/sentinel/patch/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patchId }),
      });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setPatchBusyId(null);
    }
  };

  const addMemory = async () => {
    const text = memInput.trim();
    if (!text) return;
    setMemInput("");
    const res = await operatorFetch(`/api/agent/memory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "INSTRUCTION", text }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, memory: j.items || prev.memory } : prev);
    }
  };

  const delMemory = async (id) => {
    const res = await operatorFetch(`/api/agent/memory/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, memory: j.items || [] } : prev);
    }
  };

  const runEvalNow = async () => {
    setEvalBusy(true);
    try {
      const res = await operatorFetch(`/api/agent/eval/run`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setEvalBusy(false);
    }
  };

  const sent = snap?.sentinel || {};
  const rag = snap?.rag || {};
  const dlg = snap?.dialogue || { enabled: true, phase: "STANDBY", messages: [], nextStepInSec: 0 };
  const life = snap?.lifecycle || { autoRestartEnabled: true, bootCount: 1, uptimeSec: 0, safeMode: false };
  const patchSnap = snap?.patches || { patches: [], autoApplySafeEnabled: true, pendingCount: 0, appliedCount: 0 };
  const memList = Array.isArray(snap?.memory) ? snap.memory : [];
  const evalRep = snap?.evalReport || null;
  const toolList = Array.isArray(snap?.tools) ? snap.tools : [];
  const stuckN = (sent.stuckAlerts || []).length;

  const events = (sent.recentEvents || []).filter((ev) => {
    if (filter === "ALL") return true;
    if (filter === "ERR") return !ev.ok || ev.status === "WARN" || ev.status === "STUCK" || ev.category === "ERROR";
    if (filter === "SEARCH") return ev.category === "SEARCH" || ev.category === "NEWS" || ev.category === "GAP";
    return ev.category === filter;
  });

  return (
    <div className="hud-box" style={{ padding: 12, fontFamily: "ui-monospace, monospace", display: "flex", flexDirection: "column", gap: 10 }}>
      {/* Top Status & Autonomous Controls */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <span className="led-pulse" style={{ width: 9, height: 9, borderRadius: "50%", background: reconnecting ? "#FECA57" : stuckN > 0 ? "#FF6B6B" : "#00D68F" }} />
          <strong style={{ color: "#48DBFB", fontSize: "0.94rem" }}>AI OPS WAR-ROOM</strong>
          {reconnecting && (
            <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(254,202,87,0.22)", color: "#FECA57" }}>
              RESTARTING / RECONNECTING...
            </span>
          )}
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: stuckN > 0 ? "rgba(255,107,107,0.2)" : "rgba(0,214,143,0.14)", color: stuckN > 0 ? "#FF6B6B" : "#00D68F" }}>
            {stuckN > 0 ? `STUCK ${stuckN}` : `BOOT#${life.bootCount || 1} · ${sent.uptimeSec ?? 0}s · ${sent.eventLoopLagMs ?? 0}ms`}
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(162,155,254,0.16)", color: "#c4b5fd" }}>
            O:{rag.openCount ?? 0} · F:{rag.fixedCount ?? 0} · {rag.index?.chunks ?? 0}CHK
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(56,189,248,0.16)", color: "#38bdf8" }}>
            PATCH P:{patchSnap.pendingCount} A:{patchSnap.appliedCount}
          </span>
          {life.safeMode && (
            <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(255,107,107,0.2)", color: "#FF6B6B" }}>
              SAFE MODE (AUTO-ROLLED BACK)
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            onClick={toggleAutoSafe}
            title="Auto-apply safe non-protected src/*.js patches after node --check + system_audit pass"
            style={{
              padding: "3px 9px", borderRadius: 6, fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
              border: `1px solid ${patchSnap.autoApplySafeEnabled ? "#00D68F" : "rgba(255,255,255,0.18)"}`,
              background: patchSnap.autoApplySafeEnabled ? "rgba(0,214,143,0.18)" : "rgba(6,9,19,0.85)",
              color: patchSnap.autoApplySafeEnabled ? "#00D68F" : "#94a3b8",
            }}
          >
            AUTO-FIX:{patchSnap.autoApplySafeEnabled ? "ON" : "OFF"}
          </button>
          <button
            onClick={toggleAutoRestart}
            title="Gracefully stop and restart server after verified patch (never interrupts an open trade)"
            style={{
              padding: "3px 9px", borderRadius: 6, fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
              border: `1px solid ${life.autoRestartEnabled ? "#38bdf8" : "rgba(255,255,255,0.18)"}`,
              background: life.autoRestartEnabled ? "rgba(56,189,248,0.18)" : "rgba(6,9,19,0.85)",
              color: life.autoRestartEnabled ? "#38bdf8" : "#94a3b8",
            }}
          >
            AUTO-RESTART:{life.autoRestartEnabled ? "ON" : "OFF"}
          </button>
          <button
            onClick={() => setWorldPaused((p) => !p)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.16)", background: "rgba(6,9,19,0.85)", color: "#cbd5e1", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}
          >
            {worldPaused ? "ANIM:OFF" : "ANIM:ON"}
          </button>
          <button
            onClick={triggerManualRestart}
            title="Gracefully flush logs, release port, and reboot Node process"
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(254,202,87,0.35)", background: "rgba(254,202,87,0.12)", color: "#FECA57", fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            REBOOT
          </button>
        </div>
      </div>

      {/* Full-Width Animated Virtual Agent Floor */}
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        title="Click any station to filter its live telemetry, issues, or patches"
        style={{ width: "100%", height: 295, borderRadius: 10, border: "1px solid rgba(72,219,251,0.24)", cursor: "pointer", display: "block" }}
      />

      {/* Split Workspace: LEFT = Telemetry / Issues / Patches / Memory / Eval | RIGHT = Live Autonomous SENTINEL <-> SOLVER Chat */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.12fr) minmax(0, 1.18fr)", gap: 10 }}>
        {/* LEFT PANE */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              {[
                { k: "LOG", l: `LOG (${(sent.recentEvents || []).length})` },
                { k: "ISSUES", l: `ISSUES (${rag.openCount ?? 0}/${rag.fixedCount ?? 0})` },
                { k: "PATCHES", l: `PATCHES (${patchSnap.total || 0})` },
                { k: "MEMORY", l: `MEM (${memList.length})` },
                { k: "EVAL", l: `EVAL (${evalRep ? `${evalRep.passed}/${evalRep.total}` : toolList.length + "T"})` },
              ].map((t) => (
                <button
                  key={t.k}
                  onClick={() => setLeftTab(t.k)}
                  style={{
                    padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                    border: `1px solid ${leftTab === t.k ? "#48DBFB" : "rgba(255,255,255,0.12)"}`,
                    background: leftTab === t.k ? "rgba(72,219,251,0.18)" : "rgba(255,255,255,0.03)",
                    color: leftTab === t.k ? "#48DBFB" : "#94a3b8",
                  }}
                >
                  {t.l}
                </button>
              ))}
            </div>
            {leftTab === "LOG" && (
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                {["ALL", "ERR", "API", "SCAN", "SEARCH", "PATCH", "RESTART"].map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    style={{
                      padding: "1px 6px", borderRadius: 4, fontSize: "0.65rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                      border: `1px solid ${filter === f ? "#00D68F" : "rgba(255,255,255,0.1)"}`,
                      background: filter === f ? "rgba(0,214,143,0.16)" : "transparent",
                      color: filter === f ? "#00D68F" : "#64748b",
                    }}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ height: 315, overflowY: "auto", fontSize: "0.72rem", display: "flex", flexDirection: "column", gap: 4 }}>
            {leftTab === "LOG" && (events.length ? events.map((ev) => (
              <div key={ev.id} style={{ padding: "3px 5px", borderBottom: "1px solid rgba(255,255,255,0.04)", color: !ev.ok ? "#FCA5A5" : ev.status === "WARN" ? "#FECA57" : "#cbd5e1", lineHeight: 1.35 }}>
                <span style={{ color: "#64748b" }}>[{ev.tsIst}]</span>{" "}
                <strong style={{ color: !ev.ok ? "#FF6B6B" : ev.category === "SEARCH" ? "#f472b6" : ev.category === "PATCH" || ev.category === "RESTART" ? "#38bdf8" : ev.category === "DIALOGUE" ? "#c4b5fd" : "#48DBFB" }}>{ev.source}</strong>{" "}
                <span style={{ color: !ev.ok ? "#FF6B6B" : "#00D68F", fontWeight: 900 }}>{ev.status}</span>
                {ev.ms != null ? ` ${ev.ms}ms` : ""} · {ev.message}
              </div>
            )) : (
              <div style={{ color: "#64748b", textAlign: "center", padding: "40px 0" }}>Waiting for live {filter} telemetry...</div>
            ))}

            {leftTab === "ISSUES" && (
              <>
                {(rag.openIssues || []).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(255,107,107,0.08)", border: "1px solid rgba(255,107,107,0.35)", borderRadius: 7, padding: "6px 8px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <strong style={{ color: "#FF6B6B" }}>{iss.status} · {iss.source} (x{iss.count})</strong>
                      <button
                        onClick={() => makePatch(iss.id, "")}
                        disabled={patchBusyId === iss.id}
                        style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: "#38bdf8", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}
                      >
                        {patchBusyId === iss.id ? "..." : "FIX PATCH"}
                      </button>
                    </div>
                    <div style={{ color: "#f8fafc", marginTop: 2 }}>{iss.message}</div>
                    {iss.rootCause && <div style={{ color: "#FECA57", marginTop: 2 }}>↳ {iss.rootCause}</div>}
                    {iss.retrievedRefs?.length > 0 && <div style={{ color: "#64748b", marginTop: 2 }}>{iss.retrievedRefs.slice(0, 2).join(" · ")}</div>}
                  </div>
                ))}
                {(rag.fixedIssues || []).slice(0, 8).map((iss) => (
                  <div key={iss.id} style={{ background: "rgba(0,214,143,0.06)", border: "1px solid rgba(0,214,143,0.25)", borderRadius: 7, padding: "6px 8px" }}>
                    <div style={{ color: "#00D68F", fontWeight: 900 }}>FIXED · {iss.source} (x{iss.count})</div>
                    <div style={{ color: "#cbd5e1", marginTop: 1 }}>{iss.message}</div>
                    <div style={{ color: "#6ee7b7", marginTop: 1 }}>{iss.recoveryProof}</div>
                  </div>
                ))}
                {!(rag.openIssues || []).length && !(rag.fixedIssues || []).length && (
                  <div style={{ color: "#00D68F", textAlign: "center", padding: "40px 0", fontWeight: 800 }}>0 OPEN · ALL HEALTHY</div>
                )}
              </>
            )}

            {leftTab === "PATCHES" && (
              <>
                {(patchSnap.patches || []).map((p) => {
                  const pCol = p.status === "APPLIED_VERIFIED" ? "#00D68F" : p.status === "ROLLED_BACK" || p.status === "REJECTED" ? "#FF6B6B" : "#FECA57";
                  return (
                    <div key={p.id} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${pCol}44`, borderRadius: 7, padding: "6px 8px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <strong style={{ color: pCol }}>{p.status} · {p.targetFile}</strong>
                        <div style={{ display: "flex", gap: 4 }}>
                          {(p.status === "PROPOSED" || p.status === "NEEDS_APPROVAL") && (
                            <button onClick={() => applyPatch(p.id)} disabled={patchBusyId === p.id} style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                              APPLY
                            </button>
                          )}
                          {p.status === "APPLIED_VERIFIED" && p.backupFile && (
                            <button onClick={() => rollbackPatch(p.id)} disabled={patchBusyId === p.id} style={{ padding: "1px 7px", borderRadius: 4, border: "none", background: "#FF6B6B", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                              UNDO
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ color: "#e2e8f0", marginTop: 2 }}>{p.explanation}</div>
                      {p.findExact && (
                        <pre style={{ margin: "4px 0 0", padding: 5, borderRadius: 4, background: "rgba(0,0,0,0.5)", fontSize: "0.66rem", overflowX: "auto", color: "#FCA5A5" }}>
                          - {p.findExact.slice(0, 180)}
                        </pre>
                      )}
                      {p.replaceWith && (
                        <pre style={{ margin: "2px 0 0", padding: 5, borderRadius: 4, background: "rgba(0,0,0,0.5)", fontSize: "0.66rem", overflowX: "auto", color: "#6ee7b7" }}>
                          + {p.replaceWith.slice(0, 180)}
                        </pre>
                      )}
                      {p.verifyResult && <div style={{ color: "#94a3b8", marginTop: 2, fontSize: "0.66rem" }}>{p.verifyResult}</div>}
                    </div>
                  );
                })}
                {!(patchSnap.patches || []).length && (
                  <div style={{ color: "#64748b", textAlign: "center", padding: "40px 0" }}>
                    No patches yet — Solver generates verified patches automatically when needed.
                  </div>
                )}
              </>
            )}

            {leftTab === "MEMORY" && (
              <>
                <div style={{ display: "flex", gap: 5, marginBottom: 4 }}>
                  <input
                    value={memInput}
                    onChange={(e) => setMemInput(e.target.value)}
                    placeholder="Add rule for Sentinel & Solver to remember..."
                    style={{ flex: 1, minWidth: 0, padding: "4px 7px", borderRadius: 5, border: "1px solid rgba(254,202,87,0.35)", background: "rgba(6,9,19,0.95)", color: "#f8fafc", fontSize: "0.7rem", fontFamily: "inherit" }}
                  />
                  <button onClick={addMemory} style={{ padding: "4px 9px", borderRadius: 5, border: "none", background: "#FECA57", color: "#060913", fontSize: "0.68rem", fontWeight: 900, cursor: "pointer" }}>
                    SAVE
                  </button>
                </div>
                {memList.map((m) => (
                  <div key={m.id} style={{ background: "rgba(254,202,87,0.07)", border: "1px solid rgba(254,202,87,0.25)", borderRadius: 6, padding: "5px 8px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <div>
                      <span style={{ color: "#FECA57", fontWeight: 900, fontSize: "0.64rem" }}>[{m.category}]</span>{" "}
                      <span style={{ color: "#f1f5f9" }}>{m.text}</span>
                    </div>
                    <button onClick={() => delMemory(m.id)} style={{ padding: "1px 6px", borderRadius: 4, border: "1px solid rgba(255,107,107,0.4)", background: "transparent", color: "#FF6B6B", fontSize: "0.64rem", cursor: "pointer" }}>
                      ✕
                    </button>
                  </div>
                ))}
              </>
            )}

            {leftTab === "EVAL" && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ color: "#00D68F", fontWeight: 900 }}>
                    {evalRep ? `SCORE ${evalRep.scorePct}% (${evalRep.passed}/${evalRep.total} · ${evalRep.durationMs}ms)` : "AGENT EVAL & TOOL REGISTRY"}
                  </span>
                  <button onClick={runEvalNow} disabled={evalBusy} style={{ padding: "2px 8px", borderRadius: 5, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.66rem", fontWeight: 900, cursor: "pointer" }}>
                    {evalBusy ? "..." : "RUN EVAL"}
                  </button>
                </div>
                {(evalRep?.scenarios || []).map((sc) => (
                  <div key={sc.name} style={{ padding: "4px 7px", borderRadius: 5, background: sc.ok ? "rgba(0,214,143,0.07)" : "rgba(255,107,107,0.1)", border: `1px solid ${sc.ok ? "rgba(0,214,143,0.25)" : "rgba(255,107,107,0.4)"}` }}>
                    <strong style={{ color: sc.ok ? "#00D68F" : "#FF6B6B" }}>{sc.ok ? "PASS" : "FAIL"} · {sc.name}</strong>
                    <div style={{ color: "#cbd5e1", fontSize: "0.66rem" }}>{sc.detail}</div>
                  </div>
                ))}
                <div style={{ color: "#94a3b8", fontSize: "0.66rem", marginTop: 4 }}>
                  TOOLS ({toolList.length}): {toolList.map((t) => `${t.name}[${t.kind}]`).join(" · ")}
                </div>
              </>
            )}
          </div>
        </div>

        {/* RIGHT PANE: PURE AUTONOMOUS AGENT-1 (SENTINEL) <-> AGENT-2 (SOLVER) LIVE DIALOGUE */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(162,155,254,0.28)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <strong style={{ color: "#48DBFB", fontSize: "0.78rem" }}>SENTINEL</strong>
              <span style={{ color: "#64748b", fontSize: "0.74rem" }}>↔</span>
              <strong style={{ color: "#c4b5fd", fontSize: "0.78rem" }}>SOLVER</strong>
              <span style={{
                padding: "1px 6px", borderRadius: 4, fontSize: "0.63rem", fontWeight: 900,
                background: dlg.phase === "WEB_SEARCHING" ? "rgba(244,114,182,0.2)" : dlg.phase === "PATCHING" || dlg.phase === "RESTARTING" ? "rgba(56,189,248,0.2)" : dlg.phase === "WAIT_AI_QUOTA" ? "rgba(254,202,87,0.2)" : "rgba(0,214,143,0.16)",
                color: dlg.phase === "WEB_SEARCHING" ? "#f472b6" : dlg.phase === "PATCHING" || dlg.phase === "RESTARTING" ? "#38bdf8" : dlg.phase === "WAIT_AI_QUOTA" ? "#FECA57" : "#00D68F",
              }}>
                {dlg.busy ? "THINKING..." : dlg.phase}
              </span>
            </div>

            <div style={{ display: "flex", gap: 4 }}>
              <button
                onClick={toggleDialogueLoop}
                style={{
                  padding: "2px 7px", borderRadius: 4, fontSize: "0.65rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                  border: `1px solid ${dlg.enabled ? "#00D68F" : "#FF6B6B"}`,
                  background: dlg.enabled ? "rgba(0,214,143,0.14)" : "rgba(255,107,107,0.14)",
                  color: dlg.enabled ? "#00D68F" : "#FF6B6B",
                }}
              >
                {dlg.enabled ? "AUTO:ON" : "AUTO:OFF"}
              </button>
              <button
                onClick={runNextAutonomousTurn}
                disabled={turnBusy || dlg.busy}
                style={{
                  padding: "2px 8px", borderRadius: 4, border: "none",
                  background: (turnBusy || dlg.busy) ? "rgba(162,155,254,0.35)" : "#a29bfe",
                  color: "#060913", fontSize: "0.65rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
                }}
              >
                {turnBusy || dlg.busy ? "..." : "NEXT TURN"}
              </button>
              <button onClick={clearDialogue} style={{ padding: "2px 6px", borderRadius: 4, border: "1px solid rgba(255,255,255,0.14)", background: "transparent", color: "#94a3b8", fontSize: "0.65rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
                CLR
              </button>
            </div>
          </div>

          <div style={{ height: 290, overflowY: "auto", display: "flex", flexDirection: "column", gap: 7, padding: "4px 2px" }}>
            {dialogueMsgs.length ? dialogueMsgs.map((m) => {
              const isSentinel = m.sender === "SENTINEL";
              const accent = isSentinel ? "#48DBFB" : "#c4b5fd";
              return (
                <div
                  key={m.id}
                  style={{
                    alignSelf: isSentinel ? "flex-start" : "flex-end",
                    maxWidth: "93%",
                    background: isSentinel ? "rgba(72,219,251,0.10)" : "rgba(162,155,254,0.12)",
                    border: `1px solid ${isSentinel ? "rgba(72,219,251,0.32)" : "rgba(162,155,254,0.34)"}`,
                    borderRadius: 8,
                    padding: "7px 9px",
                    fontSize: "0.72rem",
                    color: "#f1f5f9",
                    lineHeight: 1.42,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 3 }}>
                    <strong style={{ color: accent, fontSize: "0.67rem" }}>
                      {m.sender} → {m.to}
                    </strong>
                    <span style={{ padding: "1px 5px", borderRadius: 4, fontSize: "0.6rem", fontWeight: 900, background: "rgba(255,255,255,0.07)", color: "#e2e8f0" }}>
                      {m.stage}
                    </span>
                  </div>

                  <div>{m.text}</div>

                  {/* Real Web Search Findings sent between SOLVER & SENTINEL */}
                  {Array.isArray(m.searchResults) && m.searchResults.length > 0 && (
                    <div style={{ marginTop: 5, padding: "5px 7px", borderRadius: 5, background: "rgba(244,114,182,0.09)", border: "1px solid rgba(244,114,182,0.3)" }}>
                      <div style={{ color: "#f472b6", fontSize: "0.63rem", fontWeight: 900, marginBottom: 2 }}>
                        AI WEB SEARCH{m.searchQuery ? `: "${m.searchQuery}"` : ""}
                      </div>
                      {m.searchResults.slice(0, 3).map((sr, idx) => (
                        <div key={idx} style={{ fontSize: "0.64rem", marginTop: 2 }}>
                          <a href={sr.url} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc", textDecoration: "underline" }}>
                            {sr.title || sr.url}
                          </a>
                          {sr.snippet && <span style={{ color: "#94a3b8" }}> — {sr.snippet.slice(0, 110)}</span>}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Retrieved Code RAG Files */}
                  {Array.isArray(m.codeRefs) && m.codeRefs.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: "0.63rem", color: "#7dd3fc" }}>
                      RAG: {m.codeRefs.join(" · ")}
                    </div>
                  )}

                  {/* Real Patch + Audit + Restart Result */}
                  {m.patch && (
                    <div style={{ marginTop: 5, padding: "5px 7px", borderRadius: 5, background: "rgba(0,0,0,0.45)", border: "1px solid rgba(56,189,248,0.4)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <div>
                        <span style={{ color: m.patch.status === "APPLIED_VERIFIED" ? "#00D68F" : "#38bdf8", fontSize: "0.65rem", fontWeight: 900 }}>
                          {m.patch.id} · {m.patch.targetFile} ({m.patch.status})
                        </span>
                        {m.patch.verifyResult && <div style={{ color: "#94a3b8", fontSize: "0.62rem" }}>{m.patch.verifyResult}</div>}
                      </div>
                      {(m.patch.status === "PROPOSED" || m.patch.status === "NEEDS_APPROVAL") && (
                        <button onClick={() => applyPatch(m.patch.id)} disabled={patchBusyId === m.patch.id} style={{ padding: "2px 7px", borderRadius: 4, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer" }}>
                          APPLY
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ fontSize: "0.61rem", color: "#94a3b8", marginTop: 3 }}>
                    {m.tsIst}{m.provider ? ` · ${m.provider}` : ""}
                  </div>
                </div>
              );
            }) : (
              <div style={{ color: "#94a3b8", fontSize: "0.72rem", textAlign: "center", padding: "38px 12px" }}>
                Autonomous SENTINEL ↔ SOLVER discussion runs live (~20s after boot) using real AI models, web search & BM25 code RAG. No human input required.
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 5, fontSize: "0.65rem", color: "#94a3b8" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {dlg.lastStatusNote || "Autonomous monitoring active"}
            </span>
            <span style={{ color: "#7dd3fc", flexShrink: 0, marginLeft: 8 }}>
              {dlg.enabled ? (dlg.busy ? "Running turn..." : `Next in ${dlg.nextStepInSec ?? 0}s`) : "Paused"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
