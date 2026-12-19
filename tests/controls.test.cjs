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
