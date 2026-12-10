![An anime character looking down in warm light and making a peace sign in cool light, framed in mint green](assets/banner.png)

# Mint

**Less waste. Same intelligence. Better results.**

Mint is an open-source research project for a model-agnostic agent skill. It aims to reduce input, output and reasoning tokens by cutting redundant work and irrelevant context while preserving or improving accuracy, reliability and code quality.

**Early release.** Mint Core and the optional CLI are available. The benchmark runner can verify its fixtures offline and run matched Codex trials. The project has yet to establish a token savings baseline.

## Where tokens go

Broad searches, full-file reads and oversized tool responses can fill an agent’s context with material it never uses. Reopening the same files or repeating an investigation adds more input. Unnecessary rewrites create extra work to review and verify. A known one-line fix and an ambiguous change across several systems also call for different levels of reasoning.

## Design

- **Targeted retrieval.** Start with the command, error, symbol or record named in the task. Follow confirmed references, ask for narrow tool results and reuse current evidence. Widen the search when a decision remains unresolved.
- **Adaptive effort.** Scale investigation and reasoning with complexity, uncertainty and the consequences of a wrong change. Use host reasoning controls where available and adapt the depth of the workflow across hosts.
- **Focused changes and verification.** Group related edits with their regression tests. Run checks through the affected entry points and repeat affected checks when code, tests or inputs change. Keep the handoff concise and report what was checked.

Mint Core is a portable `SKILL.md`. The optional CLI handles installation, version management, notifications and local measurement outside the skill. Core requires no runtime or account beyond a host that can load Agent Skills. [Mint Core](skills/mint/SKILL.md) · [Tooling](tools/README.md)

## Install as a plugin

The host installs Mint Core and manages its updates. Use one Mint installation per host to avoid duplicate skill entries. The optional Mint CLI is distributed separately.

### Claude Code

```sh
claude plugin marketplace add keirimomiji/Mint
claude plugin install mint@keirimomiji-mint
```

Inside Claude Code, use `/plugin marketplace add keirimomiji/Mint` and `/plugin install mint@keirimomiji-mint`. Start a new session and run `/mint:mint` to invoke the bundled skill. [Claude Code plugins](https://code.claude.com/docs/en/plugins/overview)

### Gemini CLI

```sh
gemini extensions install https://github.com/keirimomiji/Mint
```

Review the install prompt, then restart Gemini CLI. Use `/skills list` to confirm Mint is available and ask Gemini to use it for a task. [Gemini CLI extensions](https://geminicli.com/docs/extensions/)

### Codex

```sh
codex plugin marketplace add keirimomiji/Mint
codex plugin add mint@keirimomiji-mint
```

Start a new session and select Mint through `/skills`. The marketplace also appears in the `/plugins` browser on supported clients. [Codex plugin commands](https://learn.chatgpt.com/docs/developer-commands?surface=cli#codex-plugin)

## Install the skill manually

Download or clone a tagged Mint release and copy `skills/mint/` into the workspace or user skills directory for your host. Antigravity, Codex and Gemini CLI share the workspace path `.agents/skills/mint/SKILL.md`. Claude Code uses `.claude/skills/mint/SKILL.md`. The guide gives per-host paths and activation steps for Antigravity, Claude Code, Codex, Gemini CLI, OpenCode and GitHub Copilot in VS Code. [Standalone installation guide](skills/README.md)

## MCP compatibility

Mint Core applies the same retrieval and verification guidance when the host exposes Model Context Protocol (MCP) tools. It favours task-relevant calls, requests filters where supported and reuses current results. The host manages connections, authentication and approvals. [MCP architecture](https://modelcontextprotocol.io/docs/learn/architecture)

## Install the CLI

The CLI uses Node.js 22 or newer and runs on Windows, macOS and Linux. Install the package from a tagged release, then run `mint install` to detect compatible hosts. Repeat `--agent` to choose a subset. The supported identifiers are `antigravity`, `claude`, `codex` and `gemini`.

```sh
npm install --global https://github.com/keirimomiji/Mint/releases/download/v0.1.2/keirimomiji-mint-0.1.2.tgz
mint install --agent codex --agent claude
mint status
```

From a local checkout, run `npm install --global .` or use `node bin/mint.js` in place of `mint`. On Windows, use `npm.cmd` and `mint.cmd` if PowerShell blocks the `.ps1` shims. Restart or reload the agent to pick up managed file changes. `mint uninstall` removes the managed files and retains local preferences and measurements. `npm uninstall --global @keirimomiji/mint` removes the CLI executable.

### Commands

| Command | Use |
| --- | --- |
| `mint install [--agent HOST]` | Install the bundled Core for detected or selected hosts. |
| `mint update [--channel stable\|experimental]` | Install the latest eligible Core from the selected channel. |
| `mint check` or `mint update --check` | Check releases without installing. Both accept `--channel`. |
| `mint version` | Display the installed Core and CLI versions. |
| `mint status [--json]` | Show managed hosts, enablement and file issues. |
| `mint enable` / `mint disable` | Make Core available or unavailable in new sessions. |
| `mint run HOST [-- HOST_ARGS]` | Launch the host CLI with Mint’s session-start behaviour. |
| `mint stats [--json] [--import CODEX_JSONL]` | View local measurements or import Codex JSONL events. |
| `mint benchmark` | Run offline fixture checks. Use `--agent codex --model MODEL` for live trials. |
| `mint doctor [--repair]` | Check the host, installation, configuration and interrupted changes. |
| `mint config [get KEY \| set KEY VALUE]` | Inspect or change local preferences. |
| `mint autoupdate on` / `mint autoupdate off` | Turn automatic updates on or off. |
| `mint rollback` | Restore the previously installed Core. |
| `mint uninstall` | Remove Mint-managed agent files. |
| `mint help` | Show available commands. |

In Antigravity and Claude Code, `/mint` invokes the skill. CLI-managed Claude Code installations also supply `/mint-status` and `/mint-update`. Gemini CLI installations supply `/mint`, `/mint:status` and `/mint:update`. These admin commands use the host’s custom command mechanism and its shell permissions. The host may make a normal model turn to display the output. Use terminal commands for administration without a model turn. In Codex, select `$mint` or use `/skills` for the skill and use `mint` in the terminal for administration. [Claude Code skills](https://code.claude.com/docs/en/skills) · [Gemini CLI commands](https://geminicli.com/docs/cli/custom-commands/) · [Antigravity skills](https://antigravity.google/docs/skills/) · [Codex skills](https://learn.chatgpt.com/docs/build-skills)

### Notifications and preferences

Mint reports installation, one activation notice per managed launch, new releases, update success or failure, benchmark completion and enablement changes. The launch notice reflects an enabled local installation. The host determines when the skill enters model context. For native launches outside `mint run`, use the host’s normal skill discovery and activation.

| Preference | Default | Options |
| --- | --- | --- |
| `notifications` | `auto` | `auto`, `terminal` or `off`. Set with `mint config set notifications off` to disable notifications. |
| `autoupdate` | `off` | `on` or `off`. Also managed by `mint autoupdate`. |
| `channel` | `stable` | `stable` or `experimental`. |
| `interval-hours` | `24` | Positive number of hours between automatic checks. |
| `stats` | `on` | `on` or `off` for automatic usage recording. Manual imports and benchmark reports are explicit actions. |

Windows uses a WinRT toast when the desktop exposes the Windows PowerShell notification identity. Linux uses `notify-send` with a running desktop notification service. macOS uses `osascript` and the system notification appearance. The mint-green icon is used where the platform accepts it. Desktop settings govern display. SSH, headless sessions and unavailable notification services use short terminal messages. `off` also disables these fallback notices. CLI commands still return their results. [Windows notifications](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/) · [macOS notifications](https://developer.apple.com/library/archive/documentation/LanguagesUtilities/Conceptual/MacAutomationScriptingGuide/DisplayNotifications.html)

### Updates and recovery

Automatic updating is opt-in. `mint run` checks the configured channel when the cached result expires, then applies an available update after the agent exits. There is no daemon or polling during a task. Manual checks reuse results for up to one minute. An explicit `--channel` applies to that command. Use `mint config set channel experimental` to change the default. The experimental channel includes prereleases and stable releases.

Mint downloads Core data from official GitHub releases and verifies the expected repository, asset size and GitHub’s SHA-256 digest before changing managed files. Updates preserve preferences and keep the previous Core. Mint rolls back incomplete file changes on update failure. After an interrupted process, `mint doctor --repair` recovers a pending change once no other operation holds the lock. An explicit `mint rollback` restores the previous Core and holds the skipped release out of automatic updates. Update the optional CLI itself by installing a newer tagged npm package. [Mint releases](https://github.com/keirimomiji/Mint/releases) · [GitHub release asset metadata](https://docs.github.com/en/rest/releases/assets)

### Local statistics

`mint run codex -- exec --json "Your task"` records supported Codex usage fields and wall-clock time without a separate inference request. `mint stats --import events.jsonl` imports an existing Codex event stream. Mint stores aggregate measurements and benchmark reports under `~/.mint` by default. Set `MINT_HOME` to relocate the data and `MINT_AGENT_HOME` to test installation paths under a separate host root. Reports omit prompts, tool arguments and command output. Missing metrics stay unavailable. [Codex JSONL events](https://learn.chatgpt.com/docs/non-interactive-mode)

## Benchmarking

`mint benchmark` runs offline fixture checks without using an agent. Live Codex trials compare the default and Mint conditions with matched task prompts and starting states. Supply a pinned upstream `--ponytail path/to/SKILL.md` to add that comparison. Reports record available token measurements separately from pass rates and save actual paired differences only when both corresponding trials succeed. [Benchmark protocol and examples](benchmarks/README.md) · [Ponytail](https://github.com/DietrichGebert/ponytail)

| Measure | Evaluation |
| --- | --- |
| Token consumption | Host-reported input, output and reasoning usage per run where available, including skill and tool context in the reported input. |
| Task success | Share of attempts that meet the acceptance criteria, with failures and timeouts included. |
| Execution time | Wall-clock time from task submission through completion or termination. |
| Tool calls | Counts of recognised Codex tool events and exact repeats where the arguments are present in the trace. |
| Regressions | Previously passing checks that fail after the task. |
| Output quality | Separate blind review for correctness, completeness, clarity and maintainability in published studies. |

Interpret token and time savings alongside success, regressions and quality. Include the outcomes of failed runs and flag missing measurements.

## Roadmap

- [x] Establish the repository scaffold and draft the benchmark protocol.
- [x] Ship a portable skill, local CLI and a pilot benchmark runner.
- [ ] Validate installation and MCP workflows across target hosts.
- [ ] Expand the fixture suite and publish repeatable comparisons with their limitations.

## Contributing

Open an issue with a reproducible example of wasted context, duplicate work or a missed check. Include the agent and model versions, the task, and the expected behaviour. Pull requests should explain the change and how it was verified. For benchmark contributions, include the run configuration and shareable measurements. [GitHub Issues](https://github.com/keirimomiji/Mint/issues)

## Licence

Mint’s original material is released under the MIT Licence. The supplied banner artwork remains subject to its original rights. [Licence text](LICENSE)

Maintained by [keirimomiji](https://github.com/keirimomiji).
