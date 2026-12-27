import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import type * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as ClaudeAdapter from "./Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

const sessionId = "lost-work-retry-session";
const settings = Schema.decodeSync(ClaudeSettings)({});
const modelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-sonnet-4-6",
};
const taskId = "b8sleep180";

const frame = (value: unknown) => value as SDKMessage;

const systemFrame = (uuid: string, fields: Record<string, unknown>) =>
  frame({ type: "system", uuid, session_id: sessionId, ...fields });

const turnResult = frame({
  type: "result",
  subtype: "success",
  uuid: "waiting-on-sleep",
  session_id: sessionId,
  is_error: false,
  num_turns: 1,
  result: "",
  stop_reason: "end_turn",
  terminal_reason: "completed",
  permission_denials: [],
  duration_ms: 1,
  duration_api_ms: 1,
  total_cost_usd: 0,
  usage: { input_tokens: 1, output_tokens: 1 },
  modelUsage: {},
});

it.effect("retries persisting lost Claude work after the roster is cleared", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const cwd = yield* checkpointWorkspace("claude-lost-work-retry");
      const processes: Array<Queue.Queue<SDKMessage, Cause.Done>> = [];
      const offers: SDKUserMessage[] = [];
      const lossWriteFailed = yield* Deferred.make<void>();
      const registry = Layer.unwrap(
        Effect.gen(function* () {
          const adapter = yield* ClaudeAdapter.makeClaudeAdapter({
            instanceId: modelSelection.instanceId,
            settings,
            environment: {},
            attachmentsDir: cwd,
            fileSystem: yield* FileSystem.FileSystem,
            path: yield* Path.Path,
            random: yield* SecureRandom.SecureRandom,
            idAllocator: yield* IdAllocator.IdAllocatorV2,
            continuationRequests: yield* ProviderContinuationRequests.ProviderContinuationRequests,
            queryRunner: {
              allocateSessionId: Effect.succeed(sessionId),
              open: () =>
                Effect.gen(function* () {
                  const sdkMessages = yield* Queue.unbounded<SDKMessage, Cause.Done>();
                  processes.push(sdkMessages);
                  return {
                    messages: Stream.fromQueue(sdkMessages),
                    offer: (message: SDKUserMessage) =>
                      Effect.sync(() => void offers.push(message)),
                    setModel: () => Effect.void,
                    applyFlagSettings: () => Effect.void,
                    setPermissionMode: () => Effect.void,
                    renameSession: () => Effect.void,
                    backgroundTasks: () => Effect.succeed(false),
                    hasListeningServer: Effect.succeed(false),
                    mcpServerStatus: Effect.succeed([]),
                    readMcpResource: () => Effect.die("unexpected MCP resource read"),
                    callMcpTool: () => Effect.die("unexpected MCP tool call"),
                    mcpAuthenticate: () => Effect.die("unexpected MCP sign-in"),
                    mcpSubmitOAuthCallbackUrl: () => Effect.die("unexpected MCP sign-in"),
                    reconnectMcpServer: () => Effect.die("unexpected MCP reconnect"),
                    listPermissionRules: Effect.die("unexpected permission rules read"),
                    stopTask: () => Effect.void,
                    interrupt: Effect.void,
                    close: Queue.shutdown(sdkMessages),
                  };
                }),
              forkSession: () => Effect.die("unused"),
              subagentLaunchToolUseId: () => Effect.succeed(null),
              subagentModel: () => Effect.succeed(null),
              assertComplete: Effect.void,
            },
          });
          return ProviderAdapterRegistry.layerSingle(adapter);
        }),
      ).pipe(
        Layer.provide(
          IdAllocator.layer.pipe(
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
        const threadId = ThreadId.make("thread:lost-work-retry");
        const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
          orchestrator.streamDomainEvents.pipe(
            Stream.filter(predicate),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create"),
          threadId,
          projectId: ProjectId.make("project:lost-work-retry"),
          title: "Idle exit",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const running = yield* watch(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("first"),
          threadId,
          messageId: MessageId.make("first"),
          text: "Sleep 180 seconds in the background and wait for it.",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(running);
        const firstProcess = processes[0]!;
        const rostered = yield* watch(
          (event) =>
            event.type === "provider-thread.updated" &&
            event.payload.pendingBackgroundTasks?.some((task) => task.taskId === taskId) === true,
        );
        yield* Queue.offer(
          firstProcess,
          systemFrame("roster", {
            subtype: "background_tasks_changed",
            tasks: [{ task_id: taskId, task_type: "local_bash", description: "sleep 180" }],
          }),
        );
        yield* Fiber.join(rostered);
        const records = yield* orchestrator.getThreadRecords(threadId, ["providerThreads"]);
        const providerThread = records.providerThreads[0]!;
        const runtime = yield* sessions.get(providerThread.providerSessionId!);
        if (Option.isNone(runtime) || runtime.value.awaitBackgroundTasks === undefined) {
          return yield* Effect.die("Claude runtime must accept background waits");
        }
        const awaitedRoster = yield* watch(
          (event) =>
            event.type === "provider-thread.updated" &&
            event.payload.pendingBackgroundTasks?.some((task) => task.awaited === true) === true,
        );
        yield* runtime.value.awaitBackgroundTasks({
          providerThread,
          taskIds: [taskId],
          awaited: true,
        });
        yield* Fiber.join(awaitedRoster);
        const settled = yield* watch(
          (event) => event.type === "run.updated" && event.payload.status === "completed",
        );
        yield* Queue.offer(firstProcess, turnResult);
        yield* Fiber.join(settled);
        yield* worker.drain();
        const beforeExit = yield* orchestrator.getThreadProjection(threadId);
        const firstRun = beforeExit.runs[0]!;
        const providerSessionId = beforeExit.providerThreads[0]!.providerSessionId!;
        const originalSession = Option.getOrUndefined(yield* sessions.get(providerSessionId));

        const recorded = yield* watch((event) => event.type === "run.background-work-cancelled");
        const woken = yield* watch(
          (event) => event.type === "run.updated" && event.payload.id !== firstRun.id,
        );
        // SIGTERM with the roster cleared first: the loss arrives after the task left the roster.
        yield* Queue.offerAll(firstProcess, [
          systemFrame("roster-empty", { subtype: "background_tasks_changed", tasks: [] }),
          systemFrame("stopped", {
            subtype: "task_notification",
            task_id: taskId,
            status: "stopped",
            output_file: "",
            summary: "sleep 180",
          }),
          systemFrame("killed", {
            subtype: "task_updated",
            task_id: taskId,
            patch: { status: "killed", end_time: 1 },
          }),
        ]);
        // The CLI exits while the thread is idle, after its last frames; the T3 server keeps running.
        yield* Queue.end(firstProcess);
        yield* Deferred.await(lossWriteFailed);
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(recorded);
        assert.isDefined(originalSession);
        assert.strictEqual(
          Option.getOrUndefined(yield* sessions.get(providerSessionId)),
          originalSession,
          "retry must keep the original provider session",
        );
        yield* worker.drain();

        const afterExit = yield* orchestrator.getThreadProjection(threadId);
        assert.deepEqual(
          afterExit.runs
            .find((run) => run.id === firstRun.id)
            ?.restartCancelledBackgroundWork?.map((work) => work.id),
          [taskId],
          "the run must record the awaited task the exited process took with it",
        );
        yield* Fiber.join(woken);
        yield* worker.drain();
        const afterWake = yield* orchestrator.getThreadProjection(threadId);
        assert.lengthOf(
          afterWake.runs.filter((run) => run.id !== firstRun.id),
          1,
          "the agent must be woken exactly once",
        );
        assert.include(
          JSON.stringify(offers[1]?.message),
          taskId,
          "the wake must carry a note naming the lost task",
        );
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry({ name: "claude-lost-work-retry" }, registry, {
            runEffectWorker: false,
            wrapEventSink: (delegate) => ({
              ...delegate,
              writeWithEffects: (input) =>
                Effect.gen(function* () {
                  const loss = input.events.some(
                    (event) => event.type === "run.background-work-cancelled",
                  );
                  if (loss && (yield* Deferred.succeed(lossWriteFailed, undefined))) {
                    return yield* Effect.die(new Error("simulated loss commit failure"));
                  }
                  return yield* delegate.writeWithEffects(input);
                }),
            }),
          }),
        ),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(IdAllocator.layer, McpProviderSessions.layer).pipe(
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
  ),
);
