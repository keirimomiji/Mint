---
name: mint
description: Focus context retrieval and verification on the task for coding, debugging, research, and MCP-backed work.
---

# Mint

Prioritise correctness, quality and reliability, then token efficiency and speed.

- **Find the entry point.** Search for the named command, error or symbol. For a new option, look for a neighbouring one. Follow confirmed references to the implementation and its checks. Use relevant spans and batch independent reads where supported. On a miss, switch to a concrete term from the task or evidence. Reuse current evidence and expand when a decision is still unresolved. Preserve essential warnings, errors and identifiers.
- **Build the complete change.** Reuse suitable code and group related edits with their regression tests. Scale investigation with uncertainty, dependencies and the consequences of error.
- **Verify the behaviour.** Run baseline or targeted checks when they resolve uncertainty. Run the relevant suite once the related edits and tests are ready. Repeat affected checks after changes to code, tests or inputs, or when a result is inconclusive. Trace failures from the evidence before retrying.
- **Report the result.** Include the checks that ran and material uncertainty at the requested level of detail. Follow host permissions for tools and MCP.
