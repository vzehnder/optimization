import { expect, it } from "vitest";
import { waterValuesForNetwork } from "./mesaVariants";

it("preserves variant water values including zero when changing the reference network", () => {
  expect(
    waterValuesForNetwork(
      { reservoir: 1200, zero: 0, removed: 900 },
      { reservoir: 5, zero: 500, added: 700 },
    ),
  ).toEqual({ reservoir: 1200, zero: 0, added: 700 });
});

it("initializes water values from the network when no variant overrides exist", () => {
  expect(waterValuesForNetwork(undefined, { reservoir: 500 })).toEqual({
    reservoir: 500,
  });
});
