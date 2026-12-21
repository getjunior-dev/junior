# Telemetry

Junior sends anonymous usage counts, never your code or messages. They tell us how many people install Junior, how many come back, and which features get used, so we know what to build next.

## Turn it off

Any one of these:

- **Settings → Privacy** → Share anonymous usage, off.
- `junior telemetry off` (and `junior telemetry` to see where it stands).
- `JUNIOR_TELEMETRY=0` or `DO_NOT_TRACK=1` in the environment Junior runs in. Set either when you run the install line and the installer turns it off for you.

Turning it off stops sending at once. Nothing is sent to say it was turned off.

It is also off, always, in a source checkout (`npm run dev`), in CI, and in any build without our project key (a fork, a local build).

## See what was sent

Every event is written to `~/.junior/telemetry.log` before it goes out. Settings → Privacy shows the newest ones.

## What is sent

Every event carries a random install id, made on your Mac (`~/.junior/telemetry.json`). It is not tied to your account, your email or your Mac's hardware. Each event also carries Junior's version, its release channel, macOS's version and the CPU type.

| Event | When | Properties |
|---|---|---|
| `app_installed` | First start of a new install | none |
| `app_active` | First time Junior is opened in a day | where: app, web, phone, mini |
| `app_updated` | First start on a new version | from and to version |
| `onboarding_step` | A step of the first-run tour is shown | meet, team, setup, done |
| `account_signed_up` | An account is made | none |
| `provider_connected` | An agent is connected, first time only | claude, codex, gemini, grok |
| `source_connected` | A source is connected, first time only | github, slack, linear, mcp |
| `thread_started` | A chat or thread starts | started by: you, Junior, a routine; agent; model |
| `turn_finished` | A turn ends | done or error; length in buckets (under 1 min … over 1 h); agent |
| `message_sent` | You send a message | where: DM, channel, thread, chat, mini chat |
| `handoff` | You hand an item to Junior | your PR, a review, other |
| `routine_created` | A routine is drafted | thread or scan |
| `routine_enabled` | A routine is turned on | thread or scan |
| `routine_run` | A routine run ends | reported, nothing new, error |
| `channel_created` | A channel is made | none |
| `feature_used` | A feature is used | voice, mini chat, browser, ultracode |

A model is sent only if it is a public model id (`claude-…`, `gpt-…`, `gemini-…`, `grok-…`). Any other model name is sent as `other`.

## What is never sent

Prompts, messages, replies, code, diffs, file names or paths, repo, branch or PR names, channel names, MCP server names, routine instructions, error messages, emails, account ids, tokens, IP addresses and location.

This is enforced in code, not by convention: [`core/telemetry/events.ts`](core/telemetry/events.ts) lists every event and every value it may carry. Anything not on that list is dropped before it leaves your Mac, and `test/telemetry.test.ts` checks that no property can hold free text.

## Where it goes

[PostHog](https://posthog.com) Cloud (US). Events are sent with no person profile and no location lookup, and the project discards IP addresses. Only the daemon sends; the app's pages load no analytics script.
