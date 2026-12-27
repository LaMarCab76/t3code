import {
  usageExtremeLabel,
  usageIdleLabel,
  type UsageChartColumn,
  type UsageExtreme,
  type UsageExtremes,
} from "@t3tools/client-runtime/state/usage-chart";
import type { UsageProviderKind, UsageResolution } from "@t3tools/contracts/usage";
import { useMessages } from "gt-react";

import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import { CHART_VIEW_HEIGHT, CHART_VIEW_WIDTH } from "./usageChartView";
import { PROVIDER_PRESENTATION } from "./usageProviders";

/** Leaves room for the highest day's label above its bar. */
export const BARS_TOP = 26;
const MAX_BAR_WIDTH = 56;
const MIN_BAR_HEIGHT = 4;
const IDLE_MARK_HEIGHT = 3;

const EXTREMES = [
  { kind: "min", variant: "info", fill: "fill-info/15", stroke: "stroke-info", dot: "bg-info" },
  {
    kind: "max",
    variant: "warning",
    fill: "fill-warning/15",
    stroke: "stroke-warning",
    dot: "bg-warning",
  },
] as const;

function rectPath(x: number, y: number, width: number, height: number) {
  return `M${x.toFixed(2)},${y.toFixed(2)}h${width.toFixed(2)}v${height.toFixed(2)}h${(-width).toFixed(2)}z`;
}

function barHeight(total: number, toY: (value: number) => number) {
  return total <= 0 ? 0 : Math.max(MIN_BAR_HEIGHT, CHART_VIEW_HEIGHT - toY(total));
}

function barLayout(columns: readonly UsageChartColumn[], toY: (value: number) => number) {
  const slot = CHART_VIEW_WIDTH / columns.length;
  const width = Math.min(MAX_BAR_WIDTH, slot * 0.7);
  const left = (index: number) => (index + 0.5) * slot - width / 2;
  return {
    slot,
    // One string per column and provider, so any number of days still draws one path per provider.
    bars: columns.map((column, index) => {
      const height = barHeight(column.total, toY);
      let top = CHART_VIEW_HEIGHT;
      return column.bands.map((band) => {
        if (band.value <= 0) return "";
        const size = (band.value / column.total) * height;
        top -= size;
        return rectPath(left(index), top, width, size);
      });
    }),
    idle: (openIndex: number | null) =>
      columns
        .map((column, index) =>
          column.active || index === openIndex
            ? ""
            : rectPath(left(index), CHART_VIEW_HEIGHT - IDLE_MARK_HEIGHT, width, IDLE_MARK_HEIGHT),
        )
        .join(""),
  };
}

export function UsageBars({
  columns,
  providers,
  loadingProviders,
  extremes,
  openIndex,
  activeIndex,
  toY,
}: {
  readonly columns: readonly UsageChartColumn[];
  readonly providers: readonly UsageProviderKind[];
  readonly loadingProviders: ReadonlySet<UsageProviderKind>;
  readonly extremes: UsageExtremes;
  readonly openIndex: number | null;
  readonly activeIndex: number | null;
  readonly toY: (value: number) => number;
}) {
  const { slot, bars, idle } = barLayout(columns, toY);
  const series = (path: (band: number) => string) =>
    providers.map((provider, band) => (
      <path
        key={provider}
        d={path(band)}
        className={cn(
          "transition-opacity",
          loadingProviders.has(provider) && "opacity-40 delay-150",
        )}
        fill={PROVIDER_PRESENTATION[provider].color}
      />
    ));

  return (
    <>
      {EXTREMES.map(({ kind, fill }) => {
        const index = extremes[kind];
        return index === null ? null : (
          <rect
            key={kind}
            x={index * slot}
            y={BARS_TOP}
            width={slot}
            height={CHART_VIEW_HEIGHT - BARS_TOP}
            className={fill}
          />
        );
      })}
      <path d={idle(openIndex)} className="fill-muted-foreground/50" />
      <g opacity={activeIndex === null ? 1 : 0.35}>
        {series((band) => bars.map((column) => column[band]).join(""))}
      </g>
      {activeIndex === null ? null : series((band) => bars[activeIndex]?.[band] ?? "")}
      {EXTREMES.map(({ kind, stroke }) => {
        const index = extremes[kind];
        if (index === null) return null;
        const y = CHART_VIEW_HEIGHT - barHeight(columns[index]!.total, toY);
        return (
          <line
            key={kind}
            x1={0}
            x2={CHART_VIEW_WIDTH}
            y1={y}
            y2={y}
            strokeWidth={1.25}
            strokeDasharray="4 4"
            className={stroke}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </>
  );
}

/** Text over the plot: the SVG stretches to its box, which would distort it. */
export function UsageExtremeMarks({
  columns,
  extremes,
  toY,
}: {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly toY: (value: number) => number;
}) {
  const m = useMessages();
  return EXTREMES.map(({ kind, variant, dot }) => {
    const index = extremes[kind];
    if (index === null) return null;
    const x = ((index + 0.5) / columns.length) * 100;
    const y = 100 - (barHeight(columns[index]!.total, toY) / CHART_VIEW_HEIGHT) * 100;
    return (
      <div key={kind} aria-hidden className="pointer-events-none">
        <span
          className={cn("absolute size-2 -translate-1/2 rounded-full ring-2 ring-background", dot)}
          style={{ left: `${x}%`, top: `${y}%` }}
        />
        <span
          className="absolute flex rounded-sm bg-background"
          // Shifting by its own share of the width keeps the label inside the plot at both ends.
          style={{
            left: `${x}%`,
            top: kind === "max" ? `${y}%` : "100%",
            transform: `translate(-${x}%, ${kind === "max" ? "calc(-100% - 6px)" : "4px"})`,
          }}
        >
          <Badge size="sm" variant={variant}>
            {usageExtremeLabel(kind, m)}
          </Badge>
        </span>
      </div>
    );
  });
}

export function UsageExtremePills({
  columns,
  extremes,
  format,
  formatPeriod,
  onHighlight,
  resolution,
  loading,
}: {
  readonly columns: readonly UsageChartColumn[];
  readonly extremes: UsageExtremes;
  readonly format: (value: number) => string;
  readonly formatPeriod: (period: string) => string;
  readonly onHighlight: (kind: UsageExtreme | null) => void;
  readonly resolution: UsageResolution;
  readonly loading: boolean;
}) {
  const m = useMessages();
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground transition-opacity",
        loading && "opacity-40 delay-150",
      )}
    >
      {EXTREMES.map(({ kind, variant }) => {
        const index = extremes[kind];
        if (index === null) return null;
        const column = columns[index]!;
        return (
          <Badge
            key={kind}
            variant={variant}
            render={<button type="button" />}
            onMouseEnter={() => onHighlight(kind)}
            onMouseLeave={() => onHighlight(null)}
            onFocus={() => onHighlight(kind)}
            onBlur={() => onHighlight(null)}
            onClick={() => onHighlight(kind)}
          >
            <span>{usageExtremeLabel(kind, m)}</span>
            <span className="font-semibold tabular-nums">{format(column.total)}</span>
            <span>· {formatPeriod(column.period)}</span>
          </Badge>
        );
      })}
      {extremes.idle > 0 ? (
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-0.5 w-2 bg-muted-foreground/50" />
          {usageIdleLabel(extremes.idle, resolution, m)}
        </span>
      ) : null}
    </div>
  );
}
