/**
 * ============================================================================
 * LEARNORA ERRORS — pure helpers (no DOM, no globals) so they can be unit
 * tested under Node.
 *
 * The chat endpoint answers failures with a stable { status, code, message }
 * body (HTTP errors) or an { error, code } SSE event (mid-stream errors).
 * Everything the UI shows for a failure is decided here from the HTTP status
 * and the `code`, never by sniffing words in an error message.
 * ============================================================================
 */

export const GENERIC_CHAT_ERROR = 'Something went wrong on our end. Please try again in a moment.';

/** Failure of the chat HTTP request itself (before any stream started). */
export class ChatRequestError extends Error {
  /**
   * @param {string} message  Server-provided, user-safe message (may be empty)
   * @param {{status?: number|null, code?: string|null}} [info]
   */
  constructor(message, { status = null, code = null } = {}) {
    super(message || (status ? `HTTP ${status}` : 'Request failed'));
    this.name = 'ChatRequestError';
    this.status = status;
    this.code = code;
    this.serverMessage = message || '';
  }
}

/** Build a ChatRequestError from a non-OK response status and parsed body. */
export function chatRequestErrorFromResponse(status, body) {
  const b = body && typeof body === 'object' ? body : {};
  const message = typeof b.message === 'string' ? b.message : (typeof b.error === 'string' ? b.error : '');
  const code = typeof b.code === 'string' ? b.code : null;
  return new ChatRequestError(message, { status, code });
}

const CODE_TEXT = {
  turn_in_progress: 'The previous reply is still being generated. Please wait for it to finish.',
  nothing_to_continue: 'There is no unfinished reply to continue.',
  daily_limit_reached: "You've reached today's message limit. It resets at midnight UTC.",
  upload_timeout: 'Uploading your attachment took too long. Please try again.',
  upload_failed: "We couldn't upload your attachment. Please try again.",
  provider_timeout: 'The AI took too long to respond. Please try again.',
  provider_busy: 'The AI service is busy right now. Please try again shortly.',
  provider_unavailable: 'The AI service is temporarily unavailable. Please try again.',
  provider_error: 'Something went wrong generating a response. Please try again.',
  internal_error: GENERIC_CHAT_ERROR,
};

// Codes whose server message names the offending file and is safe to show.
const SERVER_MESSAGE_CODES = new Set(['unsupported_file_type', 'file_too_large']);

/**
 * User-facing text for any failure of a chat send.
 * @param {unknown} err  A ChatRequestError, a network TypeError, or anything else
 */
export function chatErrorMessage(err) {
  if (!err) return GENERIC_CHAT_ERROR;

  const code = err.code ?? null;
  const status = err.status ?? null;

  if (code && SERVER_MESSAGE_CODES.has(code) && err.serverMessage) return err.serverMessage;
  if (code && CODE_TEXT[code]) return CODE_TEXT[code];

  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'Your session could not be verified. Please refresh the page and try again.';
  if (status === 404) return 'This conversation no longer exists.';
  if (status === 409) return CODE_TEXT.turn_in_progress;
  if (status === 410) return 'This conversation has been archived.';
  if (status === 413) return err.serverMessage || 'That file is too large.';
  if (status === 429) {
    // The per-hour limiter has no code; the daily quota has one (handled above).
    return err.serverMessage && !/rate limit/i.test(err.serverMessage)
      ? err.serverMessage
      : "You're sending messages too quickly. Please wait a little and try again.";
  }
  if (status === 502 || status === 504) return CODE_TEXT.upload_failed;
  if (status && status >= 400 && status < 500 && err.serverMessage) return err.serverMessage;

  // fetch() rejects with a TypeError when the network is down.
  if (err instanceof TypeError) return 'Network problem. Check your connection and try again.';

  return GENERIC_CHAT_ERROR;
}

/**
 * Text for an `{ error, code }` event received inside the stream. The server
 * already sends a vetted sentence; fall back to the code table, then generic.
 */
export function streamErrorMessage(event) {
  if (event && typeof event.error === 'string' && event.error) return event.error;
  if (event && event.code && CODE_TEXT[event.code]) return CODE_TEXT[event.code];
  return CODE_TEXT.provider_error;
}

/**
 * Whether a failed send should put the student's typed message and files back
 * in the composer. True when the server kept nothing from the attempt: every
 * non-stream HTTP failure, and any stream that produced no text.
 */
export function shouldRestoreDraft({ isContinue, receivedText }) {
  return !isContinue && !receivedText;
}
