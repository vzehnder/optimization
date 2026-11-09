import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cancelRun, type ScenarioRun } from "./api/client";

export function CancelRunButton({ run }: { run: ScenarioRun }) {
  const client = useQueryClient();
  const cancellation = useMutation({
    mutationFn: () => cancelRun(run.id),
    onSuccess: async (cancelled) => {
      const executionQueries = {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          ["run", "mesa-execution", "mesa-hydraulic-execution"].includes(
            String(query.queryKey[0]),
          ),
      };
      // A poll started before the POST must not restore the previous status.
      await client.cancelQueries(executionQueries);
      client.setQueryData(["run", run.id], cancelled);
      for (const key of ["mesa-execution", "mesa-hydraulic-execution"]) {
        client.setQueriesData<{ run: ScenarioRun | null }>(
          { queryKey: [key] },
          (previous) =>
            previous?.run?.id === cancelled.id
              ? { ...previous, run: { ...previous.run, ...cancelled } }
              : previous,
        );
      }
      void client.invalidateQueries({ queryKey: ["mesa-history"] });
      void client.invalidateQueries({ queryKey: ["scenario-runs"] });
    },
  });

  if (
    !["queued", "running"].includes(run.status) ||
    cancellation.data?.status === "cancelled"
  )
    return null;

  return (
    <>
      <button
        type="button"
        disabled={cancellation.isPending}
        onClick={() => cancellation.mutate()}
      >
        {cancellation.isPending ? "Cancelando…" : "Cancelar ejecución"}
      </button>
      {cancellation.isError && (
        <span role="alert">
          No se pudo cancelar la ejecución. {cancellation.error.message}
        </span>
      )}
    </>
  );
}
