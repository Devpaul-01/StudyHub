import test from 'node:test';
import assert from 'node:assert/strict';

import { parseServerDate, formatRelativeTime } from '../../static/js/learnora/learnora.utils.js';

const NOW = Date.parse('2026-11-25T05:00:00Z');
const fiveMinAgoNaive = '2026-11-25T04:55:00.000';   // what the server used to send (no zone)
const fiveMinAgoZ = '2026-11-25T04:55:00.000Z';        // what it sends now

test('a zone-less server timestamp is read as UTC, not local time', () => {
  assert.equal(parseServerDate(fiveMinAgoNaive).toISOString(), '2026-11-25T04:55:00.000Z');
});

test('timestamps that carry a zone are untouched', () => {
  assert.equal(parseServerDate(fiveMinAgoZ).toISOString(), '2026-11-25T04:55:00.000Z');
  assert.equal(parseServerDate('2026-11-25T05:55:00+01:00').toISOString(), '2026-11-25T04:55:00.000Z');
});

test('garbage and empty values give null / empty string, never "Invalid Date"', () => {
  assert.equal(parseServerDate('not a date'), null);
  assert.equal(parseServerDate(null), null);
  assert.equal(formatRelativeTime(''), '');
  assert.equal(formatRelativeTime('not a date'), '');
});

// The audit reproduction: the same 5-minute-old timestamp rendered "1h ago"
// in Lagos and "Just now" in New York. Run the module in each zone.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const utilsUrl = new URL('../../static/js/learnora/learnora.utils.js', import.meta.url).href;
for (const tz of ['Africa/Lagos', 'America/New_York', 'Pacific/Auckland', 'UTC']) {
  test(`5 minutes ago reads "5m ago" in ${tz}`, () => {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      `import { formatRelativeTime } from ${JSON.stringify(utilsUrl)};
       console.log(formatRelativeTime(${JSON.stringify(fiveMinAgoNaive)}, ${NOW}));`,
    ], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.equal(out.trim(), '5m ago');
  });
}
