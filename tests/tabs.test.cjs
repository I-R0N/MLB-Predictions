// Tabs, sections, closed cards and My bets (bet/bet.js). No network, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../bet/bet.js');

const NOW = Date.parse('2026-12-30T21:00:00Z');   // Wed Dec 30, 4:00 PM ET
const G = (start, p = 0.57, x = {}) => Object.assign({id: 'g', start_time: start, pick: p >= 0.5 ? 'home' : 'away', pick_prob: Math.max(p, 1 - p),
  home: {name: 'Navy Midshipmen', abbr: 'NAVY', win_prob: p}, away: {name: 'Lafayette Leopards', abbr: 'LAF', win_prob: 1 - p}}, x);
const H = {id: 1, name: 'Navy', alias: 'Midshipmen'}, A = {id: 2, name: 'Lafayette', alias: 'Leopards'};
const market = (bid, ask, slug = 'cbb-laf-navy') => ({slug, minimumTradeQty: 1, bestBidQuote: bid == null ? undefined : {value: String(bid)}, bestAskQuote: ask == null ? undefined : {value: String(ask)},
  marketSides: [{long: true, teamId: 1, team: H, tradable: true}, {long: false, teamId: 2, team: A, tradable: true}]});
const row = (g, bid, ask, others = []) => { const m = market(bid, ask); return B.priceRow(g, {market: m, home: H, away: A, event: {markets: [m, ...others]}}); };
const T = '2026-12-31T00:00Z';                     // Wed 7:00 PM ET
const V = (g, bid, ask, x = {}) => Object.assign({g, r: row(g, bid, ask), amount: 2, liveBetting: true, hasKey: true, now: NOW}, x);
const X = (v, bet) => ({gap: B.bestGap(v), pick: v.g.pick, bet});

test('high starts at 5 points, low is 1 to 4, zero and below is no edge', () => {
  assert.equal(B.edgeKind({pts: 5}), 'high');
  assert.equal(B.edgeKind({pts: 4}), 'low');
  assert.equal(B.edgeKind({pts: 1}), 'low');
  assert.equal(B.edgeKind({pts: 0}), 'none');
  assert.equal(B.edgeKind({pts: -3}), 'none');
  assert.equal(B.edgeKind(null), null);
});

test('a game is in at most one edge tab, by its better side', () => {
  for (let ask = 0.03; ask < 0.99; ask += 0.01) {
    const x = X(V(G(T), ask - 0.01, ask));
    const tabs = ['high', 'low'].filter((t) => B.inTab(x, t, 'both'));
    assert.ok(tabs.length <= 1);
    assert.equal(tabs[0] || 'none', B.edgeKind(x.gap));
    // Winner and loser split a tab exactly in two.
    tabs.forEach((t) => assert.equal(B.inTab(x, t, 'win') + B.inTab(x, t, 'lose'), 1));
    assert.ok(B.inTab(x, 'all', 'both'));
  }
});

test('the switch goes by which side the edge is on', () => {
  const winner = X(V(G(T), 0.49, 0.50));           // NAVY 57% at 50c: +7 on the pick
  const loser = X(V(G(T), 0.65, 0.66));            // LAF 43% at 35c: +8 on the other team
  assert.deepEqual([B.inTab(winner, 'high', 'win'), B.inTab(winner, 'high', 'lose')], [true, false]);
  assert.deepEqual([B.inTab(loser, 'high', 'win'), B.inTab(loser, 'high', 'lose')], [false, true]);
  assert.equal(loser.gap.side, 'away');
});

test('a live game sorts by its edge from before tip-off, and never by the live price', () => {
  const g = G('2026-12-30T20:00Z');
  assert.equal(B.bestGap(V(g, 0.10, 0.11)), null, 'no saved price, no edge');
  const e = B.bestGap(V(g, 0.10, 0.11, {pre: {home: 0.55, away: 0.46, at: NOW - 2 * 3600e3}}));
  assert.deepEqual([e.side, e.pts, e.pre], ['home', 2, true]);
  assert.equal(B.unsortedText(0), '');
  assert.match(B.unsortedText(1), /^1 live game has no edge saved .* Find it under All\.$/);
  assert.match(B.unsortedText(3), /^3 live games have .* Find them under All\.$/);
});

test('sections go by the day in Eastern time', () => {
  const s = (t, started) => B.sectionOf({start_time: t}, !!started, NOW);
  assert.equal(s('2026-12-30T20:00Z', true), 'live');
  assert.equal(s('2026-12-31T04:59Z'), 'today');     // 11:59 PM ET
  assert.equal(s('2026-12-31T05:00Z'), 'tomorrow');  // midnight ET
  assert.equal(s('2027-01-01T04:59Z'), 'tomorrow');
  assert.equal(s('2027-01-01T05:00Z'), 'later');
  assert.equal(s(null), 'later');
});

test('a closed card has both full names, date and time, and the edge, and no way to bet', () => {
  const h = B.closedHTML(V(G(T), 0.49, 0.50));
  assert.match(h, /Lafayette Leopards<[^]*at <\/span>Navy Midshipmen</);
  assert.match(h, /Wed, Dec 30 · 7:00 PM ET/);
  assert.match(h, /gs-high"[^]*NAVY \+7<[^]*predicted winner/);
  assert.match(B.closedHTML(V(G(T), 0.65, 0.66)), /LAF \+8<[^]*predicted loser/);
  const low = B.closedHTML(V(G(T), 0.53, 0.54));
  assert.match(low, /NAVY \+3</);
  assert.doesNotMatch(low, /gs-high/);
  assert.match(B.closedHTML(V(G(T), 0.57, 0.58)), /No edge/);
  assert.match(B.closedHTML({g: G(T), r: null, now: NOW, loading: true}), /Loading…/);
  assert.match(B.closedHTML(V(G(T), 0.49, 0.50, {failed: true})), /Old price/);
  assert.match(B.closedHTML(V(G(T), null, null)), /No sellers/);
  [h, low].forEach((x) => assert.doesNotMatch(x, /<button|data-side|gc-out/));
});

test('names in a closed card are escaped', () => {
  const g = G(T); g.home.name = '<img src=x>'; g.home.abbr = '<b>';
  assert.doesNotMatch(B.closedHTML(V(g, 0.49, 0.50, {bet: {side: 'home', team: g.home}})), /<img|<b>/);
});

test('an open card says the same small edge as its closed line', () => {
  const h = B.cardHTML(V(G(T), 0.60, 0.61));       // LAF 43% at 40c: +3, not the pick
  assert.match(h, /The model rates LAF 3 points above Polymarket/);
  assert.doesNotMatch(h, /gc-gap-edge/);
});

test('my bets: above zero is the long side, below zero the short side, zero is no bet', () => {
  const r = row(G(T), 0.49, 0.50), on = (p) => B.betOn(r, {'cbb-laf-navy': p});
  assert.deepEqual([on({netPositionDecimal: '3.0000'}).side, on({netPositionDecimal: '3.0000'}).contracts], ['home', 3]);
  assert.deepEqual([on({netPosition: '-4'}).side, on({netPosition: '-4'}).contracts], ['away', 4]);
  assert.equal(on({netPositionDecimal: '0.0000', netPosition: '1'}), null, 'the decimal field wins');
  assert.equal(on({}), null);
  assert.equal(B.betOn(r, {}), null);
  assert.equal(B.betOn(r, null), null);
  assert.equal(B.betOn(null, {}), null);
});

test('a position on another market of the same game counts, without naming a team', () => {
  const r = row(G(T), 0.49, 0.50, [{slug: 'cbb-laf-navy-spread'}]);
  const p = {'cbb-laf-navy-spread': {netPosition: '2'}, 'nfl-x': {netPosition: '1'}, 'old': {netPosition: '0'}};
  assert.deepEqual(B.betOn(r, p), {other: true});
  assert.equal(B.otherPositions([r, null], p), 1);
  assert.match(B.closedHTML(V(G(T), 0.49, 0.50, {bet: {other: true}})), /You have a bet on this game/);
});

test('my bets says which of no key, failed, reading and no bets it is', () => {
  const n = (x) => B.betsNote(Object.assign({hasKey: true, state: 'ok', status: 0, had: true, listed: 0, others: 0, prices: 'ok'}, x));
  assert.deepEqual([n({hasKey: false}).button, /Add your Polymarket US API key/.test(n({hasKey: false}).text)], ['key', true]);
  assert.match(n({state: 'failed', status: 401, had: false}).text, /turned the saved key down \(401\).*other tabs still work/);
  assert.match(n({state: 'failed', status: 0, had: false}).text, /^Couldn't read your bets from Polymarket US\./);
  assert.match(n({state: 'failed', status: 500, had: true}).text, /500.*last time it worked/);
  assert.equal(n({state: 'failed'}).button, 'retry');
  assert.match(n({state: 'loading', had: false}).text, /^Reading your bets/);
  assert.equal(n({state: 'loading', listed: 1, others: 2}).text, n({listed: 1, others: 2}).text, 'a repeat read changes nothing');
  assert.equal(n({}).text, 'You have no open bets on the games listed here.');
  assert.match(n({others: 2}).text, /^You have no open bets .* 2 other open positions are for something not listed/);
  assert.equal(n({listed: 2}).text, '');
  assert.match(n({prices: 'failed'}).text, /can't be matched to games yet/);
});

test('positions are only read, and never saved or published', () => {
  const src = fs.readFileSync(path.join(__dirname, '../bet/bet.js'), 'utf8');
  const read = src.slice(src.indexOf('async function signedGet'), src.indexOf('async function getJSON'));
  assert.match(read, /method: "GET"/);
  assert.doesNotMatch(read, /POST|body:/);
  assert.equal((src.match(/authed\("POST"/g) || []).length, 1, 'one place sends an order');
  const mine = src.slice(src.indexOf('var BETS_MS'), src.indexOf('var TABS'));
  assert.doesNotMatch(mine, /localStorage|sessionStorage|console|authed\(/);
});
