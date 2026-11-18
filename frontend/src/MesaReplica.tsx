import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";

import { getCsrfToken, getRun, getRunResults, requestJson } from "./api/client";
import type { components } from "./api/schema";
import { ResultTableView } from "./RunResults";

type Snapshot = components["schemas"]["ReplicaSnapshot"];
type Replica = components["schemas"]["ReplicaRun"];
const states: Record<string, string> = {
  queued: "En cola",
  running: "En ejecución",
  succeeded: "Completada",
  failed: "Fallida",
  cancelled: "Cancelada",
};

function ReplicaResult({ replica }: { replica: Replica }) {
  const run = useQuery({
    queryKey: ["mesa-replica-progress", replica.id],
    queryFn: ({ signal }) => getRun(replica.id, signal),
    refetchInterval: (query) =>
      ["queued", "running"].includes(query.state.data?.status ?? replica.status)
        ? 1500
        : false,
  });
  const status = run.data?.status ?? replica.status;
  const results = useQuery({
    queryKey: ["run-results", replica.id],
    queryFn: ({ signal }) => getRunResults(replica.id, signal),
    enabled: status === "succeeded",
    retry: false,
  });
  return (
    <section aria-label={`Resultado de réplica #${replica.id}`}>
      <h3>Réplica #{replica.id}</h3>
      <p role="status">{states[status] ?? status}</p>
      {run.data?.progress?.events.at(-1)?.message && (
        <p>{run.data.progress.events.at(-1)?.message}</p>
      )}
      {(run.isError || results.isError || run.data?.error_message) && (
        <p role="alert">
          {run.error?.message ||
            results.error?.message ||
            run.data?.error_message}
        </p>
      )}
      {results.isError && (
        <button onClick={() => void results.refetch()}>
          Reintentar consulta del resultado
        </button>
      )}
      {results.data && (
        <ResultTableView
          title="Despacho recalculado por componente"
          table={results.data.asset_dispatch_table}
        />
      )}
    </section>
  );
}

export function MesaReplica({
  scenarioId,
  caseId,
  original,
}: {
  scenarioId: number;
  caseId: number;
  original: number;
}) {
  const [, setSearch] = useSearchParams();
  const [selected, setSelected] = useState<number | null>(null);
  const key = useRef<string | null>(null);
  const url = `/api/scenarios/${scenarioId}/mesa/production/runs/${original}/replicas`;
  const detail = useQuery({
    queryKey: ["mesa-replica-snapshot", scenarioId, caseId, original],
    queryFn: ({ signal }) =>
      requestJson<Snapshot>(`${url}?case_id=${caseId}`, { signal }),
    retry: false,
  });
  const launch = useMutation({
    mutationFn: async () => {
      key.current ??= crypto.randomUUID();
      return requestJson<Replica>(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": await getCsrfToken(),
        },
        body: JSON.stringify({ case_id: caseId, idempotency_key: key.current }),
      });
    },
    onSuccess: async (replica) => {
      setSelected(replica.id);
      key.current = null;
      await detail.refetch();
    },
    onError: () => {
      void detail.refetch();
    },
  });
  const snapshot = detail.data;
  const replica =
    snapshot?.replicas.find((item) => item.id === selected) ??
    snapshot?.replicas[0];
  const env = snapshot?.provenance.execution_environment as
    | Record<string, string>
    | undefined;
  return (
    <section
      className="workspace-section mesa-replica"
      aria-label="Reproducción histórica"
    >
      <button
        onClick={() =>
          setSearch((previous) => {
            const next = new URLSearchParams(previous);
            next.delete("reproduce");
            next.set("history", "open");
            return next;
          })
        }
      >
        Volver al historial
      </button>
      <h2>Reproducción histórica · Corrida #{original}</h2>
      {detail.isPending && <p role="status">Cargando entradas históricas…</p>}
      {detail.isError && (
        <p role="alert">
          {detail.error.message}{" "}
          <button onClick={() => void detail.refetch()}>
            Reintentar consulta
          </button>
        </p>
      )}
      {snapshot && (
        <>
          <p>
            Snapshot #{snapshot.scenario_version_id} ·{" "}
            {String(
              snapshot.document?.schema_version ?? "Contrato desconocido",
            )}
          </p>
          {env && (
            <p>
              {env.engine} {env.engine_version} · Julia {env.julia_version} ·{" "}
              {env.solver} {env.solver_version}
            </p>
          )}
          {snapshot.document && (
            <details>
              <summary>Entradas congeladas</summary>
              <p>
                Huella del snapshot · <code>{snapshot.snapshot_hash}</code>
              </p>
              <pre>{JSON.stringify(snapshot.document, null, 2)}</pre>
            </details>
          )}
          <details>
            <summary>Procedencia y opciones de ejecución</summary>
            <pre>{JSON.stringify(snapshot.provenance, null, 2)}</pre>
          </details>
          <p>
            El resultado se guarda en una corrida independiente de la salida
            operativa.
          </p>
          {snapshot.reason && <p role="status">{snapshot.reason}</p>}
          <button
            disabled={
              snapshot.reproduction_status !== "ready" ||
              launch.isPending ||
              detail.isError
            }
            onClick={() => launch.mutate()}
          >
            Reproducir corrida
          </button>
          {launch.isError && <p role="alert">{launch.error.message}</p>}
          {snapshot.replicas.length > 1 && (
            <label>
              Réplica a consultar{" "}
              <select
                value={replica?.id ?? ""}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {snapshot.replicas.map((item) => (
                  <option key={item.id} value={item.id}>
                    Réplica #{item.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {replica && <ReplicaResult key={replica.id} replica={replica} />}
        </>
      )}
    </section>
  );
}
