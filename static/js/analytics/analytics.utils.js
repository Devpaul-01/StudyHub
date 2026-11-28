/**
 * ============================================================================
 * ANALYTICS UTILS — analytics.utils.js
 *
 * Small pure helpers shared by the analytics templates/delegation modules.
 * No DOM and no globals, so they can be unit-tested with plain `node --test`
 * (tests/js/analytics.utils.test.mjs).
 * ============================================================================
 */

/** Escape a value for safe interpolation into HTML text or a quoted attribute. */
export function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Compact number formatting: 1234 → "1.2k". null/NaN → "—". */
export function fmt(n) {
  if (n === null || n === undefined) return '—';
  n = Number(n);
  if (isNaN(n)) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000)     return (n / 1_000).toFixed(1) + 'k';
  return n.toString();
}
