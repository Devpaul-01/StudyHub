/**
 * ============================================================================
 * PER-POST ANALYTICS — analytics.post.js
 *
 * The "📊 Analytics" button on "My posts" used to navigate the browser to the
 * JSON API route (/student/analytics/post/<id>) and show raw JSON (AN-09).
 * This module renders that same data in a small modal instead.
 *
 *   <script type="module" src="/static/js/analytics/analytics.post.js">
 *   → defines window.viewAnalytics(postId)
 *
 * buildPostAnalytics() is a pure data → HTML function (unit-tested in
 * tests/js/analytics.post.test.mjs); everything dynamic goes through
 * escapeHTML.
 * ============================================================================
 */

import { escapeHTML as esc, fmt } from './analytics.utils.js';

const MODAL_ID = 'an-post-modal';

/** Bars for the last-30-days view timeline (inline SVG, no chart library). */
function buildTimeline(timeline) {
  if (!timeline?.length) {
    return '<p class="anp-empty">No views in the last 30 days.</p>';
  }
  const max = Math.max(...timeline.map(t => Number(t.views) || 0), 1);
  const barW = 100 / timeline.length;
  const bars = timeline.map((t, i) => {
    const v = Number(t.views) || 0;
    const h = Math.max((v / max) * 100, v > 0 ? 4 : 0);
    return `<rect x="${(i * barW + barW * 0.15).toFixed(2)}" y="${(100 - h).toFixed(2)}" `
         + `width="${(barW * 0.7).toFixed(2)}" height="${h.toFixed(2)}" rx="1">`
         + `<title>${esc(t.date)}: ${esc(v)} view${v === 1 ? '' : 's'}</title></rect>`;
  }).join('');
  return `<svg class="anp-chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" `
       + `aria-label="Views per day, last 30 days">${bars}</svg>`;
}

export function buildPostAnalytics(data) {
  if (!data?.post || !data?.metrics) {
    return '<p class="anp-empty">No analytics available for this post.</p>';
  }
  const { post, metrics, reactions = {}, timeline = [] } = data;
  const posted = post.posted_at ? new Date(post.posted_at).toLocaleDateString() : '';

  const tiles = [
    ['👁️', 'Views',      fmt(metrics.views)],
    ['👍', 'Reactions',  fmt(metrics.reactions)],
    ['💬', 'Comments',   fmt(metrics.comments)],
    ['🔖', 'Bookmarks',  fmt(metrics.bookmarks)],
    ['📈', 'Engagement', metrics.engagement_rate != null ? `${esc(metrics.engagement_rate)}%` : '—'],
  ].map(([icon, label, value]) => `
      <div class="anp-tile"><div class="anp-tile-icon">${icon}</div>
        <div class="anp-tile-value">${value}</div><div class="anp-tile-label">${label}</div></div>`).join('');

  const reactionRows = Object.entries(reactions).map(([type, count]) =>
    `<li><span>${esc(type)}</span><strong>${fmt(count)}</strong></li>`).join('');

  return `
    <h2 class="anp-title" id="an-post-modal-title">${esc(post.title)}</h2>
    <div class="anp-sub">Posted ${esc(posted)}</div>
    <div class="anp-tiles">${tiles}</div>
    <h3 class="anp-h3">Views — last 30 days</h3>
    ${buildTimeline(timeline)}
    ${reactionRows ? `<h3 class="anp-h3">Reactions</h3><ul class="anp-reactions">${reactionRows}</ul>` : ''}`;
}

const STYLES = `
#${MODAL_ID}{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.55);padding:1rem}
#${MODAL_ID} .anp-card{background:#fff;color:#111827;border-radius:16px;max-width:560px;width:100%;max-height:90vh;overflow:auto;padding:1.5rem;position:relative;box-shadow:0 20px 50px rgba(0,0,0,.3)}
#${MODAL_ID} .anp-close{position:absolute;top:.75rem;right:.75rem;border:0;background:transparent;font-size:1.5rem;line-height:1;cursor:pointer;color:#6b7280}
#${MODAL_ID} .anp-title{margin:0 2rem .25rem 0;font-size:1.15rem}
#${MODAL_ID} .anp-sub{color:#6b7280;font-size:.85rem;margin-bottom:1rem}
#${MODAL_ID} .anp-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(90px,1fr));gap:.6rem;margin-bottom:1rem}
#${MODAL_ID} .anp-tile{border:1px solid #e5e7eb;border-radius:10px;padding:.6rem;text-align:center}
#${MODAL_ID} .anp-tile-value{font-weight:700;font-size:1.1rem}
#${MODAL_ID} .anp-tile-label{color:#6b7280;font-size:.75rem}
#${MODAL_ID} .anp-h3{font-size:.9rem;margin:1rem 0 .4rem}
#${MODAL_ID} .anp-chart{width:100%;height:90px;fill:#667eea;background:#f9fafb;border-radius:8px}
#${MODAL_ID} .anp-reactions{list-style:none;margin:0;padding:0}
#${MODAL_ID} .anp-reactions li{display:flex;justify-content:space-between;padding:.25rem 0;border-bottom:1px solid #f3f4f6;font-size:.9rem}
#${MODAL_ID} .anp-empty,#${MODAL_ID} .anp-loading{color:#6b7280;text-align:center;padding:1.5rem 0}
`;

function closeModal() {
  document.getElementById(MODAL_ID)?.remove();
  document.removeEventListener('keydown', onKeydown);
}

function onKeydown(e) {
  if (e.key === 'Escape') closeModal();
}

function openModal(innerHTML) {
  closeModal();
  if (!document.getElementById(`${MODAL_ID}-style`)) {
    const style = document.createElement('style');
    style.id = `${MODAL_ID}-style`;
    style.textContent = STYLES;
    document.head.appendChild(style);
  }
  const overlay = document.createElement('div');
  overlay.id = MODAL_ID;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', `${MODAL_ID}-title`);
  overlay.innerHTML = `<div class="anp-card"><button type="button" class="anp-close" aria-label="Close">×</button>
    <div class="anp-body">${innerHTML}</div></div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('.anp-close')) closeModal();
  });
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKeydown);
  overlay.querySelector('.anp-close').focus();
  return overlay;
}

/** Open the analytics modal for one of the current user's posts. */
export async function openPostAnalytics(postId) {
  const overlay = openModal('<p class="anp-loading">Loading analytics…</p>');
  const { fetchPostAnalytics } = await import('./analytics.api.js');
  const data = await fetchPostAnalytics(postId);
  if (!overlay.isConnected) return;                       // closed while loading
  overlay.querySelector('.anp-body').innerHTML = data
    ? buildPostAnalytics(data)
    : '<p class="anp-empty">Couldn\'t load analytics for this post. Close this and try again.</p>';
}

if (typeof window !== 'undefined') {
  window.viewAnalytics = openPostAnalytics;
}
