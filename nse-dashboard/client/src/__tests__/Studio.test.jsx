import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AgentStatusPanel from "../engineering/AgentStatusPanel.jsx";
import EngineeringStudioCanvas from "../engineering/EngineeringStudioCanvas.jsx";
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
});
