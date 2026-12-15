import type { CaseInputVariantDetail } from "./api/client";

// Keep the caller's query parameters; section destinations are fixed by the UI.
export function workspaceSectionSearch(
  search: string,
  section: string,
): string {
  const params = new URLSearchParams(search);
  params.set("section", section);
  return `?${params.toString()}`;
}

export const caseInputVariantsQueryKey = (scenarioId: number) =>
  ["case-input-variants", scenarioId] as const;

export function resolveSelectedInputVariantId(
  preferredVariantId: number | null,
  variants: CaseInputVariantDetail[],
  defaultVariantId: number | null,
): number | null {
  if (variants.length === 0) return preferredVariantId;
  const availableVariantIds = new Set(
    variants.map((entry) => entry.variant.id),
  );
  if (
    preferredVariantId !== null &&
    availableVariantIds.has(preferredVariantId)
  ) {
    return preferredVariantId;
  }
  if (defaultVariantId !== null && availableVariantIds.has(defaultVariantId)) {
    return defaultVariantId;
  }
  return variants[0].variant.id;
}
