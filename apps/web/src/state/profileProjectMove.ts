import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  type DesktopProfile,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { getDesktopProfilesBridge } from "./desktopProfiles";
import { localEnvironmentIdAtom } from "./primaryEnvironment";

export const profileMoveInspection = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:profile-move:inspect",
  tag: WS_METHODS.profileMoveInspect,
});

export const profileMoveExport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:profile-move:export",
  tag: WS_METHODS.profileMoveExport,
});

export const profileMoveFinish = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:profile-move:finish",
  tag: WS_METHODS.profileMoveFinish,
});

export interface ProfileMoveRequest {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly target: DesktopProfile;
}

/** The project being moved to another profile. Menus close as they act, so the root renders it. */
export const profileMoveDialogAtom = Atom.make<ProfileMoveRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("profile-move:dialog"),
);

export function openProfileMoveDialog(request: ProfileMoveRequest): void {
  appAtomRegistry.set(profileMoveDialogAtom, request);
}

/**
 * The other profiles a project can move to, with its copy on this computer's environment, whose
 * server shares its state folder with this desktop app. Null outside the desktop app, for a
 * project only another machine has, or with one profile.
 */
export async function readProfileMoveTargets(projectRefs: ReadonlyArray<ScopedProjectRef>) {
  const bridge = getDesktopProfilesBridge();
  const localEnvironmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  const projectRef = projectRefs.find((ref) => ref.environmentId === localEnvironmentId);
  if (bridge?.moveProject === undefined || projectRef === undefined) return null;
  const state = await bridge.getState().catch(() => null);
  const targets = state?.profiles.filter((profile) => !profile.isCurrent) ?? [];
  return targets.length === 0 ? null : { projectRef, targets };
}
