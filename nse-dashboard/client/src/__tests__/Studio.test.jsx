import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AgentStatusPanel from "../engineering/AgentStatusPanel.jsx";
import EngineeringStudioCanvas from "../engineering/EngineeringStudioCanvas.jsx";
import { clampWalkthroughCamera, findOfficePath, isPointBlocked } from "../engineering/officeNav.js";
import OfficeMinimap from "../engineering/OfficeMinimap.jsx";
import { ConversationsPanel, DeploymentsPanel, LearningPanel, LossInvestigationsPanel, OfficeActivityBar, StrategyLabPanel, StrategyRegistryPanel, WorkflowContinuationBanner, WorkforceControlsBar } from "../engineering/WorkforceCommandPanels.jsx";
import { OfficeChatFeed } from "../components/AiHubPanels.jsx";
import VirtualAgentWorld from "../views/VirtualAgentWorld.jsx";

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

    // Verify Color Grading & GFX Quality toggles cycle cleanly without human inputs
    const gradeBtn = screen.getByRole("button", { name: /GRADE: CINEMA/i });
    fireEvent.click(gradeBtn);
    expect(screen.getByRole("button", { name: /GRADE: NATURAL/i })).toBeInTheDocument();

    const gfxBtn = screen.getByRole("button", { name: /GFX: ULTRA/i });
    fireEvent.click(gfxBtn);
    expect(screen.getByRole("button", { name: /GFX: ECO/i })).toBeInTheDocument();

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

  it("navigates corridors via A* pathfinding, blocks wall collisions, and renders activity/learning/minimap UI", () => {
    // Path from Market Floor (-9.8, -6.5) to Executive HQ seat (-0.8, 6.4) routes through corridor & never hits blocked cells
    const wp = findOfficePath([-9.8, -6.5], [-0.8, 6.4]);
    expect(wp.length).toBeGreaterThanOrEqual(2);
    for (const [x, z] of wp) {
      expect(isPointBlocked(x, z)).toBe(false);
    }
    // Walkthrough camera MUST refuse entering the solid conference table core (0, 7.6)
    const clamped = clampWalkthroughCamera([0, 7.6], [0, 5.8]);
    expect(isPointBlocked(clamped[0], clamped[1])).toBe(false);

    const onMeet = vi.fn();
    const onCycle = vi.fn();
    const onRoom = vi.fn();
    render(
      <div>
        <OfficeActivityBar counts={{ total: 20, working: 2, idle: 18, inMeeting: 3, blocked: 0, learning: 1, waitingAiQuota: 0, paused: 0 }} busy={false} onDispatchMeeting={onMeet} />
        <LearningPanel learning={{ totalLessons: 1, verifiedCount: 0, proposedCount: 1, rejectedCount: 0, note: "Persistent memory", lessons: [{ lessonId: "LSN-1", version: 1, roleId: "MARKET_ANALYST", scope: "ROLE", status: "PROPOSED", lessonText: "Verify OI before entry", confidence: 0.65, evidenceRefs: ["JOB-1"] }] }} busy={false} onRunCycle={onCycle} />
        <OfficeMinimap agents={[{ id: "MARKET_ANALYST", name: "Pulse", room: "MARKET_FLOOR", offset: [0, 0.35], state: { status: "ANALYZING" } }]} focusRoomId="OVERVIEW" onSelectRoom={onRoom} />
      </div>
    );
    fireEvent.click(screen.getByRole("button", { name: "STAND-UP" }));
    expect(onMeet).toHaveBeenCalledWith("STANDUP");
    fireEvent.click(screen.getByRole("button", { name: "RUN LEARNING CYCLE" }));
    expect(onCycle).toHaveBeenCalled();
    expect(screen.getByText(/Verify OI before entry/i)).toBeInTheDocument();
    expect(screen.getByText(/FLOOR PLAN/i)).toBeInTheDocument();
  });

  it("VirtualAgentWorld renders 6 clean accessible AI Hub tabs and switches cleanly", () => {
    window.localStorage.clear();
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ ok: true, token: "t", success: true, data: [] }) }));
    try {
      render(<VirtualAgentWorld />);
      expect(screen.getByRole("tab", { name: /3D Office & Chat/i })).toHaveAttribute("aria-selected", "true");
      const sigTab = screen.getByRole("tab", { name: /Signals & Global/i });
      fireEvent.click(sigTab);
      expect(sigTab).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText(/End-to-End Best Trade Signal/i)).toBeInTheDocument();
      const stratTab = screen.getByRole("tab", { name: /54-Strategy Lab/i });
      fireEvent.click(stratTab);
      expect(stratTab).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText(/STRATEGY INTELLIGENCE:/i)).toBeInTheDocument();
      const teamTab = screen.getByRole("tab", { name: /Team & System/i });
      fireEvent.click(teamTab);
      expect(screen.getByText(/Workforce Job Queue/i)).toBeInTheDocument();
      // localStorage remembers last tab across browser refresh
      expect(JSON.parse(window.localStorage.getItem("nse_ai_hub_state_v1")).hubTab).toBe("TEAM");
    } finally {
      window.localStorage.clear();
      globalThis.fetch = origFetch;
    }
  });

  it("renders WorkflowContinuationBanner and StrategyLabPanel with zero inputs/forms", () => {
    const onContinue = vi.fn();
    const onBt = vi.fn();
    const { container } = render(
      <div>
        <WorkflowContinuationBanner
          continuation={{
            aiCredit: { creditExhausted: true },
            quotaStoppedCount: 1,
            hasPendingWork: true,
            resumableTasks: [{ taskId: "TASK-2001", completedCount: 2, totalCount: 5, nextStep: "RUN_TESTS" }],
            pausedJobs: [],
            queuedJobs: 1,
            summaryHinglish: "AI credit checkpoint saved",
          }}
          newBuildAvailable
          autoRefreshSec={4}
          onCancelAutoRefresh={() => {}}
          ragStats={{ totalChunks: 120, storageMode: "node:sqlite (WAL)" }}
          charter={{ version: "1.0.0", scope: "OPTION_TRADING_CODEBASE_AND_SIGNALS_ONLY" }}
          onContinueAll={onContinue}
          onRefreshPage={() => {}}
        />
        <StrategyLabPanel
          catalog={{
            total: 2,
            enabledCount: 1,
            backtestedCount: 1,
            verified: 0,
            unavailableData: 1,
            byCategory: { "Trend Following": 1, "Order Flow / Footprint": 1 },
            strategies: [
              { strategyId: "STRAT_01", name: "Trend Following", category: "Trend Following", timeframe: "5m/15m", requiredIndicators: ["20 EMA", "50 EMA"], dataAvailability: "AVAILABLE_WITH_FEED", implementationStatus: "IMPLEMENTED_UNVERIFIED", backtestStatus: "BACKTESTED", enabled: true, version: "1.0.0", performanceHistory: [{ metrics: { trades: 8, profitFactor: 1.4, netPnl: 2500 } }], changeHistory: [] },
              { strategyId: "STRAT_44", name: "Bookmap Heatmap", category: "Order Flow / Footprint", timeframe: "1m", requiredIndicators: ["DOM"], dataAvailability: "DATA_UNAVAILABLE", implementationStatus: "BLOCKED_BY_DATA", backtestStatus: "NOT_RUN", enabled: false, version: "1.0.0", performanceHistory: [], changeHistory: [] },
            ],
          }}
          intelligence={{ decision: "WAIT", regime: { regime: "SIDEWAYS" }, calibratedProbability: null, reason: "No conflict-free trigger" }}
          onRunBacktest={onBt}
        />
      </div>
    );
    expect(screen.getByText(/AI CREDIT \/ QUOTA CHECKPOINT SAVED/i)).toBeInTheDocument();
    expect(screen.getByText(/RAG DB: 120 chunks/i)).toBeInTheDocument();
    expect(screen.getByText(/CHARTER v1\.0\.0: TRADING ONLY/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Refresh Latest UI \(4s\)/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cancel$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Continue What's Left/i }));
    expect(onContinue).toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: /Walk-Fwd BT/i })[0]);
    expect(onBt).toHaveBeenCalledWith("STRAT_01");
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(container.querySelectorAll("form").length).toBe(0);
  });

  it("renders calm AUTO-MANAGED banner when autopilotEnabled without requiring Continue click", () => {
    const { container } = render(
      <WorkflowContinuationBanner
        autopilotEnabled
        continuation={{
          aiCredit: { creditExhausted: false },
          quotaStoppedCount: 0,
          hasPendingWork: true,
          resumableTasks: [{ taskId: "TASK-2002", completedCount: 5, totalCount: 8, nextStep: "TEST" }],
          pausedJobs: [],
          queuedJobs: 3,
          summaryHinglish: "Autopilot 1 code task(s), 0 job(s) ko automatically handle kar raha hai.",
        }}
        onContinueAll={vi.fn()}
      />
    );
    expect(screen.getByText(/AUTOPILOT AUTO-RESUMING/i)).toBeInTheDocument();
    expect(screen.getByText(/AUTO-MANAGED/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Continue What's Left/i })).not.toBeInTheDocument();
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(container.querySelectorAll("form").length).toBe(0);
  });

  it("exposes UPGRADE 3D and +HIRE buttons in 3D Studio and unread badge in OfficeChatFeed", () => {
    const onUpgrade = vi.fn();
    const onHire = vi.fn();
    const onScrollBot = vi.fn();
    const { container } = render(
      <div>
        <EngineeringStudioCanvas
          task={null}
          repoStats={{ fileCount: 100 }}
          marketSnap={{ data: [] }}
          learning={null}
          workforce={{
            storageMode: "node:sqlite (WAL)",
            officeStudio: { theme: "CORPORATE_DAYLIGHT", upgradeLevel: 3 },
            agents: [
              { id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Orchestrator", department: "Executive Office", room: "EXECUTIVE_HQ", offset: [0, 0.2], state: { status: "IDLE" } },
            ],
            messages: [],
          }}
          onUpgradeStudio={onUpgrade}
          onHireAgent={onHire}
          paused={false}
        />
        <OfficeChatFeed
          teamMessages={[
            { messageId: "M1", senderRoleId: "CHIEF_ORCHESTRATOR", recipientRoleId: "BROADCAST", messageType: "FINDING", content: "Latest standup message", ts: new Date().toISOString() },
          ]}
          opsMessages={[]}
          taskMessages={[]}
          agents={[{ id: "CHIEF_ORCHESTRATOR", name: "Astra", title: "Orchestrator" }]}
          showScrollDown
          unreadCount={2}
          onScrollBottom={onScrollBot}
        />
      </div>
    );
    fireEvent.click(screen.getByRole("button", { name: /UPGRADE 3D/i }));
    expect(onUpgrade).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /\+3D Artist/i }));
    expect(onHire).toHaveBeenCalledWith("STUDIO_3D_ARTIST");
    const autoCamBtn = screen.getByRole("button", { name: /^AUTO CAM$/i });
    fireEvent.click(autoCamBtn);
    expect(screen.getByRole("button", { name: /AUTO CAM: ON/i })).toBeInTheDocument();
    expect(screen.getByText(/Latest standup message/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Latest messages \(2\)/i }));
    expect(onScrollBot).toHaveBeenCalled();
    expect(container.querySelectorAll("input").length).toBe(0);
    expect(container.querySelectorAll("form").length).toBe(0);
  });

  it("safeHttpUrl blocks dangerous schemes, AppErrorBoundary catches render errors, and exterior walls clamp", async () => {
    const { safeHttpUrl } = await import("../engineering/authClient.js");
    const { AppErrorBoundary } = await import("../App.jsx");

    expect(safeHttpUrl("https://nseindia.com/option-chain")).toBe("https://nseindia.com/option-chain");
    expect(safeHttpUrl("http://127.0.0.1:5002/health")).toBe("http://127.0.0.1:5002/health");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpUrl("  vbscript:msgbox(1) ")).toBeNull();

    expect(isPointBlocked(-14.1, 0)).toBe(true);
    expect(isPointBlocked(0, -10.3)).toBe(true);
    const clamped = clampWalkthroughCamera([-14.1, 0], [-12.0, 0]);
    expect(isPointBlocked(clamped[0], clamped[1])).toBe(false);

    const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const CrashChild = () => { throw new Error("boom-test-chunk"); };
      render(
        <AppErrorBoundary label="Test Boundary">
          <CrashChild />
        </AppErrorBoundary>
      );
      expect(screen.getByText(/UI Render Recovery \(Test Boundary\)/i)).toBeInTheDocument();
      expect(screen.getByText(/boom-test-chunk/i)).toBeInTheDocument();
    } finally {
      spyErr.mockRestore();
    }
  });
});
