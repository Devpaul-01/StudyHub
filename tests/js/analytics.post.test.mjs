import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPostAnalytics } from '../../static/js/analytics/analytics.post.js';

const XSS = '<img src=x onerror=alert(1)>';
const data = (over = {}) => ({
  post: { id: 1, title: 'Intro to graphs', posted_at: '2026-11-01T10:00:00' },
  metrics: { views: 1500, reactions: 3, dislikes: 0, comments: 2, bookmarks: 1, engagement_rate: 4.5 },
  reactions: { like: 3 },
  timeline: [{ date: '2026-11-20', views: 2 }, { date: '2026-11-21', views: 5 }],
  ...over,
});

test('renders metrics, timeline bars and reactions', () => {
  const html = buildPostAnalytics(data());
  assert.ok(html.includes('Intro to graphs'));
  assert.ok(html.includes('1.5k'));
  assert.ok(html.includes('4.5%'));
  assert.equal((html.match(/<rect /g) || []).length, 2);
  assert.ok(html.includes('<li><span>like</span>'));
});

test('escapes the title, reaction names and dates', () => {
  const html = buildPostAnalytics(data({
    post: { id: 1, title: XSS, posted_at: null },
    reactions: { [XSS]: 1 },
    timeline: [{ date: XSS, views: 1 }],
  }));
  assert.ok(!html.includes('<img'), html);
});

test('empty timeline and missing data have friendly states', () => {
  assert.ok(buildPostAnalytics(data({ timeline: [] })).includes('No views in the last 30 days'));
  assert.ok(buildPostAnalytics(null).includes('No analytics available'));
});
