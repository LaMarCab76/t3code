import { Chart, Host, type ChartDataPoint } from "@expo/ui/swift-ui";
import { frame } from "@expo/ui/swift-ui/modifiers";
import type { UsageChartColumn, UsageExtremes } from "@t3tools/client-runtime/state/usage-chart";
import { View } from "react-native";

import { UsageChartBackdrop } from "./UsageChartBackdrop";
import { useProviderColors, useUsageExtremeColors } from "./usageProviders";

export interface UsageDailyChartProps {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly openIndex: number | null;
  readonly height: number;
}

export function UsageDailyChart({ columns, extremes, openIndex, height }: UsageDailyChartProps) {
  const colors = useProviderColors();
  const extremeColors = useUsageExtremeColors();

  const data: ChartDataPoint[] = columns.flatMap((column) =>
    column.bands.map((band) => ({
      x: column.period,
      y: band.value,
      color: colors[band.provider],
    })),
  );
  const referenceLines: ChartDataPoint[] = (["min", "max"] as const).flatMap((extreme) => {
    const index = extremes[extreme];
    return index === null
      ? []
      : [{ x: extreme, y: columns[index]!.total, color: extremeColors[extreme] }];
  });

  return (
    <View style={{ height }}>
      <UsageChartBackdrop columns={columns} extremes={extremes} openIndex={openIndex} />
      {/* SwiftUI would push the fixed-height chart down by any safe area the host overlaps (the header). */}
      <Host ignoreSafeArea="all" style={{ height, width: "100%" }}>
        <Chart
          type="bar"
          data={data}
          animate
          showGrid={false}
          barStyle={{ cornerRadius: 2 }}
          referenceLines={referenceLines}
          ruleStyle={{ lineWidth: 1, dashArray: [4, 4] }}
          modifiers={[frame({ height })]}
        />
      </Host>
    </View>
  );
}
