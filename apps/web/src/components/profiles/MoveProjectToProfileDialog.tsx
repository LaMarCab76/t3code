import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ProfileMoveResult } from "@t3tools/contracts";
import { type M, msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { getDesktopProfilesBridge } from "~/state/desktopProfiles";
import {
  profileMoveDialogAtom,
  profileMoveExport,
  profileMoveFinish,
  profileMoveInspection,
  type ProfileMoveRequest,
} from "~/state/profileProjectMove";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { openProfile } from "./useDesktopProfiles";

export function MoveProjectToProfileDialogHost() {
  const request = useAtomValue(profileMoveDialogAtom);
  if (request === null) return null;
  return (
    <MoveProjectToProfileDialog
      key={`${request.environmentId}:${request.projectId}:${request.target.id}`}
      request={request}
      onClose={() => appAtomRegistry.set(profileMoveDialogAtom, null)}
    />
  );
}

/** Where a failed move picks up: the bundle already written is handed over again, not redone. */
type Resume =
  | { readonly stage: "move"; readonly moveId: string }
  | { readonly stage: "finish"; readonly moveId: string };

type Step =
  | { readonly kind: "confirm" }
  | { readonly kind: "working"; readonly stage: "export" | "move" | "finish" }
  | { readonly kind: "failed"; readonly message: string; readonly resume: Resume | null };

const failureText = (result: Parameters<typeof squashAtomCommandFailure>[0], m: M) => {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error && error.message !== ""
    ? error.message
    : m(msg("Something went wrong."));
};

function MoveProjectToProfileDialog({
  request,
  onClose,
}: {
  readonly request: ProfileMoveRequest;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, projectId, projectTitle, target } = request;
  const inspection = useEnvironmentQuery(
    profileMoveInspection({ environmentId, input: { projectId } }),
  );
  const exportProject = useAtomCommand(profileMoveExport, { reportFailure: false });
  const finishMove = useAtomCommand(profileMoveFinish, { reportFailure: false });
  const [step, setStep] = useState<Step>({ kind: "confirm" });
  const busy = step.kind === "working";

  const run = async (resume: Resume | null) => {
    const bridge = getDesktopProfilesBridge();
    if (bridge?.moveProject === undefined) return;
    let moveId = resume?.moveId;
    if (moveId === undefined) {
      setStep({ kind: "working", stage: "export" });
      const exported = await exportProject({ environmentId, input: { projectId } });
      if (exported._tag === "Failure") {
        if (isAtomCommandInterrupted(exported)) return;
        setStep({ kind: "failed", message: failureText(exported, m), resume: null });
        return;
      }
      moveId = exported.value.moveId;
    }
    if (resume?.stage !== "finish") {
      setStep({ kind: "working", stage: "move" });
      const moved = await bridge
        .moveProject({ moveId, targetProfileId: target.id })
        .catch((): ProfileMoveResult => ({
          ok: false,
          message: m(msg`Could not reach ${{ profile: target.name }}.`),
        }));
      if (!moved.ok) {
        setStep({ kind: "failed", message: moved.message, resume: { stage: "move", moveId } });
        return;
      }
    }
    setStep({ kind: "working", stage: "finish" });
    const finished = await finishMove({ environmentId, input: { moveId } });
    if (finished._tag === "Failure") {
      if (isAtomCommandInterrupted(finished)) return;
      setStep({
        kind: "failed",
        message: m(
          msg`The project is in ${{ profile: target.name }} now, but it could not be removed from this profile: ${{ reason: failureText(finished, m) }}`,
        ),
        resume: { stage: "finish", moveId },
      });
      return;
    }
    onClose();
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg`Moved ${{ project: projectTitle }} to ${{ profile: target.name }}`),
        actionProps: {
          children: m(msg`Open ${{ profile: target.name }}`),
          onClick: () => void openProfile(target, "window", m),
        },
      }),
    );
  };

  const counts = inspection.data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {gt`Move “${{ project: projectTitle }}” to ${{ profile: target.name }}?`}
          </DialogTitle>
          <DialogDescription>
            {counts === null
              ? gt`The project and its settings move to ${{ profile: target.name }} and leave this profile.`
              : gt`The project, its settings and its ${plural(
                  { count: counts.chatCount },
                  {
                    one: part`${{ count: counts.chatCount }} thread`,
                    other: part`${{ count: counts.chatCount }} threads`,
                  },
                )} move to ${{ profile: target.name }} and leave this profile.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2 text-sm">
            {step.kind === "failed" ? (
              <p role="alert" className="text-destructive">
                {step.message}
              </p>
            ) : step.kind === "working" ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Spinner size="sm" />
                {step.stage === "export" ? (
                  <T>Stopping its threads and packing the project…</T>
                ) : step.stage === "move" ? (
                  <T>
                    Waiting for <Var>{target.name}</Var> to take it in…
                  </T>
                ) : (
                  <T>Removing it from this profile…</T>
                )}
              </p>
            ) : inspection.error !== null ? (
              <p role="alert" className="text-destructive">
                {inspection.error}
              </p>
            ) : counts === null ? (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Spinner size="sm" />
                <T>Checking the project…</T>
              </p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  <T>Threads keep their conversation, but not their diffs or tool details.</T>
                </p>
                {counts.runningChatCount > 0 ? (
                  <p>
                    {gt`${plural(
                      { count: counts.runningChatCount },
                      {
                        one: "A running thread is stopped first.",
                        other: part`${{ count: counts.runningChatCount }} running threads are stopped first.`,
                      },
                    )}`}
                  </p>
                ) : null}
                {counts.worktreeChatCount > 0 ? (
                  <p>
                    {gt`${plural(
                      { count: counts.worktreeChatCount },
                      {
                        one: part`One thread's worktree folder moves to ${{ profile: target.name }} with it.`,
                        other: part`The worktree folders of ${{ count: counts.worktreeChatCount }} threads move to ${{ profile: target.name }} with them.`,
                      },
                    )}`}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {step.kind === "failed" ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          {step.kind === "failed" ? (
            <Button size="sm" onClick={() => void run(step.resume)}>
              <T>Try again</T>
            </Button>
          ) : (
            <Button size="sm" disabled={busy || counts === null} onClick={() => void run(null)}>
              {busy ? <Spinner size="xs" /> : null}
              {gt`Move to ${{ profile: target.name }}`}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
