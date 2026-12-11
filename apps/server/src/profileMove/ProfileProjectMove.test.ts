import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EMPTY_PROMPT_LIBRARY, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadImport from "../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PromptLibrary from "../promptLibrary.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ProfileProjectMove from "./ProfileProjectMove.ts";

// A move between profiles carries worktrees, the one part of a project that lives outside the
// database: losing or deleting one loses uncommitted work.

const moveId = "0123456789abcdef0123456789abcdef";
const targetProjectId = ProjectId.make("project:target");
const sourceThreadId = ThreadId.make("thread:source");

const bundleJson = (input: { readonly workspaceRoot: string; readonly worktree: string }) =>
  JSON.stringify({
    version: 1,
    moveId,
    sourceEnvironmentId: "environment:source",
    project: {
      id: "project:source",
      title: "Repo",
      workspaceRoot: input.workspaceRoot,
      projectIcon: null,
      faviconPath: null,
      trackedFolders: [],
      pinned: false,
      archived: false,
    },
    settings: null,
    closings: [],
    worktrees: [input.worktree],
    chats: [
      {
        threadId: sourceThreadId,
        title: "Fix the login test",
        modelSelection: { instanceId: "codex", model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
        group: null,
        branch: "t3/login",
        worktreePath: input.worktree,
        archived: false,
        settledAt: null,
        messages: [{ role: "user", text: "Fix it.", createdAt: "2026-10-06T10:00:00.000Z" }],
      },
    ],
  });

const layerFor = (services: {
  readonly importThread?: ThreadImport.ThreadImportService["Service"]["importThread"];
  readonly threads?: Partial<ThreadManagement.ThreadManagementService["Service"]>;
  readonly deleteProject?: ProjectService.ProjectService["Service"]["delete"];
}) =>
  ProfileProjectMove.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ProjectService.ProjectService)({
          bootstrap: () =>
            Effect.succeed({ project: { id: targetProjectId } as never, created: false }),
          ...(services.deleteProject === undefined ? {} : { delete: services.deleteProject }),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(null),
          ...services.threads,
        }),
        Layer.mock(ThreadImport.ThreadImportService)(
          services.importThread === undefined ? {} : { importThread: services.importThread },
        ),
        Layer.mock(PromptLibrary.PromptLibraryService)({
          get: Effect.succeed(EMPTY_PROMPT_LIBRARY),
          update: () => Effect.succeed(EMPTY_PROMPT_LIBRARY),
        }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:here")),
        }),
        ServerSettings.layerTest(),
        SecureRandom.layerWebCrypto,
      ),
    ),
    Layer.provideMerge(GitVcsDriver.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-profile-move-test-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const git = (cwd: string, args: ReadonlyArray<string>) =>
  GitVcsDriver.GitVcsDriver.pipe(
    Effect.flatMap((driver) =>
      driver.execute({ operation: "ProfileProjectMove.test", cwd, args, timeoutMs: 10_000 }),
    ),
    Effect.map((result) => result.stdout),
  );

/** A repository with a worktree in another profile's folder, holding uncommitted work. */
const repoWithWorktree = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const repo = path.join(config.baseDir, "repo");
  const worktree = path.join(config.baseDir, "other-profile", "worktrees", "repo", "t3-login");
  yield* fs.makeDirectory(repo, { recursive: true });
  yield* git(repo, ["init"]);
  yield* git(repo, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-m",
    "init",
  ]);
  yield* git(repo, ["worktree", "add", "-b", "t3/login", worktree]);
  yield* fs.writeFileString(path.join(worktree, "notes.txt"), "work in progress");
  const deliver = Effect.gen(function* () {
    const inbox = path.join(config.stateDir, "profile-moves", "in");
    yield* fs.makeDirectory(inbox, { recursive: true });
    yield* fs.writeFileString(
      path.join(inbox, `${moveId}.json`),
      bundleJson({ workspaceRoot: repo, worktree }),
    );
  });
  return { repo, worktree, moved: path.join(config.worktreesDir, "repo", "t3-login"), deliver };
});

it.effect("a received move takes the worktree into this profile, once", () =>
  Effect.gen(function* () {
    const imported = yield* Ref.make<ReadonlyArray<string | undefined>>([]);
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const move = yield* ProfileProjectMove.ProfileProjectMove;
      const { repo, worktree, moved, deliver } = yield* repoWithWorktree;

      yield* deliver;
      const ok = { ok: true as const, projectId: targetProjectId, chatCount: 1 };
      assert.deepEqual(yield* move.receive(moveId), ok);
      assert.isFalse(yield* fs.exists(worktree));
      assert.equal(yield* fs.readFileString(path.join(moved, "notes.txt")), "work in progress");
      assert.include(yield* git(repo, ["worktree", "list", "--porcelain"]), moved);

      // The desktop app delivers the same move again when it never saw the answer.
      yield* deliver;
      assert.deepEqual(yield* move.receive(moveId), ok);
      assert.equal(yield* fs.readFileString(path.join(moved, "notes.txt")), "work in progress");
      assert.deepEqual(yield* Ref.get(imported), [moved, moved]);
    }).pipe(
      Effect.provide(
        layerFor({
          importThread: (input) =>
            Ref.update(imported, (seen) => [...seen, input.worktreePath]).pipe(
              Effect.as({
                threadId: ThreadId.make("thread:import:here"),
                projectId: input.projectId,
                created: true,
                runId: null,
              }),
            ),
        }),
      ),
    );
  }),
);

it.effect("a move whose chats cannot be imported puts the worktree back", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const move = yield* ProfileProjectMove.ProfileProjectMove;
    const { repo, worktree, moved, deliver } = yield* repoWithWorktree;

    yield* deliver;
    const result = yield* move.receive(moveId);
    assert.isFalse(result.ok);
    assert.isFalse(yield* fs.exists(moved));
    assert.equal(yield* fs.readFileString(path.join(worktree, "notes.txt")), "work in progress");
    assert.include(yield* git(repo, ["worktree", "list", "--porcelain"]), worktree);
  }).pipe(
    Effect.provide(
      layerFor({
        importThread: () =>
          Effect.fail(
            new ThreadImport.ThreadImportWriteError({
              threadId: ThreadId.make("thread:import:here"),
              cause: "disk full",
            }),
          ),
      }),
    ),
  ),
);

it.effect("finishing unlinks a worktree still in place before it deletes the project", () =>
  Effect.gen(function* () {
    const steps = yield* Ref.make<ReadonlyArray<string>>([]);
    const record = (step: string) => Ref.update(steps, (seen) => [...seen, step]);
    const chatWorktree = yield* Ref.make("");
    yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const move = yield* ProfileProjectMove.ProfileProjectMove;
      // Profiles sharing a worktrees folder: the target took this worktree without moving it.
      const worktree = path.join(config.worktreesDir, "repo", "t3-login");
      yield* Ref.set(chatWorktree, worktree);
      yield* fs.makeDirectory(worktree, { recursive: true });
      const outbox = path.join(config.stateDir, "profile-moves", "out");
      yield* fs.makeDirectory(outbox, { recursive: true });
      yield* fs.writeFileString(
        path.join(outbox, `${moveId}.json`),
        bundleJson({ workspaceRoot: path.join(config.baseDir, "repo"), worktree }),
      );

      yield* move.finish(moveId);
      assert.deepEqual(yield* Ref.get(steps), [
        `thread.metadata.update:${sourceThreadId}:null`,
        "project.delete",
      ]);
      assert.isTrue(yield* fs.exists(worktree));

      // A finished move is done: finishing it again changes nothing.
      yield* move.finish(moveId);
      assert.equal((yield* Ref.get(steps)).length, 2);
    }).pipe(
      Effect.provide(
        layerFor({
          threads: {
            getShellSnapshot: () =>
              Ref.get(chatWorktree).pipe(
                Effect.map((worktreePath) => ({
                  schemaVersion: 1,
                  snapshotSequence: 0,
                  threads: [
                    {
                      id: sourceThreadId,
                      projectId: ProjectId.make("project:source"),
                      lineage: {
                        parentThreadId: null,
                        relationshipToParent: null,
                        rootThreadId: sourceThreadId,
                      },
                      worktreePath,
                      activeRunId: null,
                    } as never,
                  ],
                  archivedThreads: [],
                })),
              ),
            dispatch: (command) =>
              record(
                command.type === "thread.metadata.update"
                  ? `${command.type}:${command.threadId}:${command.worktreePath}`
                  : command.type,
              ).pipe(Effect.as({} as never)),
          },
          deleteProject: () => record("project.delete").pipe(Effect.as({} as never)),
        }),
      ),
    );
  }),
);
