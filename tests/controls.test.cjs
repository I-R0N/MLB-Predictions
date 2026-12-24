const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../controls/controls.js');
const sports = require('../sports.json');

test('token is remembered only on the page\'s own origin', () => {
  assert.equal(c.canRemember('i-r0n.github.io'), true);
  assert.equal(c.canRemember('raw.githack.com'), false);
  assert.equal(c.canRemember('rawcdn.githack.com'), false);
  assert.equal(c.canRemember('evil-github.io.example.com'), false);
  assert.equal(c.canRemember('localhost'), true);
});

test('token shapes', () => {
  assert.equal(c.looksLikeToken('github_pat_' + 'A'.repeat(40)), true);
  assert.equal(c.looksLikeToken('ghp_' + 'a'.repeat(36)), true);
  assert.equal(c.looksLikeToken('hello'), false);
  assert.equal(c.isFineGrained('github_pat_x'), true);
  assert.equal(c.isFineGrained('ghp_x'), false);
});

test('dispatch request targets the workflow on main', () => {
  const r = c.dispatchRequest('I-R0N/cbb_predictor', 'cbb-predict.yml', 'main', {hours: '24'});
  assert.equal(r.url, 'https://api.github.com/repos/I-R0N/cbb_predictor/actions/workflows/cbb-predict.yml/dispatches');
  assert.deepEqual(JSON.parse(r.body), {ref: 'main', inputs: {hours: '24'}});
});

test('link mode opens GitHub\'s run page', () => {
  assert.equal(c.workflowPage('I-R0N/cbb_predictor', 'cbb-predict.yml'),
    'https://github.com/I-R0N/cbb_predictor/actions/workflows/cbb-predict.yml');
});

test('run descriptions', () => {
  assert.deepEqual(c.describeRun(null), {text: 'No runs yet', tone: 'dim'});
  assert.equal(c.describeRun({status: 'completed', conclusion: 'success', event: 'schedule'}, 'Ryans-MacBook-Air-cbb').text,
    'Finished, scheduled on the Mac');
  assert.equal(c.describeRun({status: 'completed', conclusion: 'failure', event: 'push'}, 'GitHub Actions 3').tone, 'bad');
  assert.equal(c.describeRun({status: 'queued', event: 'workflow_dispatch'}).text, 'Waiting to start, started by hand');
});

test('times read in Eastern time', () => {
  const now = new Date('2026-12-19T20:00:00Z');
  assert.equal(c.when('2026-12-19T19:12:16Z', now), '2:12 PM ET today');
  assert.equal(c.when('2026-12-19T01:14:01Z', now), '8:14 PM ET yesterday');
});

test('sports.json: only CBB has buttons, and they match its workflows', () => {
  const withButtons = sports.sports.filter(s => s.controls && s.controls.workflows);
  assert.deepEqual(withButtons.map(s => s.id), ['cbb']);
  assert.deepEqual(withButtons[0].controls.workflows.map(w => w.file), ['cbb-predict.yml', 'cbb-retrain.yml']);
  for (const s of sports.sports.filter(s => s.id !== 'cbb')) assert.notEqual(s.status, 'active');
});

// ── Reading the private model data (data.html) ──
const SRC = {repo: 'I-R0N/cbb_predictor', ref: 'data-store', path: 'data/cbb'};
const PAT = 'github_pat_' + 'A'.repeat(40);
function withGitHub(answers, token, fn) {
  const calls = [], store = token ? {predictions_gh_actions_token: token} : {};
  const old = {fetch: global.fetch, localStorage: global.localStorage};
  Object.defineProperty(global, 'localStorage', {configurable: true, writable: true, value: {
    getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; }}});
  global.fetch = (url, opts) => {
    calls.push({url, opts});
    const a = answers[calls.length - 1];
    return Promise.resolve({ok: a.status === 200, status: a.status, headers: new Map(Object.entries(a.headers || {})), json: () => Promise.resolve(a.body)});
  };
  // A fresh copy each time: the module keeps the token in memory.
  delete require.cache[require.resolve('../controls/controls.js')];
  const mod = require('../controls/controls.js');
  return Promise.resolve(fn(mod, calls, store)).finally(() => {
    global.fetch = old.fetch;
    Object.defineProperty(global, 'localStorage', {configurable: true, writable: true, value: old.localStorage});
  });
}

test('model data: read from the private branch, key sent only to api.github.com', () =>
  withGitHub([{status: 200, body: {schema: 'inputs.v1'}}], PAT, async (m, calls) => {
    assert.deepEqual(await m.readFile(SRC, 'games/2026-12-27.json'), {schema: 'inputs.v1'});
    assert.equal(calls[0].url, 'https://api.github.com/repos/I-R0N/cbb_predictor/contents/data/cbb/games/2026-12-27.json?ref=data-store');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer ' + PAT);
    assert.equal(calls[0].opts.headers.Accept, 'application/vnd.github.raw+json');
    assert.equal(calls[0].opts.method, 'GET');
  }));

test('model data: without a key nothing is requested', () =>
  withGitHub([], null, async (m, calls) => {
    await assert.rejects(m.readFile(SRC, 'index.json'), /^Error: no-key$/);
    assert.equal(calls.length, 0);
  }));

test('model data: a key without Contents access, by either answer GitHub gives', async () => {
  await withGitHub([{status: 403}], PAT, (m) => assert.rejects(m.readFile(SRC, 'index.json'), /no-access/));
  await withGitHub([{status: 404}, {status: 404}], PAT, (m) => assert.rejects(m.readFile(SRC, 'index.json'), /no-access/));
});

test('model data: a file that is not there yet is null, not an error', () =>
  withGitHub([{status: 404}, {status: 200, body: {}}], PAT, async (m) => assert.equal(await m.readFile(SRC, 'index.json'), null)));

test('model data: an expired key is forgotten; a rate limit is not', async () => {
  await withGitHub([{status: 401}], PAT, async (m, calls, store) => {
    await assert.rejects(m.readFile(SRC, 'index.json'), /bad-key/);
    assert.deepEqual(store, {});
  });
  await withGitHub([{status: 403, headers: {'x-ratelimit-remaining': '0'}}], PAT, async (m, calls, store) => {
    await assert.rejects(m.readFile(SRC, 'index.json'), /busy/);
    assert.equal(store.predictions_gh_actions_token, PAT);
  });
});
