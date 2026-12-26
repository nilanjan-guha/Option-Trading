import VirtualAgentWorld from "./VirtualAgentWorld.jsx";

export default function LabHudView({
  learning,
  aiStatus,
  aiResearchBusy,
  triggerVaultScan,
  toggleVaultAuto,
  triggerAiResearch,
}) {
  return (
    <VirtualAgentWorld
      learning={learning}
      aiStatus={aiStatus}
      aiResearchBusy={aiResearchBusy}
      triggerVaultScan={triggerVaultScan}
      toggleVaultAuto={toggleVaultAuto}
      triggerAiResearch={triggerAiResearch}
    />
  );
}
