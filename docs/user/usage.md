# Usage and limits

Open **Usage** (`mod+u`) and enable **Show in Usage** for each provider you want scanned under **Settings → Providers**. This allows reading local history and, for some providers, sign-in data. Costs estimate API prices and can differ from your bill. `/wrapped` shows your year.

Scanned transcript cache defaults to 92 days (`usageHistoryRetentionDays` in `userdata/settings.json`), while saved usage history keeps recorded totals without an expiration date.

## Historical reports

Open **Usage → Usage calculation** and choose **API cost** or **Tokens**. **Last year**, **All time**, and **Custom** ranges read the saved history, so they include usage whose transcripts are gone. Above the chart, switch between **Line**, **Daily bars** (**Hourly bars** in the past 24 hours; **Daily** or **Hourly** on mobile), and **Cumulative** views. The bars mark the complete days you used least and most and how many had no usage. The model breakdown groups models by provider.

**Settings → Connections → Environments → Usage synchronization** shows saved copies and lets you choose **Synchronize now** across connected environments.

## Inspect one thread

On web and desktop, the thread details card shows an estimated cost for the thread and its subagents; select it or choose **View usage** / **View tasks** in a thread's menu to open the **Tasks & usage** side panel.

## Read usage from the CLI

Run these commands on the machine hosting your T3 Code server. Each prints one JSON object for the running local environment. Use `--base-dir /path/to/t3-home` or `T3CODE_HOME` to select another local server.

```sh
t3 usage limits
t3 usage tokens
t3 usage cost --since 2026-09-01 --until 2026-09-26
```

`limits` reads cached quotas, counts duplicate accounts once, and reports remaining percentages, reset times, and when each account was checked. HTTP quotas appear under `quotaSources`. Check `notices` for failed readings. The command never refreshes providers or spends reset credits.

Dates are inclusive UTC. Check `unpricedRecords` for missing prices and `accessRequests` for providers awaiting permission.

## Custom model prices and filtering

- In **Usage**, use the environment and provider filters to choose which environments and providers to include. Open the environment menu and select **Model prices** to set prices per million tokens or map a model alias to another model. You can also click **Set price** on an unpriced model.
- **Filter models**: Add `usageModelFilter` to `<t3-home>/userdata/settings.json` (applied before **Map to**):

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

## Subscription limits

**Usage → Limits** pools subscription quotas per provider across the selected environments, providers, and hubs (deduplicating the same account signed in on multiple machines). Choose **Chart** to compare recorded quota use with the pace that would use the allowance by its reset. Dots mark recorded readings. When there’s no reading from the start of the cycle, the line connects 0% at the start to the first reading.

Use `/usage-limits` for the current model or enable **Settings → Appearance → Thread details → Usage limits** (web/desktop). Pure API keys rarely report quotas. Antigravity can count the same Google account once per environment. **Use reset** spends banked Codex or Claude reset credits where supported.

## Connect a CLIProxyAPI hub

Open **Settings → Providers → Usage sources → Add source → CLIProxyAPI hub** (**Add usage source** on mobile), choose the environment, and enter the hub URL and management key. Pools Codex, Claude, and Grok accounts under **Usage → Limits** (including Codex **Use reset**). Configure the provider's endpoint to the same URL if you want threads to display that hub's limits.

If Claude threads run through the hub, also [set it up to keep Claude's prompt cache](./providers-claude.md#openrouter-and-local-routers).

## Connect an HTTP quota source

Open **Settings → Providers → Usage sources → Add source → HTTP quota source** (**Add usage source** on mobile) with a GET endpoint (and optional bearer token) returning:

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

`kind` is `session`, `weekly`, `monthly`, or `other`. Setting `providerInstanceId` binds the quota windows to that instance's thread details card.
