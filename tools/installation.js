import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { hostFiles, hostRoot } from './hosts.js';
import { readJson, readText, unlinkIfPresent, withLock, writeAtomic, writeJson } from './files.js';

export const home = resolve(process.env.MINT_HOME || join(homedir(), '.mint'));
export const defaults = Object.freeze({
  notifications: 'auto', autoupdate: 'off', channel: 'stable', 'interval-hours': 24, stats: 'on',
});
const choices = {
  notifications: ['auto', 'terminal', 'off'], autoupdate: ['on', 'off'],
  channel: ['stable', 'experimental'], stats: ['on', 'off'],
};

function preference(key, value) {
  if (key === 'interval-hours') {
    const hours = Number(value);
    if (Number.isFinite(hours) && hours > 0 && hours <= Number.MAX_SAFE_INTEGER / 3_600_000) return hours;
    throw new Error('interval-hours must be a positive number.');
  }
  if (!Object.hasOwn(choices, key)) throw new Error(`Unknown preference ${key}.`);
  if (!choices[key].includes(value)) throw new Error(`${key} accepts ${choices[key].join(', ')}.`);
  return value;
}

export async function preferences(root) {
  const stored = await readJson(join(root, 'config.json')) ?? {};
  const values = { ...defaults };
  for (const key of Object.keys(values)) {
    if (Object.hasOwn(stored, key)) values[key] = preference(key, stored[key]);
  }
  return values;
}

export async function setPreference(root, key, value) {
  const validated = preference(key, value);
  return withLock(root, 'config', async () => {
    const path = join(root, 'config.json');
    await writeJson(path, { ...(await readJson(path)), [key]: validated });
    return validated;
  });
}

export function readInstallation(root) {
  return readJson(join(root, 'installation.json'));
}

function managedFiles(installation) {
  const files = new Map();
  for (const descriptors of Object.values(installation?.agents ?? {})) {
    for (const descriptor of descriptors) {
      if (descriptor.kind === 'skill') {
        files.set(descriptor.path, installation.enabled ? installation.current.skill : null);
      } else {
        files.set(descriptor.path, descriptor.content);
      }
    }
  }
  return files;
}

async function managedText(path) {
  try {
    if (!(await lstat(path)).isFile()) throw new Error(`Mint cannot manage a non-file at ${path}.`);
    return await readText(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function planFiles(before, after, recovering = false) {
  const original = managedFiles(before);
  const desired = managedFiles(after);
  const changes = [];
  for (const path of new Set([...original.keys(), ...desired.keys()])) {
    const from = original.get(path) ?? null;
    const to = desired.get(path) ?? null;
    const actual = await managedText(path);
    if (actual !== null && actual !== from && !(recovering && actual === to)) {
      throw new Error(`Mint found an unmanaged or edited file at ${path}. Preserve it before retrying.`);
    }
    if (actual !== to) changes.push([path, to]);
  }
  return changes;
}

async function applyFiles(changes) {
  for (const [path, content] of changes) {
    if (content === null) await unlinkIfPresent(path);
    else await writeAtomic(path, content);
  }
}

async function recover(root) {
  const journalPath = join(root, 'installation-pending.json');
  const pending = await readJson(journalPath);
  if (!pending) return;
  const committed = await readInstallation(root);
  const hasCommitted = JSON.stringify(committed) === JSON.stringify(pending.after);
  const before = hasCommitted ? pending.before : pending.after;
  const after = hasCommitted ? pending.after : pending.before;
  await applyFiles(await planFiles(before, after, true));
  await unlinkIfPresent(journalPath);
}

export function changeInstallation(root, transition) {
  return withLock(root, 'installation', async () => {
    await recover(root);
    const before = await readInstallation(root);
    const after = await transition(before);
    const changes = await planFiles(before, after);
    if (!changes.length && JSON.stringify(before) === JSON.stringify(after)) return { state: after, changed: false };

    const journalPath = join(root, 'installation-pending.json');
    await writeJson(journalPath, { before, after });
    try {
      await applyFiles(changes);
      await writeJson(join(root, 'installation.json'), after);
    } catch (error) {
      try {
        await recover(root);
      } catch (recoveryError) {
        throw new Error(`${error.message} Recovery is pending. ${recoveryError.message}`, { cause: error });
      }
      throw error;
    }
    await unlinkIfPresent(journalPath);
    return { state: after, changed: true };
  });
}

export async function bundledCore() {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const skill = await readFile(new URL('../skills/mint/SKILL.md', import.meta.url), 'utf8');
  return { version: pkg.version, skill: skill.replaceAll('\r\n', '\n') };
}

export async function install(root, agents) {
  const bundle = await bundledCore();
  return changeInstallation(root, (before) => {
    const installed = { ...before?.agents };
    for (const agent of agents) installed[agent] ??= hostFiles(agent, hostRoot(agent));
    return { current: before?.current ?? bundle, previous: before?.previous ?? null, agents: installed, enabled: before?.enabled ?? true };
  });
}

export function installed(state) {
  if (!state) throw new Error('Mint is not installed. Run mint install first.');
  return state;
}

export async function installationIssues(state) {
  const issues = [];
  for (const [path, expected] of managedFiles(state)) {
    try {
      if (await managedText(path) !== expected) issues.push(`Unexpected or missing Mint file at ${path}.`);
    } catch (error) {
      issues.push(error.message);
    }
  }
  return issues;
}

const locks = ['installation', 'config', 'release-stable', 'release-experimental', 'update-notice', 'autoupdate'];

async function lockStatus(root, lock) {
  const owner = await readText(join(root, `${lock}.lock`));
  if (owner === null) return null;
  const pid = Number(owner.trim());
  if (!Number.isSafeInteger(pid) || pid < 1) return 'unknown owner';
  try {
    process.kill(pid, 0);
    return 'active';
  } catch (error) {
    if (error.code === 'ESRCH') return 'owner exited';
    return 'owner could not be checked';
  }
}

export async function diagnose(root, repair = false) {
  if (repair) {
    await withLock(root, 'repair', async () => {
      for (const lock of locks) {
        if (await lockStatus(root, lock) === 'owner exited') await unlinkIfPresent(join(root, `${lock}.lock`));
      }
      await withLock(root, 'installation', () => recover(root));
    });
  }
  const issues = await installationIssues(await readInstallation(root));
  for (const lock of [...locks, 'repair']) {
    const status = await lockStatus(root, lock);
    if (status) issues.push(`${lock} lock has ${status}.`);
  }
  if (await readText(join(root, 'installation-pending.json')) !== null) issues.push('A previous installation change is pending recovery.');
  return issues;
}
