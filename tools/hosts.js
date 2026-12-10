import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';

export const HOSTS = {
  codex: { directory: '.agents', package: '@openai/codex' },
  claude: { directory: '.claude', package: '@anthropic-ai/claude-code' },
  gemini: { directory: '.gemini', package: '@google/gemini-cli' },
  antigravity: { directory: join('.gemini', 'config'), executable: 'agy' },
};

export function hostRoot(agent, env = process.env) {
  const home = env.MINT_AGENT_HOME || homedir();
  if (agent === 'claude' && !env.MINT_AGENT_HOME && env.CLAUDE_CONFIG_DIR) {
    return resolve(env.CLAUDE_CONFIG_DIR);
  }
  return resolve(home, HOSTS[agent].directory);
}

export function hostFiles(agent, root) {
  const files = [{ path: join(root, 'skills', 'mint', 'SKILL.md'), kind: 'skill' }];
  if (agent === 'claude') {
    for (const [name, command] of [['mint-status', 'status'], ['mint-update', 'update']]) {
      files.push({
        path: join(root, 'commands', `${name}.md`),
        content: `---\ndescription: Run Mint ${command} locally.\ndisable-model-invocation: true\nallowed-tools: Bash(mint ${command})\n---\n\n!\`mint ${command}\`\n\nShow the result briefly.\n`,
      });
    }
  }
  if (agent === 'gemini') {
    for (const [name, command] of [['mint.toml', 'help'], ['mint/status.toml', 'status'], ['mint/update.toml', 'update']]) {
      files.push({
        path: join(root, 'commands', name),
        content: `description = "Run Mint ${command} locally."\nprompt = "Show this Mint CLI result briefly. !{mint ${command}}"\n`,
      });
    }
  }
  return files;
}

async function accessible(path, mode = constants.F_OK) {
  try {
    await access(path, mode);
    return true;
  } catch {
    return false;
  }
}

export async function agentCommand(agent, env = process.env, platform = process.platform) {
  const { executable = agent, package: packageName } = HOSTS[agent];
  const pathEntries = (env.PATH || env.Path || '').split(delimiter).filter(Boolean);
  for (const directory of pathEntries) {
    if (platform !== 'win32') {
      const command = resolve(directory, executable);
      if (await accessible(command, constants.X_OK)) return [command];
      continue;
    }
    const native = resolve(directory, `${executable}.exe`);
    if (await accessible(native)) return [native];
    if (!packageName || !await accessible(resolve(directory, `${executable}.cmd`))) continue;
    // Resolve standard npm shims to JavaScript so user arguments never go through cmd.exe.
    const packageRoot = resolve(directory, 'node_modules', packageName);
    try {
      const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
      const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[agent];
      if (typeof bin !== 'string') continue;
      const entry = resolve(packageRoot, bin);
      const child = relative(packageRoot, entry);
      if (child && !child.startsWith('..') && !isAbsolute(child) && await accessible(entry)) {
        return [process.execPath, entry];
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return null;
}

export async function detectedHosts() {
  const found = await Promise.all(Object.keys(HOSTS).map(async (agent) => {
    return (await accessible(hostRoot(agent)) || await agentCommand(agent)) ? agent : null;
  }));
  return found.filter(Boolean);
}

export function runProcess([file, ...prefix], args, { cwd, env, timeout, stdout, stderr, stdin = 'inherit' } = {}) {
  const child = spawn(file, [...prefix, ...args], {
    cwd, env, stdio: [stdin, stdout ? 'pipe' : 'inherit', stderr ? 'pipe' : 'inherit'],
  });
  if (stdout) stdout(child.stdout);
  if (stderr) stderr(child.stderr);
  return new Promise((resolveResult, reject) => {
    let timedOut = false;
    const timer = timeout && setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      const signals = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
      resolveResult({ code: timedOut ? 124 : code ?? signals[signal] ?? 1, timedOut });
    });
  });
}
