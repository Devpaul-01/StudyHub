import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeroStats, buildInsights } from '../../static/js/analytics/analytics.templates.js';

const XSS = '<img src=x onerror=alert(1)>';

function overview(overrides = {}) {
  return {
    hero_stats: {
      weekly_views: 3, helpful_count: 2, department_rank: 4, reputation_change: 5,
      activity_level: { emoji: '🔥', level: 'High', color: '#fff' },
      ...overrides,
    },
    current_stats: { total_helpful: 9, reputation_level: 'Scholar' },
  };
}

test('insights escape every dynamic field', () => {
  const html = buildInsights({ insights: [{ icon: XSS, title: XSS, message: XSS, actionable: XSS }] });
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('&lt;img'));
});

test('hero stats escape activity level and reputation level', () => {
  const data = overview({ activity_level: { emoji: XSS, level: XSS, color: '"><script>' } });
  data.current_stats.reputation_level = XSS;
  const html = buildHeroStats(data);
  assert.ok(!html.includes('<img') && !html.includes('<script'), html);
});

test('null department rank renders a dash, not "#null"', () => {
  const html = buildHeroStats(overview({ department_rank: null }));
  assert.ok(!html.includes('#null'));
  assert.ok(html.includes('—'));
});

test('real department rank still renders', () => {
  assert.ok(buildHeroStats(overview({ department_rank: 4 })).includes('#4'));
});
