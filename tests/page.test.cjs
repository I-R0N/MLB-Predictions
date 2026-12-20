// index.html checks that need no browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('every local css and js file carries the same ?v= so phones never mix versions', () => {
  const refs = [...html.matchAll(/(?:src|href)="((?:assets|bet|controls)\/[^"]+\.(?:css|js))(\?v=([^"]+))?"/g)];
  assert.ok(refs.length >= 3, 'found the stylesheet and both scripts');
  const versions = new Set(refs.map((m) => m[3]));
  assert.ok(!versions.has(undefined), 'each asset has ?v=');
  assert.equal(versions.size, 1, 'one version for all assets: ' + [...versions].join(', '));
  for (const m of refs) assert.ok(fs.existsSync(path.join(root, m[1])), m[1] + ' exists');
});

test('manifest and icons exist', () => {
  const man = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  for (const i of man.icons) assert.ok(fs.existsSync(path.join(root, i.src)), i.src);
  assert.ok(fs.existsSync(path.join(root, 'assets/icon-180.png')));
});

test('page keeps the report frame free of scripts', () => {
  assert.match(html, /sandbox", "allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(html, /sandbox", "[^"]*allow-scripts/);
});
