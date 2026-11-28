/**
 * ============================================================================
 * ANALYTICS TEMPLATES — analytics.templates.js
 * Save as: /static/js/analytics/analytics.templates.js
 *
 * Pure functions: data in → HTML string out.
 * No DOM writes happen here — all rendering is done by analytics.delegation.js.
 * Mirrors the pattern of profile.templates.js.
 *
 * Only hero stats, insights and the skeleton are rendered from templates; the
 * heatmap / engagement / impact / comparison cards are static HTML in
 * feed2.html whose values are filled by id in analytics.delegation.js.
 * ============================================================================
 */

import { escapeHTML as esc, fmt } from './analytics.utils.js';

// ── Skeleton loader ──────────────────────────────────────────────────────────

export function buildAnalyticsSkeleton() {
  return `
    <div class="an-skeleton-wrap">
      <div class="an-skel an-skel--hero"></div>
      <div class="an-skel an-skel--hero"></div>
      <div class="an-skel an-skel--hero"></div>
      <div class="an-skel an-skel--hero"></div>
      <div class="an-skel an-skel--wide"></div>
      <div class="an-skel an-skel--block"></div>
      <div class="an-skel an-skel--block"></div>
      <div class="an-skel an-skel--block"></div>
    </div>`;
}

// ── Per-section error state ──────────────────────────────────────────────────

export function buildSectionError(key, label) {
  return `
    <div class="an-error" id="an-error-${esc(key)}" role="alert">
      <span class="an-error-msg">Couldn't load ${esc(label)}.</span>
      <button type="button" class="an-retry-btn" data-an-retry="${esc(key)}">Retry</button>
    </div>`;
}

// ── Hero Stats ───────────────────────────────────────────────────────────────

export function buildHeroStats(data) {
  if (!data) return '';

  const h  = data.hero_stats;
  const c  = data.current_stats;
  const al = h.activity_level;

  const repChange = h.reputation_change;
  const repSign   = repChange >= 0 ? '+' : '';
  const repClass  = repChange >= 0 ? 'an-badge--pos' : 'an-badge--neg';
  const repLabel  = repChange >= 0 ? '▲ up' : '▼ down';

  return `
    <!-- Views -->
    <div class="an-hero-card">
      <div class="an-hero-icon">👁️</div>
      <div class="an-hero-value">${fmt(h.weekly_views)}</div>
      <div class="an-hero-label">Views this week</div>
      <div class="an-hero-badge an-badge--neu">7d</div>
    </div>

    <!-- Helpful -->
    <div class="an-hero-card">
      <div class="an-hero-icon">🤝</div>
      <div class="an-hero-value">${fmt(h.helpful_count)}</div>
      <div class="an-hero-label">Helpful marks</div>
      <div class="an-hero-badge an-badge--neu">${fmt(c.total_helpful)} total</div>
    </div>

    <!-- Dept rank -->
    <div class="an-hero-card">
      <div class="an-hero-icon">🏆</div>
      <div class="an-hero-value">${h.department_rank != null ? `#${fmt(h.department_rank)}` : '—'}</div>
      <div class="an-hero-label">Dept. rank</div>
      <div class="an-hero-badge an-badge--pos">${esc(c.reputation_level)}</div>
    </div>

    <!-- Reputation change -->
    <div class="an-hero-card">
      <div class="an-hero-icon">⭐</div>
      <div class="an-hero-value">${repSign}${fmt(Math.abs(repChange))}</div>
      <div class="an-hero-label">Rep gained</div>
      <div class="an-hero-badge ${repClass}">${repLabel}</div>
    </div>

    <!-- Activity level -->
    <div class="an-hero-card an-hero-card--wide">
      <div class="an-hero-icon">${esc(al.emoji)}</div>
      <div class="an-hero-value">${esc(al.level)}</div>
      <div class="an-hero-label">Activity level</div>
      <div class="an-activity-dot" style="background:${esc(al.color)}"></div>
    </div>`;
}

// ── AI Insights ──────────────────────────────────────────────────────────────

export function buildInsights(data) {
  if (!data?.insights?.length) {
    return `<p class="an-empty">Keep posting to unlock personalised insights!</p>`;
  }

  return data.insights.map((ins, i) => `
    <div class="an-insight-card" style="animation-delay:${i * 0.08}s">
      <div class="an-insight-head">${esc(ins.icon)} ${esc(ins.title)}</div>
      <div class="an-insight-msg">${esc(ins.message)}</div>
      <div class="an-insight-action">→ ${esc(ins.actionable)}</div>
    </div>`).join('');
}
