/**
 * ============================================================================
 * PROFILE API — profile.api.js
 * Save as: /static/js/profile/profile.api.js
 * Uses the global `api` object loaded by /js/core/api.js (non-module script).
 * Same pattern as feed.api.js — no imports needed for `api` or `showToast`.
 * ============================================================================
 */

/**
 * Shape returned by the write helpers when a request fails. core/api.js
 * throws Error(<server message>) on any non-2xx response; surfacing that
 * message lets callers show "Name must be at least 3 characters" instead of
 * a generic "Could not save". Callers already test `res?.status === 'success'`
 * and fall back to `res?.message`.
 */
function failure(e) {
  return { status: 'error', message: (e && e.message) || null };
}

// ── Profile overview ─────────────────────────────────────────────────────────

export async function fetchProfileData() {
  try {
    const res = await api.get('/profile/me/data');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchProfileData:', e);
    showToast('Failed to load profile', 'error');
    return null;
  }
}

// ── Posts ─────────────────────────────────────────────────────────────────────

export async function fetchMyPosts(type = 'all') {
  try {
    const res = await api.get(`/profile/my-posts?type=${encodeURIComponent(type)}`);
    return res?.data?.posts || [];
  } catch (e) {
    console.error('[profile.api] fetchMyPosts:', e);
    showToast('Failed to load posts', 'error');
    return [];
  }
}

// ── Stats + heatmap ──────────────────────────────────────────────────────────

export async function fetchMyStats() {
  try {
    const res = await api.get('/profile/my-stats');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchMyStats:', e);
    return null;
  }
}

export async function fetchActivityHeatmap() {
  try {
    const res = await api.get('/analytics/activity-heatmap?days=90');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchActivityHeatmap:', e);
    return null;
  }
}

// ── Connections ───────────────────────────────────────────────────────────────

export async function fetchMyConnections() {
  try {
    const res = await api.get('/connections/list');
    // /connections/list returns { status, data: [...], total }
    return Array.isArray(res?.data) ? res.data : [];
  } catch (e) {
    console.error('[profile.api] fetchMyConnections:', e);
    showToast('Failed to load connections', 'error');
    return [];
  }
}

// ── Reputation ────────────────────────────────────────────────────────────────

export async function fetchReputation() {
  try {
    const res = await api.get('/reputation/me');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchReputation:', e);
    return null;
  }
}

export async function fetchReputationHistory() {
  try {
    const res = await api.get('/reputation/history?per_page=50');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchReputationHistory:', e);
    return null;
  }
}

// Batch 2: GET /reputation/levels already existed on the backend (public,
// no auth required) with nothing on the frontend calling it — there was
// no "how does reputation work?" screen anywhere, just the progress bar
// toward the next level with no explanation of how points are earned.
export async function fetchReputationLevels() {
  try {
    const res = await api.get('/reputation/levels');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchReputationLevels:', e);
    return null;
  }
}

// ── Profile editing ───────────────────────────────────────────────────────────

export async function saveProfileEdit(payload) {
  try {
    const res = await api.patch('/profile/update', payload);
    return res;
  } catch (e) {
    console.error('[profile.api] saveProfileEdit:', e);
    return failure(e);
  }
}

export async function addLearningGoal(goal) {
  try {
    return await api.post('/profile/learning-goals', { goal });
  } catch (e) {
    console.error('[profile.api] addLearningGoal:', e);
    return failure(e);
  }
}

export async function removeLearningGoal(goal) {
  try {
    return await api.delete('/profile/learning-goals', { goal });
  } catch (e) {
    console.error('[profile.api] removeLearningGoal:', e);
    return failure(e);
  }
}

// ── Batch 3: Privacy / visibility settings ─────────────────────────────────
// GET/POST /profile/visibility-settings already existed on the backend
// with no settings UI anywhere calling either.

export async function fetchVisibilitySettings() {
  try {
    const res = await api.get('/profile/visibility-settings');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchVisibilitySettings:', e);
    return null;
  }
}

export async function saveVisibilitySettings(settings) {
  try {
    return await api.post('/profile/visibility-settings', settings);
  } catch (e) {
    console.error('[profile.api] saveVisibilitySettings:', e);
    return failure(e);
  }
}

// ── Batch 3: Skills ──────────────────────────────────────────────────────
// POST /profile/skills and DELETE /profile/skills/<name> already existed
// with no UI calling either (only learning goals, above, had one).

export async function addSkill(skill) {
  try {
    return await api.post('/profile/skills', { skill });
  } catch (e) {
    console.error('[profile.api] addSkill:', e);
    return failure(e);
  }
}

export async function removeSkill(skillName) {
  try {
    return await api.delete('/profile/skills', { skill: skillName });
  } catch (e) {
    console.error('[profile.api] removeSkill:', e);
    return failure(e);
  }
}

export async function fetchPopularSkills() {
  try {
    const res = await api.get('/skills/popular');
    return res?.data?.skills || [];
  } catch (e) {
    console.error('[profile.api] fetchPopularSkills:', e);
    return [];
  }
}

// ── Batch 3: Study schedule ─────────────────────────────────────────────────
// GET/POST /profile/study-schedule already existed, only ever written once
// (during onboarding) and never editable afterward, and never read back
// anywhere in the profile UI.

export async function fetchStudySchedule() {
  try {
    const res = await api.get('/profile/study-schedule');
    return res?.data?.study_schedule || null;
  } catch (e) {
    console.error('[profile.api] fetchStudySchedule:', e);
    return null;
  }
}

export async function saveStudySchedule(schedule) {
  try {
    return await api.post('/profile/study-schedule', schedule);
  } catch (e) {
    console.error('[profile.api] saveStudySchedule:', e);
    return failure(e);
  }
}

// ── Batch 3: Badges ─────────────────────────────────────────────────────
// GET /badges/my-badges, /badges/progress and /badges/available already
// existed with nothing calling any of them — only the unrelated
// "top earners" sidebar widget used the badges blueprint before this.

export async function fetchMyBadges() {
  try {
    const res = await api.get('/badges/my-badges');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchMyBadges:', e);
    return null;
  }
}

export async function fetchBadgeProgress() {
  try {
    const res = await api.get('/badges/progress');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchBadgeProgress:', e);
    return null;
  }
}

export async function fetchBadgeDetails(badgeId) {
  try {
    const res = await api.get(`/badges/${badgeId}/details`);
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchBadgeDetails:', e);
    return null;
  }
}

// `featured` is the DESIRED state (explicit, so a retry/double-tap is idempotent).
export async function toggleFeatureBadge(badgeId, featured) {
  try {
    return await api.post(`/badges/feature/${badgeId}`, { featured });
  } catch (e) {
    console.error('[profile.api] toggleFeatureBadge:', e);
    return failure(e);
  }
}

// Batch 3: GET /leaderboard/rank-history already existed with nothing
// calling it — the reputation tab showed current rank but no trend over
// time.
export async function fetchRankHistory(weeks = 12) {
  try {
    const res = await api.get(`/leaderboard/rank-history?weeks=${weeks}`);
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchRankHistory:', e);
    return null;
  }
}

export async function fetchAvailableBadges() {
  try {
    const res = await api.get('/badges/available');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchAvailableBadges:', e);
    return null;
  }
}
// ── Avatar ────────────────────────────────────────────────────────────────────

export async function uploadAvatar(file) {
  try {
    const formData = new FormData();
    formData.append('avatar', file);
    // 3rd arg true = multipart — same as uploadResource() in feed.api.js
    return await api.post('/profile/avatar/upload', formData, true);
  } catch (e) {
    console.error('[profile.api] uploadAvatar:', e);
    return failure(e);
  }
}

export async function removeAvatar() {
  try {
    return await api.delete('/profile/avatar');
  } catch (e) {
    console.error('[profile.api] removeAvatar:', e);
    return failure(e);
  }
}

// ── Academic info ─────────────────────────────────────────────────────────────

export async function fetchAcademicInfo() {
  try {
    const res = await api.get('/profile/academic-info');
    return res?.data || null;
  } catch (e) {
    console.error('[profile.api] fetchAcademicInfo:', e);
    return null;
  }
}

export async function saveAcademicInfo(payload) {
  try {
    return await api.put('/profile/academic-info', payload);
  } catch (e) {
    console.error('[profile.api] saveAcademicInfo:', e);
    return failure(e);
  }
}

// ── Post actions (profile context) ───────────────────────────────────────────

export async function pinPost(postId) {
  try {
    return await api.post(`/profile/pin-post/${postId}`);
  } catch (e) {
    console.error('[profile.api] pinPost:', e);
    return failure(e);
  }
}

export async function unpinPost(postId) {
  try {
    return await api.post(`/profile/unpin-post/${postId}`);
  } catch (e) {
    console.error('[profile.api] unpinPost:', e);
    return failure(e);
  }
}

export async function deletePost(postId) {
  try {
    return await api.delete(`/posts/${postId}`);
  } catch (e) {
    console.error('[profile.api] deletePost:', e);
    return failure(e);
  }
}
