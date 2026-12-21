import { useEffect, useRef } from "react";

/**
 * Unified Isometric 2.5D Virtual Ops & Engineering Studio (EngineeringStudioCanvas.jsx)
 *
 * Driven strictly by real live Sentinel/Dialogue telemetry + Engineering SSE task events:
 *   - Raised isometric concrete/slate studio tiles, glass conference zone, acoustic walls & window
 *   - Repo + Vault Server Racks, CI Test & Audit Racks, Desk A (Sentinel/Lead),
 *     Desk B (Solver/Developer), Isolated Git Worktree Pod, Studio Planter & Warm Lamp Light
 *   - Articulated human-scale engineers walking aisles, sitting/typing, searching web/repo racks,
 *     and collaborating around the glass review table
 */

const ZONES = {
  REPO_RACKS: { gx: 1.5, gy: 1.3 },
  DESK_LEAD: { gx: 2.2, gy: 4.5 },
  CONF_TABLE: { gx: 4.8, gy: 3.7 },
  DESK_DEV: { gx: 7.4, gy: 2.2 },
  WORKTREE_POD: { gx: 7.8, gy: 5.2 },
  TEST_RACK: { gx: 4.8, gy: 1.2 },
};

function isoProject(gx, gy, gz, ox, oy, tw, th) {
  return {
    x: ox + (gx - gy) * tw,
    y: oy + (gx + gy) * th - gz,
  };
}

function drawIsoPrism(ctx, ox, oy, tw, th, gx, gy, gw, gd, h, topCol, leftCol, rightCol, strokeCol = null) {
  const p1 = isoProject(gx + gw, gy, 0, ox, oy, tw, th);
  const p2 = isoProject(gx + gw, gy + gd, 0, ox, oy, tw, th);
  const p3 = isoProject(gx, gy + gd, 0, ox, oy, tw, th);

  const t0 = isoProject(gx, gy, h, ox, oy, tw, th);
  const t1 = isoProject(gx + gw, gy, h, ox, oy, tw, th);
  const t2 = isoProject(gx + gw, gy + gd, h, ox, oy, tw, th);
  const t3 = isoProject(gx, gy + gd, h, ox, oy, tw, th);

  ctx.fillStyle = leftCol;
  ctx.beginPath();
  ctx.moveTo(p3.x, p3.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(t2.x, t2.y); ctx.lineTo(t3.x, t3.y);
  ctx.closePath(); ctx.fill();
  if (strokeCol) { ctx.strokeStyle = strokeCol; ctx.lineWidth = 0.9; ctx.stroke(); }

  ctx.fillStyle = rightCol;
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(t2.x, t2.y); ctx.lineTo(t1.x, t1.y);
  ctx.closePath(); ctx.fill();
  if (strokeCol) { ctx.strokeStyle = strokeCol; ctx.lineWidth = 0.9; ctx.stroke(); }

  ctx.fillStyle = topCol;
  ctx.beginPath();
  ctx.moveTo(t0.x, t0.y); ctx.lineTo(t1.x, t1.y); ctx.lineTo(t2.x, t2.y); ctx.lineTo(t3.x, t3.y);
  ctx.closePath(); ctx.fill();
  if (strokeCol) { ctx.strokeStyle = strokeCol; ctx.lineWidth = 0.9; ctx.stroke(); }
}

function drawEngineerAvatar(ctx, ox, oy, tw, th, actor, sec) {
  const { gx, gy, seated, coatCol, trimCol, accentCol, hairCol, label, busy, walking, holdingSpec, bubble, bubbleTs } = actor;
  const zBob = seated ? Math.sin(sec * (busy ? 10 : 2)) * 0.8 : walking ? Math.abs(Math.sin(sec * 12)) * 3.2 : Math.sin(sec * 2.5) * 1;
  const base = isoProject(gx, gy, seated ? 6 : 0, ox, oy, tw, th);
  const by = base.y - zBob;

  ctx.save();
  const shadowP = isoProject(gx, gy, 0, ox, oy, tw, th);
  ctx.fillStyle = "rgba(0,0,0,0.46)";
  ctx.beginPath();
  ctx.ellipse(shadowP.x, shadowP.y + 3, 13, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const stride = walking ? Math.sin(sec * 12) * 4 : 0;
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 3.8;
  ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(base.x - 3.5, by - 12); ctx.lineTo(base.x - 4 - stride * 0.6, by - 1 + (seated ? 3 : 0)); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(base.x + 3.5, by - 12); ctx.lineTo(base.x + 4 + stride * 0.6, by - 1 + (seated ? 3 : 0)); ctx.stroke();

  const grad = ctx.createLinearGradient(base.x - 9, by - 31, base.x + 9, by - 12);
  grad.addColorStop(0, coatCol);
  grad.addColorStop(1, trimCol);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(base.x - 8, by - 31, 16, 20, 5);
  ctx.fill();

  ctx.fillStyle = accentCol;
  ctx.beginPath();
  ctx.moveTo(base.x - 2.5, by - 31); ctx.lineTo(base.x + 2.5, by - 31); ctx.lineTo(base.x, by - 22);
  ctx.closePath(); ctx.fill();

  const armWave = seated && busy ? Math.sin(sec * 18) * 2.2 : walking ? -stride * 0.5 : 0;
  ctx.strokeStyle = coatCol;
  ctx.lineWidth = 3.2;
  ctx.beginPath(); ctx.moveTo(base.x - 7, by - 28); ctx.lineTo(base.x - 11, by - 18 + armWave); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(base.x + 7, by - 28); ctx.lineTo(base.x + 11, by - 18 - armWave); ctx.stroke();

  if (holdingSpec) {
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(base.x + 7, by - 21 - armWave, 7, 5);
    ctx.fillStyle = "rgba(56,189,248,0.28)";
    ctx.beginPath(); ctx.arc(base.x + 10, by - 19 - armWave, 7, 0, Math.PI * 2); ctx.fill();
  }

  ctx.fillStyle = "#e8be9e";
  ctx.beginPath();
  ctx.arc(base.x, by - 37, 6.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = hairCol;
  ctx.beginPath();
  ctx.arc(base.x, by - 39, 6.5, Math.PI * 0.92, Math.PI * 2.08);
  ctx.fill();

  ctx.fillStyle = "rgba(9,13,24,0.88)";
  ctx.strokeStyle = `${accentCol}88`;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(base.x - 34, shadowP.y + 6, 68, 13, 3.5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = accentCol;
  ctx.font = "800 7.8px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText(label, base.x, shadowP.y + 15);

  if (bubble && Date.now() - bubbleTs < 20_000) {
    const txt = bubble.slice(0, 38);
    const bw = Math.min(210, Math.max(82, txt.length * 5.2 + 16));
    ctx.fillStyle = "rgba(10, 16, 30, 0.94)";
    ctx.strokeStyle = `${accentCol}cc`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(base.x - bw / 2, by - 66, bw, 17, 5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#f8fafc";
    ctx.font = "700 8.5px ui-monospace, monospace";
    ctx.fillText(txt, base.x, by - 54.5);
  }
  ctx.restore();
}

export default function EngineeringStudioCanvas({
  task = null,
  events = [],
  repoStats = null,
  dialogue = null,
  sentinel = null,
  paused = false,
}) {
  const canvasRef = useRef(null);
  const stateRef = useRef({
    task: null,
    events: [],
    repoStats: null,
    dialogue: null,
    sentinel: null,
    paused: false,
    actors: {
      LEAD: {
        gx: ZONES.DESK_LEAD.gx + 0.5, gy: ZONES.DESK_LEAD.gy + 0.75,
        tx: ZONES.DESK_LEAD.gx + 0.5, ty: ZONES.DESK_LEAD.gy + 0.75,
        seated: true, coatCol: "#1e3a5f", trimCol: "#0f2340", accentCol: "#38bdf8", hairCol: "#1e1b2e",
        label: "SENTINEL·LEAD", busy: false, walking: false, holdingSpec: false, bubble: "", bubbleTs: 0,
      },
      DEV: {
        gx: ZONES.DESK_DEV.gx + 0.45, gy: ZONES.DESK_DEV.gy + 0.75,
        tx: ZONES.DESK_DEV.gx + 0.45, ty: ZONES.DESK_DEV.gy + 0.75,
        seated: true, coatCol: "#064e3b", trimCol: "#022c22", accentCol: "#34d399", hairCol: "#2d1f16",
        label: "SOLVER·DEV", busy: false, walking: false, holdingSpec: false, bubble: "", bubbleTs: 0,
      },
    },
    packets: [],
    seenSeq: 0,
    seenPacketIds: new Set(),
  });

  useEffect(() => {
    const st = stateRef.current;
    st.task = task;
    st.events = events;
    st.repoStats = repoStats;
    st.dialogue = dialogue;
    st.sentinel = sentinel;
    st.paused = paused;

    const latestEv = events?.[events.length - 1];
    const tStatus = task?.status || "IDLE";
    const dPhase = dialogue?.phase || "STANDBY";
    const { LEAD, DEV } = st.actors;
    const now = Date.now();

    const activeTaskRunning = ["ANALYZING", "PLAN_READY", "IMPLEMENTING", "TESTING", "REVIEWING", "AWAITING_APPROVAL"].includes(tStatus);

    LEAD.busy = activeTaskRunning ? (tStatus === "ANALYZING" || tStatus === "REVIEWING") : (dPhase === "INVESTIGATING" || dPhase === "REVIEWING");
    DEV.busy = activeTaskRunning ? (tStatus === "IMPLEMENTING" || tStatus === "TESTING") : (dPhase === "WEB_SEARCHING" || dPhase === "PATCHING" || dPhase === "RESTARTING");

    if (activeTaskRunning) {
      if (tStatus === "ANALYZING") {
        if (latestEv?.event === "GIT_INSPECT" || latestEv?.event === "REPO_SEARCH") {
          LEAD.tx = ZONES.REPO_RACKS.gx + 0.4; LEAD.ty = ZONES.REPO_RACKS.gy + 1.1; LEAD.seated = false; LEAD.holdingSpec = true;
        } else {
          LEAD.tx = ZONES.DESK_LEAD.gx + 0.5; LEAD.ty = ZONES.DESK_LEAD.gy + 0.75; LEAD.seated = true; LEAD.holdingSpec = false;
        }
        DEV.tx = ZONES.DESK_DEV.gx + 0.45; DEV.ty = ZONES.DESK_DEV.gy + 0.75; DEV.seated = true;
      } else if (tStatus === "PLAN_READY" || tStatus === "REVIEWING" || tStatus === "AWAITING_APPROVAL") {
        LEAD.tx = ZONES.CONF_TABLE.gx - 0.65; LEAD.ty = ZONES.CONF_TABLE.gy + 0.45; LEAD.seated = false; LEAD.holdingSpec = true;
        DEV.tx = ZONES.CONF_TABLE.gx + 0.75; DEV.ty = ZONES.CONF_TABLE.gy + 0.45; DEV.seated = false; DEV.holdingSpec = false;
      } else if (tStatus === "IMPLEMENTING") {
        LEAD.tx = ZONES.CONF_TABLE.gx - 0.4; LEAD.ty = ZONES.CONF_TABLE.gy + 0.5; LEAD.seated = false; LEAD.holdingSpec = true;
        DEV.tx = ZONES.DESK_DEV.gx + 0.45; DEV.ty = ZONES.DESK_DEV.gy + 0.75; DEV.seated = true; DEV.holdingSpec = false;
      } else if (tStatus === "TESTING") {
        DEV.tx = ZONES.TEST_RACK.gx + 0.4; DEV.ty = ZONES.TEST_RACK.gy + 1.05; DEV.seated = false; DEV.holdingSpec = true;
        LEAD.tx = ZONES.DESK_LEAD.gx + 0.5; LEAD.ty = ZONES.DESK_LEAD.gy + 0.75; LEAD.seated = true;
      }
    } else if (dPhase === "WEB_SEARCHING") {
      LEAD.tx = ZONES.DESK_LEAD.gx + 0.5; LEAD.ty = ZONES.DESK_LEAD.gy + 0.75; LEAD.seated = true;
      DEV.tx = ZONES.DESK_DEV.gx + 0.45; DEV.ty = ZONES.DESK_DEV.gy + 0.75; DEV.seated = true; DEV.holdingSpec = false;
    } else if (dPhase === "INVESTIGATING") {
      LEAD.tx = ZONES.REPO_RACKS.gx + 0.4; LEAD.ty = ZONES.REPO_RACKS.gy + 1.1; LEAD.seated = false; LEAD.holdingSpec = true;
      DEV.tx = ZONES.CONF_TABLE.gx + 0.65; DEV.ty = ZONES.CONF_TABLE.gy + 0.45; DEV.seated = false;
    } else if (dPhase === "REVIEWING" || dPhase === "PATCHING" || dPhase === "RESTARTING") {
      LEAD.tx = ZONES.CONF_TABLE.gx - 0.6; LEAD.ty = ZONES.CONF_TABLE.gy + 0.45; LEAD.seated = false; LEAD.holdingSpec = true;
      DEV.tx = ZONES.CONF_TABLE.gx + 0.7; DEV.ty = ZONES.CONF_TABLE.gy + 0.45; DEV.seated = false; DEV.holdingSpec = true;
    } else {
      LEAD.tx = ZONES.DESK_LEAD.gx + 0.5; LEAD.ty = ZONES.DESK_LEAD.gy + 0.75; LEAD.seated = true; LEAD.holdingSpec = false;
      DEV.tx = ZONES.DESK_DEV.gx + 0.45; DEV.ty = ZONES.DESK_DEV.gy + 0.75; DEV.seated = true; DEV.holdingSpec = false;
    }

    // Real speech callouts from latest dialogue or SSE events
    const dMsgs = dialogue?.messages || [];
    const lastSentDlg = [...dMsgs].reverse().find((m) => m.sender === "SENTINEL");
    const lastSolDlg = [...dMsgs].reverse().find((m) => m.sender === "SOLVER");
    if (latestEv && latestEv.seq > st.seenSeq) {
      st.seenSeq = latestEv.seq;
      if (latestEv.agentId === "DEVELOPER") {
        DEV.bubble = latestEv.message || latestEv.event; DEV.bubbleTs = now;
        st.packets.push({ fx: DEV.gx, fy: DEV.gy, tx: ZONES.TEST_RACK.gx + 0.4, ty: ZONES.TEST_RACK.gy + 0.4, p: 0, col: "#34d399" });
      } else {
        LEAD.bubble = latestEv.message || latestEv.event; LEAD.bubbleTs = now;
        st.packets.push({ fx: ZONES.REPO_RACKS.gx + 0.4, fy: ZONES.REPO_RACKS.gy + 0.4, tx: LEAD.gx, ty: LEAD.gy, p: 0, col: "#38bdf8" });
      }
    } else {
      if (lastSentDlg && now - lastSentDlg.tsMs < 90_000) {
        LEAD.bubble = `[${lastSentDlg.stage}] ${lastSentDlg.text}`; LEAD.bubbleTs = now;
      }
      if (lastSolDlg && now - lastSolDlg.tsMs < 90_000) {
        DEV.bubble = `[${lastSolDlg.stage}] ${lastSolDlg.text}`; DEV.bubbleTs = now;
      }
    }

    for (const pk of sentinel?.worldPackets || []) {
      if (st.seenPacketIds.has(pk.id)) continue;
      st.seenPacketIds.add(pk.id);
      if (st.seenPacketIds.size > 160) st.seenPacketIds.delete(st.seenPacketIds.values().next().value);
      const col = !pk.ok ? "#FF6B6B" : pk.category === "SEARCH" ? "#f472b6" : pk.category === "PATCH" || pk.category === "RESTART" ? "#38bdf8" : "#34d399";
      const src = pk.category === "SCAN" || pk.category === "API" ? ZONES.TEST_RACK : pk.category === "SEARCH" ? ZONES.DESK_DEV : ZONES.REPO_RACKS;
      const dst = pk.category === "DIALOGUE" ? ZONES.CONF_TABLE : ZONES.DESK_LEAD;
      st.packets.push({ fx: src.gx + 0.3, fy: src.gy + 0.3, tx: dst.gx + 0.3, ty: dst.gy + 0.3, p: 0, col });
      if (st.packets.length > 22) st.packets.shift();
    }
  }, [task, events, repoStats, dialogue, sentinel, paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let raf = 0;
    let lastT = performance.now();

    const render = (now) => {
      raf = requestAnimationFrame(render);
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(360, Math.round(rect.width));
      const H = Math.max(280, Math.round(rect.height));
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const sec = now / 1000;
      const st = stateRef.current;
      const tStatus = st.task?.status || st.dialogue?.phase || "STANDBY";
      const sentStats = st.sentinel?.counters || {};

      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, "#0b1120");
      bg.addColorStop(1, "#060913");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const gridN = 9;
      const gridM = 7;
      const tw = Math.min(44, W * 0.047);
      const th = tw * 0.48;
      const ox = W * 0.48 - (gridN - gridM) * tw * 0.25;
      const oy = H * 0.21;

      const c1 = isoProject(gridN, 0, 0, ox, oy, tw, th);
      const c2 = isoProject(gridN, gridM, 0, ox, oy, tw, th);
      const c3 = isoProject(0, gridM, 0, ox, oy, tw, th);

      ctx.fillStyle = "#111827";
      ctx.beginPath(); ctx.moveTo(c3.x, c3.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c2.x, c2.y + 14); ctx.lineTo(c3.x, c3.y + 14); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#0b1220";
      ctx.beginPath(); ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c2.x, c2.y + 14); ctx.lineTo(c1.x, c1.y + 14); ctx.closePath(); ctx.fill();

      for (let gx = 0; gx < gridN; gx++) {
        for (let gy = 0; gy < gridM; gy++) {
          const pA = isoProject(gx, gy, 0, ox, oy, tw, th);
          const pB = isoProject(gx + 1, gy, 0, ox, oy, tw, th);
          const pC = isoProject(gx + 1, gy + 1, 0, ox, oy, tw, th);
          const pD = isoProject(gx, gy + 1, 0, ox, oy, tw, th);
          const isConfCarpet = gx >= 3.5 && gx <= 6 && gy >= 2.5 && gy <= 5;
          const checker = (gx + gy) % 2 === 0;
          ctx.fillStyle = isConfCarpet ? (checker ? "#172033" : "#1a253b") : (checker ? "#131b2c" : "#101726");
          ctx.strokeStyle = "rgba(148,163,184,0.08)";
          ctx.lineWidth = 0.7;
          ctx.beginPath(); ctx.moveTo(pA.x, pA.y); ctx.lineTo(pB.x, pB.y); ctx.lineTo(pC.x, pC.y); ctx.lineTo(pD.x, pD.y); ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }

      const wallH = 68;
      const wl0 = isoProject(0, 0, 0, ox, oy, tw, th);
      const wl1 = isoProject(0, gridM, 0, ox, oy, tw, th);
      const wlTop0 = isoProject(0, 0, wallH, ox, oy, tw, th);
      const wlTop1 = isoProject(0, gridM, wallH, ox, oy, tw, th);
      ctx.fillStyle = "#141d30";
      ctx.beginPath(); ctx.moveTo(wl0.x, wl0.y); ctx.lineTo(wl1.x, wl1.y); ctx.lineTo(wlTop1.x, wlTop1.y); ctx.lineTo(wlTop0.x, wlTop0.y); ctx.closePath(); ctx.fill();

      const wr1 = isoProject(gridN, 0, 0, ox, oy, tw, th);
      const wrTop1 = isoProject(gridN, 0, wallH, ox, oy, tw, th);
      ctx.fillStyle = "#182338";
      ctx.beginPath(); ctx.moveTo(wl0.x, wl0.y); ctx.lineTo(wr1.x, wr1.y); ctx.lineTo(wrTop1.x, wrTop1.y); ctx.lineTo(wlTop0.x, wlTop0.y); ctx.closePath(); ctx.fill();

      const wA = isoProject(5.6, 0.02, 16, ox, oy, tw, th);
      const wB = isoProject(8.2, 0.02, 16, ox, oy, tw, th);
      const wC = isoProject(8.2, 0.02, 54, ox, oy, tw, th);
      const wD = isoProject(5.6, 0.02, 54, ox, oy, tw, th);
      const winGrad = ctx.createLinearGradient(wD.x, wD.y, wB.x, wB.y);
      winGrad.addColorStop(0, "rgba(56, 189, 248, 0.16)");
      winGrad.addColorStop(1, "rgba(16, 185, 129, 0.10)");
      ctx.fillStyle = winGrad;
      ctx.strokeStyle = "rgba(148,163,184,0.35)";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(wA.x, wA.y); ctx.lineTo(wB.x, wB.y); ctx.lineTo(wC.x, wC.y); ctx.lineTo(wD.x, wD.y); ctx.closePath(); ctx.fill(); ctx.stroke();

      if (!st.paused) {
        for (const actor of Object.values(st.actors)) {
          const dx = actor.tx - actor.gx;
          const dy = actor.ty - actor.gy;
          const d = Math.hypot(dx, dy);
          actor.walking = d > 0.06;
          if (d > 0.03) {
            const step = Math.min(d, 1.85 * dt);
            actor.gx += (dx / d) * step;
            actor.gy += (dy / d) * step;
          }
        }
      }

      const drawables = [];

      drawables.push({
        depth: 2.0,
        draw: () => {
          drawIsoPrism(ctx, ox, oy, tw, th, 1.1, 0.7, 1.0, 0.8, 44, "#273549", "#182334", "#101927", "rgba(56,189,248,0.28)");
          for (let b = 0; b < 5; b++) {
            const pLed = isoProject(2.12, 0.88 + (b % 2) * 0.25, 10 + b * 6.5, ox, oy, tw, th);
            ctx.fillStyle = Math.sin(sec * 5 + b) > 0 ? "#38bdf8" : "#10b981";
            ctx.fillRect(pLed.x - 1, pLed.y, 4, 2);
          }
          const lblP = isoProject(1.5, 1.1, 49, ox, oy, tw, th);
          ctx.fillStyle = "#7dd3fc"; ctx.font = "800 8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText(`REPO VAULT (${st.repoStats?.fileCount ?? "--"}F)`, lblP.x, lblP.y);
        },
      });

      drawables.push({
        depth: 5.8,
        draw: () => {
          const isTesting = tStatus === "TESTING" || st.sentinel?.jobs?.scanner?.status === "RUNNING";
          drawIsoPrism(ctx, ox, oy, tw, th, 4.3, 0.65, 1.05, 0.75, 42, "#243247", "#1a2538", "#121a29", isTesting ? "#facc15" : "rgba(52,211,153,0.3)");
          for (let row = 0; row < 4; row++) {
            const p = isoProject(5.36, 0.9, 10 + row * 7, ox, oy, tw, th);
            ctx.fillStyle = isTesting ? (Math.sin(sec * 12 + row) > 0 ? "#facc15" : "#34d399") : "#34d399";
            ctx.fillRect(p.x, p.y, 5, 2.2);
          }
          const lblP = isoProject(4.8, 1.0, 47, ox, oy, tw, th);
          ctx.fillStyle = isTesting ? "#fde047" : "#6ee7b7"; ctx.font = "800 8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText(`SCAN/CI (${sentStats.scanOk ?? 0}·${sentStats.apiOk ?? 0}/${sentStats.apiErr ?? 0})`, lblP.x, lblP.y);
        },
      });

      drawables.push({
        depth: 6.7,
        draw: () => {
          const glowP = isoProject(2.3, 4.4, 22, ox, oy, tw, th);
          const gGlow = ctx.createRadialGradient(glowP.x, glowP.y, 2, glowP.x, glowP.y, 44);
          gGlow.addColorStop(0, "rgba(56,189,248,0.24)"); gGlow.addColorStop(1, "transparent");
          ctx.fillStyle = gGlow; ctx.beginPath(); ctx.arc(glowP.x, glowP.y, 44, 0, Math.PI * 2); ctx.fill();

          drawIsoPrism(ctx, ox, oy, tw, th, 1.6, 3.9, 1.4, 0.85, 16, "#4b3629", "#37261c", "#261912", "rgba(255,255,255,0.08)");
          drawIsoPrism(ctx, ox, oy, tw, th, 1.85, 4.0, 0.95, 0.14, 30, "#0f172a", "#0284c7", "#0369a1", "#38bdf8");
          const lbl = isoProject(2.3, 4.3, 35, ox, oy, tw, th);
          ctx.fillStyle = "#bae6fd"; ctx.font = "800 8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText("SENTINEL · LEAD RIG", lbl.x, lbl.y);
        },
      });

      drawables.push({
        depth: 8.4,
        draw: () => {
          drawIsoPrism(ctx, ox, oy, tw, th, 4.1, 3.2, 1.5, 1.1, 14, "rgba(56,189,248,0.22)", "rgba(30,41,59,0.7)", "rgba(15,23,42,0.8)", "rgba(125,211,252,0.45)");
          const lbl = isoProject(4.85, 3.75, 22, ox, oy, tw, th);
          const needsApr = tStatus === "AWAITING_APPROVAL" || tStatus === "REVIEWING" || st.dialogue?.activeThread;
          if (needsApr) {
            const pulse = 18 + Math.sin(sec * 5) * 4;
            ctx.strokeStyle = tStatus === "AWAITING_APPROVAL" ? "rgba(250,204,21,0.6)" : "rgba(56,189,248,0.5)";
            ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.ellipse(lbl.x, lbl.y + 4, pulse, pulse * 0.48, 0, 0, Math.PI * 2); ctx.stroke();
          }
          ctx.fillStyle = needsApr ? "#fde047" : "#cbd5e1";
          ctx.font = "800 8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText(tStatus === "AWAITING_APPROVAL" ? "DIFF READY · APPROVAL" : "WAR-ROOM REVIEW TABLE", lbl.x, lbl.y);
        },
      });

      drawables.push({
        depth: 9.6,
        draw: () => {
          const glowP = isoProject(7.4, 2.2, 22, ox, oy, tw, th);
          const gGlow = ctx.createRadialGradient(glowP.x, glowP.y, 2, glowP.x, glowP.y, 48);
          gGlow.addColorStop(0, "rgba(16,185,129,0.25)"); gGlow.addColorStop(1, "transparent");
          ctx.fillStyle = gGlow; ctx.beginPath(); ctx.arc(glowP.x, glowP.y, 48, 0, Math.PI * 2); ctx.fill();

          drawIsoPrism(ctx, ox, oy, tw, th, 6.7, 1.8, 1.5, 0.85, 16, "#3b2f2f", "#2a2020", "#1c1515", "rgba(255,255,255,0.08)");
          drawIsoPrism(ctx, ox, oy, tw, th, 6.95, 1.9, 1.05, 0.14, 30, "#0f172a", "#059669", "#047857", "#34d399");
          const lbl = isoProject(7.4, 2.2, 35, ox, oy, tw, th);
          ctx.fillStyle = "#a7f3d0"; ctx.font = "800 8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText(st.dialogue?.phase === "WEB_SEARCHING" ? "SOLVER WEB SEARCH!" : "SOLVER · DEV RIG", lbl.x, lbl.y);
        },
      });

      drawables.push({
        depth: 12.8,
        draw: () => {
          const hasWt = Boolean(st.task?.worktreePath);
          drawIsoPrism(ctx, ox, oy, tw, th, 7.1, 4.7, 1.2, 1.0, 22, hasWt ? "#134e4a" : "#1e293b", "#0f172a", "#090f1c", hasWt ? "#2dd4bf" : "rgba(148,163,184,0.25)");
          const lbl = isoProject(7.7, 5.2, 27, ox, oy, tw, th);
          ctx.fillStyle = hasWt ? "#5eead4" : "#94a3b8";
          ctx.font = "800 7.8px ui-monospace, monospace"; ctx.textAlign = "center";
          ctx.fillText(hasWt ? `WT:${(st.task.branchName || "").replace("agent/", "")}` : "ISOLATED WORKTREE", lbl.x, lbl.y);

          drawIsoPrism(ctx, ox, oy, tw, th, 0.7, 5.6, 0.45, 0.45, 10, "#7c2d12", "#6c2710", "#4a1b0b");
          const pLeaf = isoProject(0.92, 5.82, 14, ox, oy, tw, th);
          ctx.fillStyle = "#15803d"; ctx.beginPath(); ctx.arc(pLeaf.x, pLeaf.y, 9, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#22c55e"; ctx.beginPath(); ctx.arc(pLeaf.x - 3, pLeaf.y - 3, 5.5, 0, Math.PI * 2); ctx.fill();
        },
      });

      for (const actor of Object.values(st.actors)) {
        drawables.push({
          depth: actor.gx + actor.gy + 0.35,
          draw: () => drawEngineerAvatar(ctx, ox, oy, tw, th, actor, sec),
        });
      }

      drawables.sort((a, b) => a.depth - b.depth);
      for (const d of drawables) d.draw();

      if (!st.paused) {
        st.packets = st.packets.filter((pk) => { pk.p += dt * 0.9; return pk.p < 1; });
      }
      for (const pk of st.packets) {
        const px = pk.fx + (pk.tx - pk.fx) * pk.p;
        const py = pk.fy + (pk.ty - pk.fy) * pk.p;
        const pt = isoProject(px, py, 24 + Math.sin(pk.p * Math.PI) * 14, ox, oy, tw, th);
        ctx.fillStyle = pk.col;
        ctx.shadowColor = pk.col;
        ctx.shadowBlur = 12;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 3.6, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
      }
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: 325, borderRadius: 10, border: "1px solid rgba(56,189,248,0.25)", display: "block" }}
    />
  );
}
