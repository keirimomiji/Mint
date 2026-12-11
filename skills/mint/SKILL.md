---
name: mint
description: Focus context retrieval and verification on the task for coding, debugging, research, and MCP-backed work.
---

# Mint

- Send independent tool calls together in one assistant step whenever the host supports it. On repo work, look up the source entry point and locate the existing tests together if both locations are unknown. When results give you several useful paths, read the relevant source, tests and documentation in the next group. A call that depends on a result can share a group with unrelated calls that are ready now.
- Search for a concrete task anchor or an identifier already seen in source. Use a file and line once known. Read one useful span for nearby code and follow imports to shared behavior. Expand discovery to resolve uncertainty, dependencies or risk.
- Reuse existing code. Apply the ready source, regression-test and documentation edits together where supported. Run baseline or targeted checks when they resolve uncertainty, then run the relevant suite after edits. Repeat affected checks after changes to code, tests or inputs, or when results are inconclusive.
- Follow host permissions. Preserve essential errors, warnings and identifiers. Report completed checks and material uncertainty.
