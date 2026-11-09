import { useEffect, useRef } from "react";
import type { ScenarioRun } from "./api/client";

export function useMesaRunResults(
  run: Pick<ScenarioRun, "id" | "status"> | null | undefined,
  onResults: (runId: number) => void,
) {
  const pendingRunId = useRef<number | null>(null);
  const runId = run?.id;
  const status = run?.status;

  useEffect(() => {
    if (runId === undefined) return;
    if (status === "queued" || status === "running") {
      // Also follow an active execution recovered after reloading the mesa.
      pendingRunId.current = runId;
    } else if (pendingRunId.current === runId) {
      pendingRunId.current = null;
      if (status === "succeeded") onResults(runId);
    }
  }, [runId, status, onResults]);

  // Register accepted runs even when the POST already returns their results.
  return (id: number) => {
    pendingRunId.current = id;
  };
}
