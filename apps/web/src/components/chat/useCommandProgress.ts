import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  formatCommandProgress,
  type OrchestrationV2CommandProgress,
} from "@t3tools/contracts/orchestrationV2";
import { useThreadStructureValue } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { selectRunningCommands } from "./threadSelections";

const NO_PROGRESS: ReadonlyArray<OrchestrationV2CommandProgress> = [];

/**
 * Counts the thread's running commands print, such as `24/31` or `42%`. Rows and the
 * scroll-to-end button share one subscription, held only while a caller passes `enabled`.
 */
export function useCommandProgress(
  threadRef: ScopedThreadRef | null,
  enabled: boolean,
): ReadonlyArray<OrchestrationV2CommandProgress> {
  const { data } = useEnvironmentQuery(
    enabled && threadRef
      ? orchestrationEnvironment.v2.commandProgress({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );
  return data?.items ?? NO_PROGRESS;
}

const COMMAND_LABEL_MAX_CHARS = 32;

export function truncateCommandLabel(command: string): string {
  const label = command.trim().replace(/\s+/g, " ");
  return label.length > COMMAND_LABEL_MAX_CHARS
    ? `${label.slice(0, COMMAND_LABEL_MAX_CHARS - 1)}…`
    : label;
}

/** The first running command that reports progress, such as `pnpm test 24/31`. */
export function useRunningCommandSummary(threadRef: ScopedThreadRef | null): string | null {
  const commands = useThreadStructureValue(threadRef, selectRunningCommands);
  const progress = useCommandProgress(threadRef, commands.length > 0).find((entry) =>
    commands.some((command) => command.id === entry.itemId),
  );
  const command = commands.find(({ id }) => id === progress?.itemId);
  return command && progress
    ? `${truncateCommandLabel(command.input)} ${formatCommandProgress(progress)}`
    : null;
}
