// Run with: node --test tests/js
// Verifies the feed templates never emit user-controlled HTML/attributes.
import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser stubs needed by feed.utils.js / feed.templates.js at import time.
globalThis.window = { location: { origin: 'https://studyhub.test' }, addEventListener() {} };
globalThis.document = { addEventListener() {}, getElementById() { return null; }, createElement() { return {}; } };

const utils = await import('../../static/js/feed/feed.utils.js');
const tpl = await import('../../static/js/feed/feed.templates.js');

const PAYLOAD = '<img src=x onerror=alert(1)>';

test('escapeHtml escapes markup and both quote styles', () => {
  assert.equal(utils.escapeHtml(`<a href="x" onclick='y'>&`),
    '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
  assert.equal(utils.escapeHtml(null), '');
  assert.equal(utils.escapeHtml(undefined), '');
  assert.equal(utils.escapeHtml(0), '0');
});

test('safeUrl allows only same-origin paths and http(s)', () => {
  assert.equal(utils.safeUrl('https://res.cloudinary.com/a.png'), 'https://res.cloudinary.com/a.png');
  assert.equal(utils.safeUrl('/static/x.png'), '/static/x.png');
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,<script>', 'vbscript:x', '']) {
    assert.equal(utils.safeUrl(bad), '', bad);
  }
});

test('sanitizeResources strips unsafe urls but keeps the rest', () => {
  const out = utils.sanitizeResources([{ url: 'javascript:alert(1)', type: 'image', filename: 'a.png' }]);
  assert.equal(out[0].url, '');
  assert.equal(out[0].filename, 'a.png');
});

test('createPostCard output contains no raw user HTML', () => {
  const html = tpl.createPostCard({
    id: 1, title: PAYLOAD, excerpt: '<script>alert(2)</script>', post_type: 'discussion',
    tags: ['"><svg onload=1>'], posted_at: new Date().toISOString(),
    author: { name: PAYLOAD, username: '"><b>', avatar: 'javascript:alert(1)' },
    resources: [{ type: 'image', url: 'javascript:alert(1)', filename: PAYLOAD }],
    user_interactions: {}, comments_preview: [],
  });
  assert.ok(!html.includes('<img src=x'), 'raw <img> payload leaked');
  assert.ok(!html.includes('<script>alert(2)'), 'raw <script> leaked');
  assert.ok(!html.includes('<svg onload'), 'raw <svg> leaked');
  assert.ok(!/src="javascript:/i.test(html), 'javascript: url leaked');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'title should be escaped text');
});

test('createCommentCard escapes comment text and author', () => {
  const html = tpl.createCommentCard({
    id: 5, post_id: 1, depth_level: 0, text_content: PAYLOAD, posted_at: new Date().toISOString(),
    author: { name: PAYLOAD, username: 'x', avatar: '' }, resources: [], user_interactions: {},
  });
  assert.ok(!html.includes('<img src=x'));
});
