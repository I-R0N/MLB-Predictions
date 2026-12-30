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

const I = (started, market, edge) => ({g: G('x'), started, market, edge});

test('summary counts games with a market and the edges among them', () => {
  const items = [I(false, true, true), I(false, true, false), I(false, false, false), I(true, true, false), I(true, false, false)];
  assert.equal(B.summaryText(items, 'ok'), '1 live game · 2 upcoming games with a market · 1 with a high edge');
  assert.equal(B.summaryText([I(false, true, false)], 'ok'), '1 upcoming game with a market · none with a high edge');
  assert.equal(B.summaryText([I(false, false, false)], 'ok'), '0 upcoming games with a market');
  assert.equal(B.summaryText(items, 'stale'), "1 live game · 2 upcoming games with a market · prices didn't refresh");
  assert.equal(B.summaryText(items, 'loading'), '3 upcoming games · loading prices…');
  assert.equal(B.summaryText(items, 'failed'), "3 upcoming games · prices didn't load, so every game is listed");
});

test('games left out are counted, and never before prices have loaded', () => {
  const items = [I(false, true), I(false, false), I(false, false), I(true, false), I(true, true)];
  assert.equal(B.leftOutText(items, 'ok'), '3 games left out with no Polymarket US market, 1 of them already started.');
  assert.equal(B.leftOutText(items, 'stale'), B.leftOutText(items, 'ok'));
  assert.equal(B.leftOutText([I(false, false), I(false, true)], 'ok'), '1 game left out with no Polymarket US market.');
  assert.equal(B.leftOutText([I(true, false)], 'ok'), '1 game left out with no Polymarket US market, already started.');
  assert.equal(B.leftOutText([I(false, true)], 'ok'), '');
  assert.equal(B.leftOutText(items, 'loading'), '');
  assert.equal(B.leftOutText(items, 'failed'), '');
});

test('an empty list says why, and only claims no markets once prices have loaded', () => {
  const one = [I(false, false)];
  assert.match(B.emptyText(one, 'ok', 'all'), /^No game has a Polymarket US market right now/);
  assert.equal(B.emptyText(one, 'loading', 'all'), '');
  assert.match(B.emptyText([], 'ok', 'all'), /^Every game in these picks is over/);
  assert.match(B.emptyText(one, 'loading', 'high'), /^Loading/);
  assert.match(B.emptyText(one, 'failed', 'high'), /didn't load/);
  assert.equal(B.emptyText(one, 'ok', 'high', 'both'), 'No game has an edge of 5 points or more right now.');
  assert.equal(B.emptyText(one, 'ok', 'low', 'lose'), 'No game has an edge of 1 to 4 points on the predicted loser right now.');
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
  assert.match(h, /Siena Saints<\/span><span class="gc-edge.*?<\/span><\/th><td class="gc-c-model">31%<\/td><td class="gc-c-pm">20%/);
  assert.match(h, /Colgate Raiders<\/span><\/th><td class="gc-c-model">69%<\/td><td class="gc-c-pm">82%/);
  assert.match(h, /The model rates SIE 11 points above Polymarket&#39;s price\./);
  assert.match(h, /aria-label="Bet \$2 on Siena Saints at Polymarket&#39;s price of 20 cents, pays \$10\.00\. Not available now"/);
  assert.match(B.closedHTML({g, r: dog, now: NOW}), /Sun, Dec 20 · 12:00 PM ET/);
  assert.match(h, /COLG −5\.6/);
  assert.match(h, /Proj SIE 71–76 COLG/);
  assert.match(h, /O\/U 146\.7/);
  assert.match(h, /gc-picked"[^]*?<span class="gc-tag">Model pick<[^]*?Colgate Raiders/);
});

const V = (g, bid, ask, x = {}) => Object.assign({g, r: row(g, bid, ask), amount: 2, liveBetting: true, hasKey: true, now: NOW}, x);

test('an edge is marked on the team the model rates 5+ points above its price', () => {
  const t = '2026-12-20T17:00Z', g = G(t);         // model: COLG 69%, SIE 31%
  const big = V(g, 0.80, 0.82);                    // SIE 20c: +11
  assert.equal(B.cardEdge(big, 'home'), null);
  assert.deepEqual([B.cardEdge(big, 'away').pts, B.cardEdge(big, 'away').big], [11, true]);
  assert.equal(B.bestCardEdge(big).side, 'away');
  const h = B.cardHTML(big);
  assert.match(h, /Siena Saints<\/span><span class="gc-edge gc-edge-big">[^]*?Edge \+11<\/span><\/th>/);
  assert.equal((h.match(/class="gc-edge/g) || []).length, 1);
  const small = V(g, 0.62, 0.64);                  // COLG 64c: +5, the smallest marked
  assert.deepEqual([B.bestCardEdge(small).side, B.bestCardEdge(small).pts, B.bestCardEdge(small).big], ['home', 5, false]);
  assert.match(B.cardHTML(small), /Colgate Raiders<\/span><span class="gc-edge">[^]*?Edge \+5</);
  assert.match(B.cardHTML(small), /The model rates COLG 5 points above/);
});

test('a gap under 5 points is not marked, and keeps the plain line', () => {
  const v = V(G('2026-12-20T17:00Z'), 0.63, 0.65);  // COLG +4, SIE -6
  assert.equal(B.bestCardEdge(v), null);
  assert.doesNotMatch(B.cardHTML(v), /gc-edge|gc-gap-edge/);
  assert.match(B.cardHTML(v), /On COLG, the model is 4 points above Polymarket\./);
});

test('no edge without a seller, on a side that cannot be bought, after tip-off, or on old prices', () => {
  const t = '2026-12-20T17:00Z', g = G(t);
  assert.equal(B.bestCardEdge(V(g, 0.40, null)), null);              // COLG has no seller, SIE costs 60c
  assert.equal(B.bestCardEdge(V(g, 0.40, 0.45)).pts, 24);
  const shut = V(g, 0.40, 0.45); shut.r.sides.home.q.tradable = false;
  assert.equal(B.bestCardEdge(shut), null);
  const live = V(G('2026-12-20T01:00Z'), 0.40, 0.45);
  assert.equal(B.bestCardEdge(live), null);
  assert.doesNotMatch(B.cardHTML(live), /gc-edge/);
  assert.equal(B.bestCardEdge(V(g, 0.40, 0.45, {failed: true})), null);
  assert.equal(B.bestCardEdge(V(g, 0.40, 0.45, {loading: true})), null);
  assert.equal(B.bestCardEdge({g, r: null, now: NOW}), null);
});

test('the marked points always equal the difference of the two shown numbers', () => {
  for (let p = 0.02; p < 0.99; p += 0.0137) for (let ask = 0.02; ask < 0.99; ask += 0.031) {
    const v = V(G('2026-12-20T17:00Z', 'home', p), Math.max(0.01, ask - 0.01), ask), e = B.cardEdge(v, 'home');
    const shown = Math.round(p * 100) - Math.round(ask * 100);
    assert.equal(e ? e.pts : null, shown >= 5 ? shown : null, p + ' vs ' + ask);
  }
});

test('the page keeps the past-games caution next to the edge legend', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '../bet/bet.js'), 'utf8');
  assert.match(src, /gc-key-edge[^]{0,300}didn\\'t beat the sportsbook line/);
  assert.doesNotMatch(src, /valueOnly|value pick/i);
});

test('card for a started game: Live, no gaps, a note about live prices', () => {
  const h = B.cardHTML({g: G('2026-12-20T01:00Z'), r: row(G('2026-12-20T01:00Z'), 0.98, 0.99), amount: 2, liveBetting: false, hasKey: false, now: NOW});
  assert.match(B.closedHTML({g: G('2026-12-20T01:00Z'), r: row(G('2026-12-20T01:00Z'), 0.98, 0.99), now: NOW}), /<span class="gc-live">Live<\/span>[^]*No saved edge/);
  assert.doesNotMatch(h, /gc-gap|points (above|below)|agree on/);
  assert.match(h, /Prices are live; the model/);
  assert.match(h, /<small>live price<\/small>/);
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

// Games in progress keep the card they had before tip-off.
const TIP = Date.parse('2026-12-20T01:00Z'), HOUR = 3600e3;
const ev = (x) => ({m: {event: x}});

test('a game is live from tip-off until Polymarket US says it ended', () => {
  const g = G('2026-12-20T01:00Z');
  assert.equal(B.gameState(g, ev({}), TIP - 1), 'upcoming');
  assert.equal(B.gameState(g, ev({}), TIP), 'live');
  assert.equal(B.gameState(g, ev({ended: false, live: true}), TIP + 3.5 * HOUR), 'live', 'overtime past the 3-hour mark stays');
  assert.equal(B.gameState(g, ev({ended: true}), TIP + 2 * HOUR), 'over');
  assert.equal(B.gameState(g, ev({eventState: {ended: true}}), TIP + 2 * HOUR), 'over');
  assert.equal(B.gameState(g, ev({closed: true}), TIP + 2 * HOUR), 'over');
  assert.equal(B.gameState(g, ev({}), TIP + 5 * HOUR), 'over', 'backstop for a market that never says');
});

test('without a market the clock decides, three hours after tip-off', () => {
  const g = G('2026-12-20T01:00Z');
  assert.equal(B.gameState(g, null, TIP + 2.9 * HOUR), 'live');
  assert.equal(B.gameState(g, null, TIP + 3 * HOUR), 'over');
  assert.equal(B.gameState(G(null), null, TIP), 'upcoming', 'no time listed');
});

test('prices are saved up to tip-off and never after', () => {
  const g = G('2026-12-20T01:00Z', 'home', 0.69, {id: '7'});
  const before = B.savePregame({}, [g], [row(g, 0.55, 0.60)], TIP - 60e3);
  assert.deepEqual(before['7'], {home: 0.60, away: 0.45, at: TIP - 60e3});
  const after = B.savePregame(before, [g], [row(g, 0.90, 0.95)], TIP + 60e3);
  assert.deepEqual(after['7'], before['7'], 'a live price never replaces it');
  assert.deepEqual(B.savePregame(before, [], [], TIP + 49 * HOUR), {}, 'old ones go');
  assert.equal(B.pregameOf(before, g, TIP - 1), null, 'nothing to restore before tip-off');
  assert.deepEqual(B.pregameOf(before, g, TIP), before['7']);
  assert.equal(B.pregameOf({}, g, TIP), null);
  assert.equal(B.pregameOf({7: {home: 0.6, away: 0.4, at: TIP + 1}}, g, TIP + 2), null, 'not from before the game');
});

test('a live card shows the price and edge from before tip-off, and bets at the live price', () => {
  const g = G('2026-12-20T01:00Z', 'home', 0.69, {id: '7'});
  const v = {g, r: row(g, 0.90, 0.95), pre: {home: 0.60, away: 0.45, at: TIP - 8 * 60e3}, amount: 2, liveBetting: true, hasKey: true, now: NOW};
  const h = B.cardHTML(v);
  assert.match(B.closedHTML(v), /<span class="gc-live">Live<\/span>[^]*COLG \+9<[^]*predicted winner/);
  assert.match(h, /<small>before tip<\/small>/);
  assert.match(h, /<td class="gc-c-model">69%<\/td><td class="gc-c-pm">60%<\/td>/);
  assert.match(h, /Edge \+9/);
  assert.match(h, /Before tip-off, the model rated COLG 9 points above Polymarket/);
  assert.match(h, /price at 7:52 PM ET/);
  assert.match(h, /<span class="gc-out-price">95¢<\/span>/, 'the button follows the live price');
  assert.doesNotMatch(h, /<span class="gc-out-price">60¢/);
  const small = B.cardHTML({...v, pre: {home: 0.66, away: 0.36, at: TIP - 1}});
  assert.match(small, /Before tip-off, on COLG, the model was 3 points above Polymarket\./);
  const same = B.cardHTML({...v, pre: {home: 0.69, away: 0.33, at: TIP - 1}});
  assert.match(same, /Before tip-off, the model and Polymarket agreed on COLG: both 69%\./);
  const down = B.cardHTML({...v, r: null, failed: true});
  assert.match(down, /<td class="gc-c-pm">60%<\/td>/, 'still there when live prices fail');
});
