import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL } from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

it("charts replace the bars of every window with a known length, then bars return", async () => {
  const codex = {
    ...managedChatGpt("codex", "Codex"),
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "weekly",
          kind: "weekly" as const,
          label: "Weekly",
          usedPercent: 42,
          resetsAt: "2026-10-28T16:00:00.000Z",
          windowDurationMins: 10080,
        },
        {
          id: "session",
          kind: "session" as const,
          label: "Session",
          usedPercent: 24,
          resetsAt: "2026-10-25T20:00:00.000Z",
          windowDurationMins: 300,
        },
      ],
    },
  };
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      {
        entry: { target: { label: "Desk" } },
        serverConfig: { providers: [codex] },
      },
    ],
  ]);
  const pooled = (view: "bars" | "chart") => (
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} view={view} />
  );
  await using screen = await render(pooled("chart"));
  const weekly = screen.getByRole("img", { name: "42% used · 57% expected" });
  const session = screen.getByRole("img", { name: "24% used · 20% expected" });
  const weeklyBar = screen.getByText("58%", { exact: true }).first();
  await expect.element(weekly).toBeVisible();
  await expect.element(session).toBeVisible();
  await expect.element(weeklyBar).not.toBeInTheDocument();
  await screen.rerender(pooled("bars"));
  await expect.element(weekly).not.toBeInTheDocument();
  await expect.element(session).not.toBeInTheDocument();
  await expect.element(weeklyBar).toBeVisible();
});

it("charts windows that have not started yet", async () => {
  const antigravity: ServerProvider = {
    ...managedChatGpt("antigravity", "Antigravity"),
    driver: ProviderDriverKind.make("antigravity"),
    usageLimits: {
      checkedAt,
      windows: [
        // The CLI answers after the read is stamped, so an untouched 5h window starts after it.
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 0,
          resetsAt: "2026-10-25T21:00:04.000Z",
          windowDurationMins: 300,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: 0,
          windowDurationMins: 300,
        },
      ],
    },
  };
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      { entry: { target: { label: "Desk" } }, serverConfig: { providers: [antigravity] } },
    ],
  ]);
  await using screen = await render(
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} view="chart" />,
  );
  await expect.element(screen.getByRole("img", { name: "0% used · 0% expected" })).toBeVisible();
  await expect
    .element(screen.getByText("This limit starts counting at its first use."))
    .toBeVisible();
});
