// Presentation helpers for the game cards (bet/bet.js). No network, no DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../bet/bet.js');

const NOW = Date.parse('2026-12-20T03:10:00Z');   // Sat Dec 19, 10:10 PM ET
const G = (start, pick = 'home', p = 0.69, extra = {}) => Object.assign({
  start_time: start, pick, pick_prob: pick === 'home' ? p : 1 - p, spread: 5.6, total: 146.7, neutral_site: false,
  home: {name: 'Colgate Raiders', abbr: 'COLG', win_prob: p}, away: {name: 'Siena Saints', abbr: 'SIE', win_prob: 1 - p},
}, extra);
const R = (cost, tradable = true) => ({m: {market: {minimumTradeQty: 1}}, q: {cost, tradable}});

test('times read in Eastern time with Today and Tomorrow', () => {
  assert.equal(B.whenET('2026-12-20T03:30:00Z', NOW), 'Today · 10:30 PM ET');
  assert.equal(B.whenET('2026-12-20T17:00:00Z', NOW), 'Tomorrow · 12:00 PM ET');
  assert.equal(B.whenET('2026-12-19T15:00:00Z', NOW), 'Today · 10:00 AM ET');
  assert.equal(B.whenET('2026-12-18T15:00:00Z', NOW), 'Yesterday · 10:00 AM ET');
  assert.match(B.whenET('2026-12-23T00:00:00Z', NOW), /^Tue, Dec 22 · 7:00 PM ET$/);
  assert.equal(B.whenET(null, NOW), '');
});

test('edge is model chance minus price, in points, with tones', () => {
  assert.equal(B.edgePts(G(''), R(0.40)), 29);
  assert.equal(B.edgePts(G(''), R(null)), null);
  assert.equal(B.edgePts(G(''), null), null);
  assert.equal(B.edgeTone(29), 'pos');
  assert.equal(B.edgeTone(B.VALUE_PTS), 'pos');
  assert.equal(B.edgeTone(2), 'flat');
  assert.equal(B.edgeTone(0), 'neg');
  assert.equal(B.edgeTone(-9), 'neg');
  assert.equal(B.edgeTone(null), 'none');
  assert.equal(B.fmtEdge(29), '+29');
  assert.equal(B.fmtEdge(-9), '−9');
  assert.equal(B.fmtEdge(0), '0');
});

test('sorting: by time, or best edge first with unpriced last', () => {
  const a = {g: G('2026-12-20T17:00Z'), edge: 2}, b = {g: G('2026-12-20T18:00Z'), edge: 29}, c = {g: G('2026-12-20T16:00Z'), edge: null};
  assert.deepEqual(B.sortItems([a, b, c], 'time'), [c, a, b]);
  assert.deepEqual(B.sortItems([a, b, c], 'edge'), [b, a, c]);
});

test('summary counts upcoming, priced and value picks', () => {
  const items = [
    {g: G('x'), edge: 29, started: false},
    {g: G('x', 'away', 0.3), edge: 2, started: false},
    {g: G('x'), edge: null, started: false},
    {g: G('x'), edge: null, started: true},
  ];
  assert.equal(B.summaryText(items), '3 upcoming games · 2 priced · 1 value pick (best Colgate Raiders +29)');
  assert.equal(B.summaryText(items, true), '3 upcoming games · loading prices…');
  assert.equal(B.summaryText([{g: G('x'), edge: 1, started: false}]), '1 upcoming game · 1 priced · no value picks right now');
});

test('stale picks age in hours', () => {
  assert.equal(B.staleHours('2026-12-19T03:10:00Z', NOW), 24);
  assert.equal(B.staleHours(null, NOW), null);
});

const teamH = {id: 1, name: 'Colgate', alias: 'Raiders'}, teamA = {id: 2, name: 'Siena', alias: 'Saints'};
const mkt = (bid, ask) => ({slug: 's', minimumTradeQty: 1, bestBidQuote: bid == null ? undefined : {value: String(bid)}, bestAskQuote: ask == null ? undefined : {value: String(ask)},
  marketSides: [{long: true, teamId: 1, team: teamH, tradable: true}, {long: false, teamId: 2, team: teamA, tradable: true}]});
const row = (g, bid, ask) => B.priceRow(g, {market: mkt(bid, ask), home: teamH, away: teamA});

test('either side: edge per team and the best one wins the header chip', () => {
  const g = G('2026-12-20T17:00Z');                // model: COLG 69%, SIE 31%
  const r = row(g, 0.60, 0.62);                    // COLG costs 62c, SIE costs 40c
  assert.equal(B.sideEdge(r.sides.home), 7);
  assert.equal(B.sideEdge(r.sides.away), -9);
  assert.deepEqual(B.bestEdge(g, r), {side: 'home', pts: 7});
  const dog = row(g, 0.80, 0.82);                  // COLG 82c, SIE 20c: the underdog has the edge
  assert.deepEqual(B.bestEdge(g, dog), {side: 'away', pts: 11});
  const h = B.cardHTML({g, r: dog, amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /class="gc-edge gc-edge-pos"[^>]*>\+11<small> SIE/);
  assert.match(h, /gc-out-away gc-out-value/);
  assert.match(h, /aria-label="Bet \$2 on Siena Saints at 20 cents, pays \$10\.00\. Model 31%, edge \+11 points\. Not available now"/);
  assert.match(h, /Tomorrow · 12:00 PM ET/);
  assert.match(h, /COLG −5\.6/);
  assert.match(h, /Proj SIE 71–76 COLG/);
  assert.match(h, /O\/U 146\.7/);
  assert.match(h, /gc-picked[^]*Colgate Raiders <span class="gc-tag">Pick/);
});

test('summary names the team with the best edge, underdog included', () => {
  const g = G('x');
  assert.equal(B.summaryText([{g, edge: 11, side: 'away', started: false}]), '1 upcoming game · 1 priced · 1 value pick (best Siena Saints +11)');
});

test('card for a started game: Live, no edges, a note about live prices', () => {
  const h = B.cardHTML({g: G('2026-12-20T01:00Z'), r: row(G('2026-12-20T01:00Z'), 0.98, 0.99), amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /<span class="gc-live">Live<\/span>/);
  assert.doesNotMatch(h, /gc-edge |gc-t-(pos|neg|flat)/);
  assert.match(h, /Live in-game prices/);
  assert.match(h, /gc-out-home/);
});

test('card while loading and with no market', () => {
  assert.match(B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW, loading: true}), /Loading Polymarket US prices/);
  const h = B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW});
  assert.match(h, /No Polymarket US market/);
  assert.doesNotMatch(h, /gc-out|gc-edge /);
});

test('a side with no seller says so', () => {
  const g = G('2026-12-20T17:00Z');
  const h = B.cardHTML({g, r: row(g, 0.60, null), amount: 2, now: NOW});
  assert.match(h, /gc-out-team">COLG<\/span><span class="gc-out-price">–<\/span><\/span><span class="gc-out-pay">No sellers/);
  assert.match(h, /gc-out-team">SIE<\/span><span class="gc-out-price">40¢/);
});

test('skeleton has the asked number of placeholder cards and hides from screen readers', () => {
  const h = B.skeletonHTML(3);
  assert.equal((h.match(/gc-skel/g) || []).length, 3);
  assert.match(h, /aria-busy="true"/);
});
