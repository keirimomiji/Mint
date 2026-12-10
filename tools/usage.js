import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { readJson, writeJson } from './files.js';

const usageFields = {
  inputTokens: 'input_tokens', outputTokens: 'output_tokens',
  cachedInputTokens: 'cached_input_tokens', reasoningOutputTokens: 'reasoning_output_tokens',
};
const toolKinds = new Set(['command_execution', 'mcp_tool_call', 'web_search', 'file_change', 'dynamic_tool_call']);
const number = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  }
  return value;
}

function comparable(item) {
  if (item.type === 'command_execution' && typeof item.command === 'string') return [item.type, item.command];
  if (item.type === 'mcp_tool_call' && typeof item.server === 'string' && typeof item.tool === 'string' && Object.hasOwn(item, 'arguments')) {
    return [item.type, item.server, item.tool, sorted(item.arguments)];
  }
  if (item.type === 'web_search' && typeof item.query === 'string' && item.query) return [item.type, item.query];
  return null;
}

export async function readCodexUsage(stream) {
  const hash = createHash('sha256');
  const usage = [];
  const tools = new Map();
  let turn = 0;
  let completedTurns = 0;
  let failedTurns = 0;
  let sawCodexEvents = false;
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    hash.update(`${line}\n`);
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== 'object') continue;
    switch (event.type) {
      case 'thread.started': sawCodexEvents = true; break;
      case 'turn.started': sawCodexEvents = true; turn += 1; break;
      case 'turn.completed': sawCodexEvents = true; completedTurns += 1; usage.push(event.usage); break;
      case 'turn.failed': sawCodexEvents = true; failedTurns += 1; break;
      case 'item.started':
      case 'item.updated':
      case 'item.completed': {
        if (typeof event.item?.id !== 'string' || !toolKinds.has(event.item.type)) break;
        const key = `${turn}:${event.item.id}`;
        const data = comparable(event.item);
        tools.set(key, data ? createHash('sha256').update(JSON.stringify(data)).digest('hex') : tools.get(key) ?? null);
        break;
      }
      default: break;
    }
  }
  if (!sawCodexEvents) return null;
  const metrics = {};
  const coverage = {};
  for (const [field, name] of Object.entries(usageFields)) {
    const values = usage.map((data) => number(data?.[name])).filter((value) => value !== null);
    metrics[field] = values.length && values.length === completedTurns ? values.reduce((sum, value) => sum + value, 0) : null;
    coverage[field] = values.length;
  }
  const { inputTokens, outputTokens, cachedInputTokens } = metrics;
  metrics.totalTokens = inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null;
  metrics.uncachedInputTokens = inputTokens !== null && cachedInputTokens !== null && inputTokens >= cachedInputTokens ? inputTokens - cachedInputTokens : null;
  const attributable = [...tools.values()].filter(Boolean);
  return {
    id: hash.digest('hex'), host: 'codex', completedTurns, failedTurns, coverage, ...metrics,
    toolCalls: tools.size, comparableToolCalls: attributable.length,
    duplicateOperations: attributable.length - new Set(attributable).size,
  };
}

export async function recordUsage(root, measurement, { durationMs = null, source, outcome, version, model = null } = {}) {
  if (!measurement) return false;
  const path = join(root, 'stats', `${measurement.id}.json`);
  const saved = await readJson(path);
  if (saved && (saved.durationMs !== null || durationMs === null)) return false;
  await writeJson(path, {
    ...measurement, date: new Date().toISOString(), durationMs, source, outcome, version, model,
  });
  return true;
}

export async function localStats(root) {
  async function readDirectory(directory, filter) {
    const path = join(root, directory);
    let files;
    try { files = await readdir(path); } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    return Promise.all(files.filter(filter).map((file) => readJson(join(path, file))));
  }
  const records = (await readDirectory('stats', (file) => /^[a-f0-9]{64}\.json$/.test(file))).filter(Boolean);
  const fields = [...Object.keys(usageFields), 'uncachedInputTokens', 'totalTokens', 'toolCalls', 'comparableToolCalls', 'duplicateOperations', 'durationMs'];
  const metrics = Object.fromEntries(fields.map((field) => {
    const values = records.map((record) => number(record[field])).filter((value) => value !== null);
    return [field, { measuredRuns: values.length, total: values.length ? values.reduce((sum, value) => sum + value, 0) : null }];
  }));
  const benchmarks = (await readDirectory('benchmarks', (file) => /^mint-.*\.json$/.test(file)))
    .filter(Boolean).map(({ date, mode, model, groups, pairedTokens }) => ({ date, mode, model, groups, pairedTokens }));
  return { recordedRuns: records.length, metrics, benchmarks };
}
