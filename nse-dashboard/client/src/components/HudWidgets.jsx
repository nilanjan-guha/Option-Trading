import { Fragment, useState } from "react";

export function RadialGauge({ pct = 0, valueText, label, color = "#48DBFB", size = 68 }) {
  const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, flexShrink: 0 }}>
      <div
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          background: `conic-gradient(${color} ${clamped * 3.6}deg, rgba(255,255,255,0.1) 0deg)`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: `0 0 16px ${color}33`,
          transition: "background 0.5s ease",
        }}
      >
        <div
          style={{
            width: size - 12,
            height: size - 12,
            borderRadius: "50%",
            background: "#090d1a",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "monospace",
            fontSize: size >= 70 ? "1.02rem" : size >= 58 ? "0.9rem" : "0.82rem",
            fontWeight: 900,
            color,
          }}
        >
          {valueText ?? `${Math.round(clamped)}%`}
        </div>
      </div>
      {label && (
        <span style={{ fontFamily: "monospace", fontSize: "0.76rem", color: "#cbd5e1", fontWeight: 800, letterSpacing: "0.03em" }}>
          {label}
        </span>
      )}
    </div>
  );
}

export function FactorSpark({ label, score = 0, max = 22 }) {
  const val = Number(score || 0);
  const absPct = Math.min(100, Math.round((Math.abs(val) / max) * 100));
  const color = val > 0 ? "#00D68F" : val < 0 ? "#FF6B6B" : "#94a3b8";
  return (
    <div style={{ background: "rgba(6,9,19,0.75)", border: "1px solid rgba(255,255,255,0.09)", borderRadius: 7, padding: "5px 7px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", fontFamily: "monospace", marginBottom: 4 }}>
        <span style={{ color: "#cbd5e1", fontWeight: 800 }}>{label}</span>
        <span style={{ color, fontWeight: 900 }}>{val > 0 ? `+${val}` : val}</span>
      </div>
      <div style={{ height: 5, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
        <div
          style={{
            width: `${Math.max(8, absPct)}%`,
            height: "100%",
            background: color,
            borderRadius: 999,
            transition: "width 0.45s ease",
          }}
        />
      </div>
    </div>
  );
}

export function HudTile({ label, value, sub = null, pct = null, color = "#48DBFB", pulse = false, large = false }) {
  const barW = pct == null ? null : Math.max(4, Math.min(100, Number(pct)));
  return (
    <div
      className={`hud-box ${pulse ? "box-live" : ""}`}
      style={{
        padding: "10px 12px",
        fontFamily: "monospace",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        minHeight: 74,
        minWidth: 0,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
        <span style={{ fontSize: "0.78rem", color: "#94a3b8", fontWeight: 800, letterSpacing: "0.03em", lineHeight: 1.15 }}>
          {label}
        </span>
        <span
          className={pulse ? "led-pulse" : ""}
          style={{ width: 7, height: 7, borderRadius: "50%", background: color, boxShadow: `0 0 8px ${color}`, flexShrink: 0 }}
        />
      </div>
      <div
        style={{
          fontSize: large ? "1.3rem" : "1.12rem",
          fontWeight: 900,
          color,
          marginTop: 4,
          lineHeight: 1.18,
          overflowWrap: "anywhere",
        }}
      >
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: "0.8rem", color: "#cbd5e1", fontWeight: 600, marginTop: 3, lineHeight: 1.2, overflowWrap: "anywhere" }}>
          {sub}
        </div>
      )}
      {barW != null && (
        <div style={{ height: 5, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden", marginTop: 6 }}>
          <div
            className="flow-shimmer"
            style={{
              width: `${barW}%`,
              height: "100%",
              background: `linear-gradient(90deg, ${color}88, ${color})`,
              borderRadius: 999,
              transition: "width 0.5s ease",
            }}
          />
        </div>
      )}
    </div>
  );
}

export function EnergyPipeline({ nodes = [], rightBadge = null, leftBadge = null }) {
  return (
    <div className="hud-box box-live" style={{ padding: "8px 12px", marginBottom: 10, fontFamily: "monospace" }}>
      {(leftBadge || rightBadge) && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
          <div>{leftBadge}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{rightBadge}</div>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
        {nodes.map((n, idx) => (
          <Fragment key={n.k}>
            <div
              style={{
                flex: "1 1 170px",
                background: "rgba(6,9,19,0.82)",
                border: `1px solid ${n.c || "#48DBFB"}55`,
                borderRadius: 9,
                padding: "7px 11px",
                boxShadow: n.active ? `0 0 14px ${n.c || "#48DBFB"}28` : "none",
                minWidth: 0,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: "0.76rem", color: "#94a3b8", fontWeight: 800 }}>{n.k}</span>
                <span className="led-pulse" style={{ width: 6, height: 6, borderRadius: "50%", background: n.c || "#48DBFB" }} />
              </div>
              <div style={{ fontSize: "0.94rem", color: n.c || "#f8fafc", fontWeight: 900, marginTop: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {n.v}
              </div>
            </div>
            {idx < nodes.length - 1 && (
              <span className="flow-arrow" style={{ color: "#48DBFB", fontWeight: 900, fontSize: "1.05rem" }}>➔</span>
            )}
          </Fragment>
        ))}
      </div>
    </div>
  );
}

/**
 * Animated Auto-Scan Log Terminal & Switchable Matrix Deck.
 * Keeps the default view crisp and visual without verbose stacked walls of text.
 */
export function AutoScanTerminal({
  logs = [],
  tabs = [],
  defaultTab = "log",
  statusLabel = "AUTO-SCANNING",
  isScanning = false,
  headerRight = null,
}) {
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [logFilter, setLogFilter] = useState("ALL");

  const currentTab = tabs.find((t) => t.id === activeTab) ? activeTab : "log";
  const visibleLogs = (logs || []).filter((entry) => logFilter === "ALL" || entry.tag === logFilter);
  const activeTabObj = tabs.find((t) => t.id === currentTab);

  return (
    <div
      className="hud-box"
      style={{
        padding: 12,
        fontFamily: "monospace",
        background: "linear-gradient(160deg, rgba(8,12,24,0.96), rgba(5,8,18,0.98))",
        borderColor: isScanning ? "rgba(72,219,251,0.55)" : "rgba(56,189,248,0.28)",
      }}
    >
      <div className="scan-terminal-beam" style={{ marginBottom: 9 }} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 9 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ width: 22, height: 22, borderRadius: "50%", border: "2px dashed #48DBFB", display: "flex", alignItems: "center", justifyContent: "center" }} className="radar-spin">
            <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#00D68F" }} />
          </div>
          <span style={{ fontSize: "0.94rem", fontWeight: 900, color: "#48DBFB", letterSpacing: "0.04em" }}>
            {statusLabel}
          </span>
          <span className="term-cursor" />

          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginLeft: 4 }}>
            <button
              onClick={() => setActiveTab("log")}
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                border: currentTab === "log" ? "1px solid #48DBFB" : "1px solid rgba(255,255,255,0.14)",
                background: currentTab === "log" ? "rgba(72,219,251,0.22)" : "rgba(255,255,255,0.04)",
                color: currentTab === "log" ? "#48DBFB" : "#cbd5e1",
                fontWeight: 900,
                fontSize: "0.8rem",
                cursor: "pointer",
                fontFamily: "monospace",
              }}
            >
              LIVE LOG ({logs.length})
            </button>
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: currentTab === t.id ? `1px solid ${t.color || "#a29bfe"}` : "1px solid rgba(255,255,255,0.14)",
                  background: currentTab === t.id ? `${t.color || "#a29bfe"}22` : "rgba(255,255,255,0.04)",
                  color: currentTab === t.id ? t.color || "#a29bfe" : "#cbd5e1",
                  fontWeight: 900,
                  fontSize: "0.8rem",
                  cursor: "pointer",
                  fontFamily: "monospace",
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {currentTab === "log" && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {["ALL", "GAP", "GIFT", "NEWS", "INST", "FLOW"].map((tag) => (
                <button
                  key={tag}
                  onClick={() => setLogFilter(tag)}
                  style={{
                    padding: "2px 7px",
                    borderRadius: 5,
                    border: logFilter === tag ? "1px solid #00D68F" : "1px solid rgba(255,255,255,0.1)",
                    background: logFilter === tag ? "rgba(0,214,143,0.16)" : "transparent",
                    color: logFilter === tag ? "#00D68F" : "#94a3b8",
                    fontWeight: 800,
                    fontSize: "0.74rem",
                    cursor: "pointer",
                    fontFamily: "monospace",
                  }}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
          {headerRight}
        </div>
      </div>

      {currentTab === "log" ? (
        <div
          style={{
            maxHeight: 225,
            overflowY: "auto",
            background: "rgba(3,6,14,0.88)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: 8,
            padding: "8px 10px",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          {visibleLogs.length === 0 ? (
            <div style={{ fontSize: "0.84rem", color: "#94a3b8", padding: "10px 4px" }}>
              Waiting for next tick / scan telemetry...
            </div>
          ) : (
            visibleLogs.map((entry) => (
              <div
                key={entry.id}
                className="log-entry"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 6px",
                  borderRadius: 5,
                  borderLeft: `3px solid ${entry.color || "#48DBFB"}`,
                  background: "rgba(255,255,255,0.02)",
                  fontSize: "0.84rem",
                  lineHeight: 1.35,
                  flexWrap: "wrap",
                }}
              >
                <span style={{ color: "#64748b", fontWeight: 800, minWidth: 74 }}>{entry.ts}</span>
                <span
                  style={{
                    padding: "1px 7px",
                    borderRadius: 4,
                    fontWeight: 900,
                    fontSize: "0.75rem",
                    background: `${entry.color || "#48DBFB"}20`,
                    color: entry.color || "#48DBFB",
                    minWidth: 54,
                    textAlign: "center",
                  }}
                >
                  {entry.tag}
                </span>
                <span style={{ color: "#f8fafc", fontWeight: 700, flex: "1 1 260px" }}>{entry.msg}</span>
                {entry.metric && (
                  <span style={{ color: entry.color || "#48DBFB", fontWeight: 900 }}>{entry.metric}</span>
                )}
              </div>
            ))
          )}
        </div>
      ) : (
        <div>{activeTabObj?.content}</div>
      )}
    </div>
  );
}
