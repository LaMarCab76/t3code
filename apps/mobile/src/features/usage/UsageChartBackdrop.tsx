import type { UsageChartColumn, UsageExtremes } from "@t3tools/client-runtime/state/usage-chart";
import Svg, { Path, Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

import { useUsageExtremeColors } from "./usageProviders";

const ThemedPath = withUniwind(Path, {
  fill: { fromClassName: "fillClassName", styleProperty: "color" },
});

/** Shades the least and most used periods and marks the ones without usage, behind the bars. */
export function UsageChartBackdrop({
  columns,
  extremes,
  openIndex,
}: {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly openIndex: number | null;
}) {
  const colors = useUsageExtremeColors();
  const idle = columns
    .map((column, index) =>
      column.active || index === openIndex ? "" : `M${index + 0.15} 98h0.7v2h-0.7z`,
    )
    .join("");
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox={`0 0 ${Math.max(1, columns.length)} 100`}
      preserveAspectRatio="none"
      style={{ position: "absolute" }}
      pointerEvents="none"
    >
      {(["min", "max"] as const).map((extreme) => {
        const index = extremes[extreme];
        return index === null ? null : (
          <Rect
            key={extreme}
            x={index}
            y={0}
            width={1}
            height={100}
            fill={colors[extreme]}
            fillOpacity={0.15}
          />
        );
      })}
      <ThemedPath d={idle} fillClassName="text-foreground-muted" fillOpacity={0.5} />
    </Svg>
  );
}
