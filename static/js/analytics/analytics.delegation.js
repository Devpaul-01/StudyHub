/**
 * ============================================================================
 * ANALYTICS DELEGATION — analytics.delegation.js
 * Save as: /static/js/analytics/analytics.delegation.js
 *
 * Exports:
 *   AnalyticsHandlers  — spread into UNIFIED_ACTIONS in app.unified.js
 *   initAnalytics      — called by analytics.init.js MutationObserver
 *
 * FIX: Renderers now target the granular element IDs that actually exist in
 * the HTML, instead of container IDs (an-engagement-card, an-impact-card,
 * an-comparison-card, an-heatmap-body) that don't exist.
 * ============================================================================
 */

import { analyticsState } from './analytics.state.js';
import * as analyticsApi  from './analytics.api.js';
import { escapeHTML as esc, fmt, buildCsv } from './analytics.utils.js';
import {
  buildHeroStats,
  buildInsights,
  buildAnalyticsSkeleton,
  buildSectionError,
} from './analytics.templates.js';

// ─────────────────────────────────────────────────────────────────────────────
// PRIVATE DOM HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function $id(id) { return document.getElementById(id); }

function setText(id, val) {
  const el = $id(id);
  if (el) el.textContent = val;
}

function setHTML(id, html) {
  const el = $id(id);
  if (el) el.innerHTML = html;
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTIONS — each endpoint renders independently and fails independently
// ─────────────────────────────────────────────────────────────────────────────

function renderOverview(data) {
  // replaces the whole an-hero-grid — this ID exists in HTML ✅
  setHTML('an-hero-grid', buildHeroStats(data));
}

function renderHeatmap(data) {
  const { heatmap, summary } = data;

  // ── Month labels → an-heatmap-months ──────────────────────────────────────
  let lastMonth = null;
  const monthLabels = heatmap.map(day => {
    const m = new Date(day.date).getMonth();
    if (m !== lastMonth) {
      lastMonth = m;
      return `<span class="an-month-lbl">${esc(new Date(day.date).toLocaleString('default', { month: 'short' }))}</span>`;
    }
    return '';
  }).join('');
  setHTML('an-heatmap-months', monthLabels);

  // ── Heat cells → an-heatmap-grid ─────────────────────────────────────────
  const cells = heatmap.map(day => {
    const dateLabel = new Date(day.date).toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric' });
    return `<div class="an-heat-cell an-heat-${esc(day.level)}"
      data-tip-date="${esc(dateLabel)}"
      data-tip-score="Score: ${esc(day.score)}"
      data-tip-activity="Posts: ${esc(day.posts)} · Comments: ${esc(day.comments)}"></div>`;
  }).join('');
  setHTML('an-heatmap-grid', cells);

  // ── Summary stats → individual IDs ───────────────────────────────────────
  setText('an-active-days', summary.active_days);
  setText('an-streak',      summary.current_streak);
  setText('an-avg-score',   summary.avg_daily_score);

  _bindHeatmapTooltips();
}

function renderInsights(data) {
  setHTML('an-insights-list', buildInsights(data));
}

function renderEngagement(data) {
  const p = data.posts;
  const c = data.comments;
  const t = data.threads;
  const totalLikes = (p.total_likes || 0) + (c.total_likes || 0);

  // Engagement grid values
  setText('an-eng-posts',        fmt(p.total_created));
  setText('an-eng-posts-sub',    `${fmt(p.total_views)} views total`);
  setText('an-eng-comments',     fmt(c.total_created));
  setText('an-eng-comments-sub', `${fmt(c.marked_helpful)} marked helpful`);
  setText('an-eng-threads',      fmt(t.joined));
  setText('an-eng-threads-sub',  `${fmt(t.messages_sent)} messages`);
  setText('an-eng-likes',        fmt(totalLikes));
  setText('an-eng-likes-sub',    `${fmt(c.marked_solution)} solutions`);

  // Engagement rate label (in the card sub-header)
  if (p.engagement_rate) {
    setText('an-engagement-rate-label', `${p.engagement_rate}% eng. rate`);
  }

  // Best post (if the container exists in the HTML)
  if (p.best_post) {
    const bestPostEl = $id('an-best-post');
    if (bestPostEl) {
      bestPostEl.innerHTML = `
        <div class="an-best-post-label">🌟 Best Post</div>
        <div class="an-best-post-title">${esc(p.best_post.title)}</div>
        <div class="an-best-post-stats">
          ${fmt(p.best_post.views)} views · ${fmt(p.best_post.likes)} likes · ${fmt(p.best_post.comments)} comments
        </div>`;
      bestPostEl.style.display = '';
    }
  }
}

function renderImpact(data) {
  const imp = data.impact;

  setText('an-imp-reached',     fmt(imp.people_reached));
  setText('an-imp-answered',    fmt(imp.questions_answered));
  setText('an-imp-solved',      fmt(imp.questions_solved));
  setText('an-imp-resources',   fmt(imp.resources_shared));
  setText('an-imp-bookmarked',  fmt(imp.times_bookmarked));
  setText('an-imp-connections', fmt(imp.active_connections));
  setText('an-impact-score',    `Score: ${fmt(data.impact_score)}`);
}

function renderComparison(data) {
  const y = data.your_stats;
  const a = data.average_stats;
  const c = data.comparison;

  // Helper to populate one comparison row
  function fillRow(youVal, avgVal, cmpEntry, barId, youId, avgId, badgeId) {
    const { status, multiplier } = cmpEntry;
    const pct      = Math.min((multiplier / 2) * 100, 100);
    const bar      = $id(barId);
    if (bar) {
      bar.className = `an-compare-bar ${status === 'above' ? 'an-bar--above' : 'an-bar--below'}`;
      // Animate bar
      bar.style.width = '0%';
      requestAnimationFrame(() => { bar.style.width = `${pct}%`; });
    }
    setText(youId,   fmt(youVal));
    setText(avgId,   fmt(avgVal));
    const badge = $id(badgeId);
    if (badge) {
      badge.className = `an-cmp-badge ${status === 'above' ? 'an-badge--pos' : 'an-badge--neg'}`;
      badge.textContent = status === 'above' ? `${multiplier}× avg` : 'below avg';
    }
  }

  fillRow(y.posts,       a.posts,       c.posts,       'an-cmp-posts-bar', 'an-cmp-posts-you',    'an-cmp-posts-avg',    'an-cmp-posts-badge');
  fillRow(y.reputation,  a.reputation,  c.reputation,  'an-cmp-rep-bar',   'an-cmp-rep-you',      'an-cmp-rep-avg',      'an-cmp-rep-badge');
  fillRow(y.helpful,     a.helpful,     c.helpful,     'an-cmp-helpful-bar','an-cmp-helpful-you', 'an-cmp-helpful-avg',  'an-cmp-helpful-badge');
  fillRow(y.connections, a.connections, c.connections, 'an-cmp-conn-bar',  'an-cmp-conn-you',     'an-cmp-conn-avg',     'an-cmp-conn-badge');
}

const HEATMAP_DAYS = 90;

// key → how to fetch it, how to render it, where its error banner goes.
const SECTIONS = {
  overview:   { label: 'your overview',   anchor: 'an-hero-grid',     fetch: (o) => analyticsApi.fetchOverview(o),                    render: renderOverview },
  heatmap:    { label: 'the heatmap',     anchor: 'an-heatmap-grid',  fetch: (o) => analyticsApi.fetchActivityHeatmap(HEATMAP_DAYS, o), render: renderHeatmap },
  insights:   { label: 'insights',        anchor: 'an-insights-list', fetch: (o) => analyticsApi.fetchInsights(o),                    render: renderInsights },
  engagement: { label: 'engagement',      anchor: 'an-eng-posts',     fetch: (o) => analyticsApi.fetchEngagement(o),                  render: renderEngagement },
  impact:     { label: 'impact',          anchor: 'an-imp-reached',   fetch: (o) => analyticsApi.fetchImpact(o),                      render: renderImpact },
  comparison: { label: 'the comparison',  anchor: 'an-cmp-posts-bar', fetch: ()  => analyticsApi.fetchComparison(),                   render: renderComparison },
};

function clearSectionError(key) {
  $id(`an-error-${key}`)?.remove();
}

function showSectionError(key) {
  clearSectionError(key);
  const spec   = SECTIONS[key];
  const anchor = $id(spec.anchor);
  if (!anchor) return;

  // Cards get the banner at the top of the card; the hero grid / insights list
  // (no card wrapper) get it inside the container itself.
  const host = key === 'overview' || key === 'insights'
    ? anchor
    : (anchor.closest('.an-card') || anchor);
  if (key === 'overview') host.innerHTML = '';   // drop the skeleton placeholders
  host.insertAdjacentHTML('afterbegin', buildSectionError(key, spec.label));
}

/**
 * Load one section. Returns true on success.
 * A failure NEVER marks the section loaded, so it stays retryable, and it
 * shows an inline error with a Retry button instead of an empty panel.
 * On a forced refresh that fails, the previously rendered data stays visible
 * (with the error banner on top) rather than being wiped.
 */
async function loadSection(key, force = false) {
  if (analyticsState.isLoaded(key) && !force) return true;

  const spec = SECTIONS[key];
  const data = await spec.fetch({ refresh: force });

  if (data == null) {
    if (!analyticsState.isLoaded(key)) analyticsState.invalidate(key);
    showSectionError(key);
    return false;
  }

  clearSectionError(key);
  analyticsState[key] = data;
  analyticsState.markLoaded(key);
  try {
    spec.render(data);
  } catch (e) {
    // A payload we can't render is a failure too, not a blank panel.
    console.error(`[analytics] render ${key} failed:`, e);
    analyticsState.invalidate(key);
    showSectionError(key);
    return false;
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// HEATMAP TOOLTIP
// ─────────────────────────────────────────────────────────────────────────────

function _bindHeatmapTooltips() {
  const tip = $id('an-tooltip');
  if (!tip) return;

  document.querySelectorAll('.an-heat-cell[data-tip-date]').forEach(cell => {
    cell.addEventListener('mouseenter', () => {
      // Built with textContent (no innerHTML) so tooltip text is never parsed as markup.
      const date = document.createElement('strong');
      date.textContent = cell.dataset.tipDate;
      tip.replaceChildren(
        date,
        document.createElement('br'), document.createTextNode(cell.dataset.tipScore),
        document.createElement('br'), document.createTextNode(cell.dataset.tipActivity),
      );
      tip.style.display = 'block';
    });
    cell.addEventListener('mousemove', e => {
      tip.style.left = `${e.clientX + 12}px`;
      tip.style.top  = `${e.clientY - 36}px`;
    });
    cell.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT HELPER
// ─────────────────────────────────────────────────────────────────────────────

async function doExport(type) {
  const data = await analyticsApi.fetchExportData(type);
  if (!data?.records?.length) {
    showToast('No data to export', 'info');
    return;
  }

  const csv = buildCsv(data.records);

  // Leading BOM so Excel opens the file as UTF-8 (emoji / non-ASCII titles).
  const blob = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const a    = Object.assign(document.createElement('a'), {
    href:     blob,
    download: `analytics_${type}_${new Date().toISOString().slice(0, 10)}.csv`,
  });
  a.click();
  // Revoke on the next tick: revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(blob), 1000);
  showToast(
    data.truncated ? 'Export ready — limited to the most recent rows' : 'Export ready ✅',
    data.truncated ? 'info' : 'success',
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// LOAD ALL — parallel fetch of every section
// ─────────────────────────────────────────────────────────────────────────────

async function loadAll(force = false) {
  const results = await Promise.all(Object.keys(SECTIONS).map(key => loadSection(key, force)));
  const allOk = results.every(Boolean);
  if (allOk) analyticsState.lastUpdated = new Date();
  _renderLastUpdated();
  return allOk;
}

/** "Updated 14:05" next to the refresh button, so staleness is visible. */
function _renderLastUpdated() {
  const el = $id('an-last-updated');
  if (!el || !analyticsState.lastUpdated) return;
  el.textContent = `Updated ${analyticsState.lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC: initAnalytics — called by analytics.init.js MutationObserver
// ─────────────────────────────────────────────────────────────────────────────

// Tracks whether the direct DOM listeners have been bound (survive re-visits)
let _listenersBound = false;

function _bindDirectListeners() {
  if (_listenersBound) return;
  _listenersBound = true;

  // ── Export select (fires 'change', not 'click' — can't use UNIFIED_ACTIONS) ──
  const exportSelect = $id('an-export-select');
  if (exportSelect) {
    exportSelect.addEventListener('change', async () => {
      const type = exportSelect.value;
      if (!type) return;                       // user picked the placeholder option
      await doExport(type);
      exportSelect.value = '';                 // reset back to "Export data…" after download
    });
  }

  // ── Refresh button (no data-action in HTML — wire it up directly) ──────────
  const refreshBtn = $id('an-refresh-btn');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async () => {
      if (refreshBtn.classList.contains('an-spinning')) return;   // already refreshing
      refreshBtn.classList.add('an-spinning');
      try {
        // force=true → ?refresh=1: the server drops this user's cached payloads
        // (at most once per 30s) so the numbers really are recomputed.
        const ok = await loadAll(true);
        showToast(ok ? 'Analytics refreshed' : 'Some sections could not be refreshed', ok ? 'success' : 'error');
      } finally {
        refreshBtn.classList.remove('an-spinning');
      }
    });
  }

  // ── Per-section Retry buttons (rendered dynamically → delegate) ────────────
  $id('analytics')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-an-retry]');
    if (!btn || !SECTIONS[btn.dataset.anRetry]) return;
    btn.disabled = true;
    const ok = await loadSection(btn.dataset.anRetry, true);
    if (ok) analyticsState.lastUpdated = new Date();
    _renderLastUpdated();
    // On failure showSectionError() re-rendered a fresh banner; nothing else to do.
  });
}

export async function initAnalytics() {
  if (analyticsState.isInitialized()) {
    console.log('[analytics] Re-activated (already loaded)');
    return;
  }

  analyticsState.setInitialized(true);
  console.log('[analytics] Initializing...');

  // Bind the export select + refresh button (safe to call multiple times)
  _bindDirectListeners();

  // Show skeleton while data loads (an-hero-grid exists ✅)
  setHTML('an-hero-grid', buildAnalyticsSkeleton());

  await loadAll();

  console.log('[analytics] ✅ Initialized');
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC: AnalyticsHandlers — spread into UNIFIED_ACTIONS in app.unified.js
// ─────────────────────────────────────────────────────────────────────────────

// Nothing in the markup uses data-action="analytics-*": the refresh button and
// the export <select> are wired directly in _bindDirectListeners(). The object
// is kept (empty) because app.unified.js spreads it into UNIFIED_ACTIONS.
export const AnalyticsHandlers = {};
