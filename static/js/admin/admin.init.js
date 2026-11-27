/**
 * ============================================================================
 * ADMIN PANEL — admin.init.js
 *
 * Batch 5: this is the first UI for the four admin routes in
 * routes/admin.py (health, scheduler, ai-providers, reconciliation),
 * which already existed as a working, admin_required-gated JSON API with
 * no frontend calling any of them. Also wires up the admin/moderator
 * -only POST /leaderboard/snapshot (routes/student/leaderboard.py),
 * flagged as the fifth admin-facing route in the original audit.
 *
 * Uses the global `rootApi` client from core/api.js, loaded by base.html.
 * Unlike the student pages, which use `api` (base URL /student), the admin
 * panel talks to /admin/... so every path passed to rootApi is the full,
 * root-relative path.
 * ============================================================================
 */

function $(id) { return document.getElementById(id); }
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// rootApi throws on any non-2xx response, with the server's message on
// error.message and the HTTP status on error.status. Surface that instead
// of a fixed string so a 403, a 429 and a validation error are told apart.
function errorText(error, fallback) {
  if (error?.status === 403) return 'You do not have permission to do this.';
  if (error?.status === 429) return 'Too many requests. Wait a moment and try again.';
  const message = error?.message;
  return message && message !== 'Request failed' ? message : fallback;
}

// ── Health ──────────────────────────────────────────────────────────────

async function loadHealth() {
  const el = $('admin-health-body');
  el.textContent = 'Loading…';
  try {
    const res = await rootApi.get('/admin/health');
    if (res?.status !== 'success') {
      el.innerHTML = `<div class="admin-error">${escapeHtml(res?.message || 'Could not load')}</div>`;
      return;
    }
    const d = res.data;
    const statusClass = (ok) => ok ? 'admin-status-ok' : 'admin-status-error';
    el.innerHTML = `
      <div class="admin-status-row"><span>Database</span>
        <span class="${statusClass(d.database.connected)}">${d.database.connected ? 'Connected' : 'Down'}</span></div>
      <div class="admin-status-row"><span>Redis</span>
        <span class="${statusClass(d.redis.connected)}">${d.redis.connected ? `Connected (${d.redis.latency_ms}ms)` : (d.redis.configured === false ? 'Not configured' : 'Down')}</span></div>
      <div class="admin-status-row"><span>Email configured</span>
        <span class="${d.email_configured ? 'admin-status-ok' : 'admin-status-warn'}">${d.email_configured ? 'Yes' : 'No'}</span></div>
      <div class="admin-status-row"><span>Rate limiter storage</span><span>${escapeHtml(d.rate_limiter_storage)}</span></div>
      <div class="admin-status-row"><span>Environment</span><span>${escapeHtml(d.environment)}</span></div>
    `;
  } catch (error) {
    console.error('Admin health error:', error);
    el.innerHTML = `<div class="admin-error">${escapeHtml(errorText(error, 'Could not load health status.'))}</div>`;
  }
}

// ── Scheduler ───────────────────────────────────────────────────────────

async function loadScheduler() {
  const el = $('admin-scheduler-body');
  el.textContent = 'Loading…';
  try {
    const res = await rootApi.get('/admin/scheduler');
    if (res?.status !== 'success') {
      el.innerHTML = `<div class="admin-error">${escapeHtml(res?.message || 'Could not load')}</div>`;
      return;
    }
    const d = res.data;
    // Job list and last-run outcomes are shared state (the same on every
    // instance); only the first row describes the instance that answered.
    const lastRun = (j) => {
      if (!j.last_run) return 'never recorded';
      const when = new Date(j.last_run.finished_at).toLocaleString();
      return `${j.last_run.status === 'ok' ? 'ok' : 'FAILED'} · ${when}`;
    };
    const jobRows = (d.jobs || []).map(j => `
      <div class="admin-status-row">
        <span>${escapeHtml(j.name || j.id)}</span>
        <span class="${j.last_run && j.last_run.status !== 'ok' ? 'admin-status-error' : ''}">${escapeHtml(lastRun(j))}</span>
      </div>`).join('');
    el.innerHTML = `
      <div class="admin-status-row"><span>Scheduler on this instance</span>
        <span class="${d.instance_runs_scheduler ? 'admin-status-ok' : 'admin-status-warn'}">${d.instance_runs_scheduler ? 'Running' : 'Off here'}</span></div>
      <div class="admin-card-desc">Last run of each job (shared across instances)</div>
      ${jobRows}
    `;
  } catch (error) {
    console.error('Admin scheduler error:', error);
    el.innerHTML = `<div class="admin-error">${escapeHtml(errorText(error, 'Could not load scheduler status.'))}</div>`;
  }
}

// ── AI Providers ────────────────────────────────────────────────────────

async function loadProviders() {
  const el = $('admin-providers-body');
  el.textContent = 'Loading…';
  try {
    const res = await rootApi.get('/admin/ai-providers');
    if (res?.status !== 'success') {
      el.innerHTML = `<div class="admin-error">${escapeHtml(res?.message || 'Could not load')}</div>`;
      return;
    }
    const d = res.data;
    const row = (label, value, cls = '') =>
      `<div class="admin-status-row"><span>${escapeHtml(label)}</span><span class="${cls}">${escapeHtml(value)}</span></div>`;
    // In-memory cooldown state is per-instance, so flag it: with more than
    // one instance the card would only describe the instance that answered.
    const stateRow = row(
      'Cooldown state',
      d.state_source,
      d.state_source === 'redis' ? '' : 'admin-status-warn'
    );

    if (!d.configured) {
      el.innerHTML = row('AI gateway', 'Not configured', 'admin-status-error') + stateRow;
      return;
    }

    el.innerHTML = [
      row('AI gateway', d.cooling_down ? 'Cooling down' : 'OK',
          d.cooling_down ? 'admin-status-error' : 'admin-status-ok'),
      row('Base URL', d.base_url),
      row('Project', d.project_id),
      row('Text model', `${d.text_model} (+${d.text_model_fallback_count} fallback)`),
      row('Vision model', d.supports_vision
          ? `${d.vision_model} (+${d.vision_model_fallback_count} fallback)`
          : 'Not supported'),
      row('Cooldown period', `${d.cooldown_period_seconds}s`),
      stateRow,
    ].join('');
  } catch (error) {
    console.error('Admin providers error:', error);
    el.innerHTML = `<div class="admin-error">${escapeHtml(errorText(error, 'Could not load provider status.'))}</div>`;
  }
}

// ── Reconciliation ──────────────────────────────────────────────────────

async function runReconciliation() {
  const btn = $('admin-reconciliation-btn');
  const resultEl = $('admin-reconciliation-result');
  btn.disabled = true;
  btn.textContent = 'Running…';
  resultEl.textContent = '';
  try {
    const res = await rootApi.post('/admin/reconciliation/run');
    if (res?.status === 'success') {
      const d = res.data;
      resultEl.textContent =
        `Checked ${d.counters_checked} counters — ${d.drifts_found} drift(s) found, ` +
        `${d.corrected_count} corrected, ${d.alerted_only_count} alerted-only.`;
    } else {
      resultEl.textContent = res?.message || 'Reconciliation failed.';
    }
  } catch (error) {
    console.error('Reconciliation error:', error);
    resultEl.textContent = errorText(error, 'Reconciliation failed.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run Now';
  }
}

// ── Leaderboard snapshot ────────────────────────────────────────────────

async function runSnapshot(type) {
  const resultEl = $('admin-snapshot-result');
  resultEl.textContent = 'Running…';
  try {
    const res = await rootApi.post('/student/leaderboard/snapshot', { type });
    if (res?.status === 'success') {
      const d = res.data;
      // The server says plainly when nothing was created (already taken
      // today / nobody to rank); only report counts for a real snapshot.
      resultEl.textContent = d.snapshot_created
        ? `Snapshot (${type}): ${d.created} created, ${d.skipped} skipped, ${d.total_ranked} ranked.`
        : res.message;
    } else {
      resultEl.textContent = res?.message || 'Snapshot failed.';
    }
  } catch (error) {
    console.error('Snapshot error:', error);
    resultEl.textContent = errorText(error, 'Snapshot failed.');
  }
}

// ── Moderation queue ────────────────────────────────────────────────────

// Pagination state for the queue, and a counter so a slow response for an
// old filter/page cannot overwrite the list for the current one.
let reportPage = 1;
let reportsRequestSeq = 0;

async function loadReports({ resetPage = false } = {}) {
  const el = $('admin-mod-reports');
  if (resetPage) reportPage = 1;
  const seq = ++reportsRequestSeq;
  el.textContent = 'Loading…';
  const status = $('admin-mod-status-filter')?.value || 'pending';
  const type   = $('admin-mod-type-filter')?.value || 'all';

  try {
    const res = await rootApi.get(
      `/admin/moderation/reports?status=${status}&type=${type}&page=${reportPage}`
    );
    if (seq !== reportsRequestSeq) return; // a newer request superseded this one
    if (res?.status !== 'success') {
      el.innerHTML = `<div class="admin-error">${escapeHtml(res?.message || 'Could not load reports')}</div>`;
      return;
    }
    const { reports = [], pagination } = res.data;
    if (!reports.length && reportPage > 1) {
      // The last report on this page was just resolved: step back a page.
      reportPage = Math.max(1, Math.min(reportPage - 1, pagination.pages || 1));
      return loadReports();
    }
    renderPager(pagination);
    if (!reports.length) {
      el.innerHTML = `<div class="admin-card-desc">No reports match this filter.</div>`;
      return;
    }
    el.innerHTML = reports.map(reportCard).join('');
  } catch (error) {
    if (seq !== reportsRequestSeq) return;
    console.error('Load reports error:', error);
    el.innerHTML = `<div class="admin-error">${escapeHtml(errorText(error, 'Could not load reports.'))}</div>`;
  }
}

function renderPager(pagination) {
  const pager = $('admin-mod-pager');
  if (!pager) return;
  const pages = pagination?.pages || 1;
  if (!pagination || pagination.total === 0) {
    pager.innerHTML = '';
    return;
  }
  pager.innerHTML = `
    <button class="admin-action-btn" data-action="admin-reports-prev" ${reportPage <= 1 ? 'disabled' : ''}>Previous</button>
    <span class="admin-mod-meta">Page ${reportPage} of ${pages} · ${pagination.total} report${pagination.total === 1 ? '' : 's'}</span>
    <button class="admin-action-btn" data-action="admin-reports-next" ${reportPage >= pages ? 'disabled' : ''}>Next</button>`;
}

const ACTION_LABELS = {
  content_removed: 'Content removed',
  warning_issued: 'Warning issued',
  no_action: 'No action needed',
  duplicate: 'Duplicate',
};

function reportCard(r) {
  const preview = r.content_preview;
  const removedNote = preview?.removed ? ' <em>(content removed)</em>' : '';
  const previewText = r.type === 'post'
    ? (preview ? `${escapeHtml(preview.title || '(untitled)')} — ${escapeHtml(preview.excerpt || '')}${removedNote}` : '(post not available)')
    : (preview ? `${escapeHtml(preview.body || '')}${removedNote}` : '(message not available)');

  const actionsHtml = r.status === 'pending' ? `
    <div class="admin-mod-actions">
      <select class="admin-mod-action-select">
        <option value="content_removed">Remove content</option>
        <option value="warning_issued">Issue warning</option>
        <option value="no_action">No action needed</option>
      </select>
      <select class="admin-mod-severity-select" hidden title="Warning severity">
        <option value="low">Low severity</option>
        <option value="medium">Medium severity</option>
        <option value="high">High severity</option>
      </select>
      <input type="text" class="admin-mod-notes-input" maxlength="2000" placeholder="Notes (optional)">
      <button class="admin-action-btn" data-action="admin-resolve-report"
              data-report-id="${r.id}" data-report-type="${escapeHtml(r.type)}">Resolve</button>
    </div>
  ` : `<div class="admin-mod-meta">Resolved by ${escapeHtml(r.reviewer?.name || '—')} • ${escapeHtml(ACTION_LABELS[r.action_taken] || r.action_taken || '')}${r.review_notes ? ` — “${escapeHtml(r.review_notes)}”` : ''}</div>`;

  return `
    <div class="admin-mod-report" data-report-id="${r.id}" data-report-type="${escapeHtml(r.type)}">
      <div class="admin-mod-report-header">
        <span class="admin-mod-badge">${escapeHtml(r.type)} • ${escapeHtml(r.reason)}</span>
        <span class="admin-mod-meta">${r.reported_at ? new Date(r.reported_at).toLocaleString() : ''}</span>
      </div>
      <div class="admin-mod-preview">${previewText}</div>
      <div class="admin-mod-meta">
        Reported by ${escapeHtml(r.reporter?.name || 'Unknown')}
        ${r.description ? ` — "${escapeHtml(r.description)}"` : ''}
      </div>
      ${actionsHtml}
    </div>`;
}

function showCardError(card, message) {
  let box = card.querySelector('.admin-mod-error');
  if (!box) {
    box = document.createElement('div');
    box.className = 'admin-error admin-mod-error';
    card.appendChild(box);
  }
  box.textContent = message;
}

async function resolveReport(reportId, reportType, card) {
  const select = card.querySelector('.admin-mod-action-select');
  const notesInput = card.querySelector('.admin-mod-notes-input');
  const btn = card.querySelector('[data-action="admin-resolve-report"]');

  btn.disabled = true;
  btn.textContent = 'Resolving…';
  try {
    const res = await rootApi.post(`/admin/moderation/reports/${reportType}/${reportId}/resolve`, {
      action_taken: select.value,
      review_notes: notesInput.value.trim(),
      ...(select.value === 'warning_issued'
        ? { severity: card.querySelector('.admin-mod-severity-select').value }
        : {}),
    });
    if (res?.status === 'success') {
      loadReports(); // simplest correct refresh — re-fetches the current filter
    } else {
      showCardError(card, res?.message || 'Could not resolve report');
      btn.disabled = false;
      btn.textContent = 'Resolve';
    }
  } catch (error) {
    console.error('Resolve report error:', error);
    showCardError(card, errorText(error, 'Could not resolve report'));
    btn.disabled = false;
    btn.textContent = 'Resolve';
    // 409 means someone else already resolved it: refresh to show who/what.
    if (error?.status === 409) loadReports();
  }
}

// ── Delegation ──────────────────────────────────────────────────────────

function setupDelegation() {
  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;

    if (action === 'admin-refresh-health')        loadHealth();
    else if (action === 'admin-refresh-scheduler') loadScheduler();
    else if (action === 'admin-refresh-providers') loadProviders();
    else if (action === 'admin-run-reconciliation') runReconciliation();
    else if (action === 'admin-run-snapshot')        runSnapshot(target.dataset.type);
    else if (action === 'admin-refresh-reports')     loadReports();
    else if (action === 'admin-reports-prev')        { reportPage = Math.max(1, reportPage - 1); loadReports(); }
    else if (action === 'admin-reports-next')        { reportPage += 1; loadReports(); }
    else if (action === 'admin-resolve-report') {
      const card = target.closest('.admin-mod-report');
      if (card) resolveReport(target.dataset.reportId, target.dataset.reportType, card);
    }
  });

  $('admin-mod-status-filter')?.addEventListener('change', () => loadReports({ resetPage: true }));
  $('admin-mod-type-filter')?.addEventListener('change', () => loadReports({ resetPage: true }));

  // The severity picker only applies to warnings.
  document.addEventListener('change', (event) => {
    if (!event.target.matches('.admin-mod-action-select')) return;
    const severity = event.target.closest('.admin-mod-actions')?.querySelector('.admin-mod-severity-select');
    if (severity) severity.hidden = event.target.value !== 'warning_issued';
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupDelegation();

  // The template only renders the cards the current role may use, so load
  // only what is on the page (a moderator has no ops cards and vice versa).
  if ($('admin-health-body'))    loadHealth();
  if ($('admin-scheduler-body')) loadScheduler();
  if ($('admin-providers-body')) {
    loadProviders();
    // AI provider health is the one card worth auto-refreshing — a
    // provider going down mid-session is the most time-sensitive thing
    // here; the others are checked on demand via their refresh buttons.
    // Skipped while the tab is hidden (every poll spends from the 20/min
    // admin rate limit shared by all of this user's tabs) and refreshed as
    // soon as the tab is visible again.
    setInterval(() => { if (!document.hidden) loadProviders(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadProviders(); });
  }
  if ($('admin-mod-reports'))    loadReports();
});
