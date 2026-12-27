import type { UsageProviderKind, UsageResolution } from "@t3tools/contracts/usage";
import { makeWindow } from "@t3tools/shared/usageFormat";
import type { DailyTotals, HourlyTotals } from "@t3tools/shared/usageMerge";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

export type UsageChartMetric = "cost" | "tokens";

export interface UsageChartColumn {
  /** The day, or the start of the hour. */
  readonly period: string;
  /** One value per requested provider, in that order, zero included. */
  readonly bands: readonly { readonly provider: UsageProviderKind; readonly value: number }[];
  readonly total: number;
  /** Has usage in either metric, so a period without a known price is not taken for an idle one. */
  readonly active: boolean;
}

export function buildUsageColumns(
  periods: readonly string[],
  totals: readonly (DailyTotals | HourlyTotals)[],
  providers: readonly UsageProviderKind[],
  metric: UsageChartMetric,
  cumulative = false,
): readonly UsageChartColumn[] {
  const byPeriod = new Map(
    totals.map((entry) => ["hourStart" in entry ? entry.hourStart : entry.day, entry]),
  );
  const running = new Map<UsageProviderKind, number>();
  return periods.map((period) => {
    const entries = byPeriod.get(period)?.byProvider;
    let active = false;
    const bands = providers.map((provider) => {
      const entry = entries?.get(provider);
      if (entry !== undefined && (entry.totalTokens > 0 || entry.costUsd > 0)) active = true;
      const own = entry === undefined ? 0 : metric === "cost" ? entry.costUsd : entry.totalTokens;
      const value = (running.get(provider) ?? 0) + own;
      if (cumulative) running.set(provider, value);
      return { provider, value };
    });
    return { period, bands, total: bands.reduce((sum, band) => sum + band.value, 0), active };
  });
}

/** Index of the day still in progress, or null. The hours of a rolling window are all complete. */
export function openUsagePeriod(
  periods: readonly string[],
  resolution: UsageResolution,
  now?: Date,
): number | null {
  const last = periods.length - 1;
  return resolution === "day" && last >= 0 && periods[last] === makeWindow(1, now).untilDay
    ? last
    : null;
}

export type UsageExtreme = "min" | "max";

export interface UsageExtremes {
  /** Column index of the least and most used complete periods. */
  readonly min: number | null;
  readonly max: number | null;
  /** Complete periods without any usage. */
  readonly idle: number;
}

export const NO_USAGE_EXTREMES: UsageExtremes = { min: null, max: null, idle: 0 };

export function usageExtremes(
  columns: readonly UsageChartColumn[],
  openIndex: number | null,
): UsageExtremes {
  let min: number | null = null;
  let max: number | null = null;
  let idle = 0;
  for (const [index, column] of columns.entries()) {
    if (index === openIndex) continue;
    if (!column.active) {
      idle += 1;
      continue;
    }
    if (column.total <= 0) continue;
    if (max === null || column.total > columns[max]!.total) max = index;
    if (min === null || column.total < columns[min]!.total) min = index;
  }
  return { min: min === max ? null : min, max, idle };
}

export function usageExtremeLabel(extreme: UsageExtreme, resolve: M = mSource) {
  return extreme === "min"
    ? resolve(msg({ context: "least used day or hour, next to its usage" })`Min`)
    : resolve(msg({ context: "most used day or hour, next to its usage" })`Max`);
}

export function usageIdleLabel(count: number, resolution: UsageResolution, resolve: M = mSource) {
  return resolution === "hour"
    ? resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} hour without usage`,
            other: part`${{ count }} hours without usage`,
          },
        )}`,
      )
    : resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} day without usage`,
            other: part`${{ count }} days without usage`,
          },
        )}`,
      );
}
