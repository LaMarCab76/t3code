import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { BotIcon, ListChecksIcon, TerminalIcon } from "lucide-react";
import { part, plural, useGT } from "gt-react";
import type { SidebarThreadSummary } from "../../types";
import { CommandProgressMeter } from "../chat/CommandProgressMeter";
import { useCommandProgress } from "../chat/useCommandProgress";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";

export function SidebarThreadProgress({
  id,
  thread,
  live,
}: {
  id: string;
  thread: SidebarThreadSummary;
  live: boolean;
}) {
  const gt = useGT();
  const command = useCommandProgress(
    scopeThreadRef(thread.environmentId, thread.id),
    live && thread.hasRunningCommand === true,
  ).find((item) => item.commandLabel);
  const tasks = thread.taskProgress;
  if (!command && !tasks) return null;
  const taskLabel = tasks
    ? gt`${plural(
        { total: tasks.total },
        {
          one: part`${{ done: tasks.completed }}/${{ total: tasks.total }} task`,
          other: part`${{ done: tasks.completed }}/${{ total: tasks.total }} tasks`,
        },
      )}`
    : null;
  const subagentCount = tasks?.subagentCount;
  const subagentTotal = tasks?.subagentTotal ?? 0;
  const subagentCompleted = tasks?.subagentCompleted ?? 0;
  const ownTotal = tasks ? tasks.total - subagentTotal : 0;
  const ownCompleted = tasks ? tasks.completed - subagentCompleted : 0;
  const subagentTooltip =
    tasks && subagentCount
      ? ownTotal > 0
        ? gt`Main: ${{ mainDone: ownCompleted }}/${{ mainTotal: ownTotal }} · ${plural(
            { count: subagentCount },
            {
              one: part`${{ count: subagentCount }} subagent: ${{ subDone: subagentCompleted }}/${{ subTotal: subagentTotal }}`,
              other: part`${{ count: subagentCount }} subagents: ${{ subDone: subagentCompleted }}/${{ subTotal: subagentTotal }}`,
            },
          )}`
        : gt`${plural(
            { count: subagentCount },
            {
              one: part`From ${{ count: subagentCount }} subagent`,
              other: part`From ${{ count: subagentCount }} subagents`,
            },
          )}`
      : null;
  const taskClassName = cn(
    "inline-flex w-fit items-center gap-1.5 tabular-nums",
    tasks && tasks.completed === tasks.total && "text-success-foreground",
  );
  return (
    <span id={id} className="my-0.5 flex min-w-0 flex-col gap-0.5 text-xs text-secondary-label">
      {command ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <TerminalIcon aria-hidden className="size-3 shrink-0" />
          <code className="min-w-0 flex-1 truncate">{command.commandLabel}</code>
          <CommandProgressMeter progress={command} compact />
        </span>
      ) : null}
      {tasks && taskLabel ? (
        subagentTooltip ? (
          <SharedTooltipTrigger
            render={<span className={taskClassName} />}
            side="top"
            label={subagentTooltip}
          >
            <ListChecksIcon aria-hidden className="size-3 shrink-0" />
            <span>{taskLabel}</span>
            <span aria-hidden className="shrink-0 opacity-60">
              ·
            </span>
            <span
              aria-hidden
              className="inline-flex shrink-0 items-center gap-0.5 text-2xs opacity-85"
            >
              <BotIcon className="size-3 shrink-0" />
              <span>{subagentCount}</span>
            </span>
            <span className="sr-only">{subagentTooltip}</span>
          </SharedTooltipTrigger>
        ) : (
          <span className={taskClassName}>
            <ListChecksIcon aria-hidden className="size-3 shrink-0" />
            {taskLabel}
          </span>
        )
      ) : null}
    </span>
  );
}
