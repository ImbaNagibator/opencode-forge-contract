# opencode-forge-contract

A spec-lock plugin for [OpenCode](https://opencode.ai) v2. Lock a short spec and its acceptance criteria for the current session, and the agent cannot honestly call the task done until every criterion is checked with evidence.

Part of the **Forge** family:

- [`opencode-forge-lessons`](https://github.com/ImbaNagibator/opencode-forge-lessons) — project lessons learned from corrections
- [`opencode-forge-contract`](https://github.com/ImbaNagibator/opencode-forge-contract) — spec-locked acceptance criteria (this repo)
- [`opencode-forge-pilot`](https://github.com/ImbaNagibator/opencode-forge-pilot) — live session supervision panel
- [`opencode-forge-graph`](https://github.com/ImbaNagibator/opencode-forge-graph) — local TS/JS code graph; when a contract is active it requires `forge_graph` impact before checking criteria
- [`opencode-forge-verify`](https://github.com/ImbaNagibator/opencode-forge-verify) — runs checks and writes evidence onto criteria only when the command exits 0
- [`opencode-forge-method`](https://github.com/ImbaNagibator/opencode-forge-method) — skill pack (plan, TDD, debug, review, finish, handoff, UI accessibility) wired into the Forge plugins
- [`opencode-forge-crew`](https://github.com/ImbaNagibator/opencode-forge-crew) — role subagents, `/crew-*` commands, enforced destructive-command guard and edit freeze

Each package is independent; install only what you need. `opencode-forge-pilot` reads the state created by this package to show contract progress in its panel.

## What it does

**1. The agent records a contract.** The server part registers the `forge_contract` tool:

| Action | What it does |
|---|---|
| `open` | Locks `spec` + `criteria` (array of strings) for the current session. Refuses to overwrite an active contract unless `replace: true`. |
| `add` | Appends a criterion (`text`). |
| `check` | Checks criterion `index` (1-based) on/off. **Checking on requires non-empty `evidence`**: what was actually verified (test, command, file, result). |
| `status` | Prints the spec, progress and full checklist. |
| `close` | Closes the contract — **only if every criterion is checked**. Otherwise returns the list of unchecked criteria. |
| `cancel` | Abandons and removes the contract. |

**2. The contract stays in front of the model.** While a contract is active, a `context` hook appends it to the system instructions of every request for that session, with an explicit rule: do not claim the task is complete while any criterion is unchecked; verify each criterion and record evidence via `forge_contract`. The block is size-limited and notes any criteria omitted from the prompt (the tool always returns the full list).

**3. You can review and toggle criteria in the TUI.**

- `/contract` (or palette → **Forge Contract: review or toggle criteria**) — shows the active contract's criteria with checkboxes, lets you view the spec, and toggles a criterion. Marking one as done from the TUI records `evidence: "confirmed by user"`.
- Palette → **Forge Contract: add criterion** — add a criterion without asking the agent.
- In the prompt footer, an active contract shows a compact `contract 2/4` indicator.

The contract is scoped to one session (`sessionID`); other sessions and subagents do not inherit it.

## Install

The packages are not published to npm yet. Clone the repo and point OpenCode at the package directory:

```bash
git clone https://github.com/ImbaNagibator/opencode-forge-contract.git ~/src/opencode-forge-contract
cd ~/src/opencode-forge-contract
npm install
```

Then add the absolute path to `opencode.json` (or `opencode.jsonc`) — global (`~/.config/opencode/opencode.json`) or project-local:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/Users/you/src/opencode-forge-contract"
  ]
}
```

Config reloads live; no restart is needed. Run `/contract` to verify the TUI part loaded.

For local development you can also link the folder into a project:

```bash
mkdir -p .opencode/plugins
ln -s /Users/you/src/opencode-forge-contract .opencode/plugins/opencode-forge-contract
```

### Use it

Ask the agent something like:

> Lock a contract for this task: add rate limiting to the login endpoint. Criteria: returns 429 after 5 attempts per minute, covered by an integration test, documented in README.

Or simply tell it to open a contract with your acceptance criteria. While the contract is active, the agent is expected to check criteria off only with evidence.

## State

Everything lives in the project directory:

```text
<project>/.opencode/forge/contracts.json
```

The project root is the nearest ancestor containing `.git` or `.opencode` (falling back to the current directory), so starting OpenCode in a subdirectory uses the same file. Writes are atomic (temp file + rename).

```jsonc
{
  "version": 1,
  "contracts": {
    "ses_abc123": {
      "sessionID": "ses_abc123",
      "spec": "Add rate limiting to the login endpoint.",
      "criteria": [
        {
          "id": "c1",
          "text": "Returns 429 after 5 attempts per minute",
          "done": true,
          "evidence": "test/auth/rate-limit.test.ts: 3 passed",
          "checkedAt": 1766400000000
        },
        { "id": "c2", "text": "Covered by an integration test", "done": false }
      ],
      "createdAt": 1766400000000,
      "updatedAt": 1766400000000
    }
  }
}
```

A closed contract stays in the file with `closedAt` set; it is no longer injected into requests and a new contract can be opened for the same session. Delete the file to reset everything.

## Limits and notes

- `spec` max 4000 characters; `criterion` max 300; `evidence` max 500; at most 30 criteria.
- Duplicate criteria (same text ignoring whitespace/case) are rejected or skipped on open.
- The enforcement is prompt + tool-level: the context block tells the model not to declare completion early, and `close` refuses to succeed with unchecked criteria. It does not block the model from writing text — it makes "done" mean a closed contract.
- State is file-based, so the TUI and the OpenCode server are expected to share a filesystem (local sessions). Remote-server setups are not supported yet.
- The TUI polls the state file every 1.5 seconds while a TUI is open.

## Development

```bash
npm install
npm run typecheck
npm test
```

`src/contract.ts` contains all pure logic (validation, checklist rules, formatting) and is covered by `node --test`. `src/index.ts` is the server part (`@opencode/plugin`), `src/tui.tsx` is the TUI part (`@opencode/plugin/tui`).

## License

MIT
