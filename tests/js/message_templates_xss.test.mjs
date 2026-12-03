// Run with: node --test tests/js
// Verifies hostile message data can't break out of attributes or inject URLs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The browser modules are plain .js ES modules without a package "type".
// Copy them to a temp dir as .mjs (rewriting relative imports) so Node can
// load the *real* templates, not a stub.
const JS = path.resolve(import.meta.dirname, '../../static/js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-tpl-'));
fs.mkdirSync(path.join(tmp, 'message'));
fs.mkdirSync(path.join(tmp, 'core'));
const copy = (rel) => {
  const code = fs.readFileSync(path.join(JS, `${rel}.js`), 'utf8')
    .replace(/(from\s+['"][./]+[A-Za-z./]*?)\.js(['"])/g, '$1.mjs$2');
  fs.writeFileSync(path.join(tmp, `${rel}.mjs`), code);
};
['message/message.templates', 'message/message.constants', 'message/message.utils', 'core/escape'].forEach(copy);
const { messageTemplate } = await import(pathToFileURL(path.join(tmp, 'message/message.templates.mjs')).href);

const evil = {
  id: 5, sender_id: 2, body: '<b>hi</b>', status: 'sent', sent_at: 't',
  client_temp_id: 't" onmouseover="x',
  sender: { name: '"><img src=x onerror=1>', avatar: 'javascript:alert(1)' },
  resources: [
    { type: 'image', url: 'x" onerror="alert(1)', filename: '"><svg onload=1>' },
    { type: 'file', url: 'javascript:alert(2)', filename: '<i>f</i>', size: 1 },
    { type: 'image', url: 'https://res.cloudinary.com/demo/a.png', filename: 'ok.png' },
  ],
  reactions: { 'love" x="': { emoji: 'e', count: 1 } },
};

test('hostile message fields are neutralised', () => {
  const out = messageTemplate(evil, 1);
  for (const re of [/onerror="alert/, /onmouseover="x/, /onload=1>/, /javascript:/, /<img src=x onerror/]) {
    assert.doesNotMatch(out, re);
  }
});

test('valid cloudinary URL is preserved', () => {
  assert.match(messageTemplate(evil, 1), /src="https:\/\/res\.cloudinary\.com\/demo\/a\.png"/);
});
