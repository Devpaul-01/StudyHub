/**
 * ============================================================================
 * ANALYTICS API — analytics.api.js
 * Save as: /static/js/analytics/analytics.api.js
 *
 * Uses the global `api` object loaded by /js/core/api.js (non-module script).
 * Uses the global `showToast` — same pattern as profile.api.js / feed.api.js.
 * No imports needed for either.
 *
 * Contract: every fetcher resolves to the endpoint's `data` object, or to
 * `null` when the request failed. Callers MUST treat `null` as a failure
 * (analytics.delegation.js shows a per-section error with a Retry button);
 * they must not treat it as "loaded".
 *
 * `{ refresh: true }` appends `?refresh=1`, which makes the server drop the
 * caller's own cached payload for that endpoint (rate limited server side).
 * ============================================================================
 */

async function getData(label, path, { refresh = false } = {}) {
  const url = refresh ? `${path}${path.includes('?') ? '&' : '?'}refresh=1` : path;
  try {
    const res = await api.get(url);
    return res?.data || null;
  } catch (e) {
    console.error(`[analytics.api] ${label}:`, e);
    return null;
  }
}

export const fetchOverview     = (opts) => getData('fetchOverview',   '/analytics/overview', opts);
export const fetchEngagement   = (opts) => getData('fetchEngagement', '/analytics/engagement', opts);
export const fetchImpact       = (opts) => getData('fetchImpact',     '/analytics/impact', opts);
export const fetchInsights     = (opts) => getData('fetchInsights',   '/analytics/insights', opts);
export const fetchComparison   = (opts) => getData('fetchComparison', '/analytics/comparison');

export function fetchActivityHeatmap(days = 90, opts) {
  return getData('fetchActivityHeatmap', `/analytics/activity-heatmap?days=${encodeURIComponent(days)}`, opts);
}

export function fetchPostAnalytics(postId) {
  return getData(`fetchPostAnalytics(${postId})`, `/analytics/post/${encodeURIComponent(postId)}`);
}

// ── Export (returns raw JSON for CSV conversion) ─────────────────────────────

export async function fetchExportData(type = 'overview') {
  const data = await getData(`fetchExportData(${type})`, `/analytics/export?type=${encodeURIComponent(type)}`);
  if (!data) showToast('Failed to export analytics data', 'error');
  return data;
}
