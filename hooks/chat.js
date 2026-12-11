import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { estimateSavings, modelRates, ponytailAvailable, routeTask, savingsMessage, tokenUsage } from '../tools/efficiency.js';
import { readJson, withLock, writeJson } from '../tools/files.js';
import { home, preferences } from '../tools/installation.js';
import { notify } from '../tools/notifications.js';

const directive = /^mint: (auto|mint|ponytail)(?: ([a-z0-9][a-z0-9-]{0,62}))?(?: ([a-z]+))?[ \t]*(?:\r?\n|$)/i;
const zero = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

async function turnUsage(file, session, turn, model, effort) {
  if (typeof file !== 'string' || !isAbsolute(file) || !file.endsWith('.jsonl')) return null;
  const info = await stat(file);
  if (!info.isFile() || info.size > 64 * 1024 * 1024) return null;
  const input = createReadStream(file);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let belongs = false;
  let tracked = false;
  let before = zero;
  let last = null;
  try {
    for await (const line of lines) {
      if (!line.includes('session_meta') && !line.includes('turn_context') && !line.includes('token_count')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const p = entry.payload;
      if (entry.type === 'session_meta') belongs = p?.id === session || p?.session_id === session;
      if (entry.type === 'turn_context') {
        if (tracked && p?.turn_id !== turn) break;
        if (p?.turn_id === turn) {
          if (p.model !== model || p.effort !== effort) return null;
          tracked = true;
        }
      }
      const u = entry.type === 'event_msg' && p?.type === 'token_count' ? p.info?.total_token_usage : null;
      const measured = u && { inputTokens: u.input_tokens, cachedInputTokens: u.cached_input_tokens, outputTokens: u.output_tokens };
      if (measured && tokenUsage(measured)) {
        if (tracked) last = measured;
        else before = measured;
      }
    }
  } finally {
    lines.close();
    input.destroy();
  }
  if (!belongs || !last || last.inputTokens <= before.inputTokens) return null;
  const delta = { inputTokens: last.inputTokens - before.inputTokens, outputTokens: last.outputTokens - before.outputTokens };
  if (tokenUsage(last).cachedInput !== null && tokenUsage(before).cachedInput !== null) delta.cachedInputTokens = last.cachedInputTokens - before.cachedInputTokens;
  return tokenUsage(delta);
}

export async function chatHook(event, { root = home, send = notify, available = ponytailAvailable } = {}) {
  if (typeof event?.session_id !== 'string' || typeof event.turn_id !== 'string') return {};
  const hash = createHash('sha256').update(event.session_id).digest('hex');
  const path = join(root, 'chats', `${hash}.json`);
  if (event.hook_event_name === 'UserPromptSubmit') {
    const match = typeof event.prompt === 'string' && event.prompt.match(directive);
    if (!match) return {};
    const [, prefer, task = 'general', effort = 'low'] = match.map(value => value?.toLowerCase());
    if (prefer === 'auto' && task === 'general') return { systemMessage: 'Mint auto routing needs a matching task profile. Use mint: auto TASK, or explicitly choose mint: mint or mint: ponytail.' };
    const result = await routeTask(root, { task, effort, prefer, model: event.model, ponytail: await available() });
    const prefs = await preferences(root);
    if (prefs.stats === 'on' && prefs.notifications !== 'off' && task !== 'general') {
      await withLock(root, `chat-${hash}`, async () => {
        if ((await readJson(path))?.notified) return;
        await writeJson(path, { turn: event.turn_id, model: event.model, effort, baseline: result.baseline, workflow: result.workflow });
      });
    }
    const workflow = result.workflow === 'mint' ? 'Mint' : 'Ponytail';
    return { hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `The user selected the ${workflow} workflow for this turn. Use that installed skill if available, otherwise use Mint. Continue from the current chat and worktree with the same requirements and checks. Prior workflow selections end at this handoff.`,
    } };
  }
  if (event.hook_event_name !== 'Stop' || event.stop_hook_active) return {};
  const prefs = await preferences(root);
  if (prefs.stats === 'off' || prefs.notifications === 'off') return {};
  const pending = await readJson(path);
  if (!pending || pending.notified || pending.turn !== event.turn_id || pending.model !== event.model) return {};
  const actual = await turnUsage(event.transcript_path, event.session_id, pending.turn, pending.model, pending.effort).catch(() => null);
  const rates = await modelRates(root, pending.model);
  const estimate = estimateSavings(actual, pending.baseline, rates);
  const claimed = await withLock(root, `chat-${hash}`, async () => {
    const state = await readJson(path);
    if (!state || state.notified || state.turn !== pending.turn) return false;
    await writeJson(path, { notified: true, workflow: state.workflow, actual, estimate });
    return true;
  });
  if (!claimed) return {};
  let systemMessage;
  await send(prefs, 'Chat savings', savingsMessage(estimate), { write: text => { systemMessage = text; } });
  return systemMessage ? { systemMessage } : {};
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  let raw = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) raw += chunk;
  try { console.log(JSON.stringify(await chatHook(JSON.parse(raw)))); }
  catch { console.log('{}'); }
}
