const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const B = require('../bet/bet.js');

// Shapes follow gateway.polymarket.us/v2/leagues/cbb/events (Dec 2026).
const ucla = { id: 1910, name: 'UCLA', alias: 'Bruins', safeName: 'UCLA', abbreviation: 'ucla' };
const wash = { id: 1906, name: 'Washington', alias: 'Huskies', safeName: 'Washington', abbreviation: 'wash' };
const iowa = { id: 1, name: 'Iowa', alias: 'Hawkeyes' };
const iowaSt = { id: 2, name: 'Iowa State', alias: 'Cyclones' };
const wiu = { id: 3, name: 'Western Illinois', alias: 'Leathernecks' };
const market = (slug, longTeam, shortTeam, bid, ask) => ({
  slug, sportsMarketType: 'basketball_team_full_game_winner', orderPriceMinTickSize: 0.01, minimumTradeQty: 1,
  bestBidQuote: bid == null ? undefined : { value: String(bid), currency: 'USD' },
  bestAskQuote: ask == null ? undefined : { value: String(ask), currency: 'USD' },
  marketSides: [
    { long: true, teamId: longTeam.id, team: longTeam, tradable: true },
    { long: false, teamId: shortTeam.id, team: shortTeam, tradable: true },
  ],
});
const events = [
  { startTime: '2026-12-14T01:00:00Z', teams: [ucla, wash], markets: [market('aec-cbb-ucla-wash-2026-12-13', ucla, wash, 0.40, 0.42)] },
  { startTime: '2026-12-14T23:00:00Z', teams: [wiu, iowa], markets: [market('aec-cbb-wiu-iowa-2026-12-14', wiu, iowa, 0.15, 0.17)] },
];
const pick = (home, away, start, side = 'home', p = 0.6) => ({ start_time: start, home: { name: home, win_prob: p }, away: { name: away, win_prob: 1 - p }, pick: side, pick_prob: side === 'home' ? p : 1 - p });

test('matches ESPN display names to Polymarket US teams', () => {
  const m = B.matchPick(pick('Washington Huskies', 'UCLA Bruins', '2026-12-14T01:00Z'), events);
  assert.equal(m.market.slug, 'aec-cbb-ucla-wash-2026-12-13');
  assert.equal(m.home.id, 1906);
  assert.equal(m.away.id, 1910);
});

test('Iowa State does not match Iowa', () => {
  assert.equal(B.teamScore('Iowa State Cyclones', iowa), 0);
  assert.equal(B.teamScore('Iowa Hawkeyes', iowaSt), 0);
  assert.equal(B.teamScore('Iowa Hawkeyes', iowa), 2);
  assert.equal(B.matchPick(pick('Iowa State Cyclones', 'Western Illinois Leathernecks', '2026-12-14T23:00Z'), events), null);
});

// Real spellings from Dec 2026: ESPN "Florida State Seminoles" is "FSU" there.
const syr = { id: 20, name: 'Syracuse', alias: 'Orange', safeName: 'Syracuse' };
const fsu = { id: 21, name: 'FSU', alias: 'Seminoles', safeName: 'FSU' };
const fsuGame = { startTime: '2026-12-29T23:00:00Z', teams: [syr, fsu], markets: [market('aec-cbb-syra-flst-2026-12-29', syr, fsu, 0.47, 0.52)] };
const fsuPick = (start = '2026-12-29T23:00Z', home = 'Florida State Seminoles', away = 'Syracuse Orange') => pick(home, away, start);

test('a school spelled differently matches on the other team, its nickname and the tip-off, with the right sides', () => {
  const m = B.matchPick(fsuPick(), [...events, fsuGame]);
  assert.deepEqual([m.market.slug, m.home.id, m.away.id, m.by], ['aec-cbb-syra-flst-2026-12-29', 21, 20, 'one team, nickname and tip-off']);
  const r = B.priceRow(fsuPick(), m);
  assert.deepEqual([r.sides.home.q.cost, r.sides.home.q.intent], [0.53, 'ORDER_INTENT_BUY_SHORT']);
  assert.deepEqual([r.sides.away.q.cost, r.sides.away.q.intent], [0.52, 'ORDER_INTENT_BUY_LONG']);
  const swapped = B.matchPick(fsuPick(undefined, 'Syracuse Orange', 'Florida State Seminoles'), [fsuGame]);   // home and away the other way round
  assert.deepEqual([swapped.home.id, swapped.away.id], [20, 21]);
});

test('a spelling match that is in any doubt shows no market', () => {
  const none = (p, evs) => assert.equal(B.matchPick(p, evs), null);
  none(fsuPick('2026-12-30T00:01Z'), [fsuGame]);                                         // tip-off over an hour apart
  none(fsuPick(undefined, 'Florida State Gators'), [fsuGame]);                            // the opponent's nickname differs
  none(fsuPick(undefined, 'Florida State Seminoles', 'Syracuse State Orange'), [fsuGame]);   // neither school fits by its full name
  none(fsuPick(null), [fsuGame]);                                                        // no tip-off time
  none(fsuPick(), [fsuGame, { ...fsuGame, markets: [market('second', syr, fsu, 0.4, 0.5)] }]);   // two events qualify
  none(fsuPick(), [{ ...fsuGame, startTime: undefined, markets: fsuGame.markets.map((m) => ({ ...m })) }]);   // the event has no time
  none(fsuPick(), [{ ...fsuGame, teams: [syr, fsu, iowa] }]);                             // not a two-team event
  none(fsuPick(), [{ ...fsuGame, markets: [{ ...fsuGame.markets[0], sportsMarketType: 'spread' }] }]);   // not the game winner
  const noNick = { ...fsu, alias: undefined };
  none(fsuPick(), [{ ...fsuGame, teams: [syr, noNick], markets: [market('x', syr, noNick, 0.4, 0.5)] }]);
});

test('accents do not matter', () => {
  const sjsu = { id: 30, name: 'San Jose State', alias: 'Spartans' };
  assert.equal(B.teamScore('San José State Spartans', sjsu), 2);
});

test('a game two days away does not match; the closest start wins', () => {
  const later = { ...events[0], startTime: '2026-12-15T01:00:00Z', markets: [{ ...events[0].markets[0], slug: 'later' }] };
  assert.equal(B.matchPick(pick('Washington Huskies', 'UCLA Bruins', '2026-12-15T00:00Z'), [events[0], later]).market.slug, 'later');
});
test('a game far off does not match', () => {
  assert.equal(B.matchPick(pick('Washington Huskies', 'UCLA Bruins', '2026-12-16T01:00Z'), events), null);
});

test('buying the long team costs the ask; the short team costs 1 - bid, priced on the long side', () => {
  const m = events[1].markets[0];
  const longQ = B.sideQuote(m, wiu.id);
  assert.deepEqual([longQ.intent, longQ.cost, longQ.longPrice], ['ORDER_INTENT_BUY_LONG', 0.17, 0.17]);
  const shortQ = B.sideQuote(m, iowa.id);
  assert.deepEqual([shortQ.intent, shortQ.cost, shortQ.longPrice], ['ORDER_INTENT_BUY_SHORT', 0.85, 0.15]);
  const o = B.buildOrder(m, shortQ, 5);
  assert.deepEqual(o, { marketSlug: 'aec-cbb-wiu-iowa-2026-12-14', type: 'ORDER_TYPE_LIMIT', intent: 'ORDER_INTENT_BUY_SHORT',
    price: { value: '0.15', currency: 'USD' }, quantity: 5, tif: 'TIME_IN_FORCE_IMMEDIATE_OR_CANCEL',
    manualOrderIndicator: 'MANUAL_ORDER_INDICATOR_MANUAL' });
});

test('no price on a side means no bet', () => {
  const m = market('x', ucla, wash, null, 0.5);
  assert.equal(B.sideQuote(m, wash.id).cost, null);
});

test('bet size is whole contracts within the amount', () => {
  assert.deepEqual(B.sizeBet(10, 0.42, { minimumTradeQty: 1 }), { quantity: 23, maxCost: 9.66, payout: 23 });
  assert.equal(B.sizeBet(0.3, 0.42, { minimumTradeQty: 1 }), null);
  assert.equal(B.sizeBet(10, 1, {}), null);
});

test('signing key built from a Base64 seed verifies', async () => {
  const kp = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pk8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', kp.privateKey));
  const seed = pk8.slice(16);
  for (const secret of [B.b64encode(seed), B.b64encode(new Uint8Array([...seed, ...new Uint8Array(32)]))]) {
    const key = await webcrypto.subtle.importKey('pkcs8', B.pkcs8FromSecret(secret), { name: 'Ed25519' }, false, ['sign']);
    const msg = new TextEncoder().encode(B.signingMessage(1700000000000, 'post', '/v1/orders'));
    assert.equal(B.signingMessage(1, 'post', '/v1/orders'), '1POST/v1/orders');
    const sig = await webcrypto.subtle.sign({ name: 'Ed25519' }, key, msg);
    assert.ok(await webcrypto.subtle.verify({ name: 'Ed25519' }, kp.publicKey, sig, msg));
  }
  assert.throws(() => B.pkcs8FromSecret('abc'), /Secret Key/);
});

test('shared hosts never keep keys', () => {
  assert.ok(B.isSharedHost('raw.githack.com'));
  assert.ok(!B.isSharedHost('i-r0n.github.io'));
});

test('text from the API is escaped', () => assert.equal(B.esc('<b>"x"'), '&lt;b&gt;&quot;x&quot;'));

test("bet amounts: $2 default with $4, $8 quick picks", () => {
  assert.deepStrictEqual(B.amountChoices({}), [2, 4, 8]);
  assert.deepStrictEqual(B.amountChoices({bet_amount_usd: 2, bet_amount_options: [4, 8]}), [2, 4, 8]);
  assert.deepStrictEqual(B.amountChoices({bet_amount_usd: 4, bet_amount_options: [4, 8]}), [4, 8]);
  assert.deepStrictEqual(B.amountChoices({bet_amount_usd: 0, bet_amount_options: ["x", 10]}), [2, 10]);
});

test("remember on this device: only on the GitHub Pages address", () => {
  assert.equal(B.canRemember("i-r0n.github.io"), true);
  assert.equal(B.canRemember("I-R0N.github.io"), true);
  assert.equal(B.canRemember("raw.githack.com"), false);
  assert.equal(B.canRemember("someone-else.github.io"), false);
  assert.equal(B.canRemember("i-r0n.github.io.evil.example"), false);
  assert.equal(B.canRemember(""), false);
});

test("game card estimate: $2 at 58c buys 3 contracts, pays $3, profit $1.26", () => {
  const e = B.estimate(2, 0.58, {minimumTradeQty: 0.01});
  assert.deepStrictEqual(e, {amount: 2, quantity: 3, cost: 1.74, payout: 3, profit: 1.26});
  assert.equal(B.estimate(2, null, {}), null);
});

test("projected score from spread and total", () => {
  assert.deepStrictEqual(B.projScores({spread: 5.8, total: 147.2}), {home: 77, away: 71});
  assert.deepStrictEqual(B.projScores({spread: -3.7, total: 142.6}), {home: 69, away: 73});
  assert.equal(B.projScores({spread: null, total: 140}), null);
});

const G = {id: "1", start_time: "2030-01-01T01:00Z", neutral_site: true, pick: "home", pick_prob: 0.66, spread: 5.8, total: 147.2,
  home: {name: "Creighton Bluejays", abbr: "CREI", win_prob: 0.66}, away: {name: "Villanova Wildcats", abbr: "VILL", win_prob: 0.34}};

// Both sides of one market: CREI is the long side (ask 0.58), VILL the short side (bid 0.56 -> costs 0.44).
const crei = {id: 10, name: 'Creighton', alias: 'Bluejays'}, vill = {id: 11, name: 'Villanova', alias: 'Wildcats'};
const M = market('aec-cbb-vill-crei', crei, vill, 0.56, 0.58);
const both = () => B.priceRow(G, {market: M, home: crei, away: vill});

test("card shows both teams' prices, what $2 pays on each, and disabled Bets while betting is off", () => {
  const h = B.cardHTML({g: G, r: both(), amount: 2, liveBetting: false, hasKey: false, now: Date.parse("2029-12-31T00:00Z")});
  assert.match(h, /Villanova Wildcats/);
  assert.match(h, /66%/);
  assert.match(h, /data-side="away" disabled[^>]*><span class="gc-out-top"><span class="gc-out-team">VILL<\/span><span class="gc-out-price">44¢/);
  assert.match(h, /data-side="home" disabled[^>]*><span class="gc-out-top"><span class="gc-out-team">CREI<\/span><span class="gc-out-price">58¢/);
  assert.match(h, /\$2 pays <b>\$4\.00<\/b>[^]*\$2 pays <b>\$3\.00<\/b>/);   // VILL 4 x 44c, then CREI 3 x 58c
  assert.match(h, /VILL[^]*?gc-c-model">34%<\/td><td class="gc-c-pm">44%/);      // both sources on each row
  assert.match(h, /CREI[^]*?gc-c-model">66%<\/td><td class="gc-c-pm">58%/);
  assert.match(h, /<b>Betting is off\.<\/b>/);
  assert.match(B.closedHTML({g: G, r: both(), now: Date.parse("2029-12-31T00:00Z")}), /Neutral/);
});

test("card with betting on and a key has a live Bet button on each side", () => {
  const h = B.cardHTML({g: G, r: both(), amount: 2, liveBetting: true, hasKey: true, now: 0});
  assert.doesNotMatch(h, /gc-out[^"]*" data-side="(home|away)" disabled/);
  assert.equal((h.match(/class="gc-out gc-out-/g) || []).length, 2);
});

test("each side buys its own contract: long side at the ask, short side at 1 - bid", () => {
  const r = both();
  assert.deepEqual([r.sides.home.q.intent, r.sides.home.q.cost], ['ORDER_INTENT_BUY_LONG', 0.58]);
  assert.deepEqual([r.sides.away.q.intent, r.sides.away.q.cost, r.sides.away.q.longPrice], ['ORDER_INTENT_BUY_SHORT', 0.44, 0.56]);
  assert.equal(r, r.sides.home);   // the row itself is the model's pick
  const o = B.buildOrder(M, r.sides.away.q, 4);
  assert.deepEqual([o.intent, o.price.value, o.quantity], ['ORDER_INTENT_BUY_SHORT', '0.56', 4]);
});

test("card without a market says so and has no Bet button", () => {
  const h = B.cardHTML({g: G, r: null, amount: 2, liveBetting: true, hasKey: true, now: 0});
  assert.match(h, /No Polymarket US market for this game/);
  assert.doesNotMatch(h, /gc-out/);
});

test("card escapes team names", () => {
  const g = Object.assign({}, G, {away: {name: "<img src=x>", abbr: "X", win_prob: 0.3}});
  const h = B.cardHTML({g, r: null, amount: 2, now: 0});
  assert.doesNotMatch(h, /<img/);
});

test("with betting on but no key yet, both teams stay tappable so the tap can ask for the key", () => {
  const h = B.cardHTML({g: G, r: both(), amount: 2, liveBetting: true, hasKey: false, now: 0});
  assert.doesNotMatch(h, /gc-out[^"]*" data-side="(home|away)" disabled/);
  assert.match(h, /Tap a team to add your API key\./);
});

test("with no upcoming games the key bar still shows while betting is on", () => {
  const cbb = {id: "cbb", short: "CBB", polymarket_league: "cbb"};
  const off = B.noGamesBar({live_betting: false}, cbb, false);
  assert.equal(off.show, false);
  const noKey = B.noGamesBar({live_betting: true}, cbb, false);
  assert.equal(noKey.show, true);
  assert.match(noKey.text, /^No upcoming CBB games to bet on right now\. You can add your API key now in Model controls/);
  const withKey = B.noGamesBar({live_betting: true}, cbb, true);
  assert.match(withKey.text, /Your API key is saved/);
  assert.equal(B.noGamesBar({live_betting: true}, {id: "x"}, false).show, false, "no league, no bar");
});

test("the key lives in Model controls: add it once, then change or forget it there", () => {
  assert.equal(B.keyRow({live_betting: false}, false, false), null, "nothing while betting is off");
  const none = B.keyRow({live_betting: true}, false, false);
  assert.equal(none.main, "Add API key");
  assert.equal(none.forget, false);
  const saved = B.keyRow({live_betting: true}, true, true);
  assert.equal(saved.main, "Change key");
  assert.equal(saved.forget, true);
  assert.match(saved.line, /saved on this device/);
  assert.match(B.keyRow({live_betting: true}, true, false).line, /until this tab closes/);
});

test("the no-games line points to Model controls for the key", () => {
  const t = B.noGamesBar({live_betting: true}, {id: "cbb", short: "CBB", polymarket_league: "cbb"}, false).text;
  assert.match(t, /add your API key now in Model controls/);
});
