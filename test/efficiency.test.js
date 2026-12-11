import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chatHook } from '../hooks/chat.js';
import { estimateSavings, modelRates, routeTask, tokenUsage } from '../tools/efficiency.js';
import { writeJson } from '../tools/files.js';

const model = 'example-model';
const task = 'config-reset';
const usage = (inputTokens, cachedInputTokens, outputTokens) => ({ inputTokens, cachedInputTokens, outputTokens });

async function setup(t, { failed = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'mint-efficiency-'));
  t.after(() => {
    assert.equal(dirname(root), tmpdir());
    assert.match(basename(root), /^mint-efficiency-/);
    return rm(root, { recursive: true, force: true });
  });
  const rows = [1, 2].flatMap(repeat => [
    ['default', usage(100, 60, 20)], ['mint', usage(90, 35, 10)], ['ponytail', usage(75, 35, 10)],
  ].map(([group, counts]) => ({ task, repeat, group, success: group !== 'ponytail' || !failed, usage: counts, checks: [{ kind: 'acceptance', label: 'feature works', passed: true }] })));
  await writeJson(join(root, 'benchmarks', 'mint-example.json'), { mode: 'codex', complete: true, model, effort: 'low', rows });
  return root;
}

test('cost estimation separates cached input and supports missing data and negative savings', async (t) => {
  const root = await setup(t);
  const rates = await modelRates(root, model, ['2', '0.1', '10']);
  const actual = tokenUsage(usage(20000, 15000, 1000));
  const baseline = tokenUsage(usage(22000, 9000, 1300));
  const estimate = estimateSavings(actual, baseline, rates);
  assert.equal(estimate.tokens, 2300);
  assert.ok(Math.abs(estimate.usd - 0.0184) < 1e-10);
  assert.equal(estimateSavings(baseline, actual, rates).tokens, -2300);
  assert.equal(estimateSavings(actual, tokenUsage(usage(22000, undefined, 1300)), rates).usd, null);
  assert.equal(estimateSavings(actual, null, rates), null);
  await modelRates(root, model, ['off']);
  assert.equal(await modelRates(root, model), null);
});

test('routing requires matched passing evidence and honours availability and overrides', async (t) => {
  const root = await setup(t);
  const input = { task, model, ponytail: true };
  assert.equal((await routeTask(root, input)).workflow, 'ponytail');
  assert.equal((await routeTask(root, { ...input, prefer: 'mint' })).workflow, 'mint');
  assert.equal((await routeTask(root, { ...input, ponytail: false })).workflow, 'mint');
  assert.equal((await routeTask(root, { ...input, model: 'other' })).baseline, null);
  assert.equal((await routeTask(root, { ...input, effort: 'medium' })).workflow, 'mint');
  const failed = await setup(t, { failed: true });
  assert.equal((await routeTask(failed, input)).workflow, 'mint');
});

test('Codex routes on explicit prompts and estimates only the matching turn once per chat', async (t) => {
  const root = await setup(t);
  const session_id = 'mint-test-session';
  const turn_id = 'tracked-turn';
  const transcript_path = join(root, 'session.jsonl');
  const count = (input_tokens, cached_input_tokens, output_tokens) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens, cached_input_tokens, output_tokens } } } });
  const context = turn_id => ({ type: 'turn_context', payload: { turn_id, model, effort: 'low' } });
  const events = [{ type: 'session_meta', payload: { id: session_id } }, context('previous'), count(1000, 500, 100), context(turn_id), count(1060, 540, 107), count(1070, 540, 110), context('later'), count(2000, 1000, 200)];
  await writeFile(transcript_path, events.map(item => JSON.stringify(item)).join('\n'));
  await modelRates(root, model, ['2', '0.1', '10']);
  const event = { session_id, turn_id, transcript_path, model };
  const env = { ...process.env, MINT_HOME: root };
  const script = fileURLToPath(new URL('../hooks/chat.js', import.meta.url));
  const invoke = input => JSON.parse(execFileSync(process.execPath, [script], { env, input: JSON.stringify(input) }));
  assert.deepEqual(invoke({ ...event, hook_event_name: 'UserPromptSubmit', prompt: 'Regular chat' }), {});
  const output = [];
  const options = { root, available: async () => true, send: async (_prefs, title, text) => { output.push({ title, text }); } };
  const submit = { ...event, hook_event_name: 'UserPromptSubmit', prompt: `mint: auto ${task}\nImplement the reset.` };
  assert.match((await chatHook(submit, options)).hookSpecificOutput.additionalContext, /Ponytail/);
  await chatHook({ ...event, hook_event_name: 'Stop', turn_id: 'unrelated' }, options);
  assert.equal(output.length, 0);
  await chatHook({ ...event, hook_event_name: 'Stop' }, options);
  await chatHook({ ...event, hook_event_name: 'Stop' }, options);
  assert.equal(output.length, 1);
  assert.match(output[0].text, /40 tokens saved/);
  assert.match((await chatHook({ ...submit, prompt: 'mint: mint\nContinue now.' }, options)).hookSpecificOutput.additionalContext, /Mint workflow/);
});
