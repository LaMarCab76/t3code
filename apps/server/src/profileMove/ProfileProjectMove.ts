import {
  CommandId,
  EnvironmentId,
  GitRefName,
  IsoDateTime,
  keepUnknownOverrideKeys,
  MessageClosing,
  ModelSelection,
  type OrchestrationV2ThreadShell,
  type OrchestratorMcpImportedMessage,
  OrchestratorMcpThreadImportInput,
  ProfileMoveError,
  ProfileMoveId,
  ProfileMoveResult,
  ProjectAddedFolders,
  ProjectIconOverride,
  ProjectId,
  ProjectSettingsOverrides,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadGroup,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadImport from "../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { scratchFolderRoot } from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PromptLibrary from "../promptLibrary.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { makeIsManagedWorktreePath, resolveWorktreesDirectory } from "../worktreesDirectory.ts";

const MOVES_DIRECTORY = "profile-moves";
const MAX_IMPORTED_MESSAGES = 2_000;
const MAX_IMPORTED_MESSAGE_LENGTH = 200_000;
const STOP_TIMEOUT_MS = 15_000;
const STALE_OUTBOX_AGE = Duration.days(1);
const BUNDLE_FILE = /^([a-z0-9]{32})\.json$/;

const MoveBundleChat = Schema.Struct({
  threadId: ThreadId,
  title: OrchestratorMcpThreadImportInput.fields.title,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: ProviderInteractionMode,
  group: Schema.NullOr(ThreadGroup),
  branch: Schema.NullOr(GitRefName),
  worktreePath: Schema.NullOr(TrimmedNonEmptyString),
  archived: Schema.Boolean,
  settledAt: Schema.NullOr(IsoDateTime),
  messages: OrchestratorMcpThreadImportInput.fields.messages,
});
type MoveBundleChat = typeof MoveBundleChat.Type;

/** What the source profile writes for the target to take in. Only servers of this app read it. */
const MoveBundle = Schema.Struct({
  version: Schema.Literal(1),
  moveId: ProfileMoveId,
  sourceEnvironmentId: EnvironmentId,
  project: Schema.Struct({
    id: ProjectId,
    title: TrimmedNonEmptyString,
    workspaceRoot: TrimmedNonEmptyString,
    projectIcon: Schema.NullOr(ProjectIconOverride),
    faviconPath: Schema.NullOr(TrimmedNonEmptyString),
    trackedFolders: ProjectAddedFolders,
    pinned: Schema.Boolean,
    archived: Schema.Boolean,
  }),
  settings: Schema.NullOr(keepUnknownOverrideKeys(ProjectSettingsOverrides)),
  closings: Schema.Array(MessageClosing),
  /** Worktrees in the source's managed folder; each moves into the target's. */
  worktrees: Schema.Array(TrimmedNonEmptyString),
  chats: Schema.Array(MoveBundleChat),
});
type MoveBundle = typeof MoveBundle.Type;

const MoveBundleJson = Schema.fromJsonString(MoveBundle);
const decodeBundle = Schema.decodeUnknownEffect(MoveBundleJson);
const encodeBundle = Schema.encodeEffect(MoveBundleJson);
const encodeResult = Schema.encodeEffect(Schema.fromJsonString(ProfileMoveResult));

/** Chats move. Subagent and workflow-step threads are a run's internals: removed with the project. */
const isMovableChat = (thread: OrchestrationV2ThreadShell) =>
  thread.lineage.relationshipToParent !== "subagent" && thread.lineage.workflowStep !== true;

const isRunningChat = (thread: OrchestrationV2ThreadShell) =>
  thread.activeRunId !== null || (thread.runningSubagentCount ?? 0) > 0;

const chatTitle = (title: string) => title.slice(0, 512).trim() || "Untitled chat";

const failureMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : "The project could not be moved.";
};

const commandId = (moveId: string, step: string) =>
  CommandId.make(`profile-move:${moveId}:${step}`);

/**
 * Moves a project and its chats between desktop profiles on one machine. The source writes a
 * bundle to its own state folder; the desktop app copies it into the target's inbox and waits for
 * the target's result file; only then does the source remove the project.
 */
export class ProfileProjectMove extends Context.Service<
  ProfileProjectMove,
  {
    readonly inspect: (projectId: ProjectId) => Effect.Effect<
      {
        readonly chatCount: number;
        readonly runningChatCount: number;
        readonly worktreeChatCount: number;
      },
      ProfileMoveError
    >;
    /** Stops the project's running chats and writes its bundle to this profile's outbox. */
    readonly exportProject: (
      projectId: ProjectId,
    ) => Effect.Effect<{ readonly moveId: string; readonly chatCount: number }, ProfileMoveError>;
    /** Removes a project the target confirmed. A move already finished succeeds unchanged. */
    readonly finish: (moveId: string) => Effect.Effect<void, ProfileMoveError>;
    /** Takes in a bundle the desktop app put in this profile's inbox and writes its result. */
    readonly receive: (moveId: string) => Effect.Effect<ProfileMoveResult>;
    /** Takes in bundles now and whenever one arrives. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/profileMove/ProfileProjectMove") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const threadImport = yield* ThreadImport.ThreadImportService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const promptLibrary = yield* PromptLibrary.PromptLibraryService;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const random = yield* SecureRandom.SecureRandom;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const isManagedWorktreePath = yield* makeIsManagedWorktreePath;

  const movesDirectory = path.join(config.stateDir, MOVES_DIRECTORY);
  const outbox = path.join(movesDirectory, "out");
  const inbox = path.join(movesDirectory, "in");
  const results = path.join(movesDirectory, "results");
  const bundleFile = (directory: string, moveId: string) => path.join(directory, `${moveId}.json`);

  const fail = (reason: ProfileMoveError["reason"], message: string, cause?: unknown) =>
    new ProfileMoveError({ reason, message, ...(cause === undefined ? {} : { cause }) });

  const exists = (target: string) => fs.exists(target).pipe(Effect.orElseSucceed(() => false));

  const writeAtomically = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const projectThreads = (projectId: ProjectId) =>
    threads.getShellSnapshot({ projectId }).pipe(
      Effect.map((snapshot) => [...snapshot.threads, ...snapshot.archivedThreads]),
      Effect.mapError((cause) => fail("failed", "The project's chats could not be read.", cause)),
    );

  const movableProject = Effect.fn("ProfileProjectMove.movableProject")(function* (
    projectId: ProjectId,
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError((cause) => fail("failed", "The project could not be read.", cause)));
    if (Option.isNone(project)) {
      return yield* fail("not_found", "The project no longer exists.");
    }
    const scratchRoot = scratchFolderRoot(config.baseDir, path);
    const scratchRoots = [
      scratchRoot,
      yield* fs.realPath(scratchRoot).pipe(Effect.orElseSucceed(() => scratchRoot)),
    ];
    if (scratchRoots.includes(path.resolve(project.value.workspaceRoot))) {
      return yield* fail("refused", "Chats without a project can't move to another profile.");
    }
    return project.value;
  });

  const managedWorktreeOf = (thread: OrchestrationV2ThreadShell) =>
    thread.worktreePath === null
      ? Effect.succeed(null)
      : isManagedWorktreePath(thread.worktreePath).pipe(
          Effect.map((managed) => (managed ? thread.worktreePath : null)),
        );

  const inspect: ProfileProjectMove["Service"]["inspect"] = Effect.fn("ProfileProjectMove.inspect")(
    function* (projectId) {
      yield* movableProject(projectId);
      const chats = (yield* projectThreads(projectId)).filter(isMovableChat);
      const worktrees = yield* Effect.forEach(chats, managedWorktreeOf);
      return {
        chatCount: chats.length,
        runningChatCount: chats.filter(isRunningChat).length,
        worktreeChatCount: worktrees.filter((worktree) => worktree !== null).length,
      };
    },
  );

  const stopChat = (moveId: string, thread: OrchestrationV2ThreadShell) =>
    threads
      .dispatch({
        type: "thread.stop",
        commandId: commandId(moveId, `${thread.id}:stop`),
        threadId: thread.id,
        reason: "Moving to another profile.",
      })
      .pipe(
        Effect.andThen(
          threads.waitForThread({
            projectId: thread.projectId,
            threadId: thread.id,
            timeoutMs: STOP_TIMEOUT_MS,
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("profile-move.stop-failed", { threadId: thread.id, cause }),
        ),
      );

  const conversation = (threadId: ThreadId) =>
    threads
      .getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
        recentMessageLimit: MAX_IMPORTED_MESSAGES,
      })
      .pipe(
        Effect.map((records) => {
          const messages: Array<OrchestratorMcpImportedMessage> = [];
          for (const message of records.messages.toReversed()) {
            if (messages.length === MAX_IMPORTED_MESSAGES) break;
            if (
              message.streaming ||
              message.notification !== undefined ||
              message.delegatedCompletion !== undefined ||
              message.text.trim() === ""
            )
              continue;
            messages.push({
              role: message.role === "user" ? "user" : "assistant",
              text: message.text.slice(0, MAX_IMPORTED_MESSAGE_LENGTH),
              createdAt: DateTime.formatIso(message.createdAt),
            });
          }
          return messages.reverse();
        }),
        Effect.mapError((cause) =>
          fail("failed", "A chat's conversation could not be read.", cause),
        ),
      );

  const pruneOutbox = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const entries = yield* fs.readDirectory(outbox);
    yield* Effect.forEach(
      entries,
      (entry) =>
        fs.stat(path.join(outbox, entry)).pipe(
          Effect.flatMap((info) =>
            Option.match(info.mtime, {
              onNone: () => Effect.void,
              onSome: (mtime) =>
                DateTime.toEpochMillis(now) - mtime.getTime() > Duration.toMillis(STALE_OUTBOX_AGE)
                  ? fs.remove(path.join(outbox, entry), { force: true })
                  : Effect.void,
            }),
          ),
          Effect.ignore,
        ),
      { discard: true },
    );
  }).pipe(Effect.ignore);

  const exportProject: ProfileProjectMove["Service"]["exportProject"] = Effect.fn(
    "ProfileProjectMove.exportProject",
  )(function* (projectId) {
    const project = yield* movableProject(projectId);
    const moveId = (yield* random
      .uuidV4()
      .pipe(
        Effect.mapError((cause) => fail("failed", "The move could not be started.", cause)),
      )).replaceAll("-", "");
    yield* Effect.forEach(
      (yield* projectThreads(projectId)).filter(
        (thread) => isMovableChat(thread) && isRunningChat(thread),
      ),
      (thread) => stopChat(moveId, thread),
      { concurrency: "unbounded", discard: true },
    );
    const chats = (yield* projectThreads(projectId)).filter(isMovableChat);
    const worktrees = new Set<string>();
    const bundleChats: Array<MoveBundleChat> = [];
    for (const thread of chats) {
      const worktree = yield* managedWorktreeOf(thread);
      if (worktree !== null) worktrees.add(worktree);
      bundleChats.push({
        threadId: thread.id,
        title: chatTitle(thread.title),
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        group: thread.group ?? null,
        branch: thread.branch,
        worktreePath: thread.worktreePath,
        archived: thread.archivedAt !== null,
        settledAt: thread.settledAt === null ? null : DateTime.formatIso(thread.settledAt),
        messages: yield* conversation(thread.id),
      });
    }
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) =>
        fail("failed", "The project's settings could not be read.", cause),
      ),
    );
    const library = yield* promptLibrary.get;
    const bundle: MoveBundle = {
      version: 1,
      moveId,
      sourceEnvironmentId: yield* environment.getEnvironmentId,
      project: {
        id: project.id,
        title: project.title,
        workspaceRoot: project.workspaceRoot,
        projectIcon: project.projectIcon ?? null,
        faviconPath: project.faviconPath?.trim() || null,
        trackedFolders: (project.trackedFolders ?? [])
          .filter((folder) => folder.discovered !== true)
          .map(({ path: folderPath, name }) => ({ path: folderPath, name })),
        pinned: project.pinnedAt != null,
        archived: project.archivedAt != null,
      },
      settings: settings.projectSettingsOverrides[projectId] ?? null,
      closings: library.closings.filter(
        (closing) => closing.scope.kind === "project" && closing.scope.projectId === projectId,
      ),
      worktrees: [...worktrees],
      chats: bundleChats,
    };
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(outbox, { recursive: true });
      yield* pruneOutbox;
      yield* writeAtomically(bundleFile(outbox, moveId), yield* encodeBundle(bundle));
    }).pipe(
      Effect.mapError((cause) => fail("failed", "The project could not be written out.", cause)),
    );
    return { moveId, chatCount: bundleChats.length };
  });

  const readBundle = (filePath: string) =>
    fs.readFileString(filePath).pipe(Effect.flatMap(decodeBundle));

  const finish: ProfileProjectMove["Service"]["finish"] = Effect.fn("ProfileProjectMove.finish")(
    function* (moveId) {
      const filePath = bundleFile(outbox, moveId);
      if (!(yield* exists(filePath))) return;
      const bundle = yield* readBundle(filePath).pipe(
        Effect.mapError((cause) => fail("failed", "The move could not be read.", cause)),
      );
      const projectId = bundle.project.id;
      const moved = new Set<string>(bundle.chats.map((chat) => chat.threadId));
      const current = yield* projectThreads(projectId);
      // Chats started after the export did not move: the project stays here for them.
      const leftBehind = current.filter((thread) => isMovableChat(thread) && !moved.has(thread.id));
      const removed =
        leftBehind.length === 0
          ? current
          : current.filter(
              (thread) => moved.has(thread.id) || moved.has(thread.lineage.rootThreadId),
            );
      // A worktree still at its path here is the target's now (a shared worktrees folder, or one
      // git would not move): unlink it first, so deleting the chat never deletes its folder.
      yield* Effect.forEach(
        removed,
        (thread) =>
          Effect.gen(function* () {
            const worktree = yield* managedWorktreeOf(thread);
            if (worktree === null || !(yield* exists(worktree))) return;
            yield* threads.dispatch({
              type: "thread.metadata.update",
              commandId: commandId(moveId, `${thread.id}:release`),
              threadId: thread.id,
              worktreePath: null,
              branch: null,
            });
          }),
        { discard: true },
      ).pipe(
        Effect.mapError((cause) =>
          fail("failed", "A moved chat's worktree could not be released here.", cause),
        ),
      );
      if (leftBehind.length === 0) {
        yield* projects
          .delete({ commandId: commandId(moveId, "project-delete"), projectId, force: true })
          .pipe(
            Effect.catchTags({ ProjectNotFoundError: () => Effect.void }),
            Effect.mapError((cause) =>
              fail("failed", "The project could not be removed from this profile.", cause),
            ),
          );
        yield* Effect.forEach(
          bundle.closings,
          (closing) => promptLibrary.update({ _tag: "removeClosing", id: closing.id }),
          { discard: true },
        ).pipe(Effect.ignoreCause({ log: true }));
      } else {
        yield* Effect.forEach(
          removed,
          (thread) =>
            threads.dispatch({
              type: "thread.delete",
              commandId: commandId(moveId, `${thread.id}:delete`),
              threadId: thread.id,
            }),
          { discard: true },
        ).pipe(
          Effect.mapError((cause) =>
            fail("failed", "The moved chats could not be removed from this profile.", cause),
          ),
        );
      }
      yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
    },
  );

  const runGit = (cwd: string, args: ReadonlyArray<string>) =>
    git.execute({ operation: "ProfileProjectMove.worktreeMove", cwd, args });

  /**
   * Moves each worktree into this profile's worktrees folder. One that cannot move stays where it
   * is and its chats keep using it there. Returns where each worktree now lives.
   */
  const moveWorktrees = Effect.fn("ProfileProjectMove.moveWorktrees")(function* (
    worktrees: ReadonlyArray<string>,
  ) {
    const settings = yield* serverSettings.getSettings.pipe(Effect.orElseSucceed(() => null));
    const root =
      (settings === null
        ? null
        : resolveWorktreesDirectory(
            settings.worktreesDirectory,
            config.worktreesDir,
            path,
            homeDirectory,
          )) ?? config.worktreesDir;
    const moved = new Map<string, string>();
    for (const from of worktrees) {
      const to = path.join(root, path.basename(path.dirname(from)), path.basename(from));
      if (path.resolve(from) === path.resolve(to)) continue;
      const fromExists = yield* exists(from);
      const toExists = yield* exists(to);
      if (!fromExists) {
        // An earlier attempt of this move already took it.
        if (toExists) moved.set(from, to);
        continue;
      }
      if (toExists) {
        yield* Effect.logWarning("profile-move.worktree-destination-taken", { from, to });
        continue;
      }
      const result = yield* fs
        .makeDirectory(path.dirname(to), { recursive: true })
        .pipe(Effect.andThen(runGit(from, ["worktree", "move", from, to])), Effect.exit);
      if (Exit.isSuccess(result)) {
        moved.set(from, to);
      } else {
        yield* Effect.logWarning("profile-move.worktree-kept", { from, cause: result.cause });
      }
    }
    return moved;
  });

  const restoreWorktrees = (moved: ReadonlyMap<string, string>) =>
    Effect.forEach(
      moved,
      ([from, to]) =>
        Effect.gen(function* () {
          if ((yield* exists(from)) || !(yield* exists(to))) return;
          yield* runGit(to, ["worktree", "move", to, from]);
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("profile-move.worktree-restore-failed", { from, to, cause }),
          ),
        ),
      { discard: true },
    );

  const relocate = (moved: ReadonlyMap<string, string>, target: string | null) => {
    if (target === null) return null;
    for (const [from, to] of moved) {
      if (target === from) return to;
      if (target.startsWith(`${from}${path.sep}`)) return to + target.slice(from.length);
    }
    return target;
  };

  /** Archived and settled are the chat's state at the source; failing to restore them loses nothing. */
  const restoreChatState = Effect.fn("ProfileProjectMove.restoreChatState")(
    function* (moveId: string, threadId: ThreadId, chat: MoveBundleChat) {
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return;
      if (chat.settledAt !== null && shell.settledAt === null && shell.archivedAt === null) {
        yield* threads.dispatch({
          type: "thread.settle",
          commandId: commandId(moveId, `${threadId}:settle`),
          threadId,
          settledAt: DateTime.makeUnsafe(chat.settledAt),
        });
      }
      if (chat.archived && shell.archivedAt === null) {
        yield* threads.dispatch({
          type: "thread.archive",
          commandId: commandId(moveId, `${threadId}:archive`),
          threadId,
        });
      }
    },
    (effect, _moveId, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("profile-move.chat-state-failed", { threadId, cause }),
        ),
      ),
  );

  const receiveProject = Effect.fn("ProfileProjectMove.receiveProject")(function* (
    bundle: MoveBundle,
  ) {
    const { moveId } = bundle;
    const projectUuid = yield* random.uuidV4();
    const bootstrapped = yield* projects
      .bootstrap({
        commandId: commandId(moveId, "project"),
        projectId: ProjectId.make(projectUuid),
        title: bundle.project.title,
        workspaceRoot: bundle.project.workspaceRoot,
        trackedFolders: bundle.project.trackedFolders,
      })
      .pipe(
        Effect.catchTags({
          // Another bootstrap of the same folder won the race; its project is the one to use.
          ProjectConflictError: (conflict) =>
            projects.getById(conflict.conflictingProjectId).pipe(
              Effect.flatMap(
                Option.match({ onNone: () => Effect.fail(conflict), onSome: Effect.succeed }),
              ),
              Effect.map((project) => ({ project, created: false })),
            ),
        }),
      );
    const projectId = bootstrapped.project.id;
    if (bootstrapped.created) {
      const { projectIcon, faviconPath, pinned, archived } = bundle.project;
      if (projectIcon !== null || faviconPath !== null || pinned || archived) {
        yield* projects.update({
          commandId: commandId(moveId, "project-update"),
          projectId,
          ...(projectIcon === null ? {} : { projectIcon }),
          ...(faviconPath === null ? {} : { faviconPath }),
          ...(pinned ? { pinned } : {}),
          ...(archived ? { archived } : {}),
        });
      }
    }
    // A project this profile already had keeps its own settings.
    if (bundle.settings !== null) {
      const settings = yield* serverSettings.getSettings;
      if (settings.projectSettingsOverrides[projectId] === undefined) {
        yield* serverSettings.updateSettings({
          projectSettingsOverrides: { [projectId]: bundle.settings },
        });
      }
    }
    yield* Effect.forEach(
      bundle.closings,
      (closing) =>
        promptLibrary.update({
          _tag: "upsertClosing",
          closing: { ...closing, scope: { kind: "project", projectId } },
        }),
      { discard: true },
    );
    const moved = yield* moveWorktrees(bundle.worktrees);
    yield* Effect.gen(function* () {
      for (const chat of bundle.chats) {
        const worktreePath = relocate(moved, chat.worktreePath);
        const imported = yield* threadImport.importThread({
          source: {
            environmentId: bundle.sourceEnvironmentId,
            threadId: chat.threadId,
            handoffId: moveId,
          },
          projectId,
          title: chat.title,
          modelSelection: chat.modelSelection,
          runtimeMode: chat.runtimeMode,
          interactionMode: chat.interactionMode,
          linkOrigin: undefined,
          messages: chat.messages,
          ...(chat.group === null ? {} : { group: chat.group }),
          ...(worktreePath === null ? {} : { worktreePath }),
          ...(chat.branch === null ? {} : { branch: chat.branch }),
        });
        yield* restoreChatState(moveId, imported.threadId, chat);
      }
    }).pipe(Effect.onError(() => restoreWorktrees(moved)));
    return { ok: true as const, projectId, chatCount: bundle.chats.length };
  });

  const receive: ProfileProjectMove["Service"]["receive"] = Effect.fn("ProfileProjectMove.receive")(
    function* (moveId) {
      const filePath = bundleFile(inbox, moveId);
      const exit = yield* readBundle(filePath).pipe(
        Effect.mapError((cause) => fail("failed", "The moved project could not be read.", cause)),
        Effect.filterOrFail(
          (bundle) => bundle.moveId === moveId,
          () => fail("failed", "The moved project could not be read."),
        ),
        Effect.flatMap(receiveProject),
        Effect.exit,
      );
      const result: ProfileMoveResult = Exit.isSuccess(exit)
        ? exit.value
        : { ok: false, message: failureMessage(exit.cause) };
      if (Exit.isFailure(exit)) {
        yield* Effect.logError("profile-move.receive-failed", { moveId, cause: exit.cause });
      }
      yield* Effect.gen(function* () {
        yield* fs.makeDirectory(results, { recursive: true });
        yield* writeAtomically(bundleFile(results, moveId), yield* encodeResult(result));
        yield* fs.remove(filePath, { force: true });
      }).pipe(Effect.ignoreCause({ log: true }));
      return result;
    },
  );

  const receiveWaiting = Effect.gen(function* () {
    const entries = yield* fs.readDirectory(inbox);
    for (const entry of entries.toSorted()) {
      const match = BUNDLE_FILE.exec(entry);
      if (match !== null) yield* receive(match[1]!);
    }
  }).pipe(Effect.ignoreCause({ log: true }));

  const start: ProfileProjectMove["Service"]["start"] = () =>
    forkParked(
      Effect.gen(function* () {
        yield* fs.makeDirectory(inbox, { recursive: true });
        const ready = yield* Deferred.make<void>();
        const markReady = () => Deferred.doneUnsafe(ready, Exit.void);
        const arrivals = fs
          .watch(inbox, { onReady: markReady })
          .pipe(
            Stream.as(undefined),
            Stream.ignoreCause({ log: true }),
            Stream.ensuring(Effect.sync(markReady)),
          );
        // The first scan follows the watch, so a bundle written meanwhile is not missed.
        yield* Stream.merge(arrivals, Stream.fromEffect(Deferred.await(ready))).pipe(
          Stream.debounce(Duration.millis(200)),
          Stream.runForEach(() => receiveWaiting),
        );
      }).pipe(Effect.ignoreCause({ log: true })),
    );

  return ProfileProjectMove.of({ inspect, exportProject, finish, receive, start });
});

export const layer = Layer.effect(ProfileProjectMove, make);
