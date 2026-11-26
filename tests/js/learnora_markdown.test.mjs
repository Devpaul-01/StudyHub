import test from 'node:test';
import assert from 'node:assert/strict';

import { renderMarkdown } from '../../static/js/learnora/learnora.utils.js';

test('inline code keeps dunder names literal', () => {
  const html = renderMarkdown('`__init__`');
  assert.match(html, /<code class="lr-inline-code">__init__<\/code>/);
  assert.doesNotMatch(html, /<strong>|<em>/);
});

test('inline code keeps snake_case identifiers literal', () => {
  const html = renderMarkdown('track `max_value_seen` and `min_value_seen`');
  assert.match(html, /<code class="lr-inline-code">max_value_seen<\/code>/);
  assert.match(html, /<code class="lr-inline-code">min_value_seen<\/code>/);
  assert.doesNotMatch(html, /<em>/);
});

test('snake_case outside code is not italicised', () => {
  const html = renderMarkdown('the snake_case_name and another_one here');
  assert.doesNotMatch(html, /<em>/);
  assert.match(html, /snake_case_name/);
});

test('arithmetic with spaced stars is not italicised', () => {
  const html = renderMarkdown('2 * 3 * 4 = 24');
  assert.doesNotMatch(html, /<em>/);
  assert.match(html, /2 \* 3 \* 4 = 24/);
});

test('real emphasis still works', () => {
  const html = renderMarkdown('**bold**, *italic*, _also italic_ and ***both***');
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<em>also italic<\/em>/);
  assert.match(html, /<strong><em>both<\/em><\/strong>/);
});

test('fenced code is never touched by emphasis rules', () => {
  const html = renderMarkdown('```py\nx = a**b * c**d\nprint(__name__, _tmp_)\n```');
  assert.match(html, /x = a\*\*b \* c\*\*d/);
  assert.match(html, /print\(__name__, _tmp_\)/);
  assert.doesNotMatch(html, /<strong>|<em>/);
});

test('fenced code is not wrapped in a paragraph or given <br> line breaks', () => {
  const html = renderMarkdown('before\n\n```js\nline1\nline2\n```\n\nafter');
  assert.doesNotMatch(html, /<p class="lr-p"><div/);
  assert.match(html, /line1\nline2/);
  assert.doesNotMatch(html, /line1<br>/);
});

test('html in prose, inline code and fences is escaped (no XSS)', () => {
  const attack = '<img src=x onerror=alert(1)>';
  for (const md of [attack, `\`${attack}\``, '```\n' + attack + '\n```', '<script>alert(1)</script>']) {
    const html = renderMarkdown(md);
    assert.doesNotMatch(html, /<img |<script/i, md);
  }
});

test('javascript: links are not turned into anchors', () => {
  assert.doesNotMatch(renderMarkdown('[x](javascript:alert(1))'), /<a /);
});

test('lists and headings are unchanged', () => {
  const html = renderMarkdown('## Title\n\n- one\n- two\n\n1. a\n2. b');
  assert.match(html, /<h4 class="lr-h lr-h2">Title<\/h4>/);
  assert.match(html, /<ul class="lr-ul">/);
  assert.match(html, /<ol class="lr-ol">/);
});
