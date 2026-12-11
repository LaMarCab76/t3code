import * as Schema from "effect/Schema";

import { NonNegativeInt, ProjectId } from "./baseSchemas.ts";

/** Names one move of a project between desktop profiles; it also names the move's files. */
export const ProfileMoveId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{32}$/));
export type ProfileMoveId = typeof ProfileMoveId.Type;

export const ProfileMoveProjectInput = Schema.Struct({ projectId: ProjectId });
export type ProfileMoveProjectInput = typeof ProfileMoveProjectInput.Type;

/** What moving the project would carry, for the confirmation. */
export const ProfileMoveInspection = Schema.Struct({
  chatCount: NonNegativeInt,
  runningChatCount: NonNegativeInt,
  worktreeChatCount: NonNegativeInt,
});
export type ProfileMoveInspection = typeof ProfileMoveInspection.Type;

export const ProfileMoveExportResult = Schema.Struct({
  moveId: ProfileMoveId,
  chatCount: NonNegativeInt,
});
export type ProfileMoveExportResult = typeof ProfileMoveExportResult.Type;

export const ProfileMoveFinishInput = Schema.Struct({ moveId: ProfileMoveId });
export type ProfileMoveFinishInput = typeof ProfileMoveFinishInput.Type;

/** What the receiving profile reports once it has handled a move. */
export const ProfileMoveResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    projectId: ProjectId,
    chatCount: NonNegativeInt,
  }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type ProfileMoveResult = typeof ProfileMoveResult.Type;

export class ProfileMoveError extends Schema.TaggedError<ProfileMoveError>()("ProfileMoveError", {
  reason: Schema.Literals(["not_found", "refused", "failed"]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}
