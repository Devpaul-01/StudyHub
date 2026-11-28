// Run with: node --test tests/js
import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHTML, fmt } from '../../static/js/analytics/analytics.utils.js';

test('escapeHTML neutralises markup and quotes', () => {
  assert.equal(
    escapeHTML(`<img src=x onerror="alert('x')">&`),
    '&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;',
  );
});

test('escapeHTML tolerates null/undefined/numbers', () => {
  assert.equal(escapeHTML(null), '');
  assert.equal(escapeHTML(undefined), '');
  assert.equal(escapeHTML(0), '0');
});

test('fmt', () => {
  assert.equal(fmt(null), '—');
  assert.equal(fmt('abc'), '—');
  assert.equal(fmt(999), '999');
  assert.equal(fmt(1500), '1.5k');
  assert.equal(fmt(2_500_000), '2.5M');
});
