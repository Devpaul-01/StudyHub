/**
 * ============================================================================
 * LEARNORA STREAM — pure SSE parsing and outcome accumulation (no DOM).
 *
 * processStream() in learnora.events.js feeds decoded text through
 * SseLineParser and every parsed event through applyStreamEvent(); the DOM
 * work stays there, the decisions about what an event *means* live here so
 * they can be tested.
 * ============================================================================
 */

import { streamErrorMessage } from './learnora.errors.js';

/** Incremental parser: push() text chunks, get back complete JSON events. */
export class SseLineParser {
  constructor() {
    this._buffer = '';
  }

  /** @returns {object[]} parsed events from every complete `data:` line */
  push(text) {
    this._buffer += text;
    const lines = this._buffer.split('\n');
    this._buffer = lines.pop() ?? '';
    return lines.map(parseDataLine).filter((e) => e !== null);
  }

  /** Parse whatever is left when the stream ends without a trailing newline. */
  flush() {
    const rest = this._buffer;
    this._buffer = '';
    const event = parseDataLine(rest);
    return event === null ? [] : [event];
  }
}

function parseDataLine(line) {
  if (!line.startsWith('data: ')) return null;
  const payload = line.slice(6).trim();
  if (!payload || payload === '[DONE]') return null;
  try {
    const data = JSON.parse(payload);
    return data && typeof data === 'object' ? data : null;
  } catch (_) {
    return null;
  }
}

/** What a finished (or broken) stream amounted to. */
export function newStreamOutcome() {
  return {
    text: '',          // everything received so far
    done: false,       // the server's final `done` event arrived
    complete: false,   // ...and the reply finished normally
    canContinue: false,
    error: null,       // { code, message } from an in-stream error event
    quota: null,       // { daily_used, daily_limit, remaining } from the done event
  };
}

/**
 * Fold one SSE event into the outcome.
 * @returns {'content'|'error'|'done'|'ignored'} what the event was, so the
 *   caller knows what to repaint.
 */
export function applyStreamEvent(outcome, data) {
  if (data.content) {
    outcome.text += data.content;
    return 'content';
  }
  if (data.error) {
    // Keep reading: the server follows an error with a `done` event, and any
    // text received before the error is still a (partial) reply.
    outcome.error = { code: data.code ?? null, message: streamErrorMessage(data) };
    return 'error';
  }
  if (data.type === 'done' || data.complete !== undefined) {
    outcome.done = true;
    outcome.complete = data.complete === true;
    outcome.canContinue = data.can_continue === true;
    if (data.quota && typeof data.quota === 'object') outcome.quota = data.quota;
    if (data.code && !outcome.error) {
      outcome.error = { code: data.code, message: streamErrorMessage({ code: data.code }) };
    }
    return 'done';
  }
  return 'ignored';
}
