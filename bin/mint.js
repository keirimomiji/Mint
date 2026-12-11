#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { benchmark } from '../benchmarks/suite.js';
import { estimateSavings, modelRates, ponytailAvailable, routeTask, savingsMessage, tokenUsage } from '../tools/efficiency.js';
import { readJson, withLock, writeJson } from '../tools/files.js';
import { agentCommand, detectedHosts, HOSTS, runProcess } from '../tools/hosts.js';
import { changeInstallation, diagnose, home, install, installed, installationIssues, preferences, readInstallation, setPreference } from '../tools/installation.js';
import { notify } from '../tools/notifications.js';
import { checkRelease, compareVersions, downloadCore, takeUpdateNotice } from '../tools/releases.js';
import { localStats, readCodexUsage, recordUsage } from '../tools/usage.js';

const help = `Mint — portable agent optimisation

  mint install [--agent HOST]                 Install for Codex, Claude, Gemini or Antigravity
  mint check [--channel stable|experimental]  Check official releases
  mint update [--check] [--channel CHANNEL]  Update Mint Core or check without installing
  mint version                               Show the installed Core and CLI versions
  mint status [--json]                        Show installation and enablement
  mint enable | disable                       Enable or disable installed Mint Core
  mint run HOST [-- HOST_ARGS]                 Launch an installed agent from Mint
  mint stats [--json] [--import CODEX_JSONL]    Inspect or import local usage
  mint savings --actual FILE --baseline FILE --model MODEL [--toast]  Estimate chat savings
  mint route --task TASK --model MODEL [--effort LEVEL] [--prefer auto|mint|ponytail]  Select a workflow
  mint config rates MODEL [INPUT CACHED OUTPUT | off]   Manage USD rates per million tokens
  mint benchmark [--agent codex --model MODEL] Run fixtures or a live comparison
  mint doctor [--repair]                      Diagnose hosts and recover interrupted changes
  mint config [get KEY | set KEY VALUE]         Manage local preferences
  mint autoupdate on | off                    Turn startup updating on or off
  mint rollback                               Restore the preceding Core version
  mint uninstall                              Remove Mint-managed files
  mint help                                   Show available commands`;

const channelOption = { type: 'string' };

function options(args, schema = {}) {
  return parseArgs({ args, options: schema }).values;
}

function requireAgent(agent) {
  if (!Object.hasOwn(HOSTS, agent)) throw new Error(`Choose an agent from ${Object.keys(HOSTS).join(', ')}.`);
  return agent;
}

function summary(state) {
  return {
    installed: Boolean(state), version: state?.current.version ?? null, cliVersion: pkg.version,
    enabled: state?.enabled ?? false, agents: Object.keys(state?.agents ?? {}), previousVersion: state?.previous?.version ?? null,
  };
}

async function confirmation(prefs, message, title, body) {
  console.log(message);
  await notify(prefs, title, body, { terminal: false });
}

async function availableRelease(prefs, channel, { allowLowerStable = false, manual = false } = {}) {
  const current = await readInstallation(home);
  const interval = manual ? Math.min(prefs['interval-hours'], 1 / 60) : prefs['interval-hours'];
  const checked = await checkRelease(home, channel, interval);
  if (checked.error) throw new Error(checked.error);
  const release = checked.release;
  const version = current?.current.version ?? pkg.version;
  const newer = release && compareVersions(release.version, version) > 0;
  const returnToStable = release && allowLowerStable && channel === 'stable' && version.includes('-') && release.version !== version;
  return { current, release, target: newer || returnToStable ? release : null, checkedAt: checked.checkedAt };
}

async function updateNotice(prefs, channel, { target }, terminal) {
  if (prefs.notifications === 'off' || !target || !await takeUpdateNotice(home, channel, target.version)) return;
  await notify(prefs, 'New Mint version available', `Mint v${target.version} is available.`, { terminal });
}

async function applyUpdate(prefs, detail, { automatic = false } = {}) {
  const before = installed(detail.current).current.version;
  const next = await downloadCore(detail.target);
  const { changed } = await changeInstallation(home, (state) => {
    installed(state);
    if (state.current.version === next.version) return state;
    if (state.current.version !== before) throw new Error('The installation changed during the download. Run mint check again.');
    if (automatic && (!state.enabled || state.heldVersion === next.version)) return state;
    return { ...state, current: next, previous: state.current, heldVersion: null };
  });
  if (changed) await confirmation(prefs, `Mint updated from v${before} to v${next.version}.`, 'Mint updated', `v${before} → v${next.version}`);
}

async function startAutoCheck(prefs) {
  try {
    return { detail: await availableRelease(prefs, prefs.channel) };
  } catch (error) {
    return { error };
  }
}

async function finishAutoUpdate(pending, prefs) {
  const { detail, error } = await pending;
  try {
    if (error) {
      if (prefs.notifications === 'off' || error.code === 'MINT_BUSY' || !await takeUpdateNotice(home, `failed-${prefs.channel}`, error.message)) return;
      throw error;
    }
    if (!detail.target || detail.current?.heldVersion === detail.target.version) return;
    await withLock(home, 'autoupdate', async () => {
      const currentPrefs = await preferences(home);
      if (currentPrefs.autoupdate !== 'on' || currentPrefs.channel !== prefs.channel) return;
      const state = await readInstallation(home);
      if (!state?.enabled || state.current.version !== detail.current?.current.version) return;
      const path = join(home, 'auto-attempts.json');
      const seen = await readJson(path) ?? {};
      const attempt = `${detail.target.version}:${detail.checkedAt}`;
      if (seen[prefs.channel] === attempt) return;
      await writeJson(path, { ...seen, [prefs.channel]: attempt });
      await updateNotice(currentPrefs, prefs.channel, detail, true);
      await applyUpdate(currentPrefs, detail, { automatic: true });
    });
  } catch (failure) {
    if (failure.code !== 'MINT_BUSY') await notify(prefs, 'Mint update failed', failure.message);
  }
}

async function releaseCommand(name, args) {
  const flags = options(args, { channel: channelOption, ...(name === 'update' ? { check: { type: 'boolean' } } : {}) });
  const prefs = await preferences(home);
  const channel = flags.channel ?? prefs.channel;
  if (!['stable', 'experimental'].includes(channel)) throw new Error('Channel must be stable or experimental.');
  const checking = name === 'check' || flags.check;
  if (!checking) installed(await readInstallation(home));
  try {
    const detail = await availableRelease(prefs, channel, { manual: true, allowLowerStable: Boolean(!checking && flags.channel) });
    if (!detail.release) {
      console.log(`No Mint Core release is available on the ${channel} channel.`);
    } else if (checking) {
      console.log(detail.target ? `Mint v${detail.target.version} is available on ${channel}.` : `Latest ${channel} Mint Core is v${detail.release.version}.`);
      await updateNotice(prefs, channel, detail, false);
    } else if (!detail.target) {
      console.log(`Mint Core v${detail.current.current.version} is up to date for ${channel}.`);
    } else {
      await applyUpdate(prefs, detail);
    }
  } catch (error) {
    if (name === 'update' && !checking) await notify(prefs, 'Mint update failed', 'Run mint doctor or try updating again.', { terminal: false });
    throw error;
  }
}

async function launch(args) {
  const [host, ...passed] = args;
  const agent = requireAgent(host);
  const hostArgs = passed[0] === '--' ? passed.slice(1) : passed;
  const command = await agentCommand(agent);
  if (!command) throw new Error(`${agent} was not found on PATH. Run mint doctor.`);
  const [prefs, state] = await Promise.all([preferences(home), readInstallation(home)]);
  const current = state?.enabled && state.agents[agent] ? state.current : null;
  const ready = current && !(await installationIssues({ ...state, agents: { [agent]: state.agents[agent] } })).length;
  const pending = ready && prefs.autoupdate === 'on' ? startAutoCheck(prefs) : null;
  const activation = ready ? notify(prefs, `Mint v${current.version}`, 'Optimisation enabled for this session.') : null;
  const collect = ready && prefs.stats === 'on' && agent === 'codex' && hostArgs.includes('exec') && hostArgs.includes('--json');
  let measurement;
  const start = performance.now();
  const result = await runProcess(command, hostArgs, collect ? {
    stdout: (stream) => {
      stream.pipe(process.stdout, { end: false });
      measurement = readCodexUsage(stream).catch(() => null);
    },
  } : {});
  const durationMs = Math.round(performance.now() - start);
  if (collect) {
    try {
      await recordUsage(home, await measurement, { durationMs, source: 'run', outcome: result.code === 0 ? 'completed' : 'failed', version: current.version });
    } catch {
      console.error('Mint could not save this session’s local statistics.');
    }
  }
  await activation;
  if (pending) await finishAutoUpdate(pending, prefs);
  return result.code;
}

async function configure(args) {
  const [operation, key, ...values] = args;
  if (args.length === 0) console.log(JSON.stringify(await preferences(home), null, 2));
  else if (operation === 'get' && args.length === 2) {
    const prefs = await preferences(home);
    if (!Object.hasOwn(prefs, key)) throw new Error(`Unknown preference ${key}.`);
    console.log(prefs[key]);
  } else if (operation === 'set' && args.length === 3) {
    console.log(`${key} = ${await setPreference(home, key, values[0])}`);
  } else if (operation === 'rates') {
    console.log(JSON.stringify(await modelRates(home, key, values)));
  } else throw new Error('Use mint config, mint config get KEY, mint config set KEY VALUE, or mint config rates MODEL.');
}

async function showSavings(args) {
  const flags = options(args, { actual: { type: 'string' }, baseline: { type: 'string' }, model: { type: 'string' }, toast: { type: 'boolean' }, json: { type: 'boolean' } });
  if (!flags.actual || !flags.baseline || !flags.model) throw new Error('Use mint savings --actual FILE --baseline FILE --model MODEL with comparable Codex JSONL logs.');
  const [actual, baseline, rates] = await Promise.all([
    readCodexUsage(createReadStream(flags.actual)), readCodexUsage(createReadStream(flags.baseline)), modelRates(home, flags.model),
  ]);
  const usable = usage => usage?.completedTurns > 0 && usage.failedTurns === 0 ? tokenUsage(usage) : null;
  if (actual && baseline && actual.completedTurns !== baseline.completedTurns) throw new Error('Compare logs covering the same number of completed turns.');
  const estimate = estimateSavings(usable(actual), usable(baseline), rates);
  const message = savingsMessage(estimate);
  console.log(flags.json ? JSON.stringify(estimate) : message);
  if (flags.toast) await notify(await preferences(home), 'Chat savings', message, { terminal: false });
}

async function chooseWorkflow(args) {
  const flags = options(args, { task: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, prefer: { type: 'string' }, json: { type: 'boolean' } });
  const result = await routeTask(home, { ...flags, ponytail: await ponytailAvailable() });
  console.log(flags.json ? JSON.stringify(result) : `${result.workflow} — ${result.reason}`);
}

async function showStats(args) {
  const flags = options(args, { json: { type: 'boolean' }, import: { type: 'string' } });
  if (flags.import) {
    const usage = await readCodexUsage(createReadStream(flags.import));
    if (!usage) throw new Error('The file has no recognised Codex JSONL session events.');
    await recordUsage(home, usage, { source: 'import', outcome: 'imported' });
  }
  const stats = await localStats(home);
  if (flags.json) return console.log(JSON.stringify(stats, null, 2));
  console.log(`${stats.recordedRuns} local usage run(s).`);
  for (const [key, metric] of Object.entries(stats.metrics)) {
    const label = key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    if (metric.measuredRuns) console.log(`  ${label}: ${metric.total} across ${metric.measuredRuns} measured run(s)`);
  }
  console.log(`${stats.benchmarks.length} local benchmark report(s).`);
  for (const result of stats.benchmarks.slice(-3)) {
    const groups = Object.entries(result.groups).map(([name, group]) => `${name} ${group.successes}/${group.attempts}`);
    console.log(`  ${result.date} ${result.mode}: ${groups.join(', ')}`);
    if (result.pairedTokens?.measuredPairs) {
      console.log(`  Measured Mint − default tokens: ${result.pairedTokens.mintMinusDefault} across ${result.pairedTokens.measuredPairs} successful matched pair(s).`);
    }
  }
}

async function runBenchmark(args) {
  const flags = options(args, {
    agent: { type: 'string' }, model: { type: 'string' }, task: { type: 'string' }, effort: { type: 'string' },
    ponytail: { type: 'string' }, repeats: { type: 'string' }, 'timeout-ms': { type: 'string' },
  });
  const [prefs, state] = await Promise.all([preferences(home), readInstallation(home)]);
  const { report, path } = await benchmark(home, {
    agent: flags.agent, model: flags.model, effort: flags.effort, task: flags.task, ponytail: flags.ponytail,
    repeats: flags.repeats === undefined ? undefined : Number(flags.repeats),
    timeout: flags['timeout-ms'] === undefined ? undefined : Number(flags['timeout-ms']),
    core: state?.current, collectUsage: prefs.stats === 'on', progress: (trial) => console.error(`Mint benchmark: ${trial}`),
  });
  const passes = report.rows.filter(({ success }) => success).length;
  const totals = `${passes}/${report.rows.length} trials passed.`;
  await confirmation(prefs, `${totals}${report.failure ? ` ${report.failure}` : ''}\nReport: ${path}`, 'Mint benchmark finished', totals);
  return report.complete && passes === report.rows.length ? 0 : 1;
}

async function main([command = 'help', ...args]) {
  if (command === 'help' || command === '--help' || command === '-h' || args.includes('--help') && command !== 'run') return console.log(help);
  switch (command) {
    case 'version':
    case '--version': {
      options(args);
      const status = summary(await readInstallation(home));
      console.log(`Mint Core ${status.version ? `v${status.version}` : 'not installed'} · CLI v${status.cliVersion}`);
      break;
    }
    case 'status': {
      const { json } = options(args, { json: { type: 'boolean' } });
      const state = await readInstallation(home);
      const status = { ...summary(state), issues: await installationIssues(state) };
      if (json) console.log(JSON.stringify(status, null, 2));
      else if (!state) console.log('Mint Core is not installed.');
      else {
        console.log(`Mint Core v${status.version} · ${status.enabled ? 'enabled' : 'disabled'} · ${status.agents.join(', ')}${status.issues.length ? ' · attention needed, see mint doctor' : ''}`);
      }
      break;
    }
    case 'install': {
      const flags = options(args, { agent: { type: 'string', multiple: true } });
      const agents = [...new Set(flags.agent?.map(requireAgent) ?? await detectedHosts())];
      if (!agents.length) throw new Error('No compatible host detected. Select an agent explicitly, for example mint install --agent codex.');
      const { changed, state } = await install(home, agents);
      const message = `Mint Core v${state.current.version} is installed for ${Object.keys(state.agents).join(', ')}.`;
      if (changed) await confirmation(await preferences(home), message, 'Mint installed', `Mint Core v${state.current.version} is ready.`);
      else console.log(message);
      break;
    }
    case 'check':
    case 'update': return releaseCommand(command, args);
    case 'enable':
    case 'disable': {
      options(args);
      const enabled = command === 'enable';
      const { changed } = await changeInstallation(home, (state) => ({ ...installed(state), enabled }));
      const message = `Mint is ${enabled ? 'enabled' : 'disabled'}.`;
      if (changed) await confirmation(await preferences(home), message, `Mint ${command}d`, 'Applies to newly started agent sessions.');
      else console.log(message);
      break;
    }
    case 'run': return launch(args);
    case 'stats': return showStats(args);
    case 'savings': return showSavings(args);
    case 'route': return chooseWorkflow(args);
    case 'benchmark': return runBenchmark(args);
    case 'doctor': {
      const { repair } = options(args, { repair: { type: 'boolean' } });
      await preferences(home);
      const [issues, detected] = await Promise.all([diagnose(home, repair), detectedHosts()]);
      const state = await readInstallation(home);
      console.log(`Mint data: ${home}`);
      if (!state) console.log('Mint Core is not installed.');
      for (const agent of Object.keys(HOSTS)) {
        const executable = await agentCommand(agent);
        console.log(`${agent}: ${executable ? 'CLI available' : detected.includes(agent) ? 'configuration found; CLI unavailable' : 'CLI unavailable'}${state?.agents[agent] ? '; managed by Mint' : ''}`);
      }
      for (const issue of issues) console.log(issue);
      if (!issues.length) console.log('No managed-file or recovery issues found.');
      return issues.length ? 1 : 0;
    }
    case 'config': return configure(args);
    case 'autoupdate': {
      if (args.length !== 1) throw new Error('Use mint autoupdate on or mint autoupdate off.');
      console.log(`Automatic updates: ${await setPreference(home, 'autoupdate', args[0])}.`);
      break;
    }
    case 'rollback': {
      options(args);
      const { state } = await changeInstallation(home, (current) => {
        if (!installed(current).previous) throw new Error('There is no previous Mint Core version to restore.');
        return { ...current, previous: current.current, current: current.previous, heldVersion: current.current.version };
      });
      console.log(`Restored Mint Core v${state.current.version}.`);
      break;
    }
    case 'uninstall': {
      options(args);
      const { changed } = await changeInstallation(home, () => null);
      console.log(changed ? 'Mint removed its managed agent files.' : 'Mint Core is already uninstalled.');
      break;
    }
    default: throw new Error(`Unknown command ${command}. Run mint help.`);
  }
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2)) ?? 0;
} catch (error) {
  console.error(`Mint: ${error.message}`);
  process.exitCode = 1;
}
