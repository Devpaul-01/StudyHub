// Per-section failure handling in analytics.delegation.js (AN-08), using a tiny fake DOM.
import test from 'node:test';
import assert from 'node:assert/strict';

function makeEl(id) {
  const handlers = {};
  return {
    id, innerHTML: '', textContent: '', style: {}, dataset: {}, disabled: false,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    addEventListener(type, fn) { handlers[type] = fn; },
    handlers,
    insertAdjacentHTML(_pos, html) { this.innerHTML = html + this.innerHTML; },
    closest() { return null; },
    remove() { els.delete(this.id); },
    replaceChildren() {},
  };
}
const els = new Map();
globalThis.document = {
  getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
  querySelectorAll() { return []; },
  createElement() { return makeEl('x'); },
  createTextNode() { return {}; },
};
globalThis.requestAnimationFrame = (fn) => fn();
const toasts = [];
globalThis.showToast = (msg, kind) => toasts.push([msg, kind]);

const calls = [];
let failing = new Set();
const OK = {
  '/analytics/overview': { hero_stats: { weekly_views: 1, helpful_count: 1, department_rank: null, reputation_change: 0, activity_level: { emoji: 'x', level: 'Low', color: '#000' } }, current_stats: { total_helpful: 1, reputation_level: 'New' } },
  '/analytics/activity-heatmap': { heatmap: [], summary: { active_days: 0, current_streak: 0, avg_daily_score: 0 } },
  '/analytics/insights': { insights: [] },
  '/analytics/engagement': { posts: { total_created: 1 }, comments: {}, threads: {} },
  '/analytics/impact': { impact: { people_reached: 7 }, impact_score: 3 },
  '/analytics/comparison': { your_stats: {}, average_stats: {}, comparison: { posts: { status: 'above', multiplier: 1 }, reputation: { status: 'above', multiplier: 1 }, helpful: { status: 'above', multiplier: 1 }, connections: { status: 'above', multiplier: 1 } } },
};
globalThis.api = {
  async get(url) {
    calls.push(url);
    const path = url.split('?')[0];
    if (failing.has(path)) throw new Error('boom');
    return { data: OK[path] };
  },
};

const { initAnalytics } = await import('../../static/js/analytics/analytics.delegation.js');
const { analyticsState } = await import('../../static/js/analytics/analytics.state.js');

test('one failing endpoint shows an error + retry and does not break the others', async () => {
  failing = new Set(['/analytics/impact']);
  await initAnalytics();

  assert.ok(els.get('an-imp-reached').innerHTML.includes('data-an-retry="impact"'));
  assert.equal(analyticsState.isLoaded('impact'), false);          // not marked loaded on failure
  assert.equal(analyticsState.isLoaded('overview'), true);
  assert.ok(els.get('an-hero-grid').innerHTML.includes('—'));      // null dept rank → dash, not "#null"
  assert.ok(!els.get('an-hero-grid').innerHTML.includes('#null'));
});

test('Retry reloads only the failed section and clears the error', async () => {
  failing = new Set();
  calls.length = 0;
  const btn = { dataset: { anRetry: 'impact' }, disabled: false };
  await els.get('analytics').handlers.click({ target: { closest: () => btn } });

  assert.deepEqual(calls.map(u => u.split('?')[0]), ['/analytics/impact']);
  assert.equal(analyticsState.isLoaded('impact'), true);
  assert.equal(els.get('an-imp-reached').textContent, '7');
});

test('Refresh forces ?refresh=1 on cached endpoints and reports failures honestly', async () => {
  calls.length = 0;
  failing = new Set(['/analytics/insights']);
  toasts.length = 0;
  await els.get('an-refresh-btn').handlers.click();

  assert.ok(calls.some(u => u === '/analytics/overview?refresh=1'));
  assert.ok(calls.some(u => u === '/analytics/activity-heatmap?days=90&refresh=1'));
  assert.deepEqual(toasts.at(-1), ['Some sections could not be refreshed', 'error']);
  assert.ok(els.get('an-insights-list').innerHTML.includes('data-an-retry="insights"'));
});
