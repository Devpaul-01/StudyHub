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

/**
 * One CSV field, RFC 4180 quoting plus CSV/formula-injection protection.
 *
 * - Embedded double quotes are doubled (`"` → `""`); previously a title such
 *   as `He said "hi"` broke the row.
 * - String values starting with `=`, `+`, `-`, `@`, tab or CR are prefixed
 *   with `'` so Excel/Sheets show them as text instead of executing them as a
 *   formula (user-controlled post titles are exported). Real numbers are left
 *   alone so negative values (e.g. -5 reputation) stay numeric.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Build CSV text from an array of flat objects (columns = first record's keys). */
export function buildCsv(records) {
  if (!records?.length) return '';
  const keys = Object.keys(records[0]);
  return [
    keys.map(csvCell).join(','),
    ...records.map(r => keys.map(k => csvCell(r[k])).join(',')),
  ].join('\r\n');
}
