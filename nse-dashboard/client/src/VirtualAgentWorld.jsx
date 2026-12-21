import { useEffect, useRef, useState } from "react";

const API_BASE = import.meta.env?.DEV
  ? "http://localhost:5002"
  : typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5002";

const STATIONS = {
  API_GATE: { x: 0.11, y: 0.22, label: "API GATE", icon: "RACK", color: "#48DBFB", filter: "API" },
  SCANNER: { x: 0.37, y: 0.18, label: "5m SCAN", icon: "RADAR", color: "#00D68F", filter: "SCAN" },
  ORDERFLOW: { x: 0.63, y: 0.18, label: "L2 / OFI", icon: "BARS", color: "#7dd3fc", filter: "SCAN" },
  MACRO_GAP: { x: 0.89, y: 0.22, label: "GAP·NEWS", icon: "GLOBE", color: "#f472b6", filter: "NEWS" },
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
  ["LEARN_LAB", "JSON_VAULT"],
  ["LEARN_LAB", "PATCH_LAB"],
  ["JSON_VAULT", "AI_ROUTER"],
  ["JSON_VAULT", "PATCH_LAB"],
  ["PATCH_LAB", "AI_ROUTER"],
  ["PATCH_LAB", "FIX_BOARD"],
  ["AI_ROUTER", "FIX_BOARD"],
];

const QUICK_CHIPS = [
  "Abhi kya problem hai?",
  "Kya fix hua?",
  "API & scanner status?",
  "Latest error ka patch banao",
];

function drawStationIcon(ctx, icon, cx, cy, col, sec, isStuck) {
  ctx.save();
  ctx.strokeStyle = col;
  ctx.fillStyle = col;
  ctx.lineWidth = 1.4;
  if (icon === "RADAR") {
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2); ctx.strokeStyle = `${col}55`; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy);
    const ang = sec * (isStuck ? 9 : 2.8);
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
  const [leftTab, setLeftTab] = useState("LOG"); // LOG | ISSUES | PATCHES | MEMORY | EVAL
  const [filter, setFilter] = useState("ALL");
  const [paused, setPaused] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [chatHistory, setChatHistory] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [patchBusyId, setPatchBusyId] = useState(null);
  const [memInput, setMemInput] = useState("");
  const [evalBusy, setEvalBusy] = useState(false);

  const worldRef = useRef({
    seenPacketIds: new Set(),
    orbs: [],
    sparks: [],
    bots: [
      { id: "SENTINEL", color: "#48DBFB", x: 0.42, y: 0.54, tx: 0.37, ty: 0.18, bubble: "INIT", bubbleTs: 0, speed: 0.24, alert: false, trail: [] },
      { id: "RAG-DOC", color: "#c4b5fd", x: 0.63, y: 0.82, tx: 0.42, ty: 0.54, bubble: "READY", bubbleTs: 0, speed: 0.21, alert: false, trail: [] },
      { id: "SCAN-BOT", color: "#00D68F", x: 0.37, y: 0.18, tx: 0.11, ty: 0.22, bubble: "LIVE", bubbleTs: 0, speed: 0.26, alert: false, trail: [] },
      { id: "LEARN", color: "#FECA57", x: 0.13, y: 0.78, tx: 0.13, ty: 0.78, bubble: "VAULT", bubbleTs: 0, speed: 0.19, alert: false, trail: [] },
      { id: "NEWS", color: "#f472b6", x: 0.89, y: 0.22, tx: 0.42, ty: 0.54, bubble: "MACRO", bubbleTs: 0, speed: 0.20, alert: false, trail: [] },
    ],
    snap: null,
    paused: false,
  });

  useEffect(() => { worldRef.current.paused = paused; }, [paused]);
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chatHistory.length]);

  useEffect(() => {
    let alive = true;
    const loadChat = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sentinel/chat`);
        const j = await res.json();
        if (alive && Array.isArray(j?.history)) setChatHistory(j.history);
      } catch { /* ignore */ }
    };
    loadChat();

    const pull = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/sentinel/status?limit=120`);
        const json = await res.json();
        if (!alive || !json?.ok) return;
        setSnap(json);
        worldRef.current.snap = json;

        const w = worldRef.current;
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
          const orbCol = !pk.ok ? "#FF6B6B" : pk.status === "WARN" || pk.status === "COOL" ? "#FECA57" : pk.category === "PATCH" ? "#38bdf8" : "#00D68F";
          w.orbs.push({ fx: A.x, fy: A.y, tx: B.x, ty: B.y, p: 0, color: orbCol });
          if (w.orbs.length > 34) w.orbs.shift();

          const [bSent, bRag, bScan, bLearn, bNews] = w.bots;
          const now = Date.now();
          if (!pk.ok || pk.status === "STUCK") {
            bSent.tx = A.x; bSent.ty = A.y; bSent.alert = true; bSent.bubble = pk.label.slice(0, 22); bSent.bubbleTs = now;
            bRag.tx = STATIONS.AI_ROUTER.x; bRag.ty = STATIONS.AI_ROUTER.y; bRag.bubble = `FIX ${pk.status}`; bRag.bubbleTs = now;
          } else if (pk.category === "PATCH") {
            bRag.tx = STATIONS.PATCH_LAB.x; bRag.ty = STATIONS.PATCH_LAB.y; bRag.bubble = pk.label.slice(0, 22); bRag.bubbleTs = now;
            for (let k = 0; k < 10; k++) {
              w.sparks.push({ x: STATIONS.PATCH_LAB.x, y: STATIONS.PATCH_LAB.y, vx: (Math.random() - 0.5) * 0.2, vy: (Math.random() - 0.5) * 0.2, life: 1, color: "#38bdf8" });
            }
          } else if (pk.category === "SCAN") {
            bScan.tx = STATIONS.ORDERFLOW.x; bScan.ty = STATIONS.ORDERFLOW.y; bScan.bubble = pk.label.slice(0, 22); bScan.bubbleTs = now;
            bSent.tx = STATIONS.JSON_VAULT.x; bSent.ty = STATIONS.JSON_VAULT.y; bSent.alert = false;
          } else if (pk.category === "AI") {
            bRag.tx = STATIONS.FIX_BOARD.x; bRag.ty = STATIONS.FIX_BOARD.y; bRag.bubble = pk.label.slice(0, 22); bRag.bubbleTs = now;
          } else if (pk.category === "LEARN" || pk.category === "VAULT") {
            bLearn.tx = STATIONS.JSON_VAULT.x; bLearn.ty = STATIONS.JSON_VAULT.y; bLearn.bubble = pk.label.slice(0, 20); bLearn.bubbleTs = now;
          } else if (pk.category === "GAP" || pk.category === "NEWS") {
            bNews.tx = STATIONS.MACRO_GAP.x; bNews.ty = STATIONS.MACRO_GAP.y; bNews.bubble = pk.label.slice(0, 20); bNews.bubbleTs = now;
          } else if (pk.category === "API") {
            bScan.tx = STATIONS.API_GATE.x; bScan.ty = STATIONS.API_GATE.y;
            bSent.bubble = pk.label.slice(0, 20); bSent.bubbleTs = now; bSent.alert = false;
          }
        }
        const jobs = json.sentinel?.jobs || {};
        if (jobs.scanner?.status === "RUNNING") { w.bots[2].tx = STATIONS.SCANNER.x; w.bots[2].ty = STATIONS.SCANNER.y; }
        if (jobs.learner?.status === "RUNNING" || jobs.vault?.status === "RUNNING") { w.bots[3].tx = STATIONS.LEARN_LAB.x; w.bots[3].ty = STATIONS.LEARN_LAB.y; }
        if (json.rag?.busy) { w.bots[1].tx = STATIONS.AI_ROUTER.x; w.bots[1].ty = STATIONS.AI_ROUTER.y; w.bots[1].bubble = "RAG SCAN"; w.bots[1].bubbleTs = Date.now(); }
      } catch { /* silent poll retry */ }
    };
    pull();
    const t = setInterval(pull, 2500);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // 60fps realistic cyber operations floor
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
      const stuckSet = new Set((sent?.stuckAlerts || []).map((a) => String(a.source || "").toUpperCase()));
      const sec = now / 1000;

      // Floor gradient + subtle perspective grid
      const bg = ctx.createRadialGradient(W * 0.45, H * 0.52, 20, W * 0.5, H * 0.5, W * 0.65);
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

      // Data fiber cables with animated light flow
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

      // Traveling real packet orbs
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

      // 9 Stations with animated hardware icons + live numbers
      for (const [key, st] of Object.entries(STATIONS)) {
        const cx = st.x * W, cy = st.y * H;
        const isStuck = (key === "SCANNER" && stuckSet.has("SCANNER")) || (key === "LEARN_LAB" && (stuckSet.has("LEARNER") || stuckSet.has("VAULT")));
        const isAlert = key === "FIX_BOARD" && (rag?.openCount || 0) > 0;
        const col = isStuck ? "#FF6B6B" : isAlert ? "#FECA57" : st.color;

        if (isStuck || key === "JSON_VAULT" || key === "SCANNER") {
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

        // Top gloss bar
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
        else if (key === "MACRO_GAP") metric = "LIVE";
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

      // 5 Articulated Animated Bots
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

        // Shadow
        ctx.fillStyle = "rgba(0,0,0,0.48)";
        ctx.beginPath(); ctx.ellipse(bx, by + 15, 10, 3.8, 0, 0, Math.PI * 2); ctx.fill();

        // Animated legs
        ctx.strokeStyle = bc; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(bx - 3, by + 7); ctx.lineTo(bx - 4 - swing * 0.5, by + 14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(bx + 3, by + 7); ctx.lineTo(bx + 4 + swing * 0.5, by + 14); ctx.stroke();

        // Torso + Head/Visor
        ctx.fillStyle = "#0f172a"; ctx.strokeStyle = bc; ctx.lineWidth = 1.9;
        ctx.shadowColor = bc; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.roundRect(bx - 7, by - 4, 14, 12, 4); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(bx, by - 9, 6.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.fillStyle = bc;
        ctx.fillRect(bx + (dx >= 0 ? -1 : -5), by - 11, 6, 3);

        // Nameplate
        ctx.fillStyle = "#f8fafc";
        ctx.font = "900 8px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.fillText(b.id, bx, by + 24);

        // Real event bubble
        if (b.bubble && Date.now() - b.bubbleTs < 14_000) {
          const bw = Math.min(132, Math.max(48, b.bubble.length * 5.2 + 10));
          ctx.fillStyle = "rgba(6, 11, 24, 0.94)";
          ctx.strokeStyle = `${bc}99`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.roundRect(bx - bw / 2, by - 36, bw, 15, 4); ctx.fill(); ctx.stroke();
          ctx.fillStyle = bc;
          ctx.font = "800 8px ui-monospace, monospace";
          ctx.fillText(b.bubble.slice(0, 22), bx, by - 25.5);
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

  const triggerAnalyze = async () => {
    setAnalyzing(true);
    try {
      const res = await fetch(`${API_BASE}/api/sentinel/analyze`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setAnalyzing(false);
    }
  };

  const sendChat = async (customText = null) => {
    const msg = String(customText ?? chatInput).trim();
    if (!msg || chatBusy) return;
    if (!customText) setChatInput("");
    setChatBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/sentinel/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg }),
      });
      const j = await res.json();
      if (Array.isArray(j?.history)) setChatHistory(j.history);
      if (j?.snapshot) setSnap(j.snapshot);
      if (j?.proposedPatch) setLeftTab("PATCHES");
    } finally {
      setChatBusy(false);
    }
  };

  const clearChat = async () => {
    const res = await fetch(`${API_BASE}/api/sentinel/chat/clear`, { method: "POST" }).catch(() => null);
    if (res?.ok) setChatHistory([]);
  };

  const toggleAutoSafe = async () => {
    const next = !snap?.patches?.autoApplySafeEnabled;
    const res = await fetch(`${API_BASE}/api/sentinel/patch/auto-toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, patches: j.patches } : prev);
    }
  };

  const makePatch = async (issueId = null, instruction = "") => {
    setPatchBusyId(issueId || "NEW");
    try {
      const res = await fetch(`${API_BASE}/api/sentinel/patch/propose`, {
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
      const res = await fetch(`${API_BASE}/api/sentinel/patch/apply`, {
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

  const rollbackPatch = async (patchId) => {
    setPatchBusyId(patchId);
    try {
      const res = await fetch(`${API_BASE}/api/sentinel/patch/rollback`, {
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
    const res = await fetch(`${API_BASE}/api/agent/memory`, {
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
    const res = await fetch(`${API_BASE}/api/agent/memory/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) {
      const j = await res.json();
      setSnap((prev) => prev ? { ...prev, memory: j.items || [] } : prev);
    }
  };

  const runEvalNow = async () => {
    setEvalBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/agent/eval/run`, { method: "POST" });
      const j = await res.json();
      if (j?.snapshot) setSnap(j.snapshot);
    } finally {
      setEvalBusy(false);
    }
  };

  const sent = snap?.sentinel || {};
  const rag = snap?.rag || {};
  const patchSnap = snap?.patches || { patches: [], autoApplySafeEnabled: false, pendingCount: 0, appliedCount: 0 };
  const memList = Array.isArray(snap?.memory) ? snap.memory : [];
  const evalRep = snap?.evalReport || null;
  const toolList = Array.isArray(snap?.tools) ? snap.tools : [];
  const stuckN = (sent.stuckAlerts || []).length;
  const events = (sent.recentEvents || []).filter((ev) => {
    if (filter === "ALL") return true;
    if (filter === "ERR") return !ev.ok || ev.status === "WARN" || ev.status === "STUCK" || ev.category === "ERROR";
    if (filter === "NEWS") return ev.category === "NEWS" || ev.category === "GAP";
    return ev.category === filter;
  });

  return (
    <div className="hud-box" style={{ padding: 12, fontFamily: "ui-monospace, monospace", display: "flex", flexDirection: "column", gap: 10 }}>
      {/* Top Status & Controls */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <span className="led-pulse" style={{ width: 9, height: 9, borderRadius: "50%", background: stuckN > 0 ? "#FF6B6B" : "#00D68F" }} />
          <strong style={{ color: "#48DBFB", fontSize: "0.94rem" }}>AI OPS WORLD</strong>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: stuckN > 0 ? "rgba(255,107,107,0.2)" : "rgba(0,214,143,0.14)", color: stuckN > 0 ? "#FF6B6B" : "#00D68F" }}>
            {stuckN > 0 ? `STUCK ${stuckN}` : `${sent.eventLoopLagMs ?? 0}ms · ${sent.memoryMb ?? 0}MB`}
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(162,155,254,0.16)", color: "#c4b5fd" }}>
            O:{rag.openCount ?? 0} · F:{rag.fixedCount ?? 0} · {rag.index?.chunks ?? 0}CHK
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(56,189,248,0.16)", color: "#38bdf8" }}>
            PATCH P:{patchSnap.pendingCount} A:{patchSnap.appliedCount}
          </span>
          <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: "0.7rem", fontWeight: 900, background: "rgba(254,202,87,0.14)", color: "#FECA57" }}>
            MEM {memList.length}{evalRep ? ` · EVAL ${evalRep.passed}/${evalRep.total}` : ""}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button
            onClick={toggleAutoSafe}
            title="Auto-apply LOW-risk patches on non-core files only (strategy/risk files always need approval)"
            style={{
              padding: "3px 9px", borderRadius: 6, fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
              border: `1px solid ${patchSnap.autoApplySafeEnabled ? "#00D68F" : "rgba(255,255,255,0.18)"}`,
              background: patchSnap.autoApplySafeEnabled ? "rgba(0,214,143,0.18)" : "rgba(6,9,19,0.85)",
              color: patchSnap.autoApplySafeEnabled ? "#00D68F" : "#94a3b8",
            }}
          >
            AUTO-SAFE:{patchSnap.autoApplySafeEnabled ? "ON" : "OFF"}
          </button>
          <button
            onClick={() => setPaused((p) => !p)}
            style={{ padding: "3px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.16)", background: "rgba(6,9,19,0.85)", color: "#cbd5e1", fontSize: "0.7rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}
          >
            {paused ? "PLAY" : "PAUSE"}
          </button>
          <button
            onClick={triggerAnalyze}
            disabled={analyzing || rag.busy}
            style={{ padding: "3px 10px", borderRadius: 6, border: "none", background: (analyzing || rag.busy) ? "rgba(162,155,254,0.35)" : "#a29bfe", color: "#060913", fontSize: "0.7rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit" }}
          >
            {analyzing || rag.busy ? "DIAG..." : "RAG CHECK"}
          </button>
        </div>
      </div>

      {/* Full-Width Realistic Open-World Animated Floor */}
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        title="Click any station to inspect its live logs, issues, or patches"
        style={{ width: "100%", height: 300, borderRadius: 10, border: "1px solid rgba(72,219,251,0.24)", cursor: "pointer", display: "block" }}
      />

      {/* Split Workspace: LEFT = Live Console / Issues / Patches | RIGHT = Hinglish RAG AI Chat */}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr)", gap: 10 }}>
        {/* LEFT PANE */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 5 }}>
              {[
                { k: "LOG", l: `LIVE LOG (${(sent.recentEvents || []).length})` },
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
                {["ALL", "ERR", "API", "SCAN", "AI", "LEARN", "PATCH"].map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    style={{
                      padding: "1px 6px", borderRadius: 4, fontSize: "0.66rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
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

          <div style={{ height: 270, overflowY: "auto", fontSize: "0.72rem", display: "flex", flexDirection: "column", gap: 4 }}>
            {leftTab === "LOG" && (events.length ? events.map((ev) => (
              <div key={ev.id} style={{ padding: "3px 5px", borderBottom: "1px solid rgba(255,255,255,0.04)", color: !ev.ok ? "#FCA5A5" : ev.status === "WARN" ? "#FECA57" : "#cbd5e1", lineHeight: 1.35 }}>
                <span style={{ color: "#64748b" }}>[{ev.tsIst}]</span>{" "}
                <strong style={{ color: !ev.ok ? "#FF6B6B" : ev.category === "AI" ? "#c4b5fd" : ev.category === "PATCH" ? "#38bdf8" : "#48DBFB" }}>{ev.source}</strong>{" "}
                <span style={{ color: !ev.ok ? "#FF6B6B" : "#00D68F", fontWeight: 900 }}>{ev.status}</span>
                {ev.ms != null ? ` ${ev.ms}ms` : ""} · {ev.message}
              </div>
            )) : (
              <div style={{ color: "#64748b", textAlign: "center", padding: "36px 0" }}>Waiting for live {filter} telemetry...</div>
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
                  <div style={{ color: "#00D68F", textAlign: "center", padding: "36px 0", fontWeight: 800 }}>0 OPEN · ALL HEALTHY</div>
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
                  <div style={{ color: "#64748b", textAlign: "center", padding: "36px 0" }}>
                    No patches yet — ask Agent-2 in chat: &quot;latest error ka patch banao&quot;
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
                    placeholder="Add rule to remember across all chats..."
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
                {!memList.length && (
                  <div style={{ color: "#64748b", textAlign: "center", padding: "26px 0" }}>
                    Type &quot;Remember ...&quot; or &quot;Yaad rakhna ...&quot; in chat — it saves here automatically across all future sessions!
                  </div>
                )}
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
                  REGISTERED TOOLS ({toolList.length}): {toolList.map((t) => `${t.name}[${t.kind}${t.requiresApproval ? ":APR" : ""}]`).join(" · ")}
                </div>
              </>
            )}
          </div>
        </div>

        {/* RIGHT PANE: Direct Hinglish / Hindi / English RAG AI Chat */}
        <div style={{ background: "rgba(4,8,18,0.92)", border: "1px solid rgba(162,155,254,0.28)", borderRadius: 9, padding: 9, display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ color: "#c4b5fd", fontSize: "0.78rem" }}>AGENT-2 RAG CHAT (HINGLISH)</strong>
            <button onClick={clearChat} style={{ padding: "1px 6px", borderRadius: 4, border: "1px solid rgba(255,255,255,0.14)", background: "transparent", color: "#94a3b8", fontSize: "0.66rem", fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>
              CLR
            </button>
          </div>

          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {QUICK_CHIPS.map((q) => (
              <button
                key={q}
                onClick={() => sendChat(q)}
                disabled={chatBusy}
                style={{ padding: "2px 7px", borderRadius: 999, border: "1px solid rgba(162,155,254,0.3)", background: "rgba(162,155,254,0.1)", color: "#e9d5ff", fontSize: "0.65rem", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
              >
                {q}
              </button>
            ))}
          </div>

          <div style={{ height: 205, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, padding: "4px 2px" }}>
            {chatHistory.length ? chatHistory.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                  maxWidth: "92%",
                  background: m.role === "user" ? "rgba(72,219,251,0.16)" : "rgba(162,155,254,0.12)",
                  border: `1px solid ${m.role === "user" ? "rgba(72,219,251,0.35)" : "rgba(162,155,254,0.3)"}`,
                  borderRadius: 8,
                  padding: "6px 8px",
                  fontSize: "0.72rem",
                  color: "#f1f5f9",
                  lineHeight: 1.4,
                  whiteSpace: "pre-wrap",
                }}
              >
                <div>{m.text}</div>
                {Array.isArray(m.memoriesSaved) && m.memoriesSaved.length > 0 && (
                  <div style={{ marginTop: 3, fontSize: "0.64rem", color: "#FECA57" }}>
                    + Remembered: {m.memoriesSaved.join(" · ")}
                  </div>
                )}
                {Array.isArray(m.runSteps) && m.runSteps.length > 0 && (
                  <div style={{ marginTop: 3, fontSize: "0.62rem", color: "#7dd3fc" }}>
                    {m.runSteps.map((st) => `${st.name}✓`).join(" → ")}
                  </div>
                )}
                {m.patch && (
                  <div style={{ marginTop: 5, padding: "4px 6px", borderRadius: 5, background: "rgba(0,0,0,0.45)", border: "1px solid rgba(56,189,248,0.4)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#38bdf8", fontSize: "0.66rem", fontWeight: 900 }}>{m.patch.targetFile} ({m.patch.status})</span>
                    <button onClick={() => applyPatch(m.patch.id)} disabled={patchBusyId === m.patch.id} style={{ padding: "1px 6px", borderRadius: 4, border: "none", background: "#00D68F", color: "#060913", fontSize: "0.64rem", fontWeight: 900, cursor: "pointer" }}>
                      APPLY
                    </button>
                  </div>
                )}
                <div style={{ fontSize: "0.62rem", color: "#94a3b8", marginTop: 3 }}>
                  {m.ts}{m.provider ? ` · ${m.provider}` : ""}
                </div>
              </div>
            )) : (
              <div style={{ color: "#64748b", fontSize: "0.72rem", textAlign: "center", padding: "32px 10px" }}>
                Poocho Hinglish / Hindi / English me — live logs, bugs, aur RAG code padh kar jawab + safe patch milega.
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={(e) => { e.preventDefault(); sendChat(); }}
            style={{ display: "flex", gap: 6 }}
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="e.g. abhi kya problem hai? / fix patch banao"
              style={{
                flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 6,
                border: "1px solid rgba(162,155,254,0.35)", background: "rgba(6,9,19,0.95)",
                color: "#f8fafc", fontSize: "0.73rem", fontFamily: "inherit", outline: "none",
              }}
            />
            <button
              type="submit"
              disabled={chatBusy}
              style={{
                padding: "6px 12px", borderRadius: 6, border: "none",
                background: chatBusy ? "rgba(162,155,254,0.35)" : "#a29bfe",
                color: "#060913", fontSize: "0.72rem", fontWeight: 900, cursor: "pointer", fontFamily: "inherit",
              }}
            >
              {chatBusy ? "..." : "SEND"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
