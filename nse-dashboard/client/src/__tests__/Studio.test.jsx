import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AgentStatusPanel from "../engineering/AgentStatusPanel.jsx";
import EngineeringStudioCanvas from "../engineering/EngineeringStudioCanvas.jsx";
import { ConversationsPanel, DeploymentsPanel, LossInvestigationsPanel, StrategyRegistryPanel, WorkforceControlsBar } from "../engineering/WorkforceCommandPanels.jsx";
import VirtualAgentWorld from "../VirtualAgentWorld.jsx";

describe("Unified Engineering & Ops UI Components", () => {
  it("AgentStatusPanel exposes PAUSE during active execution and RESUME when paused", () => {
    const onPause = vi.fn();
    const { rerender } = render(
      <AgentStatusPanel
        snap={{ sentinel: { uptimeSec: 42, eventLoopLagMs: 1 }, rag: { openCount: 0, fixedCount: 2 }, patches: {} }}
        overview={{ git: { branch: "main", head: "abc123" }, repoIndex: { fileCount: 80, chunkCount: 500 } }}
        activeTask={{ taskId: "TASK-1099", status: "ANALYZING", branchName: "agent/task-1099" }}
        sseConnected
        onPauseTask={onPause}
      />
    );

    const pauseBtn = screen.getByRole("button", { name: "PAUSE" });
    fireEvent.click(pauseBtn);
    expect(onPause).toHaveBeenCalledWith("TASK-1099");
    expect(screen.getByText(/SSE LIVE/i)).toBeInTheDocument();

    const onResume = vi.fn();
    rerender(
      <AgentStatusPanel
        snap={{ sentinel: {}, rag: {}, patches: {} }}
        overview={{}}
        activeTask={{ taskId: "TASK-1099", status: "PAUSED" }}
        onResumeTask={onResume}
      />
    );
    const resumeBtn = screen.getByRole("button", { name: "RESUME" });
    fireEvent.click(resumeBtn);
    expect(onResume).toHaveBeenCalledWith("TASK-1099");
  });

  it("EngineeringStudioCanvas supports switching to 2D Classic View without human forms/inputs", () => {
    const { container } = render(
      <EngineeringStudioCanvas
        task={{ taskId: "TASK-1099", status: "PLAN_READY", worktreePath: "/tmp/wt", branchName: "agent/task-1099" }}
        events={[]}
        repoStats={{ fileCount: 189, chunkCount: 1400 }}
        dialogue={{ phase: "IDLE", messages: [] }}
        sentinel={{ recentEvents: [] }}
        marketSnap={{ data: [{ symbol: "NIFTY", last: 25500, pChange: 0.45 }] }}
        learning={{ state: { bestRoiPct: 6.5 }, vault: { manifest: { vaultProgressPct: 100 } } }}
        paused={false}
      />
    );

    // Trigger explicit toggle to 2D Classic fallback (handles headless jsdom cleanly without WebGL context)
    const toggleBtn = screen.getByRole("button", { name: /3D STUDIO · DRAG\/ZOOM|2D CLASSIC VIEW/i });
    fireEvent.click(toggleBtn);
    expect(screen.getByRole("button", { name: "2D CLASSIC VIEW" })).toBeInTheDocument();
    expect(screen.getByText(/14 ROOMS · 20 AI STAFF/i)).toBeInTheDocument();
    // Clicking Guardian (Chief Risk Officer) opens the real Inspector Drawer with VETO POWER badge
    const riskChip = screen.getAllByRole("button", { name: /Guardian/i })[0];
    fireEvent.click(riskChip);
    expect(screen.getByText(/Guardian —/i)).toBeInTheDocument();
    expect(screen.getByText(/VETO POWER/i)).toBeInTheDocument();
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(container.querySelectorAll("form").length).toBe(0);
  });

  it("VirtualAgentWorld never calls Element.scrollIntoView on the page window", () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ ok: true, token: "t", success: true, data: [] }) }));
    try {
      const { container } = render(<VirtualAgentWorld />);
      expect(spy).not.toHaveBeenCalled();
      expect(container.querySelectorAll("input").length).toBe(0);
      expect(container.querySelectorAll("form").length).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("renders Workforce controls bar, conversations, loss investigations, strategies & deployments panels", () => {
    const onGlobal = vi.fn();
    const onDept = vi.fn();
    const { container } = render(
      <div>
        <WorkforceControlsBar controls={{ globalPaused: false, emergencyStopped: false, pausedDepartments: ["Quant Research"], activeInFlightCount: 1 }} busy={false} onGlobalAction={onGlobal} onToggleDept={onDept} />
        <ConversationsPanel messages={[{ messageId: "M1", conversationId: "C1", senderRoleId: "MARKET_ANALYST", recipientRoleId: "OPTIONS_FLOW_ANALYST", messageType: "DISAGREEMENT", content: "OI diverges from spot", evidenceRefs: ["NIFTY"] }]} agents={[{ id: "MARKET_ANALYST", name: "Pulse" }, { id: "OPTIONS_FLOW_ANALYST", name: "Flow" }]} />
        <LossInvestigationsPanel investigations={[{ investigationId: "LOSS-1", symbol: "NIFTY", strategyId: "ORB", netPnl: -850, rootCauseCategory: "FALSE_BREAKOUT", status: "COMPLETED", trade: { exitReason: "CLOSED_SL" }, report: { decision: "MONITOR_ONLY_SINGLE_LOSS", similarLossCount: 0, summary: "Single loss" } }]} />
        <StrategyRegistryPanel registry={{ playbookVersion: 98, totalStrategies: 1, strategiesNeedingReview: 0, strategies: [{ strategyId: "TREND_SFP_RUNNER", label: "SFP Runner", version: "v98", owner: "Quanta", regimes: ["TRENDING"], promotionState: "BASELINE", repeatedLossCount: 0, shouldInvestigateImprovement: false }] }} />
        <DeploymentsPanel activeBuild={{ buildId: "build-abc-123", commitSha: "abc123", status: "LIVE" }} deployments={[{ deploymentId: "DEP-1", buildId: "build-abc-123", status: "LIVE", branchName: "agent/task-1", filesChanged: ["client/src/App.jsx"], stages: [{ stage: "LIVE", ok: true }] }]} />
      </div>
    );
    fireEvent.click(screen.getByRole("button", { name: "PAUSE ALL" }));
    expect(onGlobal).toHaveBeenCalledWith("pause-all");
    fireEvent.click(screen.getByRole("button", { name: "EMERGENCY STOP" }));
    expect(onGlobal).toHaveBeenCalledWith("emergency-stop");
    expect(screen.getByText(/Pulse → Flow/i)).toBeInTheDocument();
    expect(screen.getByText(/FALSE_BREAKOUT/i)).toBeInTheDocument();
    expect(screen.getByText(/TREND_SFP_RUNNER/i)).toBeInTheDocument();
    expect(screen.getByText(/ACTIVE BUILD: build-abc-123/i)).toBeInTheDocument();
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(container.querySelectorAll("form").length).toBe(0);
  });
});
