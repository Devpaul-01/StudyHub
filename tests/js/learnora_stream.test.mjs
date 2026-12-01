import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SseLineParser,
  newStreamOutcome,
  applyStreamEvent,
} from '../../static/js/learnora/learnora.stream.js';

const sse = (obj) => `data: ${JSON.stringify(obj)}\n\n`;

test('events split across chunk boundaries are reassembled', () => {
  const p = new SseLineParser();
  const whole = sse({ content: 'hello' }) + sse({ content: ' world' });
  const cut = 17;
  const events = [...p.push(whole.slice(0, cut)), ...p.push(whole.slice(cut))];
  assert.deepEqual(events.map((e) => e.content), ['hello', ' world']);
});

test('malformed lines, comments and [DONE] are skipped without throwing', () => {
  const p = new SseLineParser();
  const events = p.push('data: {not json\n: keepalive\ndata: [DONE]\ndata: 42\n' + sse({ content: 'ok' }));
  assert.deepEqual(events, [{ content: 'ok' }]);
});

test('flush() parses a final event that had no trailing newline', () => {
  const p = new SseLineParser();
  assert.deepEqual(p.push('data: {"type":"done","complete":true}'), []);
  assert.deepEqual(p.flush(), [{ type: 'done', complete: true }]);
});

test('a normal reply accumulates text and completes', () => {
  const o = newStreamOutcome();
  assert.equal(applyStreamEvent(o, { content: 'a' }), 'content');
  assert.equal(applyStreamEvent(o, { content: 'b' }), 'content');
  assert.equal(applyStreamEvent(o, { type: 'done', complete: true, can_continue: false }), 'done');
  assert.equal(o.text, 'ab');
  assert.equal(o.done && o.complete, true);
  assert.equal(o.error, null);
});

test('an error before any text is recorded and the stream keeps being read', () => {
  const o = newStreamOutcome();
  assert.equal(applyStreamEvent(o, { error: 'The AI took too long to respond. Please try again.', code: 'provider_timeout' }), 'error');
  assert.equal(applyStreamEvent(o, { type: 'done', complete: false, can_continue: false, code: 'provider_timeout' }), 'done');
  assert.equal(o.text, '');
  assert.equal(o.error.code, 'provider_timeout');
  assert.match(o.error.message, /too long/);
  assert.equal(o.done, true);
});

test('an error after partial text keeps the partial text', () => {
  const o = newStreamOutcome();
  applyStreamEvent(o, { content: 'Photosynthesis is' });
  applyStreamEvent(o, { error: 'Something went wrong on our end. Please try again.', code: 'internal_error' });
  applyStreamEvent(o, { type: 'done', complete: false, can_continue: false, code: 'internal_error' });
  assert.equal(o.text, 'Photosynthesis is');
  assert.equal(o.error.code, 'internal_error');
  assert.equal(o.complete, false);
});

test('a token-limit cut-off is incomplete but continuable, and not an error', () => {
  const o = newStreamOutcome();
  applyStreamEvent(o, { content: 'long answer' });
  applyStreamEvent(o, { type: 'done', complete: false, can_continue: true });
  assert.equal(o.canContinue, true);
  assert.equal(o.error, null);
});

test('provider_switch and unknown events are ignored', () => {
  const o = newStreamOutcome();
  assert.equal(applyStreamEvent(o, { type: 'provider_switch', new_provider: 'x' }), 'ignored');
  assert.equal(applyStreamEvent(o, {}), 'ignored');
  assert.equal(o.text, '');
});

test('the done event carries the quota so the badge can update without a refetch', () => {
  const o = newStreamOutcome();
  applyStreamEvent(o, { type: 'done', complete: true, quota: { daily_used: 7, daily_limit: 50, remaining: 43 } });
  assert.deepEqual(o.quota, { daily_used: 7, daily_limit: 50, remaining: 43 });
});

test('a done event without quota leaves it null (client refetches)', () => {
  const o = newStreamOutcome();
  applyStreamEvent(o, { type: 'done', complete: true });
  assert.equal(o.quota, null);
});
