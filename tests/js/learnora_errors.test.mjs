import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ChatRequestError,
  chatRequestErrorFromResponse,
  chatErrorMessage,
  streamErrorMessage,
  shouldRestoreDraft,
  GENERIC_CHAT_ERROR,
} from '../../static/js/learnora/learnora.errors.js';

const err = (status, body) => chatRequestErrorFromResponse(status, body);

test('daily quota is explained by code, with no upsell wording', () => {
  const msg = chatErrorMessage(err(429, { code: 'daily_limit_reached', message: 'Daily limit reached (50 messages). Try again tomorrow.' }));
  assert.match(msg, /today's message limit/);
  assert.doesNotMatch(msg, /subscribe/i);
});

test('the hourly limiter (429, no code) is a slow-down message, not a quota message', () => {
  const msg = chatErrorMessage(err(429, { status: 'error', message: 'Rate limit exceeded. Please slow down your requests.' }));
  assert.match(msg, /too quickly/);
  assert.doesNotMatch(msg, /subscribe|daily/i);
});

test('a 500 whose body happens to contain the word "limit" is still a generic error', () => {
  const msg = chatErrorMessage(err(500, { code: 'internal_error', message: 'Something went wrong; the limit of patience reached' }));
  assert.equal(msg, GENERIC_CHAT_ERROR);
});

test('409 turn_in_progress asks the student to wait', () => {
  assert.match(chatErrorMessage(err(409, { code: 'turn_in_progress' })), /still being generated/);
  assert.match(chatErrorMessage(err(409, {})), /still being generated/);
});

test('409 nothing_to_continue is not mistaken for a turn already in progress', () => {
  const msg = chatErrorMessage(err(409, { code: 'nothing_to_continue' }));
  assert.match(msg, /no unfinished reply/);
  assert.doesNotMatch(msg, /still being generated/);
});

test('file validation errors show the server message that names the file', () => {
  const bad = err(400, { code: 'unsupported_file_type', message: 'virus.exe: this file type is not supported.' });
  assert.equal(chatErrorMessage(bad), 'virus.exe: this file type is not supported.');
  const big = err(413, { code: 'file_too_large', message: 'big.png: file is too large (max 5000 KB for this file type).' });
  assert.match(chatErrorMessage(big), /^big\.png: file is too large/);
});

test('upload failures (502/504) get upload wording', () => {
  assert.match(chatErrorMessage(err(502, { code: 'upload_failed' })), /couldn't upload/);
  assert.match(chatErrorMessage(err(504, { code: 'upload_timeout' })), /took too long/);
  assert.match(chatErrorMessage(err(504, {})), /couldn't upload/);
});

test('auth and csrf failures tell the student what to do', () => {
  assert.match(chatErrorMessage(err(401, {})), /sign in again/);
  assert.match(chatErrorMessage(err(403, {})), /refresh the page/);
});

test('a network failure (fetch TypeError) is reported as a network problem', () => {
  assert.match(chatErrorMessage(new TypeError('Failed to fetch')), /Network problem/);
});

test('unknown things fall back to the generic message, never to raw error text', () => {
  assert.equal(chatErrorMessage(new Error('Traceback (most recent call last)')), GENERIC_CHAT_ERROR);
  assert.equal(chatErrorMessage(null), GENERIC_CHAT_ERROR);
  assert.equal(chatErrorMessage(err(500, { message: 'psycopg2.OperationalError: ...' })), GENERIC_CHAT_ERROR);
});

test('response parsing tolerates empty and non-object bodies', () => {
  const e = chatRequestErrorFromResponse(502, null);
  assert.ok(e instanceof ChatRequestError);
  assert.equal(e.status, 502);
  assert.equal(e.code, null);
  assert.equal(chatRequestErrorFromResponse(400, 'oops').serverMessage, '');
});

test('stream error events use the server sentence, then the code table', () => {
  assert.equal(streamErrorMessage({ error: 'The AI took too long to respond. Please try again.', code: 'provider_timeout' }),
    'The AI took too long to respond. Please try again.');
  assert.match(streamErrorMessage({ code: 'provider_busy' }), /busy/);
  assert.match(streamErrorMessage({}), /generating a response/);
});

test('draft is restored only when nothing was kept by the server', () => {
  assert.equal(shouldRestoreDraft({ isContinue: false, receivedText: false }), true);
  assert.equal(shouldRestoreDraft({ isContinue: false, receivedText: true }), false);
  assert.equal(shouldRestoreDraft({ isContinue: true, receivedText: false }), false);
});
