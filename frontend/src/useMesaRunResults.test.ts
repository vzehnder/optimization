import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMesaRunResults } from "./useMesaRunResults";

type Run = { id: number; status: string } | null | undefined;

function setup(run: Run) {
  const onResults = vi.fn();
  const hook = renderHook(
    ({ run, onResults }) => useMesaRunResults(run, onResults),
    { initialProps: { run, onResults } },
  );
  return { ...hook, onResults };
}

it("selects the new run once its results are ready, then respects manual selection", () => {
  const { result, rerender, onResults } = setup({
    id: 58,
    status: "succeeded",
  });
  expect(onResults).not.toHaveBeenCalled();

  result.current(59);
  rerender({ run: { id: 59, status: "queued" }, onResults });
  rerender({ run: { id: 59, status: "running" }, onResults });
  expect(onResults).not.toHaveBeenCalled();
  rerender({ run: { id: 59, status: "succeeded" }, onResults });
  expect(onResults).toHaveBeenCalledExactlyOnceWith(59);

  const changedSelection = vi.fn();
  rerender({
    run: { id: 59, status: "succeeded" },
    onResults: changedSelection,
  });
  expect(changedSelection).not.toHaveBeenCalled();

  result.current(60);
  rerender({ run: { id: 60, status: "running" }, onResults: changedSelection });
  rerender({
    run: { id: 60, status: "succeeded" },
    onResults: changedSelection,
  });
  expect(changedSelection).toHaveBeenCalledExactlyOnceWith(60);
});

it("selects an accepted run that already finished before the response", () => {
  const { result, rerender, onResults } = setup(null);
  result.current(59);
  rerender({ run: { id: 59, status: "succeeded" }, onResults });
  expect(onResults).toHaveBeenCalledExactlyOnceWith(59);
});

it.each(["queued", "running"])(
  "follows a %s execution recovered after a reload",
  (status) => {
    const { rerender, onResults } = setup(undefined);
    rerender({ run: { id: 59, status }, onResults });
    rerender({ run: { id: 59, status: "succeeded" }, onResults });
    expect(onResults).toHaveBeenCalledExactlyOnceWith(59);
  },
);

it.each(["failed", "cancelled"])(
  "keeps the current results when the execution is %s",
  (status) => {
    const { rerender, onResults } = setup({ id: 59, status: "running" });
    rerender({ run: { id: 59, status }, onResults });
    expect(onResults).not.toHaveBeenCalled();
  },
);

it("keeps historical results when loading an already completed execution", () => {
  const { rerender, onResults } = setup(undefined);
  rerender({ run: { id: 60, status: "succeeded" }, onResults });
  expect(onResults).not.toHaveBeenCalled();
});
