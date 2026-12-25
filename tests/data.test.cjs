// Data viewer (data.html, assets/data.js). No network, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const D = require('../assets/data.js');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, 'data/sample/cbb', p), 'utf8'));
const index = read('index.json'), day = read('games/2026-12-20.json'), training = read('training.json');
const clone = (x) => JSON.parse(JSON.stringify(x));

test('data.html and index.html share one ?v= value, and every file exists', () => {
  const versions = new Set();
  for (const f of ['data.html', 'index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of html.matchAll(/(?:src|href)="((?:assets|bet|controls)\/[^"?]+\.(?:css|js))(?:\?v=([^"]+))?"/g)) {
      versions.add(m[2]);
      assert.ok(fs.existsSync(path.join(root, m[1])), m[1]);
    }
  }
  assert.equal(versions.size, 1, [...versions].join(', '));
  assert.ok(!versions.has(undefined));
});

test('15 inputs per team, in the order the model takes them', () => {
  assert.deepEqual(D.INPUTS.map((x) => x.k), ['ppg', 'fg_pct', '3p_pct', 'ft_pct', 'rpg', 'apg', 'topg', 'spg', 'bpg',
    'pace', 'opp_ppg', 'win_pct', 'home_win_pct', 'away_win_pct', 'games_played']);
  for (const g of day.games.filter((x) => !x.error)) {
    assert.equal(g.home.values.length, 15);
    assert.equal(g.effects.length, 31);
  }
});

test('numbers are formatted by kind', () => {
  assert.equal(D.fmt(0, 73.21), '73.2');
  assert.equal(D.fmt(1, 44.488), '44.5%');
  assert.equal(D.fmt(11, 0.857), '86%');
  assert.equal(D.fmt(14, 14), '14');
  assert.equal(D.fmt(0, null), '–');
});

test('an effect names the team it helps', () => {
  const g = {home: {abbr: 'HOM'}, away: {abbr: 'AWY'}};
  assert.equal(D.effectText(0.031, g), 'HOM +3.1');
  assert.equal(D.effectText(-0.052, g), 'AWY +5.2');
  assert.equal(D.effectText(0.0001, g), 'no effect');
});

test('top inputs are the biggest moves with the right side and stat', () => {
  const g = clone(day.games[0]);
  g.effects = g.effects.map(() => 0);
  g.effects[10] = 0.05; g.effects[15] = -0.09; g.effects[30] = 0.01;
  assert.deepEqual(D.topInputs(g, 3).map((x) => [x.side, x.key]), [['away', 0], ['home', 10], [null, 0]]);
});

test('game view shows all 30 team numbers, the neutral flag and the training averages', () => {
  const g = day.games[0], h = D.gameHTML('cbb', day, g);
  assert.equal((h.match(/<td>/g) || []).length, 30);
  assert.match(h, /31st input is the neutral-site flag: no/);
  assert.match(h, /60\.0 · 70\.0/);
  assert.match(h, /64\.2%/);
  assert.match(h, /What moved it most/);
  assert.match(h, /Projected margin: SCC by 4\.3\. Projected total: 146\.2/);
});

test('filled-in numbers are marked in the game, team and list views', () => {
  const g = day.games[2];
  const h = D.gameHTML('cbb', day, g);
  assert.equal((h.match(/Missing, used 0/g) || []).length, 10);
  assert.match(h, /came after tip-off/);
  assert.match(D.gamesHTML('cbb', day, 'owls'), /10 filled in/);
  const t = D.mergeTeams(index, training).find((x) => x.id === '9006');
  assert.equal((D.teamHTML('cbb', t, '').match(/Missing, used 0/g) || []).length, 20);
});

test('a game without a prediction says why', () => {
  const g = day.games[3];
  assert.match(D.gamesHTML('cbb', day, 'imaginary'), /No prediction/);
  assert.match(D.gameHTML('cbb', day, g), /No data for away team 9099/);
});

test('teams merge the last run over the training table, and work without it', () => {
  const t = clone(training);
  t.teams.push(Object.assign(clone(t.teams[0]), {id: '1', name: 'Only Trained'}));
  const rows = D.mergeTeams(index, t);
  assert.equal(rows.length, 7);
  assert.ok(rows.find((r) => r.id === '9001').used);
  assert.equal(rows.find((r) => r.id === '1').used, undefined);
  assert.equal(D.mergeTeams(index, null).length, 6);
});

test('team sort goes both ways', () => {
  const rows = D.mergeTeams(index, null);
  const up = D.sortTeams(rows, 'ppg', 1).map((r) => r.now.values[0]);
  assert.deepEqual(up, [...up].sort((a, b) => a - b));
  assert.equal(D.sortTeams(rows, 'name', 1)[0].name, 'Demo State Otters');
});

test('a long team list is drawn 50 rows at a time', () => {
  const rows = Array.from({length: 120}, (_, i) => ({id: String(i), name: 'Team ' + i, now: day.games[0].home}));
  const h = D.teamsTableHTML('cbb', rows, {q: '', key: 'name', dir: 1});
  assert.equal((h.match(/<tr>/g) || []).length, 51);
  assert.match(h, /Show 50 more of 70/);
  assert.doesNotMatch(D.teamsTableHTML('cbb', rows, {q: '', key: 'name', dir: 1, max: 150}), /id="more"/);
});

test('names from outside are escaped everywhere', () => {
  const d = clone(day), bad = '<img src=x onerror=alert(1)>';
  d.games[0].home.name = d.games[0].away.name = d.games[0].home.abbr = bad;
  d.games[3].error = bad;
  const t = {id: '"><script>', name: bad, now: d.games[1].home, used: d.games[1].home};
  for (const h of [D.gamesHTML('cbb', d, ''), D.gameHTML('cbb', d, d.games[0]), D.gameHTML('cbb', d, d.games[3]),
    D.teamHTML('cbb', t, ''), D.teamsTableHTML('cbb', [t], {q: '', key: 'name', dir: 1})]) {
    assert.doesNotMatch(h, /<img|<script/);
  }
});

test('players tab shows no player numbers', () => {
  const h = D.playersHTML();
  assert.match(h, /team totals only/);
  assert.doesNotMatch(h, /<table|<td/);
});

test('no private model data is in this public repo', () => {
  assert.deepEqual(fs.readdirSync(path.join(root, 'data')), ['sample']);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/data\/\*$/m);
  const sports = JSON.parse(fs.readFileSync(path.join(root, 'sports.json'), 'utf8')).sports;
  assert.deepEqual(sports.filter((s) => s.data).map((s) => [s.id, s.data]),
    [['cbb', {repo: 'I-R0N/cbb_predictor', ref: 'data-store', path: 'data/cbb'}]]);
});

test('locked view says what the key needs and links to Model controls', () => {
  assert.match(D.lockedHTML('no-key', 'cbb'), /This data is private[\s\S]*index\.html\?controls=1#cbb/);
  assert.match(D.lockedHTML('no-access', 'cbb'), /Contents, set to Read-only/);
  assert.match(D.lockedHTML('HTTP 500', 'cbb'), /didn't load/);
  assert.doesNotMatch(D.lockedHTML('HTTP 500', 'cbb'), /Model controls/);
});

test('addresses', () => {
  assert.deepEqual(D.parseHash('#cbb/games/2026-12-20/s1'), {sport: 'cbb', tab: 'games', day: '2026-12-20', id: 's1'});
  assert.deepEqual(D.parseHash('#cbb/teams/2550'), {sport: 'cbb', tab: 'teams', id: '2550'});
  assert.deepEqual(D.parseHash('#../x/games/..%2f'), {sport: 'cbb', tab: 'games'});
  assert.deepEqual(D.parseHash(''), {sport: 'cbb', tab: 'games'});
});

test('old runs are called out', () => {
  const at = new Date(index.generated_at).getTime();
  assert.doesNotMatch(D.freshHTML(index, at + 5 * 36e5), /more than a day/);
  assert.match(D.freshHTML(index, at + 40 * 36e5), /more than a day old/);
});

test('about says what the accuracy leaves out', () => {
  const h = D.aboutHTML(index, training);
  assert.match(h, /Read that score with care/);
  assert.match(h, /1 of 6 teams were missing numbers/);
});

test("a game whose published chance comes from another model shows both, clearly labeled", () => {
  const day = read('games/' + fs.readdirSync(path.join(root, 'data/sample/cbb/games'))[0]);
  const g = JSON.parse(JSON.stringify(day.games.find((x) => !x.error)));
  g.home_win_prob = 0.42; g.published_home_win_prob = 0.61;
  const h = D.gameHTML('cbb', day, g);
  assert.match(h, /neural network's chances[^]*different model's: [^<]*39\.0%|neural network's chances[^]*different model's: [^<]*39%/);
  assert.match(D.gamesHTML('cbb', {date: day.date, games: [g]}, ''), new RegExp(g.home.abbr + ' 61'));
  delete g.published_home_win_prob;
  assert.doesNotMatch(D.gameHTML('cbb', day, g), /different model/);
});
