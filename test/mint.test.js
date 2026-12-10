import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { benchmark } from '../benchmarks/suite.js';
import { writeJson } from '../tools/files.js';
import { hostFiles } from '../tools/hosts.js';
import { bundledCore, changeInstallation, diagnose, readInstallation } from '../tools/installation.js';
import { nativeNotification, notify } from '../tools/notifications.js';
import { checkRelease, compareVersions, downloadCore, takeUpdateNotice } from '../tools/releases.js';
import { localStats, readCodexUsage, recordUsage } from '../tools/usage.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'mint-test-'));
  t.after(async () => {
    assert.equal(dirname(root), tmpdir());
    assert.match(basename(root), /^mint-test-/);
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test('installs, disables, re-enables and removes only managed files', async (t) => {
  const root = await fixture(t);
  const env = { ...process.env, MINT_HOME: root, MINT_AGENT_HOME: join(root, 'hosts') };
  const mint = (...args) => execFileSync(process.execPath, [fileURLToPath(new URL('../bin/mint.js', import.meta.url)), ...args], { env, encoding: 'utf8' });
  mint('config', 'set', 'notifications', 'off');
  mint('install', '--agent', 'codex', '--agent', 'claude', '--agent', 'gemini', '--agent', 'antigravity');
  const status = () => JSON.parse(mint('status', '--json'));
  assert.deepEqual(status().agents, ['codex', 'claude', 'gemini', 'antigravity']);
  assert.deepEqual(status().issues, []);
  const claude = join(env.MINT_AGENT_HOME, '.claude');
  const skill = join(claude, 'skills', 'mint', 'SKILL.md');
  const command = join(claude, 'commands', 'mint-status.md');
  const original = await readFile(skill, 'utf8');
  await writeFile(join(dirname(skill), 'user-notes.txt'), 'Keep me.');
  mint('disable');
  await assert.rejects(lstat(skill), { code: 'ENOENT' });
  assert.match(await readFile(command, 'utf8'), /mint status/);
  assert.equal(status().enabled, false);
  mint('enable');
  assert.equal(await readFile(skill, 'utf8'), original);
  const edited = `${original}\nMy local preferences.\n`;
  await writeFile(skill, edited);
  assert.throws(() => mint('uninstall'), /unmanaged or edited file/);
  assert.equal(await readFile(skill, 'utf8'), edited);
  assert.equal(status().installed, true);
  await writeFile(skill, original);
  mint('uninstall');
  await assert.rejects(lstat(command), { code: 'ENOENT' });
  assert.equal(await readFile(join(dirname(skill), 'user-notes.txt'), 'utf8'), 'Keep me.');
  assert.equal(status().installed, false);
  assert.equal(mint('config', 'get', 'notifications').trim(), 'off');
});

test('recovers pre-commit changes and keeps a previous version for rollback', async (t) => {
  const root = await fixture(t);
  const core = await bundledCore();
  const next = { version: '1.0.0', skill: `${core.skill}\nAdditional text.\n` };
  const agents = { codex: hostFiles('codex', join(root, 'codex')), claude: hostFiles('claude', join(root, 'claude')) };
  const before = { current: core, previous: null, agents, enabled: true };
  const after = { ...before, current: next, previous: core };
  await changeInstallation(root, () => before);
  await writeJson(join(root, 'installation-pending.json'), { before, after });
  const codex = agents.codex[0].path;
  const claude = agents.claude[0].path;
  await writeFile(codex, next.skill);
  assert.match((await diagnose(root)).join(' '), /pending recovery/);
  assert.deepEqual(await diagnose(root, true), []);
  assert.equal(await readFile(codex, 'utf8'), core.skill);
  assert.equal(await readFile(claude, 'utf8'), core.skill);
  await changeInstallation(root, () => after);
  assert.equal((await readInstallation(root)).previous.version, core.version);
  await changeInstallation(root, (current) => ({ ...current, current: current.previous, previous: current.current }));
  assert.equal(await readFile(codex, 'utf8'), core.skill);
  assert.equal(await readFile(claude, 'utf8'), core.skill);
});

test('caches checks, uses SemVer channels and verifies asset bytes and origin', async (t) => {
  const root = await fixture(t);
  const payload = JSON.stringify({ schema: 1, ...await bundledCore(), version: '1.0.0' });
  const url = 'https://github.com/keirimomiji/Mint/releases/download/v1.0.0/mint-core.json';
  const digest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
  const release = { tag_name: 'v1.0.0', draft: false, prerelease: false, assets: [
    { name: 'mint-core.json', browser_download_url: url, digest, size: Buffer.byteLength(payload) },
  ] };
  let requests = 0;
  let now = 10000;
  const fetcher = async (endpoint, options) => {
    requests += 1;
    assert.equal(endpoint, 'https://api.github.com/repos/keirimomiji/Mint/releases/latest');
    if (options.headers['If-None-Match']) return new Response(null, { status: 304 });
    return Response.json(release, { headers: { ETag: 'first' } });
  };
  const settings = { fetcher, now: () => now };
  const checked = await checkRelease(root, 'stable', 1, settings);
  assert.equal((await checkRelease(root, 'stable', 1, settings)).release.version, '1.0.0');
  assert.equal(requests, 1);
  now += 3_600_001;
  assert.equal((await checkRelease(root, 'stable', 1, settings)).release.digest, digest);
  assert.equal(requests, 2);
  assert.equal(compareVersions('1.1.0-alpha.10', '1.1.0-alpha.2'), 1);
  assert.equal(compareVersions('1.1.0-alpha.10', '1.1.0'), -1);
  const preview = { ...release, tag_name: 'v1.1.0-alpha.10', prerelease: true, assets: [
    { ...release.assets[0], browser_download_url: url.replace('v1.0.0', 'v1.1.0-alpha.10') },
  ] };
  const experimental = await checkRelease(root, 'experimental', 1, { fetcher: async () => Response.json([release, preview]) });
  assert.equal(experimental.release.version, '1.1.0-alpha.10');
  const good = await downloadCore(checked.release, async () => new Response(payload));
  assert.equal(good.version, '1.0.0');
  await assert.rejects(downloadCore(checked.release, async () => new Response(payload.replace('Mint', 'Tint'))), /integrity/);
  await assert.rejects(downloadCore(checked.release, async () => new Response(null, {
    status: 302, headers: { location: 'https://example.com/mint-core.json' },
  })), /unexpected release download location/);
  assert.equal(await takeUpdateNotice(root, 'stable', good.version), true);
  assert.equal(await takeUpdateNotice(root, 'stable', good.version), false);
});

test('redacts usage content, deduplicates operations and respects token breakdowns', async (t) => {
  const root = await fixture(t);
  const event = (id, args) => ({ id, type: 'mcp_tool_call', server: 'test', tool: 'read', arguments: args });
  const args = { filename: 'a-private-name', line: 1 };
  const events = [
    { type: 'thread.started' }, { type: 'turn.started' },
    { type: 'item.started', item: event('first', args) },
    { type: 'item.completed', item: event('first', args) },
    { type: 'item.completed', item: event('second', { line: 1, filename: 'a-private-name' }) },
    { type: 'item.completed', item: { id: 'third', type: 'file_change' } },
    { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 25, output_tokens: 15, reasoning_output_tokens: 10 } },
  ];
  const parsing = await readCodexUsage(Readable.from(events.map((value) => `${JSON.stringify(value)}\n`)));
  assert.equal(parsing.duplicateOperations, 1);
  assert.equal(parsing.comparableToolCalls, 2);
  assert.equal(parsing.toolCalls, 3);
  assert.equal(parsing.totalTokens, 115);
  assert.equal(parsing.uncachedInputTokens, 75);
  assert.equal(parsing.reasoningOutputTokens, 10);
  assert.equal(await recordUsage(root, parsing, { source: 'import' }), true);
  assert.equal(await recordUsage(root, parsing, { source: 'import' }), false);
  assert.equal(await recordUsage(root, parsing, { source: 'run', durationMs: 5 }), true);
  assert.doesNotMatch(await readFile(join(root, 'stats', `${parsing.id}.json`), 'utf8'), /a-private-name/);
  assert.equal((await localStats(root)).metrics.durationMs.total, 5);
  const failed = await readCodexUsage(Readable.from(['{"type":"turn.failed"}\n']));
  assert.equal(failed.totalTokens, null);
});

test('notification preferences support opt-out and a single terminal line', async () => {
  const lines = [];
  const services = { run: assert.fail, write: (line) => lines.push(line) };
  await notify({ notifications: 'off' }, 'Mint activated', 'Ready.', services);
  assert.deepEqual(lines, []);
  await notify({ notifications: 'terminal' }, 'Mint activated', 'Ready.', services);
  assert.deepEqual(lines, ['Mint: Mint activated. Ready.']);
  assert.equal(nativeNotification('Mint', 'Ready.', 'linux', {}), null);
  assert.equal(nativeNotification('Mint', 'Ready.', 'linux', { DISPLAY: ':0' })[0], 'notify-send');
  assert.equal(nativeNotification('Mint', 'Ready.', 'darwin', {})[0], '/usr/bin/osascript');
  assert.equal(nativeNotification('Mint', 'Ready.', 'win32', {})[0], 'powershell.exe');
});

test('offline benchmark checks fixtures and reports token usage as unavailable', async (t) => {
  const root = await fixture(t);
  const { report, path } = await benchmark(root);
  assert.equal(report.complete, true);
  assert.equal(report.rows.length, 2);
  assert.ok(report.rows.every((row) => row.success && row.usage === null));
  assert.equal(JSON.parse(await readFile(path, 'utf8')).groups['fixture-check'].totalTokens, null);
  assert.equal((await localStats(root)).benchmarks.length, 1);
});
