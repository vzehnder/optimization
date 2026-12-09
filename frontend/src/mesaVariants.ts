import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";

export type VariantParameters = {
  terminal_water_values_usd_per_hm3?: Record<string, number>;
  mip_rel_gap?: number;
  objective?: "market_value" | "energy";
  price_time_series_set_id?: number | null;
  price_signal_key?: "price_usd_per_mwh" | "export_price_usd_per_mwh";
  components?: Record<string, Record<string, string | number | boolean>>;
};
export type VariantRevision = {
  id: number;
  revision_number: number;
  previous_revision_id: number | null;
  created_by: string;
  created_at: string;
  changed_fields: string[];
  configuration: {
    copy_origin?: { variant_id: number; revision_id: number };
    base_scenario_version_id: number | null;
    parameters: VariantParameters;
    series_references: Array<{
      signal_key: string;
      mode: string;
      entity_id?: string | null;
      set_revision_id?: number;
      revision_number?: number;
      content_hash?: string;
    }>;
  };
};
export type VariantState = {
  hydraulic_source?: components["schemas"]["MesaHydraulicSource"] | null;
  variant: { id: number; display_name: string };
  revision: VariantRevision;
};

/** Retain variant overrides for reservoirs present in the new reference network. */
export function waterValuesForNetwork(
  current: Record<string, number> | undefined,
  defaults: Record<string, number>,
) {
  return Object.fromEntries(
    Object.entries(defaults).map(([id, value]) => [id, current?.[id] ?? value]),
  );
}
export type VariantDraft = {
  dirty: boolean;
  save: () => Promise<boolean>;
  discard: () => void;
};

export async function saveVariant(
  scenarioId: number,
  variantId: number,
  caseId: number,
  revisionId: number,
  parameters: VariantParameters,
) {
  return requestJson<{ revision: VariantRevision }>(
    `/api/scenarios/${scenarioId}/mesa/variants/${variantId}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": await getCsrfToken(),
      },
      body: JSON.stringify({
        case_id: caseId,
        expected_revision_id: revisionId,
        parameters,
      }),
    },
  );
}
