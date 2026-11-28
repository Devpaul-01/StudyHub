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

import { csvCell, buildCsv } from '../../static/js/analytics/analytics.utils.js';

test('csvCell doubles embedded quotes', () => {
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
});

test('csvCell neutralises spreadsheet formulas in strings', () => {
  for (const evil of ['=SUM(A1)', '+1+1', '-2+3', '@cmd', '\t=1', '\r=1']) {
    assert.ok(csvCell(evil).startsWith(`"'`), evil);
  }
});

test('csvCell leaves real numbers (including negatives) numeric', () => {
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell(12), '"12"');
});

test('csvCell handles null/undefined and commas/newlines', () => {
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell('a,b\nc'), '"a,b\nc"');
});

test('buildCsv round-trips header and rows', () => {
  const csv = buildCsv([{ title: '=1+1', views: 3 }, { title: 'x "y"', views: -1 }]);
  assert.equal(csv, '"title","views"\r\n"\'=1+1","3"\r\n"x ""y""","-1"');
  assert.equal(buildCsv([]), '');
});
