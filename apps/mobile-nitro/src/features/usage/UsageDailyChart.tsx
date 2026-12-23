import type { UsageChartColumn, UsageExtremes } from "@t3tools/client-runtime/state/usage-chart";
import { useMemo } from "react";

import { useTheme } from "../../ui/theme.ts";
import { UsageChartView } from "../../ui/UsageChartView.tsx";
import { useProviderColors, useUsageExtremeColors } from "./usageColors.ts";

export interface UsageDailyChartProps {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly openIndex: number | null;
  readonly height: number;
  readonly onSelectIndex?: (index: number | null) => void;
}

/**
 * Interactive stacked-bar usage chart backed by native Swift Charts on iOS and native Canvas
 * scrubbing on Android.
 */
export function UsageDailyChart(props: UsageDailyChartProps) {
  const { columns, extremes, openIndex } = props;
  const theme = useTheme();
  const colors = useProviderColors();
  const extremeColors = useUsageExtremeColors();

  const dataJson = useMemo(
    () =>
      JSON.stringify(
        columns.map((column, index) => ({
          day: column.period,
          total: column.total,
          segments: column.bands.flatMap((band) =>
            band.value > 0
              ? [{ provider: band.provider, value: band.value, color: colors[band.provider] }]
              : [],
          ),
          ...(index === extremes.max ? { mark: extremeColors.max } : {}),
          ...(index === extremes.min ? { mark: extremeColors.min } : {}),
          ...(column.active || index === openIndex ? {} : { idle: true }),
        })),
      ),
    [columns, extremes, openIndex, colors, extremeColors],
  );

  return (
    <UsageChartView
      dataJson={dataJson}
      ruleColor={theme.muted}
      onSelectIndex={(index) => props.onSelectIndex?.(index >= 0 ? index : null)}
      layout={{ height: props.height, width: "100%" }}
    />
  );
}
