import { type DesktopProfileMoveProjectInput, ProfileMoveResult } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as DesktopHomeOwner from "../backend/DesktopHomeOwner.ts";
import * as DesktopProfiles from "./DesktopProfiles.ts";

// Long enough for a profile that was closed to start and take in a large project.
const RESULT_TIMEOUT = Duration.minutes(5);

const decodeResult = Schema.decodeUnknownEffect(Schema.fromJsonString(ProfileMoveResult));

const failed = (message: string): ProfileMoveResult => ({ ok: false, message });

/**
 * Hands a project this profile's server exported to another profile's server, through files in
 * each profile's own state folder, and waits for that server's answer.
 */
export class DesktopProfileProjectMove extends Context.Service<
  DesktopProfileProjectMove,
  {
    readonly move: (input: DesktopProfileMoveProjectInput) => Effect.Effect<ProfileMoveResult>;
  }
>()("@t3tools/desktop/app/DesktopProfileProjectMove") {}

const make = Effect.gen(function* () {
  const profiles = yield* DesktopProfiles.DesktopProfiles;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const movesOf = (id: string) => path.join(profiles.stateDirOf(id), "profile-moves");

  /** The target's answer, once its server writes it; checked once the watch is in place. */
  const awaitResult = Effect.fn("desktop.profiles.awaitMoveResult")(function* (resultPath: string) {
    const watching = yield* Deferred.make<void>();
    const read = fs.readFileString(resultPath).pipe(Effect.flatMap(decodeResult), Effect.option);
    const changes = fs
      .watch(path.dirname(resultPath), {
        onReady: () => Deferred.doneUnsafe(watching, Effect.void),
      })
      .pipe(Stream.filter((event) => path.basename(event.path) === path.basename(resultPath)));
    return yield* Stream.merge(changes, Stream.fromEffect(Deferred.await(watching))).pipe(
      Stream.mapEffect(() => read),
      Stream.filter(Option.isSome),
      Stream.map((result) => result.value),
      Stream.runHead,
      Effect.timeoutOption(RESULT_TIMEOUT),
      Effect.map(Option.flatten),
    );
  });

  const move = Effect.fn("desktop.profiles.moveProject")(
    function* (input: DesktopProfileMoveProjectInput) {
      const state = yield* profiles.state;
      const target = state.profiles.find((profile) => profile.id === input.targetProfileId);
      if (target === undefined) return failed("That profile no longer exists.");
      if (target.id === state.currentProfileId) {
        return failed("The project is already in this profile.");
      }
      const bundleName = `${input.moveId}.json`;
      const prepared = path.join(movesOf(state.currentProfileId), "out", bundleName);
      if (!(yield* fs.exists(prepared))) {
        return failed("The project was not prepared for the move. Try again.");
      }
      const running = yield* profiles.isRunning(target.id);
      // An open profile whose server is off would never answer; say so instead of waiting.
      if (
        running &&
        !(yield* DesktopHomeOwner.isStateDirOwned(profiles.stateDirOf(target.id)).pipe(
          Effect.provideService(Path.Path, path),
        ))
      ) {
        return failed(
          `${target.name} isn't ready to take the project. Make sure its local environment is on, then try again.`,
        );
      }
      const inbox = path.join(movesOf(target.id), "in");
      const delivered = path.join(inbox, bundleName);
      const resultPath = path.join(movesOf(target.id), "results", bundleName);
      yield* fs.makeDirectory(inbox, { recursive: true });
      yield* fs.makeDirectory(path.dirname(resultPath), { recursive: true });
      yield* fs.remove(resultPath, { force: true });
      // Renamed into place, so the target never reads a half-copied bundle.
      yield* fs.copyFile(prepared, `${delivered}.tmp`);
      yield* fs.rename(`${delivered}.tmp`, delivered);
      if (!running) {
        yield* profiles.launch(target.id, { windowBounds: Option.none() });
      }
      const result = yield* awaitResult(resultPath);
      if (Option.isNone(result)) {
        yield* fs.remove(delivered, { force: true }).pipe(Effect.ignore);
        return failed(
          `${target.name} did not take the project in. Open ${target.name}, make sure its local environment is on, and try again.`,
        );
      }
      yield* fs.remove(resultPath, { force: true }).pipe(Effect.ignore);
      return result.value;
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logError("desktop.profiles.moveProject failed", cause).pipe(
            Effect.as(failed("The project could not be handed to the other profile.")),
          ),
        ),
      ),
  );

  return DesktopProfileProjectMove.of({ move });
});

export const layer = Layer.effect(DesktopProfileProjectMove, make);
