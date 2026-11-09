import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { cancelRun, type ScenarioRun } from "./api/client";
import { CancelRunButton } from "./CancelRunButton";
import { RunProgressPanel } from "./RunProgress";

vi.mock("./api/client", () => ({ cancelRun: vi.fn() }));

const run: ScenarioRun = {
  id: 57,
  scenario_version_id: 80,
  status: "running",
  created_at: "2026-11-07T01:23:05Z",
};

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("cancels the current run, prevents duplicate clicks and updates both execution views", async () => {
  let resolve!: (value: ScenarioRun) => void;
  vi.mocked(cancelRun).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const client = new QueryClient();
  client.setQueryData(["mesa-hydraulic-execution", 788, 742, 763], { run });
  client.setQueryData(["mesa-execution", 788, 742, 760], {
    run: { ...run, id: 56 },
  });
  client.setQueryData(["mesa-history", 788, 742, 763], {});
  render(
    <QueryClientProvider client={client}>
      <CancelRunButton run={run} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancelar ejecución" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Cancelando…" })).toBeDisabled(),
  );
  const cancelled = { ...run, status: "cancelled" };
  await act(async () => resolve(cancelled));
  await waitFor(() =>
    expect(screen.queryByRole("button")).not.toBeInTheDocument(),
  );
  expect(cancelRun).toHaveBeenCalledExactlyOnceWith(57);
  expect(client.getQueryData(["run", 57])).toEqual(cancelled);
  expect(
    client.getQueryData(["mesa-hydraulic-execution", 788, 742, 763]),
  ).toEqual({ run: cancelled });
  expect(client.getQueryData(["mesa-execution", 788, 742, 760])).toEqual({
    run: { ...run, id: 56 },
  });
  expect(
    client.getQueryState(["mesa-history", 788, 742, 763])?.isInvalidated,
  ).toBe(true);
});

it("allows cancelling queued runs and retrying a failed cancellation", async () => {
  vi.mocked(cancelRun).mockRejectedValue(new Error("Sin conexión"));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CancelRunButton run={{ ...run, status: "queued" }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancelar ejecución" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Sin conexión");
  expect(
    screen.getByRole("button", { name: "Cancelar ejecución" }),
  ).toBeEnabled();
});

it.each(["cancelled", "succeeded", "failed"])(
  "does not offer cancellation for %s",
  (status) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CancelRunButton run={{ ...run, status }} />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  },
);

it("shows cancelled even without logs and freezes the elapsed duration", () => {
  vi.useFakeTimers();
  render(
    <RunProgressPanel
      run={{
        ...run,
        status: "cancelled",
        started_at: "2026-11-07T01:23:05Z",
        finished_at: "2026-11-07T01:24:10Z",
      }}
      updatedAt={Date.now()}
    />,
  );
  expect(screen.getByText("Simulación cancelada")).toBeVisible();
  expect(screen.getByText("00:01:05")).toBeVisible();
  act(() => vi.advanceTimersByTime(10_000));
  expect(screen.getByText("00:01:05")).toBeVisible();
  expect(screen.queryByText(/Esperando/)).not.toBeInTheDocument();
});
