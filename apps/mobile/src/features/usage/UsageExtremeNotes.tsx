import {
  usageExtremeLabel,
  usageIdleLabel,
  type UsageChartColumn,
  type UsageExtremes,
} from "@t3tools/client-runtime/state/usage-chart";
import type { UsageResolution } from "@t3tools/contracts/usage";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useUsageExtremeColors } from "./usageProviders";

/** The figures behind the chart's marks: least and most used periods, and how many had no usage. */
export function UsageExtremeNotes({
  columns,
  extremes,
  resolution,
  format,
  formatPeriod,
}: {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly resolution: UsageResolution;
  readonly format: (value: number) => string;
  readonly formatPeriod: (period: string) => string;
}) {
  const m = useMessages();
  const colors = useUsageExtremeColors();
  if (extremes.max === null && extremes.idle === 0) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {(["min", "max"] as const).map((extreme) => {
        const index = extremes[extreme];
        if (index === null) return null;
        const column = columns[index]!;
        return (
          <View
            key={extreme}
            className="flex-row items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1"
          >
            <View className="size-2 rounded-full" style={{ backgroundColor: colors[extreme] }} />
            <Text className="text-xs tabular-nums text-foreground-muted">
              {usageExtremeLabel(extreme, m)}{" "}
              <Text className="text-xs font-t3-bold tabular-nums text-foreground">
                {format(column.total)}
              </Text>
              {` · ${formatPeriod(column.period)}`}
            </Text>
          </View>
        );
      })}
      {extremes.idle > 0 ? (
        <Text className="text-xs text-foreground-muted">
          {usageIdleLabel(extremes.idle, resolution, m)}
        </Text>
      ) : null}
    </View>
  );
}
