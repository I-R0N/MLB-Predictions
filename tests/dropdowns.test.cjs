// Card drop-downs: the agent team's view and team stats (bet/bet.js). No network, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../bet/bet.js');

const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'picks', 'sample', 'cbb-agents.json'), 'utf8'));
const [withAgents, split, statsOnly] = sample.games;
const plain = {home: {name: 'Colgate Raiders', abbr: 'COLG', win_prob: 0.69}, away: {name: 'Siena Saints', abbr: 'SIE', win_prob: 0.31}, pick: 'home'};

test('no drop-downs when the picks file has neither agents nor stats', () => {
  assert.equal(B.moreHTML(plain), '');
  assert.equal(B.hasAgents(plain), false);
});

test('agent team: lead verdict, comparison and one drop-down per specialist', () => {
  const h = B.agentsHTML(withAgents);
  assert.match(h, /<details class="gc-dd gc-dd-agents">/);
  assert.match(h, /Agent team/);
  assert.match(h, /SSO 74%/);                       // team's lean in the summary line
  assert.match(h, /Lead analyst/);
  assert.match(h, /high confidence/);
  assert.match(h, /<dt>Model<\/dt><dd>SSO 71%<\/dd>/);
  assert.match(h, /<dt>Rating<\/dt><dd>SSO 73%<\/dd>/);
  assert.equal((h.match(/gc-dd-agent"/g) || []).length, 4);
  assert.match(h, /Efficiency analyst <span class="gc-tag gc-tag-used">Lead relied on/);
  assert.doesNotMatch(h, /Form analyst <span class="gc-tag/);
  assert.match(h, /Asked the team to check:<\/b> Check whether/);
  assert.match(h, /model's alone/);
  assert.doesNotMatch(h, /Disagrees with model/);
});

test('agent team: flags a split with the model and a huddle', () => {
  const h = B.agentsHTML(split);
  assert.match(h, /Disagrees with model/);
  assert.match(h, /DCH 54%/);
  assert.match(h, /compared notes/);
  assert.match(h, /After comparing notes:<\/b> Holding near even/);
});

test('agent team: says so when the card already blends the agents in', () => {
  const g = JSON.parse(JSON.stringify(withAgents));
  g.agents.applied = true;
  assert.match(B.agentsHTML(g), /blends the model with the agents/);
});

test('agent text is escaped', () => {
  const g = JSON.parse(JSON.stringify(withAgents));
  g.agents.summary = '<img src=x onerror=alert(1)>';
  g.agents.notes[0].evidence = '<script>x</script>';
  const h = B.agentsHTML(g);
  assert.doesNotMatch(h, /<img|<script/);
  assert.match(h, /&lt;img/);
});

test('team stats: away, label, home, with the better side marked', () => {
  const h = B.statsHTML(withAgents);
  assert.match(h, /Team stats/);
  assert.match(h, /ETR 8-4 · SSO 10-2/);
  assert.match(h, /<td>74\.2<\/td><th scope="row">Points per game<\/th><td class="gc-better">79\.4<\/td>/);
  assert.match(h, /<td>70\.3<\/td><th scope="row">Points allowed<\/th><td class="gc-better">66\.1<\/td>/);
  assert.match(h, /<td class="gc-better">10\.8<\/td>|<td>12\.6<\/td><th scope="row">Turnovers<\/th><td class="gc-better">10\.8<\/td>/);
  assert.match(h, /47\.8%/);
  assert.doesNotMatch(B.statsHTML(statsOnly), /Field goal/);   // rows without data are left out
});

test('percentages given as fractions read the same', () => {
  const g = {home: {abbr: 'A', stats: {fg_pct: 0.478}}, away: {abbr: 'B', stats: {fg_pct: 45.1}}};
  assert.match(B.statsHTML(g), /45\.1%.*47\.8%/s);
});

test('a game with stats only gets the stats drop-down and no agent drop-down', () => {
  const h = B.moreHTML(statsOnly);
  assert.match(h, /gc-dd-stats/);
  assert.doesNotMatch(h, /gc-dd-agents/);
  assert.match(h, /MAM/);
});

test('sample games are made up and moved to the coming hours', () => {
  const now = Date.parse('2026-12-20T15:00:00Z');
  const gs = B.sampleGames(sample, now);
  assert.equal(gs.length, 3);
  gs.forEach((g, i) => {
    assert.equal(g.sample, true);
    assert.equal(Date.parse(g.start_time), now + (i + 1) * 5400e3);
  });
  assert.ok(sample.sample);
  // None of the sample teams can match a real Polymarket US market name.
  const names = sample.games.flatMap(g => [g.home.name, g.away.name]).join(' ');
  assert.match(names, /Sample State|Example Tech|Placeholder|Demo College|Mockingbird|Testing Valley/);
});

test('drop-downs are drawn outside the part that repaints', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bet', 'bet.js'), 'utf8');
  assert.match(src, /<div class="gc-main"><\/div>' \+ moreHTML\(g\)/);
  assert.match(src, /main\.innerHTML = html/);
});
