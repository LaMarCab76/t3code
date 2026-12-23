import type { UsageChartColumn, UsageExtremes } from "@t3tools/client-runtime/state/usage-chart";
import { View } from "react-native";
import Svg, { Line } from "react-native-svg";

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
  const max = columns.reduce((peak, column) => Math.max(peak, column.total), 0);

  return (
    <View style={{ height }}>
      <UsageChartBackdrop columns={columns} extremes={extremes} openIndex={openIndex} />
      <View style={{ height }} className="flex-row items-end gap-px">
        {/* Use column-reverse: provider values are bottom-first and Hermes lacks toReversed. */}
        {columns.map((column) => (
          <View
            key={column.period}
            style={{ height: max === 0 ? 0 : (column.total / max) * height }}
            className="flex-1 flex-col-reverse overflow-hidden rounded-t-sm"
          >
            {column.bands.map((band) => (
              <View
                key={band.provider}
                style={{
                  height: max === 0 ? 0 : (band.value / max) * height,
                  backgroundColor: colors[band.provider],
                }}
              />
            ))}
          </View>
        ))}
      </View>
      <Svg width="100%" height={height} style={{ position: "absolute" }} pointerEvents="none">
        {(["min", "max"] as const).map((extreme) => {
          const index = extremes[extreme];
          if (index === null) return null;
          // Half the stroke stays inside the chart at the very top.
          const y = Math.max(0.5, height * (1 - columns[index]!.total / max));
          return (
            <Line
              key={extreme}
              x1="0"
              x2="100%"
              y1={y}
              y2={y}
              stroke={extremeColors[extreme]}
              strokeWidth={1}
              strokeDasharray="4 4"
            />
          );
        })}
      </Svg>
    </View>
  );
}
