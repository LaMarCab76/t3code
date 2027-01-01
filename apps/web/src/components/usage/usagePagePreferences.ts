import { UsageDay, UsageProviderKind } from "@t3tools/contracts/usage";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, writeLocalStorageValue } from "../../hooks/useLocalStorage";

const STORAGE_KEY = "t3code:usage-page-preferences:v1";
const UsageLimitsViewSchema = Schema.Literals(["bars", "chart"]);
export type UsageLimitsView = typeof UsageLimitsViewSchema.Type;
const UsageChartModeSchema = Schema.Literals(["line", "bars", "cumulative"]);
export type UsageChartMode = typeof UsageChartModeSchema.Type;
const UsagePagePreferencesSchema = Schema.Struct({
  metric: Schema.Literals(["cost", "tokens", "limits"]),
  windowDays: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 36525 })),
  section: Schema.optional(Schema.Literals(["calculation", "limits"])),
  period: Schema.optional(Schema.Literals(["year", "all", "custom"])),
  dateRange: Schema.optional(Schema.Struct({ sinceDay: UsageDay, untilDay: UsageDay })),
  hiddenProviders: Schema.optional(Schema.Array(UsageProviderKind)),
  limitsView: Schema.optional(UsageLimitsViewSchema),
  chartMode: Schema.optional(UsageChartModeSchema),
});
export type UsagePagePreferences = typeof UsagePagePreferencesSchema.Type;

const DEFAULT_PREFERENCES: UsagePagePreferences = { metric: "cost", windowDays: 30 };

export function readUsagePagePreferences(): UsagePagePreferences {
  try {
    return getLocalStorageItem(STORAGE_KEY, UsagePagePreferencesSchema) ?? DEFAULT_PREFERENCES;
  } catch (error) {
    console.error("Could not read Usage page preferences.", error);
    return DEFAULT_PREFERENCES;
  }
}

export function saveUsagePagePreferences(patch: Partial<UsagePagePreferences>): void {
  writeLocalStorageValue(
    STORAGE_KEY,
    (current) => ({ ...current, ...patch }),
    DEFAULT_PREFERENCES,
    UsagePagePreferencesSchema,
    { keepRejected: true },
  );
}
