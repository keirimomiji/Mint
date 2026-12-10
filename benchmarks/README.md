# Benchmark protocol

Mint includes an offline check of the benchmark harness and a Codex runner for initial matched trials. Published efficiency claims require a broader, repeated evaluation under the protocol below.

## Run the suite

```sh
mint benchmark
mint benchmark --agent codex --model MODEL --repeats 3
mint benchmark --agent codex --model MODEL --task shipping --ponytail /path/to/ponytail/SKILL.md
```

Replace `MODEL` with a model your Codex CLI can access. The offline command verifies that fixtures fail before the expected edit and pass afterward. Live runs use your Codex credentials and consume the host’s normal usage allowance. The starter tasks are `shipping`, a configuration fix, and `retention`, a multi-file change. Each trial gets a fresh fixture, a workspace-write sandbox, and the same task prompt and model. The harness runs acceptance checks by reading JSON files. It never runs fixture code.

Reports are saved in `~/.mint/benchmarks/` or under `MINT_HOME`, with per-trial outcomes, wall-clock time, tool observations and available usage. Token comparisons between Mint and default are reported only for matching trials where both succeed and report totals. Zero matching pairs means there is no comparable token result. The optional Ponytail arm reads an upstream `SKILL.md` you provide. Record the upstream tag alongside the digest in the report when publishing results.

The live runner requires Codex support for `exec --json`, `--ephemeral`, `--ignore-user-config` and writable fixture sessions. It suppresses the identifiable user-level Mint and Ponytail copies during comparisons. Managed host policies can still restrict tools or discovery, so verify the environment before drawing conclusions. The runner does not produce blind-review quality scores or provider costs.

## Comparison groups

| Group | Configuration |
| --- | --- |
| Default | The host’s standard agent workflow with optional skills disabled. |
| Ponytail | The same host and model, with a pinned upstream Ponytail SKILL.md supplied to the runner. |
| Mint | The same host and model, with a pinned Mint revision. |

Compare groups within each supported host and model pair. Record the host version, model identifier, skill revision, activation method and effective settings. Keep model controls fixed for the main comparison. If host-specific reasoning controls are part of a later Mint configuration, evaluate that configuration separately and report its settings.

For a skill revision, keep the repository snapshot, task, tools and acceptance checks fixed. Inspect missed searches, lines returned and cached input alongside call counts. Use the source and test state at each test run to identify which reruns verified new changes.

## Tasks and trial design

1. Build a task set spanning small fixes, ambiguous investigations, multi-file changes and work with MCP-connected applications. Define the acceptance criteria, regression checks and quality rubric before running the comparisons. Use a development task set and hold out the tasks used for the published comparison.
2. Give each group the same prompt, repository or fixture snapshot, available tools, permissions and limits on time and turns. Use resettable MCP fixtures backed by the same data across groups. Establish which regression checks pass on the starting snapshot.
3. Run repeated, matched trials in fresh sessions and from clean snapshots. Randomise the order of the groups within each task and repeat. Record cache conditions and provider errors where observable. Keep failures, timeouts and retries in the trial record.

## Measurements

| Measure | Record |
| --- | --- |
| Tokens | Sum host-reported usage across the run, including retries. Record input, output, cached input and reasoning breakdowns where exposed. Skill instructions and tool results contribute when included in reported input. Some hosts include reasoning in output and cached input in input. Record those as breakdowns without double-counting them. Mark unreported fields unavailable. |
| Task success | Score each attempt against fixed acceptance criteria and task-specific checks. Timeouts and unfinished tasks count as unsuccessful. |
| Execution time | Measure wall-clock time from prompt submission to termination, including tool wait time, retries and verification performed by the agent. |
| Tool calls | Count attempted calls by tool, including MCP calls, repeats and errors. Record trace coverage and how repeated calls are identified. |
| Regressions | Count baseline checks that pass on the original snapshot and fail after the run. Report the affected checks and the share of runs with a regression. |
| Output quality | Have reviewers grade deliverables with group labels hidden. Score correctness, completeness, clarity and, for code, maintainability. Use a shared 0–2 scale per dimension for insufficient, adequate and strong work. Record missing deliverables and how they are scored. |

## Analysis and reporting

- Set the sample size, primary token measure, and acceptable margins for task success, regressions and quality before the published runs. Apply those margins when interpreting a token reduction against each baseline.
- Publish per-group success and regression rates, quality scores, and distributions for tokens, time and tool calls. Estimate paired differences with uncertainty intervals that account for repeated trials on the same task. Report usable sample counts and missing telemetry for each metric.
- Divide total measured tokens from successful and unsuccessful attempts by the number of successful attempts with measurements. Also report paired token differences on trials where both compared groups succeed to show the cost of comparable outcomes. Compare token counts within a host and model pair because tokenisation and accounting vary across providers.
- Publish task definitions, version pins, run settings, scoring rules and sanitised per-trial measurements. Keep raw traces local under `benchmarks/runs/` when they contain private data.
