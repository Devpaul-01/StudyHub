/**
 * ============================================================================
 * POST VIEW — post-view.js
 * Dedicated single-post detail page. Self-contained: talks to the same
 * backend endpoints the main feed uses (GET/POST on /posts/<id>, /react,
 * /comments, /bookmark, /mark-solved) via the shared `api` client from
 * core/api.js (loaded globally by shell_base.html), but does NOT depend
 * on feed.state.js / app.unified.js / the feed2.html SPA globals — this
 * page is reachable standalone from search results and from another
 * user's profile, so it can't assume any of that machinery exists.
 * ============================================================================
 */

import { initResourceViewer, openResourceViewer } from '../resource.viewer.js';
import { initPostViewVideoAutoplay, notifyPostViewSlideChange } from './post-view.video_autoplay.js';

function $(id) { return document.getElementById(id); }

function escapeHtml(text) {
  if (text == null) return '';
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(text).replace(/[&<>"']/g, m => map[m]);
}

function formatTime(timestamp) {
  const date = new Date(timestamp);
  const now = new Date();
  const diff = Math.floor((now - date) / 1000);
  if (diff < 60) return 'Just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return date.toLocaleDateString();
}

const DOC_META = {
  pdf: { color: '#ef4444', icon: '📕' },
  doc: { color: '#3b82f6', icon: '📘' }, docx: { color: '#3b82f6', icon: '📘' },
  xls: { color: '#10b981', icon: '📗' }, xlsx: { color: '#10b981', icon: '📗' }, csv: { color: '#10b981', icon: '📗' },
  ppt: { color: '#f59e0b', icon: '📙' }, pptx: { color: '#f59e0b', icon: '📙' },
  zip: { color: '#8b5cf6', icon: '🗜️' }, rar: { color: '#8b5cf6', icon: '🗜️' }, '7z': { color: '#8b5cf6', icon: '🗜️' },
};

function docMeta(ext) {
  return DOC_META[ext] || { color: '#64748b', icon: '📄' };
}

function buildPostResourcesHtml(resources) {
  if (!resources || !resources.length) return '';
  const normalized = resources.map(r => typeof r === 'string' ? { url: r, type: 'document', filename: 'Resource' } : r);
  const mediaItems = normalized.filter(r => r.type === 'image' || r.type === 'video');
  const docItems = normalized.filter(r => r.type !== 'image' && r.type !== 'video');

  let carouselHtml = '';
  if (mediaItems.length) {
    const mediaJSON = JSON.stringify(mediaItems).replace(/'/g, '&#39;');
    const slides = mediaItems.map((r, i) => {
      if (r.type === 'image') {
        return `<div class="postv-resource-slide" data-index="${i}" data-action="view-post-resource" data-resources='${mediaJSON}' role="button" aria-label="View image ${i + 1} of ${mediaItems.length}">
          <img class="postv-resource-media" src="${escapeHtml(r.url)}" alt="${escapeHtml(r.filename || 'Image')}" loading="lazy">
        </div>`;
      }
      return `<div class="postv-resource-slide" data-index="${i}" data-action="view-post-resource" data-resources='${mediaJSON}' role="button" aria-label="View video ${i + 1} of ${mediaItems.length}">
        <video class="postv-resource-media" src="${escapeHtml(r.url)}" playsinline preload="metadata"></video>
        <div class="postv-resource-play">▶</div>
      </div>`;
    }).join('');

    const dots = mediaItems.length > 1
      ? `<div class="postv-carousel-dots">${mediaItems.map((_, i) => `<span class="postv-carousel-dot ${i === 0 ? 'active' : ''}" data-index="${i}"></span>`).join('')}</div>`
      : '';
    const nav = mediaItems.length > 1
      ? `<button class="postv-carousel-nav postv-carousel-prev" data-direction="left" disabled>‹</button>
         <button class="postv-carousel-nav postv-carousel-next" data-direction="right">›</button>`
      : '';
    const indicator = mediaItems.length > 1 ? `<div class="postv-carousel-indicator">1/${mediaItems.length}</div>` : '';

    carouselHtml = `
      <div class="postv-resources-carousel" data-total="${mediaItems.length}">
        <div class="postv-resources-scroll">${slides}</div>
        ${dots}${indicator}${nav}
      </div>`;
  }

  const docsHtml = docItems.length ? `<div class="postv-doc-resources">${docItems.map(r => {
    const ext = (r.filename || '').split('.').pop().toLowerCase();
    const meta = docMeta(ext);
    return `<a class="postv-doc-card" href="${escapeHtml(r.url)}" target="_blank" rel="noopener" style="--doc-color:${meta.color}">
      <span class="postv-doc-icon">${meta.icon}</span>
      <span class="postv-doc-name">${escapeHtml(r.filename || 'Document')}</span>
      ${ext ? `<span class="postv-doc-ext">${escapeHtml(ext.toUpperCase())}</span>` : ''}
    </a>`;
  }).join('')}</div>` : '';

  const linksHtml = normalized.map(r => {
    if (!r.url) return '';
    return `<a class="postv-resource-link" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">📎 ${escapeHtml(r.filename || 'Resource')}</a>`;
  }).join('');

  return `
    <div class="postv-resources">
      ${carouselHtml}
      ${docsHtml}
      <button class="postv-resource-links-toggle" id="postv-resource-links-toggle" type="button">Show download links</button>
      <div class="postv-resource-links hidden" id="postv-resource-links">${linksHtml}</div>
    </div>`;
}

function wirePostResourcesCarousel(content) {
  const carousel = content.querySelector('.postv-resources-carousel');
  if (carousel) {
    const scroll = carousel.querySelector('.postv-resources-scroll');
    const dots = carousel.querySelectorAll('.postv-carousel-dot');
    const indicator = carousel.querySelector('.postv-carousel-indicator');
    const prevBtn = carousel.querySelector('.postv-carousel-prev');
    const nextBtn = carousel.querySelector('.postv-carousel-next');
    const total = Number(carousel.dataset.total || 0);

    let lastIndex = 0;
    function updateIndicator() {
      const slideWidth = scroll.offsetWidth || 1;
      const index = Math.max(0, Math.min(Math.round(scroll.scrollLeft / slideWidth), total - 1));
      if (indicator) indicator.textContent = `${index + 1}/${total}`;
      dots.forEach((d, i) => d.classList.toggle('active', i === index));
      if (prevBtn) prevBtn.disabled = index === 0;
      if (nextBtn) nextBtn.disabled = index >= total - 1;
      if (index !== lastIndex) {
        lastIndex = index;
        notifyPostViewSlideChange(index);
      }
    }

    function scrollToIndex(index) {
      const slideWidth = scroll.offsetWidth || 0;
      scroll.scrollTo({ left: slideWidth * index, behavior: 'smooth' });
      setTimeout(updateIndicator, 150);
    }

    prevBtn?.addEventListener('click', () => {
      const slideWidth = scroll.offsetWidth || 0;
      scroll.scrollBy({ left: -slideWidth, behavior: 'smooth' });
      setTimeout(updateIndicator, 150);
    });
    nextBtn?.addEventListener('click', () => {
      const slideWidth = scroll.offsetWidth || 0;
      scroll.scrollBy({ left: slideWidth, behavior: 'smooth' });
      setTimeout(updateIndicator, 150);
    });
    dots.forEach(dot => dot.addEventListener('click', () => scrollToIndex(Number(dot.dataset.index))));
    scroll?.addEventListener('scroll', () => {
      clearTimeout(scroll._postvScrollTimer);
      scroll._postvScrollTimer = setTimeout(updateIndicator, 100);
    });
    updateIndicator();

    carousel.querySelectorAll('[data-action="view-post-resource"]').forEach(slide => {
      slide.addEventListener('click', () => openResourceViewer(slide));
    });
  }

  const linksToggle = $('postv-resource-links-toggle');
  const linksPanel = $('postv-resource-links');
  linksToggle?.addEventListener('click', () => {
    const hidden = linksPanel.classList.toggle('hidden');
    linksToggle.textContent = hidden ? 'Show download links' : 'Hide download links';
  });

  initPostViewVideoAutoplay();
}

function getPostId() {
  // /student/posts/view/<id>
  const match = window.location.pathname.match(/\/posts\/view\/(\d+)/);
  return match ? match[1] : null;
}

let state = {
  post: null,
  stats: null,
  author: null,
  userInteraction: null,
  permissions: null,
  comments: [],
  commentResources: [], // staged attachments for the comment composer: [{url, type, filename}]
};

const MAX_COMMENT_RESOURCES = 10;
const FILE_SIZE_LIMITS = {
  image: 5 * 1024 * 1024,   // 5MB
  video: 50 * 1024 * 1024,  // 50MB
  other: 10 * 1024 * 1024,  // 10MB
};

function validateCommentFile(file) {
  const maxSize = file.type.startsWith('image/') ? FILE_SIZE_LIMITS.image
    : file.type.startsWith('video/') ? FILE_SIZE_LIMITS.video
    : FILE_SIZE_LIMITS.other;
  if (file.size > maxSize) {
    showToast(`File "${file.name}" exceeds size limit (${maxSize / 1024 / 1024}MB max)`, 'error');
    return false;
  }
  return true;
}

async function loadPost() {
  const postId = getPostId();
  const content = $('postv-content');
  if (!postId) {
    content.innerHTML = `<div class="postv-error">No post specified.</div>`;
    return;
  }

  try {
    const res = await api.get(`/posts/${postId}`);
    const data = res?.data;
    if (!data?.post) {
      content.innerHTML = `<div class="postv-error">Post not found.</div>`;
      return;
    }
    state.post = data.post;
    state.stats = data.stats;
    state.author = data.author;
    state.userInteraction = data.user_interaction;
    state.permissions = data.permissions;

    render();
    loadComments(postId);

    // Record the view (once per viewer, server-side). Fire-and-forget: a failure
    // here must never affect the page.
    api.post(`/posts/${postId}/view`, {}).catch(() => {});
  } catch (error) {
    console.error('[post-view] Failed to load post:', error);
    content.innerHTML = `<div class="postv-error">Something went wrong loading this post. Please try again.</div>`;
  }
}

function render() {
  const { post, stats, author, userInteraction, permissions } = state;
  const content = $('postv-content');

  const tagsHtml = (post.tags || []).map(t =>
    `<span class="postv-tag">#${escapeHtml(t)}</span>`
  ).join('');

  const resourcesHtml = buildPostResourcesHtml(post.resources);

  const canSolveType = ['question', 'problem'].includes(post.post_type);

  content.innerHTML = `
    <a href="javascript:history.length > 1 ? history.back() : (window.location.href='/student/search')" class="postv-back">&larr; Back</a>
    <div class="postv-card">
      <div class="postv-header">
        <img class="postv-avatar" data-action="open-author"
             src="${escapeHtml(author?.avatar || '/static/default-avatar.png')}"
             onerror="this.src='/static/default-avatar.png'" alt="">
        <div class="postv-author-block">
          <div class="postv-author-name" data-action="open-author">${escapeHtml(author?.name || 'Anonymous')}</div>
          <div class="postv-meta">@${escapeHtml(author?.username || 'unknown')} · ${formatTime(post.posted_at)}</div>
          <div class="postv-badges">
            <span class="postv-badge postv-badge-type">${escapeHtml(post.post_type)}</span>
            ${post.is_solved ? `<span class="postv-badge postv-badge-solved">✓ Solved</span>` : ''}
          </div>
        </div>
        <div class="postv-options-wrap">
          <button class="postv-options-btn" id="postv-options-btn" aria-label="Post options" aria-haspopup="true" aria-expanded="false">⋯</button>
          <div class="postv-options-menu hidden" id="postv-options-menu"></div>
        </div>
      </div>

      ${post.title ? `<div class="postv-title">${escapeHtml(post.title)}</div>` : ''}
      <div class="postv-text">${escapeHtml(post.text_content || '')}</div>

      ${tagsHtml ? `<div class="postv-tags">${tagsHtml}</div>` : ''}
      ${resourcesHtml}

      <div class="postv-actions">
        <button class="postv-action-btn ${userInteraction.reaction ? 'is-active' : ''}" id="postv-react-btn">
          ❤️ <span id="postv-react-count">${stats.reactions_count || 0}</span>
        </button>
        <button class="postv-action-btn" id="postv-comment-focus-btn">
          💬 <span>${stats.comments_count || 0}</span>
        </button>
        <button class="postv-action-btn ${userInteraction.bookmarked ? 'is-active' : ''}" id="postv-bookmark-btn">
          🔖 ${userInteraction.bookmarked ? 'Saved' : 'Save'}
        </button>
        <button class="postv-action-btn" id="postv-share-btn">
          🔗 Share
        </button>
        ${permissions.can_mark_solved && canSolveType ? `
          <button class="postv-action-btn postv-solved-btn" id="postv-solved-btn">
            ${post.is_solved ? 'Unmark solved' : 'Mark solved'}
          </button>
        ` : ''}
      </div>

      ${permissions.can_delete ? `
        <div class="postv-analytics">
          <button class="postv-analytics-toggle" id="postv-analytics-toggle" aria-expanded="false">
            📊 Post insights <span class="postv-analytics-chevron">▾</span>
          </button>
          <div class="postv-analytics-body hidden" id="postv-analytics-body">
            <div class="postv-options-loading">Loading insights…</div>
          </div>
        </div>
      ` : ''}
    </div>

    <div class="postv-comments-section">
      <div class="postv-comments-title">Comments</div>
      <div class="postv-comment-form">
        <textarea class="postv-comment-input" id="postv-comment-input"
                  placeholder="Write a comment…" ${permissions.can_comment ? '' : 'disabled'}></textarea>
        <div class="postv-comment-toolbar">
          <label class="postv-upload-btn" title="Attach image">
            <input type="file" id="postv-comment-image-input" accept="image/*" hidden ${permissions.can_comment ? '' : 'disabled'}>
            🖼️
          </label>
          <label class="postv-upload-btn" title="Attach video">
            <input type="file" id="postv-comment-video-input" accept="video/*" hidden ${permissions.can_comment ? '' : 'disabled'}>
            🎬
          </label>
          <label class="postv-upload-btn" title="Attach document">
            <input type="file" id="postv-comment-doc-input" accept=".pdf,.doc,.docx,.txt" hidden ${permissions.can_comment ? '' : 'disabled'}>
            📎
          </label>
          <button class="postv-comment-submit" id="postv-comment-submit" ${permissions.can_comment ? '' : 'disabled'}>Post</button>
        </div>
        <div id="postv-comment-preview-area" class="postv-comment-preview-area"></div>
      </div>
      <div id="postv-comments-list"><div class="postv-empty-comments">Loading comments…</div></div>
    </div>

    <div class="postv-modal-backdrop hidden" id="postv-report-modal">
      <div class="postv-modal">
        <div class="postv-modal-header">
          <h3>Report post</h3>
          <button class="postv-modal-close" id="postv-report-modal-close" aria-label="Close">×</button>
        </div>
        <div class="postv-modal-body">
          <div class="postv-report-reasons">
            <label class="postv-report-reason"><input type="radio" name="postv-report-reason" value="spam"> Spam</label>
            <label class="postv-report-reason"><input type="radio" name="postv-report-reason" value="harassment"> Harassment</label>
            <label class="postv-report-reason"><input type="radio" name="postv-report-reason" value="inappropriate"> Inappropriate content</label>
            <label class="postv-report-reason"><input type="radio" name="postv-report-reason" value="misinformation"> Misinformation</label>
            <label class="postv-report-reason"><input type="radio" name="postv-report-reason" value="other"> Other</label>
          </div>
          <textarea class="postv-report-description" id="postv-report-description" placeholder="Add details (optional)…" rows="3"></textarea>
        </div>
        <div class="postv-modal-footer">
          <button class="postv-modal-btn postv-modal-btn-secondary" id="postv-report-cancel">Cancel</button>
          <button class="postv-modal-btn postv-modal-btn-danger" id="postv-report-submit">Submit report</button>
        </div>
      </div>
    </div>

    <div class="postv-modal-backdrop hidden" id="postv-delete-modal">
      <div class="postv-modal">
        <div class="postv-modal-header">
          <h3>Delete post?</h3>
          <button class="postv-modal-close" id="postv-delete-modal-close" aria-label="Close">×</button>
        </div>
        <div class="postv-modal-body">
          <p class="postv-modal-text">This can't be undone. The post and its comments will be permanently removed.</p>
        </div>
        <div class="postv-modal-footer">
          <button class="postv-modal-btn postv-modal-btn-secondary" id="postv-delete-cancel">Cancel</button>
          <button class="postv-modal-btn postv-modal-btn-danger" id="postv-delete-confirm">Delete post</button>
        </div>
      </div>
    </div>

    <div class="postv-modal-backdrop hidden" id="postv-fork-modal">
      <div class="postv-modal postv-modal-wide">
        <div class="postv-modal-header">
          <h3>Repost / Fork</h3>
          <button class="postv-modal-close" id="postv-fork-modal-close" aria-label="Close">×</button>
        </div>
        <div class="postv-modal-body">
          <label class="postv-field-label">Title</label>
          <input type="text" class="postv-fork-title" id="postv-fork-title" maxlength="200" placeholder="Post title (5-200 characters)">
          <label class="postv-field-label">Content</label>
          <textarea class="postv-fork-content" id="postv-fork-content" rows="5" placeholder="What's on your mind?"></textarea>
          <label class="postv-field-label">Post type</label>
          <select class="postv-fork-type" id="postv-fork-type">
            <option value="discussion">Discussion</option>
            <option value="question">Question</option>
            <option value="announcement">Announcement</option>
            <option value="resource">Resource</option>
            <option value="problem">Problem</option>
          </select>
          <label class="postv-fork-thread-toggle">
            <input type="checkbox" id="postv-fork-thread-enabled"> Enable thread collaboration
          </label>
          <label class="postv-field-label">Tags (up to 5)</label>
          <div class="postv-fork-tags" id="postv-fork-tags"></div>
          <input type="text" class="postv-fork-tag-input" id="postv-fork-tag-input" placeholder="Type a tag and press Enter">
        </div>
        <div class="postv-modal-footer">
          <button class="postv-modal-btn postv-modal-btn-secondary" id="postv-fork-cancel">Cancel</button>
          <button class="postv-modal-btn postv-modal-btn-primary" id="postv-fork-submit">Post</button>
        </div>
      </div>
    </div>

    <div class="postv-modal-backdrop hidden" id="postv-thread-modal">
      <div class="postv-modal postv-modal-wide">
        <div class="postv-modal-header">
          <h3>Thread</h3>
          <button class="postv-modal-close" id="postv-thread-modal-close" aria-label="Close">×</button>
        </div>
        <div class="postv-modal-body" id="postv-thread-content">
          <div class="postv-options-loading">Loading thread…</div>
        </div>
      </div>
    </div>

    <div class="postv-modal-backdrop hidden" id="postv-learnora-modal">
      <div class="postv-modal postv-modal-wide">
        <div class="postv-modal-header">
          <h3>✨ Ask Learnora</h3>
          <button class="postv-modal-close" id="postv-learnora-modal-close" aria-label="Close">×</button>
        </div>
        <div class="postv-modal-body">
          <input type="text" class="postv-fork-tag-input" id="postv-learnora-input" placeholder="Ask a question about this post…">
          <div class="postv-options-loading" id="postv-learnora-loading" style="display:none;">Thinking…</div>
          <div id="postv-learnora-answer" class="postv-learnora-answer" style="display:none;">
            <p id="postv-learnora-answer-text" class="postv-modal-text"></p>
          </div>
          <div id="postv-learnora-error" class="postv-learnora-error" style="display:none;">
            <p class="postv-modal-text" id="postv-learnora-error-msg"></p>
          </div>
        </div>
        <div class="postv-modal-footer">
          <button class="postv-modal-btn postv-modal-btn-secondary" id="postv-learnora-ask">Ask</button>
          <button class="postv-modal-btn postv-modal-btn-primary" id="postv-learnora-create-chat" style="display:none;">Continue in chat →</button>
        </div>
      </div>
    </div>
  `;

  $('postv-react-btn')?.addEventListener('click', handleReact);
  $('postv-bookmark-btn')?.addEventListener('click', handleBookmark);
  $('postv-share-btn')?.addEventListener('click', handleSharePost);
  $('postv-solved-btn')?.addEventListener('click', handleToggleSolved);
  $('postv-comment-focus-btn')?.addEventListener('click', () => $('postv-comment-input')?.focus());
  $('postv-comment-submit')?.addEventListener('click', handleSubmitComment);
  $('postv-comment-image-input')?.addEventListener('change', handleCommentFileSelect);
  $('postv-comment-video-input')?.addEventListener('change', handleCommentFileSelect);
  $('postv-comment-doc-input')?.addEventListener('change', handleCommentFileSelect);
  content.querySelectorAll('[data-action="open-author"]').forEach(el => {
    el.addEventListener('click', () => {
      if (author?.username) {
        window.location.href = `/student/profile/view/${encodeURIComponent(author.username)}`;
      }
    });
  });
  wirePostResourcesCarousel(content);
  wirePostOptionsMenu();
  wireReportModal();
  wireDeleteModal();
  wireForkModal();
  wireThreadModal();
  wireLearnoraModal();
  wireAnalyticsPanel();
}

// ─── Post options menu ──────────────────────────────────────────────────────

function wirePostOptionsMenu() {
  const btn = $('postv-options-btn');
  const menu = $('postv-options-menu');
  if (!btn || !menu) return;

  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const isOpen = !menu.classList.contains('hidden');
    if (isOpen) {
      closeOptionsMenu();
      return;
    }
    menu.innerHTML = `<div class="postv-options-loading">Loading…</div>`;
    menu.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    try {
      const res = await api.get(`/posts/${getPostId()}/options-menu`);
      renderOptionsMenu(res?.data || {});
    } catch (error) {
      console.error('[post-view] Failed to load options menu:', error);
      menu.innerHTML = `<div class="postv-options-loading">Could not load options.</div>`;
    }
  });

  document.addEventListener('click', (e) => {
    if (!menu.classList.contains('hidden') && !menu.contains(e.target) && e.target !== btn) {
      closeOptionsMenu();
    }
  });
}

function closeOptionsMenu() {
  const menu = $('postv-options-menu');
  const btn = $('postv-options-btn');
  menu?.classList.add('hidden');
  btn?.setAttribute('aria-expanded', 'false');
}

function renderOptionsMenu(data) {
  const menu = $('postv-options-menu');
  if (!menu) return;

  const items = [];
  const followed = !!data.interactions?.followed;

  items.push(`<button class="postv-options-item" data-menu-action="toggle-follow-post" data-followed="${followed}">
    ${followed ? '🔕 Unfollow post' : '🔔 Follow post'}
  </button>`);

  if (data.permissions?.can_delete) {
    items.push(`<button class="postv-options-item postv-options-item-danger" data-menu-action="delete-post">🗑️ Delete post</button>`);
  }

  if (data.thread && !data.thread.is_member) {
    items.push(`<button class="postv-options-item" data-menu-action="view-thread" data-thread-id="${data.thread.thread_id}">🧵 Join Thread</button>`);
  }

  items.push(`<button class="postv-options-item" data-menu-action="ask-learnora">✨ Ask Learnora</button>`);
  items.push(`<button class="postv-options-item" data-menu-action="listen-post">${window.speechSynthesis?.speaking ? '⏹️ Stop listening' : '🔊 Listen'}</button>`);
  items.push(`<button class="postv-options-item" data-menu-action="fork-post">🔁 Repost / Fork</button>`);
  items.push(`<button class="postv-options-item" data-menu-action="report-post">🚩 Report post</button>`);

  menu.innerHTML = items.join('');

  menu.querySelector('[data-menu-action="ask-learnora"]')?.addEventListener('click', () => {
    closeOptionsMenu();
    openAskLearnoraModal();
  });
  menu.querySelector('[data-menu-action="listen-post"]')?.addEventListener('click', () => {
    closeOptionsMenu();
    handleListenPost();
  });

  menu.querySelector('[data-menu-action="view-thread"]')?.addEventListener('click', (e) => {
    closeOptionsMenu();
    openThreadModal(e.currentTarget.dataset.threadId);
  });
  menu.querySelector('[data-menu-action="fork-post"]')?.addEventListener('click', () => {
    closeOptionsMenu();
    openForkModal();
  });

  menu.querySelector('[data-menu-action="toggle-follow-post"]')?.addEventListener('click', (e) => {
    closeOptionsMenu();
    const isFollowed = e.currentTarget.dataset.followed === 'true';
    handleToggleFollowPost(isFollowed);
  });
  menu.querySelector('[data-menu-action="delete-post"]')?.addEventListener('click', () => {
    closeOptionsMenu();
    openDeleteModal();
  });
  menu.querySelector('[data-menu-action="report-post"]')?.addEventListener('click', () => {
    closeOptionsMenu();
    openReportModal();
  });
}

async function handleToggleFollowPost(isFollowed) {
  const postId = getPostId();
  try {
    if (isFollowed) {
      await api.delete(`/posts/${postId}/unfollow`);
      showToast('Unfollowed post.', 'success');
    } else {
      await api.post(`/posts/${postId}/follow`, {});
      showToast('Following post. You\'ll be notified of new activity.', 'success');
    }
  } catch (error) {
    console.error('[post-view] Toggle follow post failed:', error);
    showToast('Could not update follow status.', 'error');
  }
}

// ─── Report post modal ──────────────────────────────────────────────────────

function openReportModal() {
  const modal = $('postv-report-modal');
  modal?.classList.remove('hidden');
  modal?.classList.add('postv-modal-open');
}

function closeReportModal() {
  const modal = $('postv-report-modal');
  modal?.classList.remove('postv-modal-open');
  modal?.classList.add('hidden');
  const desc = $('postv-report-description');
  if (desc) desc.value = '';
  document.querySelectorAll('input[name="postv-report-reason"]').forEach(r => { r.checked = false; });
}

function wireReportModal() {
  $('postv-report-modal-close')?.addEventListener('click', closeReportModal);
  $('postv-report-cancel')?.addEventListener('click', closeReportModal);
  $('postv-report-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'postv-report-modal') closeReportModal();
  });
  $('postv-report-submit')?.addEventListener('click', handleSubmitReport);
}

async function handleSubmitReport() {
  const selected = document.querySelector('input[name="postv-report-reason"]:checked');
  if (!selected) {
    showToast('Please select a reason.', 'error');
    return;
  }
  const description = $('postv-report-description')?.value.trim() || '';
  const btn = $('postv-report-submit');
  btn.disabled = true;
  try {
    await api.post(`/posts/${getPostId()}/report`, { reason: selected.value, description });
    showToast('Report submitted. Our team will review it.', 'success');
    closeReportModal();
  } catch (error) {
    console.error('[post-view] Report post failed:', error);
    const message = error?.message || 'Could not submit report.';
    showToast(message, 'error');
  } finally {
    btn.disabled = false;
  }
}

// ─── Fork / repost modal ────────────────────────────────────────────────────

const MAX_FORK_TAGS = 5;
let forkTags = [];

function openForkModal() {
  const post = state.post;
  $('postv-fork-title').value = post.title || '';
  $('postv-fork-content').value = post.text_content || '';
  $('postv-fork-type').value = post.post_type || 'discussion';
  $('postv-fork-thread-enabled').checked = !!post.thread_enabled;
  forkTags = (post.tags || []).slice(0, MAX_FORK_TAGS);
  renderForkTags();

  const modal = $('postv-fork-modal');
  modal?.classList.remove('hidden');
  modal?.classList.add('postv-modal-open');
}

function closeForkModal() {
  const modal = $('postv-fork-modal');
  modal?.classList.remove('postv-modal-open');
  modal?.classList.add('hidden');
}

function renderForkTags() {
  const container = $('postv-fork-tags');
  if (!container) return;
  container.innerHTML = forkTags.map(tag => `
    <span class="postv-fork-tag">#${escapeHtml(tag)} <button type="button" data-remove-tag="${escapeHtml(tag)}">×</button></span>
  `).join('');
  container.querySelectorAll('[data-remove-tag]').forEach(btn => {
    btn.addEventListener('click', () => {
      forkTags = forkTags.filter(t => t !== btn.dataset.removeTag);
      renderForkTags();
    });
  });
}

function wireForkModal() {
  $('postv-fork-modal-close')?.addEventListener('click', closeForkModal);
  $('postv-fork-cancel')?.addEventListener('click', closeForkModal);
  $('postv-fork-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'postv-fork-modal') closeForkModal();
  });
  $('postv-fork-submit')?.addEventListener('click', handleSubmitFork);

  const tagInput = $('postv-fork-tag-input');
  tagInput?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const value = tagInput.value.trim().replace(/^#/, '');
    if (!value) return;
    if (forkTags.length >= MAX_FORK_TAGS) {
      showToast(`You can only add up to ${MAX_FORK_TAGS} tags`, 'info');
      return;
    }
    if (!forkTags.includes(value)) {
      forkTags.push(value);
      renderForkTags();
    }
    tagInput.value = '';
  });
}

async function handleSubmitFork() {
  const title = $('postv-fork-title').value.trim();
  const content = $('postv-fork-content').value.trim();
  const postType = $('postv-fork-type').value;
  const threadEnabled = $('postv-fork-thread-enabled').checked;

  if (title.length < 5 || title.length > 200) {
    showToast('Title must be between 5 and 200 characters.', 'error');
    return;
  }

  const btn = $('postv-fork-submit');
  btn.disabled = true;
  try {
    const res = await api.post('/posts/create', {
      title,
      text_content: content,
      post_type: postType,
      thread_enabled: threadEnabled,
      tags: forkTags,
    });
    if (res?.status === 'success') {
      showToast('Post created!', 'success');
      closeForkModal();
    } else {
      showToast(res?.message || 'Could not create post.', 'error');
    }
  } catch (error) {
    console.error('[post-view] Fork post failed:', error);
    showToast(error?.message || 'Could not create post.', 'error');
  } finally {
    btn.disabled = false;
  }
}

// ─── Author analytics panel ─────────────────────────────────────────────────

let analyticsLoaded = false;

function wireAnalyticsPanel() {
  const toggle = $('postv-analytics-toggle');
  const body = $('postv-analytics-body');
  if (!toggle || !body) return;

  toggle.addEventListener('click', async () => {
    const isOpen = !body.classList.contains('hidden');
    if (isOpen) {
      body.classList.add('hidden');
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    body.classList.remove('hidden');
    toggle.setAttribute('aria-expanded', 'true');
    if (!analyticsLoaded) {
      await loadAnalytics();
    }
  });
}

async function loadAnalytics() {
  const body = $('postv-analytics-body');
  if (!body) return;
  try {
    const res = await api.get(`/posts/${getPostId()}/metrics`);
    const m = res?.data;
    if (!m) throw new Error('No metrics returned');
    analyticsLoaded = true;

    const breakdown = Object.entries(m.reaction_breakdown || {});
    body.innerHTML = `
      <div class="postv-analytics-grid">
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${m.total_views ?? 0}</span><span class="postv-analytics-label">Views</span></div>
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${m.total_reactions ?? 0}</span><span class="postv-analytics-label">Reactions</span></div>
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${m.total_comments ?? 0}</span><span class="postv-analytics-label">Comments</span></div>
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${m.total_bookmarks ?? 0}</span><span class="postv-analytics-label">Saves</span></div>
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${Math.round((m.engagement_rate || 0) * 100)}%</span><span class="postv-analytics-label">Engagement</span></div>
        <div class="postv-analytics-stat"><span class="postv-analytics-value">${m.comment_rate_per_hour ?? 0}</span><span class="postv-analytics-label">Comments/hr</span></div>
      </div>
      ${m.is_trending ? `<div class="postv-analytics-trending">🔥 Trending</div>` : ''}
      ${breakdown.length ? `
        <div class="postv-analytics-reactions">
          ${breakdown.map(([type, count]) => `<span class="postv-analytics-reaction">${escapeHtml(type)}: ${count}</span>`).join('')}
        </div>
      ` : ''}
      ${m.daily_views?.length ? `
        <div class="postv-analytics-daily">
          <span class="postv-field-label">Views, last 7 days</span>
          <div class="postv-analytics-sparkline">
            ${m.daily_views.map(d => `<span class="postv-analytics-bar" style="height:${Math.max(4, Math.min(40, d.views * 4))}px" title="${escapeHtml(d.date)}: ${d.views}"></span>`).join('')}
          </div>
        </div>
      ` : ''}
    `;
  } catch (error) {
    console.error('[post-view] Load analytics failed:', error);
    body.innerHTML = `<p class="postv-modal-text">Could not load post insights.</p>`;
  }
}

// ─── Ask Learnora ───────────────────────────────────────────────────────────

let learnoraLastQuestion = '';
let learnoraLastAnswer = '';

function openAskLearnoraModal() {
  const modal = $('postv-learnora-modal');
  modal?.classList.remove('hidden');
  modal?.classList.add('postv-modal-open');
  $('postv-learnora-answer').style.display = 'none';
  $('postv-learnora-error').style.display = 'none';
  $('postv-learnora-create-chat').style.display = 'none';
}

function closeAskLearnoraModal() {
  const modal = $('postv-learnora-modal');
  modal?.classList.remove('postv-modal-open');
  modal?.classList.add('hidden');
}

function wireLearnoraModal() {
  $('postv-learnora-modal-close')?.addEventListener('click', closeAskLearnoraModal);
  $('postv-learnora-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'postv-learnora-modal') closeAskLearnoraModal();
  });
  $('postv-learnora-ask')?.addEventListener('click', handleAskLearnora);
  $('postv-learnora-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleAskLearnora(); }
  });
  $('postv-learnora-create-chat')?.addEventListener('click', handleCreateLearnoraChat);
}

async function handleAskLearnora() {
  const question = $('postv-learnora-input')?.value.trim() || '';
  const loadingEl = $('postv-learnora-loading');
  const answerEl = $('postv-learnora-answer');
  const answerTextEl = $('postv-learnora-answer-text');
  const errorEl = $('postv-learnora-error');
  const errorMsgEl = $('postv-learnora-error-msg');
  const createChatBtn = $('postv-learnora-create-chat');

  loadingEl.style.display = 'flex';
  answerEl.style.display = 'none';
  errorEl.style.display = 'none';
  createChatBtn.style.display = 'none';

  try {
    const res = await api.post(`/posts/${getPostId()}/ask-learnora`, { question });
    if (!res || res.status !== 'success') {
      throw new Error(res?.message || 'Failed to get an answer from Learnora');
    }
    const answer = res?.data?.answer || '';
    answerTextEl.textContent = answer;
    learnoraLastAnswer = answer;
    learnoraLastQuestion = res?.data?.question || question;

    loadingEl.style.display = 'none';
    answerEl.style.display = 'block';
    createChatBtn.style.display = 'inline-flex';
  } catch (error) {
    console.error('[post-view] Ask Learnora failed:', error);
    errorMsgEl.textContent = error?.message || 'Please try again.';
    loadingEl.style.display = 'none';
    errorEl.style.display = 'block';
  }
}

async function handleCreateLearnoraChat() {
  const btn = $('postv-learnora-create-chat');
  const seed = learnoraLastQuestion
    ? `Regarding the post I was just reading:\n\nQ: ${learnoraLastQuestion}\n\nA: ${learnoraLastAnswer}\n\nLet's continue from here.`
    : learnoraLastAnswer;

  btn.disabled = true;
  btn.textContent = 'Creating chat…';
  try {
    const res = await api.post('/learnora/api/conversation/new', { initial_message: seed });
    if (!res || res.status !== 'success') {
      throw new Error(res?.message || 'Failed to create chat');
    }
    window.location.href = `/student/learnora?conversation_id=${res.data.conversation_id}`;
  } catch (error) {
    console.error('[post-view] Create Learnora chat failed:', error);
    showToast('Failed to create chat. Please try again.', 'error');
    btn.disabled = false;
    btn.textContent = 'Continue in chat →';
  }
}

// ─── Listen (text-to-speech) ────────────────────────────────────────────────

function handleListenPost() {
  if (!window.speechSynthesis) {
    showToast('Text-to-speech is not supported in this browser.', 'error');
    return;
  }

  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    return;
  }

  const post = state.post;
  const text = `${post?.title || ''} ${post?.text_content || ''}`.trim();
  if (!text) return;

  const speech = new SpeechSynthesisUtterance(text);
  speech.rate = 1;
  speech.pitch = 1;
  speech.lang = 'en-US';
  window.speechSynthesis.speak(speech);
}

// ─── Join thread modal ──────────────────────────────────────────────────────

async function openThreadModal(threadId) {
  const modal = $('postv-thread-modal');
  const content = $('postv-thread-content');
  modal?.classList.remove('hidden');
  modal?.classList.add('postv-modal-open');
  modal.dataset.threadId = threadId;
  content.innerHTML = `<div class="postv-options-loading">Loading thread…</div>`;

  try {
    const res = await api.post(`/threads/${threadId}/details`, { type: 'post' });
    const thread = res?.data;
    if (!thread) {
      content.innerHTML = `<p class="postv-modal-text">No data found for this thread.</p>`;
      return;
    }
    content.innerHTML = `
      <div class="postv-thread-header">
        <h4>${escapeHtml(thread.title || '')}</h4>
        <span class="postv-thread-visibility">${thread.requires_approval ? '🔒 Private' : '🌎 Public'}</span>
      </div>
      <p class="postv-modal-text">${escapeHtml(thread.description || 'No description')}</p>
      ${thread.tags?.length ? `<div class="postv-tags">${thread.tags.map(t => `<span class="postv-tag">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
      <p class="postv-modal-text"><strong>Department:</strong> ${escapeHtml(thread.department || 'None')}</p>
      <p class="postv-modal-text"><strong>Members:</strong> ${thread.total_users ?? 0} / ${thread.max_members || '∞'}</p>
      <div class="postv-modal-footer postv-modal-footer-inline">
        <button class="postv-modal-btn postv-modal-btn-secondary" id="postv-thread-cancel">Cancel</button>
        <button class="postv-modal-btn postv-modal-btn-primary" id="postv-thread-join">Join Thread</button>
      </div>
    `;
    $('postv-thread-cancel')?.addEventListener('click', closeThreadModal);
    $('postv-thread-join')?.addEventListener('click', () => handleJoinThread(threadId));
  } catch (error) {
    console.error('[post-view] Load thread details failed:', error);
    content.innerHTML = `<p class="postv-modal-text">Could not load thread details.</p>`;
  }
}

async function handleJoinThread(threadId) {
  const btn = $('postv-thread-join');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Joining…';
  }
  try {
    const res = await api.post(`/threads/${threadId}/join`, { type: 'post' });
    if (res?.status === 'success') {
      showToast('Successfully joined thread!', 'success');
      closeThreadModal();
    } else {
      showToast(res?.message || 'Could not join thread.', 'error');
      if (btn) { btn.disabled = false; btn.textContent = 'Join Thread'; }
    }
  } catch (error) {
    console.error('[post-view] Join thread failed:', error);
    showToast(error?.message || 'Could not join thread.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Join Thread'; }
  }
}

function closeThreadModal() {
  const modal = $('postv-thread-modal');
  modal?.classList.remove('postv-modal-open');
  modal?.classList.add('hidden');
}

function wireThreadModal() {
  $('postv-thread-modal-close')?.addEventListener('click', closeThreadModal);
  $('postv-thread-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'postv-thread-modal') closeThreadModal();
  });
}

// ─── Delete post modal ──────────────────────────────────────────────────────

function openDeleteModal() {
  const modal = $('postv-delete-modal');
  modal?.classList.remove('hidden');
  modal?.classList.add('postv-modal-open');
}

function closeDeleteModal() {
  const modal = $('postv-delete-modal');
  modal?.classList.remove('postv-modal-open');
  modal?.classList.add('hidden');
}

function wireDeleteModal() {
  $('postv-delete-modal-close')?.addEventListener('click', closeDeleteModal);
  $('postv-delete-cancel')?.addEventListener('click', closeDeleteModal);
  $('postv-delete-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'postv-delete-modal') closeDeleteModal();
  });
  $('postv-delete-confirm')?.addEventListener('click', handleDeletePost);
}

async function handleDeletePost() {
  const btn = $('postv-delete-confirm');
  btn.disabled = true;
  try {
    await api.delete(`/posts/${getPostId()}`);
    showToast('Post deleted.', 'success');
    setTimeout(() => {
      window.location.href = '/student/search';
    }, 600);
  } catch (error) {
    console.error('[post-view] Delete post failed:', error);
    showToast('Could not delete post.', 'error');
    btn.disabled = false;
  }
}

async function handleReact() {
  const postId = getPostId();
  const btn = $('postv-react-btn');
  if (!postId || !btn) return;
  btn.disabled = true;
  try {
    // Idempotent set/unset (same pattern as bookmarks): a retry or a stale
    // button can never flip the state the wrong way.
    const wasLiked = !!state.userInteraction.reaction;
    const res = wasLiked
      ? await api.delete(`/posts/${postId}/like`)
      : await api.put(`/posts/${postId}/like`, {});
    const liked = res?.data?.liked;
    const count = res?.data?.count ?? 0;
    btn.classList.toggle('is-active', !!liked);
    $('postv-react-count').textContent = count;
    state.userInteraction.reaction = liked ? 'like' : null;
  } catch (error) {
    console.error('[post-view] React failed:', error);
    showToast('Could not react to this post.', 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleBookmark() {
  const postId = getPostId();
  const btn = $('postv-bookmark-btn');
  if (!postId || !btn) return;
  btn.disabled = true;
  try {
    // Idempotent set/unset: a retry can never flip the state the wrong way.
    const wasBookmarked = !!state.userInteraction.bookmarked;
    const res = wasBookmarked
      ? await api.delete(`/posts/${postId}/bookmark`)
      : await api.put(`/posts/${postId}/bookmark`, {});
    const bookmarked = res?.data?.bookmarked ?? !wasBookmarked;
    state.userInteraction.bookmarked = bookmarked;
    btn.classList.toggle('is-active', bookmarked);
    btn.innerHTML = bookmarked ? '🔖 Saved' : '🔖 Save';
    showToast(bookmarked ? 'Post saved.' : 'Removed from saved.', 'success');
  } catch (error) {
    console.error('[post-view] Bookmark failed:', error);
    showToast('Could not update bookmark.', 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleSharePost() {
  const postId = getPostId();
  const url = `${window.location.origin}/student/posts/view/${postId}`;
  const title = state.post?.title || 'Check out this post on StudyHub';

  if (navigator.share) {
    try {
      await navigator.share({ title, url });
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error('[post-view] Share failed:', error);
      }
    }
    return;
  }

  try {
    await navigator.clipboard.writeText(url);
    showToast('Link copied to clipboard!', 'success');
  } catch (error) {
    console.error('[post-view] Clipboard copy failed:', error);
    showToast('Could not copy link.', 'error');
  }
}

async function handleToggleSolved() {
  const postId = getPostId();
  const btn = $('postv-solved-btn');
  if (!postId || !btn) return;
  const endpoint = state.post.is_solved ? 'unmark-solved' : 'mark-solved';
  btn.disabled = true;
  try {
    await api.post(`/posts/${postId}/${endpoint}`, {});
    state.post.is_solved = !state.post.is_solved;
    render();
    loadComments(postId);
    showToast(state.post.is_solved ? 'Marked as solved.' : 'Unmarked as solved.', 'success');
  } catch (error) {
    console.error('[post-view] Toggle solved failed:', error);
    showToast('Could not update solved status.', 'error');
    btn.disabled = false;
  }
}

async function loadComments(postId) {
  const list = $('postv-comments-list');
  try {
    const res = await api.get(`/posts/${postId}/comments`);
    state.comments = res?.data?.comments || [];
    renderComments();
  } catch (error) {
    console.error('[post-view] Failed to load comments:', error);
    if (list) list.innerHTML = `<div class="postv-empty-comments">Could not load comments.</div>`;
  }
}

function commentResourcesHtml(resources, commentId) {
  if (!resources || !resources.length) return '';
  const items = resources.map(r => {
    const filename = escapeHtml(r.filename || 'Resource');
    const url = escapeHtml(r.url || '');
    if (r.type === 'image') {
      return `<a class="postv-comment-resource postv-comment-resource-image" href="${url}" target="_blank" rel="noopener">
        <img src="${url}" alt="${filename}" loading="lazy">
      </a>`;
    }
    if (r.type === 'video') {
      return `<div class="postv-comment-resource postv-comment-resource-video">
        <video src="${url}" playsinline preload="metadata" controls></video>
      </div>`;
    }
    return `<a class="postv-comment-resource postv-comment-resource-doc" href="${url}" target="_blank" rel="noopener" download="${filename}">
      📄 <span class="postv-comment-resource-name">${filename}</span>
    </a>`;
  }).join('');
  return `<div class="postv-comment-resources" data-comment-id="${commentId}">${items}</div>`;
}

function commentHtml(c, postId) {
  const liked = c.user_interactions?.has_liked;
  const helpful = c.user_interactions?.has_marked_helpful;
  const repliesHtml = (c.replies || []).map(r => commentHtml(r, postId)).join('');
  return `
    <div class="postv-comment" data-comment-id="${c.id}">
      <div class="postv-comment-header">
        <img class="postv-comment-avatar" src="${escapeHtml(c.author?.avatar || '/static/default-avatar.png')}"
             onerror="this.src='/static/default-avatar.png'" alt="">
        <span class="postv-comment-author">${escapeHtml(c.author?.name || 'Anonymous')}</span>
        <span class="postv-comment-time">${formatTime(c.posted_at)}</span>
        ${c.is_solution ? `<span class="postv-comment-solution">✓ Solution</span>` : ''}
        ${c.is_you ? `
          <div class="postv-comment-options-wrap">
            <button class="postv-comment-options-btn" data-action="toggle-comment-options" data-comment-id="${c.id}" aria-label="Comment options">⋮</button>
            <div class="postv-comment-options-menu hidden" id="postv-comment-options-${c.id}">
              <button class="postv-options-item" data-action="copy-comment-link" data-comment-id="${c.id}">🔗 Copy link</button>
              <button class="postv-options-item postv-options-item-danger" data-action="delete-comment" data-comment-id="${c.id}">🗑️ Delete</button>
            </div>
          </div>
        ` : ''}
      </div>
      <div class="postv-comment-body">${escapeHtml(c.text_content)}</div>
      ${commentResourcesHtml(c.resources, c.id)}
      <div class="postv-comment-footer">
        <button class="postv-comment-action ${liked ? 'is-active' : ''}" data-action="like-comment" data-comment-id="${c.id}">
          👍 ${c.likes_count || 0}
        </button>
        <button class="postv-comment-action ${helpful ? 'is-active' : ''}" data-action="helpful-comment" data-comment-id="${c.id}">
          Helpful ${c.helpful_count ? `(${c.helpful_count})` : ''}
        </button>
        ${c.can_reply ? `<button class="postv-comment-action" data-action="reply-comment" data-comment-id="${c.id}" data-username="${escapeHtml(c.author?.username || '')}">Reply</button>` : ''}
        ${state.permissions?.can_mark_solved && !c.is_solution ? `<button class="postv-comment-action" data-action="mark-solution" data-comment-id="${c.id}">Mark as solution</button>` : ''}
        ${state.permissions?.can_mark_solved && c.is_solution ? `<button class="postv-comment-action" data-action="unmark-solution" data-comment-id="${c.id}">Unmark as solution</button>` : ''}
      </div>
      ${repliesHtml ? `<div class="postv-replies">${repliesHtml}</div>` : ''}
    </div>
  `;
}

function renderComments() {
  const list = $('postv-comments-list');
  if (!list) return;
  if (!state.comments.length) {
    list.innerHTML = `<div class="postv-empty-comments">No comments yet. Be the first to comment.</div>`;
    return;
  }
  const postId = getPostId();
  list.innerHTML = state.comments.map(c => commentHtml(c, postId)).join('');

  list.querySelectorAll('[data-action="like-comment"]').forEach(btn => {
    btn.addEventListener('click', () => handleLikeComment(btn.dataset.commentId, btn));
  });
  list.querySelectorAll('[data-action="helpful-comment"]').forEach(btn => {
    btn.addEventListener('click', () => handleHelpfulComment(btn.dataset.commentId, btn));
  });
  list.querySelectorAll('[data-action="reply-comment"]').forEach(btn => {
    btn.addEventListener('click', () => startReply(btn.dataset.commentId, btn.dataset.username));
  });
  list.querySelectorAll('[data-action="mark-solution"]').forEach(btn => {
    btn.addEventListener('click', () => handleMarkSolution(btn.dataset.commentId));
  });
  list.querySelectorAll('[data-action="unmark-solution"]').forEach(btn => {
    btn.addEventListener('click', () => handleUnmarkSolution(btn.dataset.commentId));
  });
  list.querySelectorAll('[data-action="toggle-comment-options"]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = $(`postv-comment-options-${btn.dataset.commentId}`);
      const isOpen = !menu?.classList.contains('hidden');
      // Close any other open comment menus first.
      list.querySelectorAll('.postv-comment-options-menu').forEach(m => m.classList.add('hidden'));
      if (!isOpen) menu?.classList.remove('hidden');
    });
  });
  list.querySelectorAll('[data-action="copy-comment-link"]').forEach(btn => {
    btn.addEventListener('click', () => handleCopyCommentLink(btn.dataset.commentId));
  });
  list.querySelectorAll('[data-action="delete-comment"]').forEach(btn => {
    btn.addEventListener('click', () => handleDeleteComment(btn.dataset.commentId));
  });
}

// Closes any open comment options menu on an outside click. Registered once
// (not inside renderComments, which re-runs on every comment reload) to
// avoid stacking duplicate document-level listeners.
document.addEventListener('click', () => {
  document.querySelectorAll('.postv-comment-options-menu').forEach(m => m.classList.add('hidden'));
});

async function handleCopyCommentLink(commentId) {
  const url = `${window.location.origin}/student/posts/view/${getPostId()}#comment-${commentId}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast('Comment link copied!', 'success');
  } catch (error) {
    console.error('[post-view] Copy comment link failed:', error);
    showToast('Could not copy link.', 'error');
  }
}

async function handleDeleteComment(commentId) {
  if (!window.confirm('Delete this comment? This cannot be undone.')) return;
  try {
    await api.delete(`/comments/${commentId}`);
    showToast('Comment deleted.', 'success');
    loadComments(getPostId());
  } catch (error) {
    console.error('[post-view] Delete comment failed:', error);
    showToast('Could not delete comment.', 'error');
  }
}

async function handleLikeComment(commentId, btn) {
  btn.disabled = true;
  try {
    await api.post(`/comments/${commentId}/like`, {});
    loadComments(getPostId());
  } catch (error) {
    console.error('[post-view] Comment like failed:', error);
    showToast('Could not like comment.', 'error');
    btn.disabled = false;
  }
}

async function handleHelpfulComment(commentId, btn) {
  btn.disabled = true;
  try {
    await api.post(`/comments/${commentId}/mark-helpful`, {});
    loadComments(getPostId());
  } catch (error) {
    console.error('[post-view] Mark helpful failed:', error);
    showToast('Could not mark comment as helpful.', 'error');
    btn.disabled = false;
  }
}

async function handleMarkSolution(commentId) {
  try {
    await api.post(`/posts/${getPostId()}/mark-solution`, { comment_id: commentId });
    showToast('Marked as solution.', 'success');
    loadComments(getPostId());
  } catch (error) {
    console.error('[post-view] Mark solution failed:', error);
    showToast('Could not mark as solution.', 'error');
  }
}

async function handleUnmarkSolution(commentId) {
  try {
    await api.post(`/posts/${getPostId()}/unmark-solution`, { comment_id: commentId });
    showToast('Unmarked as solution.', 'success');
    loadComments(getPostId());
  } catch (error) {
    console.error('[post-view] Unmark solution failed:', error);
    showToast('Could not unmark as solution.', 'error');
  }
}

let replyTarget = null;

function startReply(commentId, username) {
  replyTarget = { commentId, username };
  const input = $('postv-comment-input');
  if (input) {
    input.value = `@${username} `;
    input.focus();
  }
}

async function handleCommentFileSelect(e) {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;

  const previewArea = $('postv-comment-preview-area');
  if (!previewArea) return;

  for (const file of files) {
    if (state.commentResources.length >= MAX_COMMENT_RESOURCES) {
      showToast(`Maximum ${MAX_COMMENT_RESOURCES} files per comment`, 'error');
      break;
    }
    if (!validateCommentFile(file)) continue;

    const item = document.createElement('div');
    item.className = 'postv-preview-item';

    let media;
    if (file.type.startsWith('image/')) {
      media = document.createElement('img');
      media.src = URL.createObjectURL(file);
      media.className = 'postv-preview-media';
    } else if (file.type.startsWith('video/')) {
      media = document.createElement('video');
      media.src = URL.createObjectURL(file);
      media.controls = true;
      media.className = 'postv-preview-media';
    } else {
      media = document.createElement('div');
      media.className = 'postv-preview-file';
      media.textContent = file.name;
    }
    item.appendChild(media);

    const loader = document.createElement('div');
    loader.className = 'postv-preview-loader';
    loader.textContent = 'Uploading…';
    item.appendChild(loader);

    const removeBtn = document.createElement('button');
    removeBtn.className = 'postv-preview-remove';
    removeBtn.textContent = '×';
    removeBtn.style.display = 'none';
    item.appendChild(removeBtn);

    previewArea.appendChild(item);

    try {
      const res = await api.post('/posts/resource/upload', (() => {
        const fd = new FormData();
        fd.append('file', file);
        return fd;
      })(), true);
      if (res?.status === 'success' || res?.data?.url) {
        const resource = { url: res.data.url, type: res.data.type, filename: res.data.filename };
        state.commentResources.push(resource);
        loader.remove();
        removeBtn.style.display = '';
        removeBtn.addEventListener('click', () => {
          item.remove();
          state.commentResources = state.commentResources.filter(r => r.url !== resource.url);
        });
      } else {
        loader.textContent = 'Failed';
        loader.classList.add('is-error');
        showToast('Upload failed: ' + (res?.message || 'Unknown error'), 'error');
      }
    } catch (error) {
      console.error('[post-view] Comment attachment upload failed:', error);
      loader.textContent = 'Error';
      loader.classList.add('is-error');
      showToast('Could not upload file.', 'error');
    }
  }
}

async function handleSubmitComment() {
  const postId = getPostId();
  const input = $('postv-comment-input');
  const btn = $('postv-comment-submit');
  const text = input?.value.trim();
  if (!text && !state.commentResources.length) return;

  btn.disabled = true;
  try {
    await api.post('/comments/create', {
      post_id: Number(postId),
      text_content: text || '',
      parent_id: replyTarget ? Number(replyTarget.commentId) : null,
      resources: state.commentResources,
    });
    input.value = '';
    replyTarget = null;
    state.commentResources = [];
    const previewArea = $('postv-comment-preview-area');
    if (previewArea) previewArea.innerHTML = '';
    showToast('Comment posted.', 'success');
    loadComments(postId);
    // Refresh the comment count shown in the action bar.
    const res = await api.get(`/posts/${postId}`);
    if (res?.data?.stats) {
      state.stats = res.data.stats;
      const commentBtn = $('postv-comment-focus-btn');
      if (commentBtn) commentBtn.innerHTML = `💬 <span>${state.stats.comments_count}</span>`;
    }
  } catch (error) {
    console.error('[post-view] Post comment failed:', error);
    showToast('Could not post comment.', 'error');
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initResourceViewer();
  loadPost();
});
