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

test('card: edge chip, model and market figures, payout and track', () => {
  const h = B.cardHTML({g: G('2026-12-20T17:00Z'), r: R(0.40), amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /Tomorrow · 12:00 PM ET/);
  assert.match(h, /class="gc-edge gc-edge-pos"[^>]*>\+29<small> edge/);
  assert.match(h, /<span>Model<\/span><b>69%/);
  assert.match(h, /<span>Market<\/span><b>40¢/);
  assert.match(h, /pays <b>\$5\.00<\/b> <span class="gc-t-pos">\+\$3\.00/);
  assert.match(h, /aria-label="Colgate Raiders: model 69%, market 40 cents"/);
  assert.match(h, /class="gc-tick" style="left:40%"/);
  assert.match(h, /gc-picked[^]*Colgate Raiders <span class="gc-tag">Pick/);
  assert.match(h, /COLG −5\.6/);
  assert.match(h, /Proj SIE 71–76 COLG/);
  assert.match(h, /O\/U 146\.7/);
});

test('card for a started game: Live, no edge, a note about live prices, Bet kept', () => {
  const h = B.cardHTML({g: G('2026-12-20T01:00Z'), r: R(0.99), amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /<span class="gc-live">Live<\/span>/);
  assert.doesNotMatch(h, /gc-edge /);
  assert.match(h, /<span>Edge<\/span><b class="gc-t-none">–/);
  assert.match(h, /Live in-game price/);
  assert.match(h, /class="gc-bet"/);
});

test('card while loading and with no market', () => {
  assert.match(B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW, loading: true}), /Loading Polymarket US price/);
  const h = B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW});
  assert.match(h, /No Polymarket US market/);
  assert.doesNotMatch(h, /gc-bet|gc-edge /);
});

test('card with no seller says so', () => {
  const h = B.cardHTML({g: G('2026-12-20T17:00Z'), r: R(null), amount: 2, now: NOW});
  assert.match(h, /No one is selling Colgate Raiders right now/);
  assert.match(h, /aria-label="Colgate Raiders: model 69%, no market price"/);
});

test('skeleton has the asked number of placeholder cards and hides from screen readers', () => {
  const h = B.skeletonHTML(3);
  assert.equal((h.match(/gc-skel/g) || []).length, 3);
  assert.match(h, /aria-busy="true"/);
});
