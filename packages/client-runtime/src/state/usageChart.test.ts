// oxlint-disable effecttsgo/global-date -- This fixture pins the viewer's current day.
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { formatUsageDay } from "@t3tools/shared/usageFormat";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import { buildUsageColumns, openUsagePeriod, usageExtremes, usageIdleLabel } from "./usageChart.ts";

const PROVIDERS = ["codex", "claude"] as const;

function day(
  date: string,
  byProvider: Partial<Record<UsageProviderKind, { costUsd: number; totalTokens: number }>>,
): DailyTotals {
  const entries = Object.entries(byProvider) as [
    UsageProviderKind,
    { costUsd: number; totalTokens: number },
  ][];
  return {
    day: date,
    costUsd: entries.reduce((sum, [, entry]) => sum + entry.costUsd, 0),
    totalTokens: entries.reduce((sum, [, entry]) => sum + entry.totalTokens, 0),
    byProvider: new Map(entries),
  };
}

const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"];
const daily = [
  day("2026-11-01", {
    claude: { costUsd: 3, totalTokens: 100 },
    codex: { costUsd: 1, totalTokens: 300 },
  }),
  day("2026-11-03", { claude: { costUsd: 0, totalTokens: 50 } }),
  day("2026-11-04", { claude: { costUsd: 2, totalTokens: 900 } }),
  day("2026-11-05", { claude: { costUsd: 0.1, totalTokens: 10 } }),
];

describe("buildUsageColumns", () => {
  it("stacks providers in the given order and keeps a running total when cumulative", () => {
    const columns = buildUsageColumns(days, daily, PROVIDERS, "tokens");
    expect(columns.map((column) => column.total)).toEqual([400, 0, 50, 900, 10]);
    expect(columns[0]!.bands).toEqual([
      { provider: "codex", value: 300 },
      { provider: "claude", value: 100 },
    ]);

    const running = buildUsageColumns(days, daily, PROVIDERS, "cost", true);
    expect(running.map((column) => column.total)).toEqual([4, 4, 4, 6, 6.1]);
  });
});

describe("usageExtremes", () => {
  it("ranks complete days, leaving out idle, unpriced and unfinished ones", () => {
    const tokens = buildUsageColumns(days, daily, PROVIDERS, "tokens");
    expect(usageExtremes(tokens, null)).toEqual({ min: 4, max: 3, idle: 1 });
    expect(usageExtremes(tokens, 4)).toEqual({ min: 2, max: 3, idle: 1 });
    expect(usageExtremes(tokens, 3)).toEqual({ min: 4, max: 0, idle: 1 });

    // November 3 has tokens without a known price: not the cheapest day, and not idle either.
    const cost = buildUsageColumns(days, daily, PROVIDERS, "cost");
    expect(usageExtremes(cost, 4)).toEqual({ min: 3, max: 0, idle: 1 });
  });

  it("does not call an only or equal day the least used", () => {
    const only = buildUsageColumns(days.slice(0, 2), daily, PROVIDERS, "tokens");
    expect(usageExtremes(only, null)).toEqual({ min: null, max: 0, idle: 1 });
    const idle = buildUsageColumns(days.slice(1, 2), daily, PROVIDERS, "tokens");
    expect(usageExtremes(idle, 0)).toEqual({ min: null, max: null, idle: 0 });
  });
});

it("treats only today as unfinished, never a past day or a rolling hour", () => {
  const now = new Date("2026-11-05T12:00:00.000Z");
  const today = formatUsageDay(
    new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }),
    now,
  );
  expect(openUsagePeriod(["2026-11-03", today], "day", now)).toBe(1);
  expect(openUsagePeriod(["2026-11-02", "2026-11-03"], "day", now)).toBeNull();
  expect(openUsagePeriod([now.toISOString()], "hour", now)).toBeNull();
});

it("names the unit without usage", () => {
  expect(usageIdleLabel(1, "day")).toBe("1 day without usage");
  expect(usageIdleLabel(3, "hour")).toBe("3 hours without usage");
});
