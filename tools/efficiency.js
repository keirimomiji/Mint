import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJson, withLock, writeJson } from './files.js';

const modelName = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/;
const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const rateKeys = ['uncachedInput', 'cachedInput', 'output'];
const tokenCount = (value) => Number.isSafeInteger(value) && value >= 0;

export function tokenUsage(data) {
  if (!tokenCount(data?.inputTokens) || !tokenCount(data?.outputTokens) || !tokenCount(data.inputTokens + data.outputTokens)) return null;
  return {
    total: data.inputTokens + data.outputTokens,
    cachedInput: tokenCount(data.cachedInputTokens) && data.cachedInputTokens <= data.inputTokens ? data.cachedInputTokens : null,
    input: data.inputTokens,
    output: data.outputTokens,
  };
}

function validateModel(model) {
  if (typeof model !== 'string' || !modelName.test(model)) throw new Error('Provide a valid model name.');
}

export async function modelRates(home, model, values = []) {
  validateModel(model);
  const path = join(home, 'rates.json');
  if (!values.length) {
    const all = await readJson(path);
    const saved = all && Object.hasOwn(all, model) ? all[model] : null;
    return rateKeys.every(key => Number.isFinite(saved?.[key]) && saved[key] >= 0 && saved[key] <= 1e6) ? saved : null;
  }
  const off = values.length === 1 && values[0] === 'off';
  if (!off && (values.length !== 3 || values.some(value => !/^\d+(?:\.\d+)?$/.test(value) || Number(value) > 1e6))) {
    throw new Error('Enter three nonnegative USD rates per million tokens, or off.');
  }
  return withLock(home, 'rates', async () => {
    const all = await readJson(path) ?? {};
    if (off) delete all[model];
    else Object.defineProperty(all, model, { value: Object.fromEntries(rateKeys.map((key, index) => [key, Number(values[index])])), enumerable: true, configurable: true, writable: true });
    await writeJson(path, all);
    return off ? null : all[model];
  });
}

function priced(usage, rates) {
  if (!rates || usage.cachedInput === null) return null;
  return ((usage.input - usage.cachedInput) * rates.uncachedInput + usage.cachedInput * rates.cachedInput + usage.output * rates.output) / 1e6;
}

export function estimateSavings(actual, baseline, rates) {
  if (!actual || !baseline) return null;
  const actualUSD = priced(actual, rates);
  const baselineUSD = priced(baseline, rates);
  return { tokens: baseline.total - actual.total, usd: actualUSD === null || baselineUSD === null ? null : baselineUSD - actualUSD };
}

export function savingsMessage(estimate) {
  if (!estimate) return 'Savings unavailable. Comparable usage was not available.';
  const tokens = Math.round(Math.abs(estimate.tokens)).toLocaleString('en-US');
  const dollars = estimate.usd === null ? 'USD estimate unavailable' : `$${Math.abs(estimate.usd).toFixed(4)} ${estimate.usd < 0 ? 'more' : 'saved'}`;
  return `Estimated vs default baseline: ${tokens} tokens ${estimate.tokens < 0 ? 'more' : 'saved'} · ${dollars}.`;
}

function passingGroup(rows, key) {
  const matched = rows.filter(row => row?.group === key);
  if (matched.some(row => !Number.isSafeInteger(row.repeat) || !tokenUsage(row.usage) || row.success !== true || !Array.isArray(row.checks) || !row.checks.length || row.checks.some(check => check?.passed !== true))) return new Map();
  const pairs = matched.map(row => [row.repeat, {
    usage: tokenUsage(row.usage),
    checks: row.checks.map(({ kind, file, field, label }) => JSON.stringify([kind, file, field, label])).sort().join('\n'),
  }]);
  return new Set(pairs.map(([repeat]) => repeat)).size === pairs.length ? new Map(pairs) : new Map();
}

function average(rows) {
  const mean = (key) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
  return rows.length ? { total: mean('total'), input: mean('input'), output: mean('output'), cachedInput: rows.some(row => row.cachedInput === null) ? null : mean('cachedInput') } : null;
}

export async function routeTask(home, { task, model, effort = 'low', prefer = 'auto', ponytail = false }) {
  validateModel(model);
  if (typeof task !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(task)) throw new Error('Provide a task name using lowercase letters, digits and hyphens.');
  if (!efforts.includes(effort)) throw new Error('Provide a supported reasoning effort.');
  if (!['auto', 'mint', 'ponytail'].includes(prefer)) throw new Error('Choose auto, mint or ponytail.');
  const root = join(home, 'benchmarks');
  const files = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  let baseline = null;
  let winner = null;
  for (const name of files.filter(name => /^mint-.*\.json$/.test(name)).sort().reverse()) {
    const report = await readJson(join(root, name)).catch(() => null);
    if (report?.mode !== 'codex' || report.complete !== true || report.model !== model || report.effort !== effort || !Array.isArray(report.rows)) continue;
    const rows = report.rows.filter(row => row?.task === task);
    if (!rows.length) continue;
    const defaults = passingGroup(rows, 'default');
    if (baseline === null && defaults.size >= 2) baseline = average([...defaults.values()].map(row => row.usage));
    const mint = passingGroup(rows, 'mint');
    const pony = passingGroup(rows, 'ponytail');
    if (mint.size < 2 || mint.size !== pony.size || ![...mint].every(([repeat, trial]) => trial.checks === pony.get(repeat)?.checks)) break;
    const deltas = [...mint].map(([repeat, trial]) => trial.usage.total - pony.get(repeat).usage.total);
    const total = deltas.reduce((sum, delta) => sum + delta, 0);
    if (total < 0 && deltas.filter(delta => delta < 0).length > deltas.length / 2) winner = 'mint';
    if (total > 0 && deltas.filter(delta => delta > 0).length > deltas.length / 2) winner = 'ponytail';
    break;
  }
  const chosen = prefer === 'auto' ? winner ?? 'mint' : prefer;
  if (chosen === 'ponytail' && !ponytail) return { workflow: 'mint', reason: 'Ponytail unavailable; using Mint.', baseline };
  return { workflow: chosen, reason: prefer !== 'auto' ? 'Explicit workflow choice.' : winner ? 'Measured total-token winner on a majority of matched passing runs.' : 'No decisive matched evidence; using Mint.', baseline };
}

export async function ponytailAvailable(env = process.env) {
  const agentHome = env.MINT_AGENT_HOME || homedir();
  const codexHome = env.MINT_AGENT_HOME ? join(agentHome, '.codex') : env.CODEX_HOME || join(agentHome, '.codex');
  const cached = join(codexHome, 'plugins', 'cache', 'ponytail', 'ponytail');
  const versions = await readdir(cached).catch(() => []);
  const paths = [join(agentHome, '.agents', 'skills'), join(codexHome, 'skills'), ...versions.map(version => join(cached, version, 'skills'))];
  return (await Promise.all(paths.map(path => access(join(path, 'ponytail', 'SKILL.md')).then(() => true, () => false)))).some(Boolean);
}
