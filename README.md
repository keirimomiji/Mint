![An anime character looking down in warm light and making a peace sign in cool light, framed in mint green](assets/banner.png)

# Mint

**Less waste. Same intelligence. Better results.**

Mint is an open-source research project for a model-agnostic agent skill. It aims to reduce input, output and reasoning tokens by cutting redundant work and irrelevant context while preserving or improving accuracy, reliability and code quality.

**Early-stage project.** The repository contains the scaffold and a proposed benchmark protocol. The skill, integrations, installer and initial benchmark runs are planned.

## Where tokens go

Broad searches, full-file reads and oversized tool responses can fill an agent’s context with material it never uses. Reopening the same files or repeating an investigation adds more input. Unnecessary rewrites create extra work to review and verify. A known one-line fix and an ambiguous change across several systems also call for different levels of reasoning.

## Proposed design

- **Targeted retrieval.** Start with the relevant entry points, symbols and records. Ask for narrow tool results and reuse earlier findings while they are current. Widen the search when the evidence calls for it.
- **Adaptive effort.** Scale investigation and reasoning with complexity, uncertainty and the consequences of a wrong change. Use host reasoning controls where available and adapt the depth of the workflow across hosts.
- **Focused changes and verification.** Reuse existing code, keep edits within the task, and choose checks that cover the affected behaviour. Expand verification when dependencies or regression risk warrant it. Keep the handoff concise and report what was checked.

The intended architecture is a short, portable `SKILL.md`, with supporting material loaded on demand. Host-specific packaging and benchmark tooling would be optional. [Skill directory](skills/README.md) · [Tooling directory](tools/README.md)

## Agent compatibility

Initial validation targets are Codex, Claude Code and Gemini CLI versions that support Agent Skills. Other hosts are candidates if they can load a portable skill and provide the tools required by the task. Compatibility will be recorded per host and version after testing. [Codex skills](https://developers.openai.com/codex/skills/) · [Claude Code skills](https://code.claude.com/docs/en/skills) · [Gemini CLI skills](https://geminicli.com/docs/cli/skills/) · [Agent Skills specification](https://agentskills.io/specification)

## MCP compatibility

Mint is designed to use tools and resources exposed by the host through the Model Context Protocol (MCP). It would favour task-relevant calls, request filters or smaller responses when supported, and reuse current results. Authentication, permissions and approvals stay with the host. The same working principles apply to built-in tools. [MCP architecture](https://modelcontextprotocol.io/docs/learn/architecture)

## Installation and updates

The first preview is planned as a tagged skill directory installed through each host’s documented skill flow. Updates would use newer tags, with earlier tags available for pinning and rollback. Host-native distribution may follow once supported installations have been verified.

## Benchmarking

The proposed benchmark compares the default agent, the agent with a pinned Ponytail release, and the agent with a pinned Mint revision. Run all three conditions within the same host and model using the same prompt, starting state, tool access and limits. Repeat trials in fresh sessions and score them against criteria set in advance. [Benchmark protocol](benchmarks/README.md) · [Ponytail](https://github.com/DietrichGebert/ponytail)

| Measure | Planned evaluation |
| --- | --- |
| Token consumption | Host-reported input, output and reasoning usage per run where available, including skill and tool context in the reported input. |
| Task success | Share of attempts that meet the acceptance criteria, with failures and timeouts included. |
| Execution time | Wall-clock time from task submission through completion or termination. |
| Tool calls | Counts by tool and purpose, including repeated calls and errors. |
| Regressions | Previously passing checks that fail after the task. |
| Output quality | Blind review for correctness, completeness, clarity and maintainability where applicable. |

Interpret token and time savings alongside success, regressions and quality. Include the outcomes of failed runs and flag missing measurements.

## Roadmap

- [x] Establish the repository scaffold and draft the benchmark protocol.
- [ ] Draft the portable skill and test it on tasks of different complexity.
- [ ] Validate installation and MCP workflows across target hosts.
- [ ] Run the matched comparisons and publish the results and limitations.
- [ ] Tag the first preview and document installation, updates and rollback.

## Contributing

Open an issue with a reproducible example of wasted context, duplicate work or a missed check. Include the agent and model versions, the task, and the expected behaviour. Pull requests should explain the change and how it was verified. For benchmark contributions, include the run configuration and shareable measurements. [GitHub Issues](https://github.com/keirimomiji/Mint/issues)

## Licence

Mint’s original material is released under the MIT Licence. The supplied banner artwork remains subject to its original rights. [Licence text](LICENSE)

Maintained by [keirimomiji](https://github.com/keirimomiji).
