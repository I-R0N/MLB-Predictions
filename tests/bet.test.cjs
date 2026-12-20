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
