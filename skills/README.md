# Install Mint Core

Claude Code, Gemini CLI and Codex can install this skill through their native plugin or extension manager. [Plugin installation commands](../README.md#install-as-a-plugin)

Mint Core is the `mint/` directory in this folder. Download a tagged release or clone the repository at the tag you want. Copy the entire directory into one of the skills locations below so the resulting file is `mint/SKILL.md`. Use the workspace path to share Mint with a project, or the user path to make it available across your projects. Restart or reload the host after copying it. [Mint releases](https://github.com/keirimomiji/Mint/releases)

| Host | Workspace path | User path | Activation |
| --- | --- | --- | --- |
| Google Antigravity app and CLI | `.agents/skills/mint/` | `~/.gemini/config/skills/mint/` | Use `/mint`. [Antigravity](https://antigravity.google/docs/skills/) |
| Claude Code | `.claude/skills/mint/` | `~/.claude/skills/mint/` | Use `/mint`. [Claude Code](https://code.claude.com/docs/en/skills) |
| OpenAI Codex | `.agents/skills/mint/` | `~/.agents/skills/mint/` | Use `$mint` or select Mint in `/skills`. [Codex](https://learn.chatgpt.com/docs/build-skills) |
| Gemini CLI | `.agents/skills/mint/` or `.gemini/skills/mint/` | `~/.gemini/skills/mint/` | Reload and confirm with `/skills list`, then ask Gemini to use Mint. [Gemini CLI](https://geminicli.com/docs/cli/skills/) |
| OpenCode | `.opencode/skills/mint/` | `~/.config/opencode/skills/mint/` | Ask OpenCode to use Mint. [OpenCode](https://opencode.ai/docs/skills/) |
| GitHub Copilot in VS Code | `.github/skills/mint/` | Follow your VS Code skill location settings. | Select the skill in chat or ask the agent to use it. [VS Code Agent Skills](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) |

On Windows, `~` in the table corresponds to your user profile folder. A workspace example for hosts that read `.agents/skills/` follows. Run it from the target project and replace the source with your Mint checkout path.

```powershell
New-Item -ItemType Directory -Force .agents/skills/mint | Out-Null
Copy-Item C:/path/to/Mint/skills/mint/SKILL.md .agents/skills/mint/SKILL.md
```

```sh
mkdir -p .agents/skills/mint
cp /path/to/Mint/skills/mint/SKILL.md .agents/skills/mint/SKILL.md
```

Mint follows the Agent Skills format, so other compatible hosts can use the same directory in their documented skills location. Prefer one Mint copy per host to avoid precedence surprises. To update a manual installation, replace it with `mint/` from a newer tag. To uninstall it, remove the Mint directory you copied. [Agent Skills specification](https://agentskills.io/specification)

Manual installation provides the skill alone. For managed installation, notifications, release checks and local statistics, use the optional CLI. [CLI installation](../README.md#install-the-cli)
