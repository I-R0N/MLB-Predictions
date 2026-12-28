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

test('gap is model chance minus price, in points', () => {
  assert.equal(B.edgePts(G(''), R(0.40)), 29);
  assert.equal(B.edgePts(G(''), R(null)), null);
  assert.equal(B.edgePts(G(''), null), null);
  assert.equal(B.fmtEdge(29), '+29');
  assert.equal(B.fmtEdge(-9), '−9');
  assert.equal(B.fmtEdge(0), '0');
});

test('games are always in order of start time', () => {
  const a = {g: G('2026-12-20T17:00Z')}, b = {g: G('2026-12-20T18:00Z')}, c = {g: G('2026-12-20T16:00Z')};
  assert.deepEqual(B.sortItems([a, b, c]), [c, a, b]);
});

test('summary counts upcoming and priced games and names no bet', () => {
  const items = [{g: G('x'), priced: true}, {g: G('x'), priced: true}, {g: G('x')}, {g: G('x'), started: true, priced: true}];
  assert.equal(B.summaryText(items), '3 upcoming games · 2 priced');
  assert.equal(B.summaryText(items, true), '3 upcoming games · loading prices…');
  assert.equal(B.summaryText([{g: G('x')}]), '1 upcoming game · no Polymarket US prices yet');
});

test('stale picks age in hours', () => {
  assert.equal(B.staleHours('2026-12-19T03:10:00Z', NOW), 24);
  assert.equal(B.staleHours(null, NOW), null);
});

const teamH = {id: 1, name: 'Colgate', alias: 'Raiders'}, teamA = {id: 2, name: 'Siena', alias: 'Saints'};
const mkt = (bid, ask) => ({slug: 's', minimumTradeQty: 1, bestBidQuote: bid == null ? undefined : {value: String(bid)}, bestAskQuote: ask == null ? undefined : {value: String(ask)},
  marketSides: [{long: true, teamId: 1, team: teamH, tradable: true}, {long: false, teamId: 2, team: teamA, tradable: true}]});
const row = (g, bid, ask) => B.priceRow(g, {market: mkt(bid, ask), home: teamH, away: teamA});

test('each team shows the model and Polymarket in their own labeled column', () => {
  const g = G('2026-12-20T17:00Z');                // model: COLG 69%, SIE 31%
  const r = row(g, 0.60, 0.62);                    // COLG costs 62c, SIE costs 40c
  assert.equal(B.sideEdge(r.sides.home), 7);
  assert.equal(B.sideEdge(r.sides.away), -9);
  const dog = row(g, 0.80, 0.82);                  // COLG 82c, SIE 20c: +11 on the underdog
  const h = B.cardHTML({g, r: dog, amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /gc-c-model"><span class="gc-src">[^]*?Model<\/span><small>win chance/);
  assert.match(h, /gc-c-pm"><span class="gc-src">[^]*?Polymarket<\/span><small>price as %/);
  assert.match(h, /Siena Saints<\/span><\/th><td class="gc-c-model">31%<\/td><td class="gc-c-pm">20%/);
  assert.match(h, /Colgate Raiders<\/span><\/th><td class="gc-c-model">69%<\/td><td class="gc-c-pm">82%/);
  assert.match(h, /On COLG, the model is 13 points below Polymarket\./);
  assert.doesNotMatch(h, /value|gc-edge|gc-t-|best/i);
  assert.match(h, /aria-label="Bet \$2 on Siena Saints at Polymarket&#39;s price of 20 cents, pays \$10\.00\. Not available now"/);
  assert.match(h, /Tomorrow · 12:00 PM ET/);
  assert.match(h, /COLG −5\.6/);
  assert.match(h, /Proj SIE 71–76 COLG/);
  assert.match(h, /O\/U 146\.7/);
  assert.match(h, /gc-picked"[^]*?<span class="gc-tag">Model pick<[^]*?Colgate Raiders/);
});

test('nothing on the page can mark, rank or filter games by the gap', () => {
  const fs = require('node:fs'), path = require('node:path'), read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.doesNotMatch(read('bet/bet.js'), /value pick|best edge|valueOnly|VALUE_PTS|edgeTone/i);
  assert.doesNotMatch(read('assets/app.css'), /\.gc-(edge|value|out-value|chip-value|t-pos)/);
});

test('card for a started game: Live, no gaps, a note about live prices', () => {
  const h = B.cardHTML({g: G('2026-12-20T01:00Z'), r: row(G('2026-12-20T01:00Z'), 0.98, 0.99), amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(h, /<span class="gc-live">Live<\/span>/);
  assert.doesNotMatch(h, /gc-gap|points (above|below)|agree on/);
  assert.match(h, /Live in-game prices/);
  assert.match(h, /gc-out-home/);
});

test('card while loading and with no market', () => {
  assert.match(B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW, loading: true}), /Loading Polymarket US prices/);
  const h = B.cardHTML({g: G('2026-12-20T17:00Z'), r: null, amount: 2, now: NOW});
  assert.match(h, /No Polymarket US market/);
  assert.doesNotMatch(h, /gc-out/);
});

test('a side with no seller says so', () => {
  const g = G('2026-12-20T17:00Z');
  const h = B.cardHTML({g, r: row(g, 0.60, null), amount: 2, now: NOW});
  assert.match(h, /gc-out-team">COLG<\/span><span class="gc-out-price">–<\/span><\/span><span class="gc-out-pay">No sellers/);
  assert.match(h, /gc-out-team">SIE<\/span><span class="gc-out-price">40¢/);
});

const cells = (h, k) => [...h.matchAll(new RegExp('<td class="gc-c-' + k + '"[^>]*>(.*?)</td>', 'g'))].map((m) => m[1].replace(/<[^>]+>/g, ''));

test('neither column is ever filled in from the other source', () => {
  const card = (g, r, x = {}) => B.cardHTML(Object.assign({g, r, amount: 2, liveBetting: true, hasKey: true, now: NOW}, x));
  const t = '2026-12-20T17:00Z', g = G(t), g2 = G(t, 'home', 0.91);
  // A new model chance moves only the Model column; a new price only the Polymarket one.
  assert.deepEqual([cells(card(g, row(g, 0.60, 0.62)), 'model'), cells(card(g, row(g, 0.60, 0.62)), 'pm')], [['31%', '69%'], ['40%', '62%']]);
  assert.deepEqual([cells(card(g2, row(g2, 0.60, 0.62)), 'model'), cells(card(g2, row(g2, 0.60, 0.62)), 'pm')], [['9%', '91%'], ['40%', '62%']]);
  assert.deepEqual([cells(card(g, row(g, 0.80, 0.82)), 'model'), cells(card(g, row(g, 0.80, 0.82)), 'pm')], [['31%', '69%'], ['20%', '82%']]);
  // A missing number stays missing.
  assert.deepEqual(cells(card(g, row(g, 0.60, null)), 'pm'), ['40%', 'No sellers']);
  assert.deepEqual(cells(card(g, row(g, null, null)), 'pm'), ['No sellers', 'No sellers']);
  assert.deepEqual(cells(card(g, null), 'pm'), ['No market']);
  assert.deepEqual(cells(card(g, null, {failed: true}), 'pm'), ["Didn't load"]);
  assert.deepEqual(cells(card(g, null, {loading: true}), 'pm'), ['Loading…']);
  const none = G(t); none.home.win_prob = null; none.away.win_prob = null;
  assert.deepEqual([cells(card(none, row(none, 0.60, 0.62)), 'model'), cells(card(none, row(none, 0.60, 0.62)), 'pm')], [['–', '–'], ['40%', '62%']]);
});

test('bet buttons carry only the Polymarket price and what the bet pays', () => {
  const g = G('2026-12-20T17:00Z');
  const h = B.cardHTML({g, r: row(g, 0.60, 0.62), amount: 2, liveBetting: true, hasKey: true, now: NOW});
  const buttons = h.match(/<button[^]*?<\/button>/g);
  assert.equal(buttons.length, 2);
  buttons.forEach((b) => { assert.doesNotMatch(b, /model|pick|31%|69%/i); assert.match(b, /¢/); });
});

test('the gap line matches the two numbers shown and takes no side', () => {
  const t = '2026-12-20T17:00Z', at = (p, bid, ask) => { const g = G(t, 'home', p); return B.gapText(g, row(g, bid, ask)); };
  assert.equal(at(0.845, 0.84, 0.86), 'On COLG, the model is 1 point below Polymarket.');   // 85% beside 86%
  assert.equal(at(0.77, 0.75, 0.77), 'Model and Polymarket agree on COLG: both 77%.');
  assert.equal(at(0.889, 0.95, 0.96), 'On COLG, the model is 7 points below Polymarket.');
  assert.equal(at(0.998, 0.99, null), 'On SIE, the model is 1 point below Polymarket.');    // pick has no sellers
  assert.equal(at(0.998, null, null), '');
  assert.equal(B.gapText(G(t), null), '');
});

test('skeleton has the asked number of placeholder cards and hides from screen readers', () => {
  const h = B.skeletonHTML(3);
  assert.equal((h.match(/gc-skel/g) || []).length, 3);
  assert.match(h, /aria-busy="true"/);
});
