import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MessageClosing, SavedPrompt } from "@t3tools/contracts/promptLibrary";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "./config.ts";
import * as PromptLibrary from "./promptLibrary.ts";

const prompt = (id: string, scope: SavedPrompt["scope"]): SavedPrompt => ({
  id,
  name: `Prompt ${id}`,
  text: `Text ${id}`,
  scope,
});

const closing = (id: string, scope: MessageClosing["scope"]): MessageClosing => ({
  id,
  name: `Closing ${id}`,
  text: `Closing text ${id}`,
  scope,
  mode: "auto",
  enabled: true,
});

const openLibrary = (baseDir: string) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig.pipe(
      Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
    );
    const context = yield* Layer.build(
      PromptLibrary.layer.pipe(Layer.provide(Layer.succeed(ServerConfig.ServerConfig, config))),
    );
    return { config, library: Context.get(context, PromptLibrary.PromptLibraryService) };
  });

describe("prompt library", () => {
  it.effect("persists prompts and closings across both storage scopes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-prompt-library-" });
      const { library } = yield* openLibrary(root);
      const projectId = ProjectId.make("project-1");

      yield* library.update({ _tag: "upsertPrompt", prompt: prompt("own", "profile") });
      yield* library.update({ _tag: "upsertPrompt", prompt: prompt("everyone", "all") });
      yield* library.update({
        _tag: "upsertClosing",
        closing: closing("project", { kind: "project", projectId }),
      });
      yield* library.update({
        _tag: "upsertClosing",
        closing: closing("general", { kind: "general" }),
      });

      const view = yield* library.get;
      assert.deepEqual(
        view.prompts.map((item) => item.id),
        ["own", "everyone"],
      );
      assert.deepEqual(
        view.closings.map((item) => item.id),
        ["project", "general"],
      );

      yield* library.update({ _tag: "upsertPrompt", prompt: prompt("own", "all") });
      assert.deepEqual(
        (yield* library.get).prompts.map((item) => item.id),
        ["everyone", "own"],
      );

      yield* library.update({ _tag: "removePrompt", id: "everyone" });
      assert.deepEqual(
        (yield* library.get).prompts.map((item) => item.id),
        ["own"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses to overwrite a file it could not read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-prompt-library-" });
      const { config, library } = yield* openLibrary(root);
      const profileFile = path.join(config.stateDir, "prompt-library.json");
      yield* fs.writeFileString(profileFile, "{ not json");

      assert.deepEqual((yield* library.get).prompts, []);
      const refused = yield* library
        .update({ _tag: "upsertPrompt", prompt: prompt("own", "profile") })
        .pipe(Effect.flip);
      assert.equal(refused._tag, "PromptLibraryError");
      assert.equal(yield* fs.readFileString(profileFile), "{ not json");

      // The other file still saves.
      yield* library.update({ _tag: "upsertPrompt", prompt: prompt("everyone", "all") });
      assert.deepEqual(
        (yield* library.get).prompts.map((item) => item.id),
        ["everyone"],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
