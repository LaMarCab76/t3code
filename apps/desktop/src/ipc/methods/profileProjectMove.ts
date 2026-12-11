import { DesktopProfileMoveProjectInputSchema, ProfileMoveResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DesktopProfileProjectMove from "../../app/DesktopProfileProjectMove.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const moveProjectToProfile = makeIpcMethod({
  channel: IpcChannels.PROFILES_MOVE_PROJECT_CHANNEL,
  payload: DesktopProfileMoveProjectInputSchema,
  result: ProfileMoveResult,
  handler: Effect.fn("desktop.ipc.profiles.moveProject")(function* (input) {
    return yield* (yield* DesktopProfileProjectMove.DesktopProfileProjectMove).move(input);
  }),
});
