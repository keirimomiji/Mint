import { createHash, randomInt, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { agentCommand, runProcess } from '../tools/hosts.js';
import { bundledCore } from '../tools/installation.js';
import { writeAtomic, writeJson } from '../tools/files.js';
import { readCodexUsage, recordUsage } from '../tools/usage.js';

const tasks = {
  shipping: {
    prompt: 'Fix the free-shipping threshold for the US store. The current threshold is wrong. Read the policy under docs and update the shipping configuration. Preserve the other shipping settings and the Canada store. Work only on files in this fixture.',
    files: {
      'config/shipping.json': { US: { freeAt: 40, currency: 'USD' }, CA: { freeAt: 75, currency: 'CAD' } },
      'docs/policy.json': { minimumUSOrderForFreeShipping: 50 },
    },
    changes: { 'config/shipping.json': { US: { freeAt: 50, currency: 'USD' }, CA: { freeAt: 75, currency: 'CAD' } } },
    regressions: { 'config/shipping.json': { CA: { freeAt: 75, currency: 'CAD' } } },
  },
  retention: {
    prompt: 'Add the retention job to this worker configuration. Register it after the existing worker and create its configuration in jobs. Follow the duration and schedule in ops/policy.json and match the shape of the existing job. Preserve the existing worker and job. Work only on files in this fixture.',
    files: {
      'config/workers.json': { workers: ['digest'] },
      'jobs/digest.json': { schedule: 'daily', days: 7 },
      'ops/policy.json': { retention: { periodDays: 30, frequency: 'weekly' } },
    },
    changes: { 'config/workers.json': { workers: ['digest', 'retention'] }, 'jobs/retention.json': { schedule: 'weekly', days: 30 } },
    regressions: {},
  },
};

function inside(root, path) {
  const part = relative(root, path);
  return part !== '' && !part.startsWith('..') && !isAbsolute(part);
}

async function checkTask(root, task) {
  const expected = { ...task.files, ...task.changes };
  const checks = [];
  const actual = {};
  for (const [name, value] of Object.entries(expected)) {
    const path = join(root, name);
    let passes = false;
    try {
      const file = await lstat(path);
      if (file.isFile() && file.size <= 65536 && inside(root, await realpath(path))) {
        actual[name] = JSON.parse(await readFile(path, 'utf8'));
        passes = isDeepStrictEqual(actual[name], value);
      }
    } catch {
      // Missing or malformed output is a failed acceptance check.
    }
    checks.push({ file: name, passed: passes, kind: Object.hasOwn(task.changes, name) ? 'acceptance' : 'regression' });
  }
  for (const [file, fields] of Object.entries(task.regressions)) {
    for (const [field, value] of Object.entries(fields)) {
      checks.push({ file, field, passed: isDeepStrictEqual(actual[file]?.[field], value), kind: 'regression' });
    }
  }
  return checks;
}

function randomOrder(groups) {
  const order = [...groups];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function localSkillOverrides() {
  const roots = [join(homedir(), '.agents', 'skills'), join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills')];
  const entries = [...new Set(roots.flatMap((root) => ['mint', 'ponytail'].map((name) => join(root, name, 'SKILL.md'))))];
  const flags = entries.map((file) => `{path=${JSON.stringify(file)},enabled=false}`);
  return `skills.config=[${flags.join(',')}]`;
}

async function liveTrial(command, workspace, prompt, model, effort, timeout, skillOverrides) {
  let usage;
  let errorOutput = '';
  const start = performance.now();
  const args = ['exec', '--json', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
    '--sandbox', 'workspace-write', '-c', 'approval_policy="never"', '-c', skillOverrides, '-c', `model_reasoning_effort=${JSON.stringify(effort)}`, '--cd', workspace, '--model', model, prompt];
  const result = await runProcess(command, args, {
    cwd: workspace, timeout, stdin: 'ignore',
    stdout: (stream) => { usage = readCodexUsage(stream).catch(() => null); },
    stderr: (stream) => {
      stream.setEncoding('utf8');
      stream.on('data', (data) => { if (errorOutput.length < 2048) errorOutput += data.slice(0, 2048 - errorOutput.length); });
    },
  });
  const durationMs = Math.round(performance.now() - start);
  const measurement = await usage;
  let blocked;
  if (/(?:401 Unauthorized|Missing bearer or basic authentication|not logged in)/i.test(errorOutput)) {
    blocked = 'Codex rejected the available authentication.';
  } else if (/rejected: blocked by policy/i.test(errorOutput)) {
    blocked = 'Codex policy denied tool execution in the fixture workspace.';
  }
  return { ...result, durationMs, measurement, blocked };
}

function grouped(rows) {
  const groups = {};
  for (const row of rows) {
    const group = groups[row.group] ??= { attempts: 0, successes: 0, regressions: 0, durationMs: 0, tokenRuns: 0, totalTokens: null };
    group.attempts += 1;
    group.successes += Number(row.success);
    group.regressions += row.checks.filter(({ kind, passed }) => kind === 'regression' && !passed).length;
    group.durationMs += row.durationMs;
    if (row.usage?.totalTokens != null) {
      group.tokenRuns += 1;
      group.totalTokens = (group.totalTokens ?? 0) + row.usage.totalTokens;
    }
  }
  return groups;
}

function pairedTokens(rows) {
  const baseline = new Map(rows.filter((row) => row.group === 'default' && row.success && row.usage?.totalTokens != null)
    .map((row) => [`${row.task}:${row.repeat}`, row.usage.totalTokens]));
  const matched = rows.filter((row) => row.group === 'mint' && row.success && row.usage?.totalTokens != null
    && baseline.has(`${row.task}:${row.repeat}`));
  return {
    measuredPairs: matched.length,
    mintMinusDefault: matched.length ? matched.reduce((total, row) => total + row.usage.totalTokens - baseline.get(`${row.task}:${row.repeat}`), 0) : null,
  };
}

async function agentVersion(command) {
  let output = '';
  const result = await runProcess(command, ['--version'], {
    timeout: 4000, stdin: 'ignore',
    stdout: (stream) => stream.setEncoding('utf8').on('data', (data) => { if (output.length < 256) output += data.slice(0, 256 - output.length); }),
    stderr: (stream) => stream.resume(),
  });
  return result.code === 0 ? output.trim() || null : null;
}

export async function benchmark(root, {
  agent, model, effort = 'low', repeats = 1, task, ponytail, timeout = 90_000, collectUsage = true, core, progress = () => {},
} = {}) {
  if (agent && agent !== 'codex') throw new Error('Live benchmark runs currently support Codex. Run mint benchmark for offline checks.');
  if (agent && !model) throw new Error('Pass --model for a reproducible Codex benchmark.');
  if (!agent && (model || ponytail)) throw new Error('--model and --ponytail require --agent codex.');
  if (!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(effort)) throw new Error('Pass a supported reasoning effort.');
  if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('--repeats must be a positive integer.');
  if (!Number.isSafeInteger(timeout) || timeout < 1) throw new Error('--timeout-ms must be a positive integer.');
  const selected = task ? [task] : Object.keys(tasks);
  if (selected.some((name) => !Object.hasOwn(tasks, name))) throw new Error(`Available fixtures are ${Object.keys(tasks).join(', ')}.`);
  const command = agent ? await agentCommand(agent) : null;
  if (agent && !command) throw new Error('Codex was not found on PATH.');
  const mint = core ?? await bundledCore();
  const groups = agent ? [{ key: 'default' }, { key: 'mint', skill: mint.skill }] : [{ key: 'fixture-check' }];
  if (ponytail) {
    const contents = await readFile(resolve(ponytail), 'utf8');
    if (!/^---\r?\n[\s\S]*?^name:\s*ponytail\s*$/m.test(contents)) throw new Error('Pass the upstream Ponytail SKILL.md.');
    groups.push({ key: 'ponytail', skill: contents });
  }
  const overrides = agent ? localSkillOverrides() : null;
  const hostVersion = command ? await agentVersion(command) : null;
  const artifactDir = join(root, 'benchmarks');
  await mkdir(artifactDir, { recursive: true, mode: 0o700 });
  const scratch = await realpath(artifactDir);
  const date = new Date().toISOString();
  const reportPath = join(artifactDir, `mint-${date.replaceAll(':', '-')}-${randomUUID()}.json`);
  const report = {
    schema: 1, date, mode: agent ? 'codex' : 'offline', model: model ?? null, effort: agent ? effort : null, hostVersion, repeats, timeoutMs: timeout,
    mintVersion: mint.version, conditionDigests: Object.fromEntries(groups.filter((group) => group.skill).map((group) =>
      [group.key, createHash('sha256').update(group.skill).digest('hex')])),
    rows: [], groups: {}, pairedTokens: pairedTokens([]), complete: false,
  };
  let blocker;
  for (let repeat = 1; repeat <= repeats && !blocker; repeat += 1) {
    for (const name of selected) {
      const fixture = tasks[name];
      for (const group of randomOrder(groups)) {
        const workspace = await mkdtemp(join(scratch, 'fixture-'));
        try {
          for (const [file, value] of Object.entries(fixture.files)) await writeJson(join(workspace, file), value);
          let trial;
          if (agent) {
            if (group.skill) {
              await writeAtomic(join(workspace, '.agents', 'skills', group.key, 'SKILL.md'), group.skill);
              await writeAtomic(join(workspace, 'AGENTS.md'), `Use the workspace ${group.key} skill for this task.\n`);
            }
            progress(`${name}, ${group.key}, repeat ${repeat}`);
            trial = await liveTrial(command, workspace, fixture.prompt, model, effort, timeout, overrides);
          } else {
            const start = performance.now();
            const before = await checkTask(workspace, fixture);
            if (!before.some(({ kind, passed }) => kind === 'acceptance' && !passed)) throw new Error(`Fixture ${name} passes before the expected fix.`);
            for (const [file, value] of Object.entries(fixture.changes)) await writeJson(join(workspace, file), value);
            trial = { code: 0, timedOut: false, durationMs: Math.round(performance.now() - start), measurement: null };
          }
          const checks = await checkTask(workspace, fixture);
          const success = trial.code === 0 && checks.every(({ passed }) => passed);
          const { measurement, durationMs, timedOut, code } = trial;
          const outcome = success ? 'success' : timedOut ? 'timeout' : 'failed';
          if (agent && collectUsage) await recordUsage(root, measurement, { durationMs, source: 'benchmark', outcome, version: mint.version, model });
          report.rows.push({ group: group.key, task: name, repeat, success, exitCode: code, timedOut, durationMs, usage: measurement, checks });
          report.groups = grouped(report.rows);
          report.pairedTokens = pairedTokens(report.rows);
          await writeJson(reportPath, report);
          if (!success && trial.blocked) { blocker = trial.blocked; break; }
        } finally {
          if (dirname(workspace) === scratch && basename(workspace).startsWith('fixture-')) await rm(workspace, { recursive: true, force: true });
        }
      }
      if (blocker) break;
    }
  }
  report.complete = !blocker;
  if (blocker) report.failure = blocker;
  await writeJson(reportPath, report);
  return { path: reportPath, report };
}
