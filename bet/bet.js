/*
 * Polymarket US prices and tap-to-bet for the predictions page.
 *
 * What this does
 *   - Reads the model's picks for the open sport from picks/<sport>.json.
 *   - Reads public Polymarket US market data (no key needed) and shows the
 *     price of each pick beside the model's probability.
 *   - With betting turned on in sports.json AND API keys entered on this
 *     device, each pick gets a Bet button. A bet takes two taps: Bet opens a
 *     summary, Place bet sends one limit order. Nothing is ever sent without
 *     that second tap; there is no automatic or scheduled betting here.
 *
 * Keys
 *   - The Key ID and Secret are typed in on the device and kept in this
 *     page's memory only. They are never written to this repo, sent anywhere
 *     but api.polymarket.us, or saved unless "Remember on this device" is
 *     ticked. Remembering works only on the GitHub Pages address
 *     (REMEMBER_HOSTS), never on shared hosts such as raw.githack.com, where
 *     pages from every other GitHub repo share the same browser storage.
 *     A remembered key sits in that browser's local storage until Forget key.
 *   - Orders are signed in the browser with Ed25519 (Web Crypto), as the
 *     Polymarket US authentication docs describe: sign
 *     timestamp + METHOD + path with the secret's 32-byte seed.
 */
(function (root) {
  "use strict";

  var GATEWAY = "https://gateway.polymarket.us";
  var API = "https://api.polymarket.us";
  var SHARED_HOSTS = ["raw.githack.com", "rawcdn.githack.com", "raw.githubusercontent.com"];
  var STORE_KEY = "pmus-keys-v1";
  // Hosts where "Remember on this device" is offered: this site's own GitHub
  // Pages address. Only pages Ryan publishes there share its storage.
  var REMEMBER_HOSTS = ["i-r0n.github.io"];

  // ── Pure helpers (tested in tests/bet.test.cjs) ─────────────────────────

  function esc(x) {
    return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) {
      return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c];
    });
  }

  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/&/g, " and ").replace(/\bst\.?\b/g, "state")
      .replace(/[^a-z0-9]+/g, " ").trim();
  }

  function num(a) {
    if (a == null) return null;
    var v = typeof a === "object" ? a.value : a;
    var n = parseFloat(v);
    return isFinite(n) ? n : null;
  }

  // Names a Polymarket US team can go by: "UCLA Bruins", "UCLA", "Bruins".
  function teamNames(t) {
    if (!t) return [];
    var out = [];
    [t.name, t.safeName].forEach(function (n) {
      if (!n) return;
      if (t.alias) out.push(norm(n + " " + t.alias));
      out.push(norm(n));
    });
    return out.filter(Boolean);
  }

  // How well a model team name (ESPN display name, e.g. "UCLA Bruins")
  // fits a Polymarket US team: 2 = full name with nickname, 1 = school name
  // followed by a nickname, 0 = no fit.
  function teamScore(modelName, t) {
    var m = norm(modelName);
    if (!m || !t) return 0;
    var names = teamNames(t);
    if (t.alias && names[0] === m) return 2;
    for (var i = 0; i < names.length; i++) {
      if (m === names[i]) return 2;
    }
    var school = norm(t.name);
    if (school && m.indexOf(school + " ") === 0) {
      // "Iowa State Cyclones" must not match "Iowa": the rest has to be the
      // nickname when the nickname is known.
      var rest = m.slice(school.length + 1);
      if (!t.alias || norm(t.alias) === rest) return 1;
    }
    return 0;
  }

  function eventTeams(ev) {
    var byId = {};
    (ev.teams || []).forEach(function (t) { byId[t.id] = t; });
    (ev.markets || []).forEach(function (m) {
      (m.marketSides || []).forEach(function (s) {
        if (s.team && s.team.id != null) byId[s.team.id] = Object.assign({}, byId[s.team.id] || {}, s.team);
      });
    });
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }

  function eventStart(ev) {
    var t = ev.startTime || ev.startDate || (ev.markets && ev.markets[0] && ev.markets[0].gameStartTime);
    var d = t ? Date.parse(t) : NaN;
    return isFinite(d) ? d : null;
  }

  function isMoneyline(m) {
    var t = String(m.sportsMarketType || m.marketType || "").toLowerCase();
    return t.indexOf("moneyline") >= 0 || /full_game_winner|game_winner$/.test(t);
  }

  // Find the Polymarket US event and moneyline market for one pick.
  // Returns null unless both teams fit and the start times are within 36 h.
  // (Wide on purpose: in Dec 2026 the CBB report's game days ran a day
  // behind Polymarket US's. Two teams rarely meet twice in 36 hours, and
  // the closest start time wins.)
  function matchPick(pick, events) {
    var best = null;
    var start = pick.start_time ? Date.parse(pick.start_time) : NaN;
    (events || []).forEach(function (ev) {
      var es = eventStart(ev);
      var gap = isFinite(start) && es != null ? Math.abs(es - start) : 0;
      if (gap > 36 * 3600e3) return;
      var teams = eventTeams(ev);
      var home = null, away = null, hs = 0, as = 0;
      teams.forEach(function (t) {
        var h = teamScore(pick.home.name, t), a = teamScore(pick.away.name, t);
        if (h > hs) { hs = h; home = t; }
        if (a > as) { as = a; away = t; }
      });
      if (!home || !away || home.id === away.id) return;
      var market = (ev.markets || []).filter(function (m) {
        return isMoneyline(m) && (m.marketSides || []).some(function (s) { return s.teamId === home.id || (s.team && s.team.id === home.id); });
      })[0];
      if (!market) return;
      var score = hs + as;
      if (!best || score > best.score || (score === best.score && gap < best.gap))
        best = {event: ev, market: market, home: home, away: away, score: score, gap: gap};
    });
    return best;
  }

  // The order for buying the picked team, and what one contract costs.
  // Polymarket US quotes every market on its long side: buying the long team
  // costs the best ask; buying the short team costs 1 minus the best bid, and
  // its order price is still written as the long price (docs: "price.value
  // always represents the long side's price").
  function sideQuote(market, teamId, bbo) {
    var side = (market.marketSides || []).filter(function (s) {
      return s.teamId === teamId || (s.team && s.team.id === teamId);
    })[0];
    if (!side) return null;
    var bid = num(bbo ? bbo.bestBid : market.bestBidQuote);
    var ask = num(bbo ? bbo.bestAsk : market.bestAskQuote);
    if (side.long) {
      return {intent: "ORDER_INTENT_BUY_LONG", cost: ask, longPrice: ask, tradable: side.tradable !== false};
    }
    return {
      intent: "ORDER_INTENT_BUY_SHORT",
      cost: bid == null ? null : round(1 - bid, 4),
      longPrice: bid,
      tradable: side.tradable !== false
    };
  }

  function round(x, d) { var p = Math.pow(10, d); return Math.round(x * p) / p; }

  function tickDecimals(market) {
    var t = num(market.orderPriceMinTickSize) || 0.01;
    var s = String(t);
    return s.indexOf(".") < 0 ? 0 : s.split(".")[1].length;
  }

  // Amounts the bet sheet offers: the default first, then the quick picks.
  // sports.json: "bet_amount_usd" (default) and "bet_amount_options".
  function amountChoices(cfg) {
    cfg = cfg || {};
    var d = Number(cfg.bet_amount_usd);
    if (!(d > 0)) d = 2;
    var out = [d];
    (Array.isArray(cfg.bet_amount_options) ? cfg.bet_amount_options : [4, 8]).forEach(function (v) {
      v = Number(v);
      if (v > 0 && out.indexOf(v) < 0) out.push(v);
    });
    return out;
  }

  // Whole contracts that fit in the amount, and what they cost at most.
  function sizeBet(amountUsd, cost, market) {
    if (!(amountUsd > 0) || !(cost > 0) || cost >= 1) return null;
    var min = num(market && market.minimumTradeQty) || 1;
    var qty = Math.floor(amountUsd / cost + 1e-9);
    if (qty < min) return null;
    return {quantity: qty, maxCost: round(qty * cost, 2), payout: qty};
  }

  // What the default bet would cost and win at this price (whole contracts,
  // before any Polymarket US fees).
  function estimate(amountUsd, cost, market) {
    var s = sizeBet(amountUsd, cost, market);
    if (!s) return null;
    return {amount: amountUsd, quantity: s.quantity, cost: s.maxCost, payout: s.payout, profit: round(s.payout - s.maxCost, 2)};
  }

  // Projected score from the model's spread (home margin) and total.
  function projScores(g) {
    if (g.spread == null || g.total == null) return null;
    return {home: Math.round((g.total + g.spread) / 2), away: Math.round((g.total - g.spread) / 2)};
  }

  function fmtMoney(x) { return "$" + Number(x).toFixed(2); }
  function fmtAmt(v) { return "$" + (v % 1 ? Number(v).toFixed(2) : v); }
  function fmtCents(x) { return x == null ? "–" : Math.round(x * 100) + "¢"; }
  function fmtPct(x) { return x == null ? "–" : Math.round(x * 100) + "%"; }

  // One game card: the model's prediction, the Polymarket US price for the
  // picked side, the default bet's estimate and the Bet button, together.
  // v: {g, r (match or null), amount, liveBetting, hasKey, now, loading}
  function cardHTML(v) {
    var g = v.g, r = v.r, pickT = g[g.pick], other = g[g.pick === "home" ? "away" : "home"];
    var start = g.start_time ? Date.parse(g.start_time) : NaN;
    var live = isFinite(start) && start <= (v.now || Date.now());
    var when = isFinite(start) ? new Date(start).toLocaleString([], {weekday: "short", hour: "numeric", minute: "2-digit"}) : "";
    var ps = projScores(g);
    var hp = Math.round((g.home.win_prob || 0) * 100), ap = Math.round((g.away.win_prob || 0) * 100);
    var fav = g.spread == null ? "" : (g.spread >= 0 ? g.home : g.away);
    var h =
      '<div class="gc-top"><span class="gc-when">' + (live ? '<span class="gc-live">Started</span> ' : "") + esc(when) + '</span>' +
      (g.neutral_site ? '<span class="gc-badge">Neutral</span>' : "") + '</div>' +
      '<div class="gc-teams">' +
        '<div class="gc-team' + (g.pick === "away" ? " gc-picked" : "") + '"><span class="gc-name">' + esc(g.away.name) + '</span><span class="gc-prob">' + ap + '%</span></div>' +
        '<div class="gc-bar" aria-hidden="true"><span style="width:' + ap + '%"></span></div>' +
        '<div class="gc-team' + (g.pick === "home" ? " gc-picked" : "") + '"><span class="gc-name"><span class="gc-at">@</span> ' + esc(g.home.name) + '</span><span class="gc-prob">' + hp + '%</span></div>' +
      '</div>' +
      '<div class="gc-stats">' +
        (fav ? '<div><span>Spread</span><b>' + esc(fav.abbr || fav.name) + ' −' + Math.abs(g.spread).toFixed(1) + '</b></div>' : "") +
        (ps ? '<div><span>Proj. score</span><b>' + esc(g.away.abbr || "Away") + ' ' + ps.away + ' – ' + ps.home + ' ' + esc(g.home.abbr || "Home") + '</b></div>' : "") +
        (g.total != null ? '<div><span>Total</span><b>' + Number(g.total).toFixed(1) + '</b></div>' : "") +
      '</div>' +
      '<div class="gc-pm">';
    if (v.loading) return h + '<p class="gc-dim">Loading Polymarket US price…</p></div>';
    if (!r) return h + '<p class="gc-dim">No Polymarket US market for this game.</p></div>';
    var q = r.q, cost = q && q.cost, edge = cost == null ? null : g.pick_prob - cost;
    var est = cost == null ? null : estimate(v.amount, cost, r.m.market);
    h += '<div class="gc-pmrow"><span>Pick <b>' + esc(pickT.name) + '</b></span>' +
      '<span>Model <b>' + fmtPct(g.pick_prob) + '</b></span>' +
      '<span>Price <b>' + fmtCents(cost) + '</b></span>' +
      (edge == null ? "" : '<span>Edge <b class="' + (edge > 0 ? "gc-pos" : "gc-neg") + '">' + (edge > 0 ? "+" : edge < 0 ? "−" : "") + Math.abs(Math.round(edge * 100)) + ' pts</b></span>') +
      '</div>';
    if (!est) {
      h += '<p class="gc-dim">' + (cost == null ? "No one is selling " + esc(pickT.name) + " right now." : "The " + fmtAmt(v.amount) + " bet doesn't buy a whole contract at this price.") + '</p>';
    } else {
      h += '<p class="gc-est">' + fmtAmt(v.amount) + ' bet: ' + est.quantity + ' contracts for ' + fmtMoney(est.cost) +
        ', pays <b>' + fmtMoney(est.payout) + '</b> if ' + esc(pickT.name) + ' wins (<span class="gc-pos">+' + fmtMoney(est.profit) + '</span>). ' +
        'Pays nothing if ' + esc(other.name) + ' wins.</p>';
    }
    var can = v.liveBetting && v.hasKey && est && q.tradable;
    var why = !v.liveBetting ? "Betting is off" : !v.hasKey ? "Connect your API key to bet" : !q.tradable ? "Not open for trading" : !est ? "" : "";
    h += '<button type="button" class="gc-bet"' + (can ? "" : " disabled") + '>Bet ' + fmtAmt(v.amount) + (why ? ' <span class="gc-why">· ' + esc(why) + '</span>' : "") + '</button>';
    return h + '</div>';
  }

  function buildOrder(market, quote, quantity) {
    return {
      marketSlug: market.slug,
      type: "ORDER_TYPE_LIMIT",
      intent: quote.intent,
      price: {value: quote.longPrice.toFixed(tickDecimals(market)), currency: "USD"},
      quantity: quantity,
      // Fill now at this price or better, or not at all: no order is left
      // resting on the book after the tap.
      tif: "TIME_IN_FORCE_IMMEDIATE_OR_CANCEL",
      manualOrderIndicator: "MANUAL_ORDER_INDICATOR_MANUAL"
    };
  }

  // PKCS#8 wrapper for a 32-byte Ed25519 seed (RFC 8410).
  function pkcs8FromSecret(secretB64) {
    var raw = b64decode(String(secretB64 || "").trim());
    if (raw.length !== 32 && raw.length !== 64) throw new Error("The Secret Key doesn't look right. It should be the Base64 text shown once when you made the key.");
    var seed = raw.slice(0, 32);
    var head = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
    var out = new Uint8Array(48);
    out.set(head, 0); out.set(seed, 16);
    return out;
  }

  function b64decode(s) {
    var bin = typeof atob === "function" ? atob(s) : Buffer.from(s, "base64").toString("binary");
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  function b64encode(u8) {
    var s = "";
    for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return typeof btoa === "function" ? btoa(s) : Buffer.from(s, "binary").toString("base64");
  }

  function signingMessage(ts, method, path) { return String(ts) + method.toUpperCase() + path; }

  var api = {esc: esc, norm: norm, teamScore: teamScore, matchPick: matchPick, sideQuote: sideQuote,
    sizeBet: sizeBet, estimate: estimate, projScores: projScores, cardHTML: cardHTML, amountChoices: amountChoices, buildOrder: buildOrder, pkcs8FromSecret: pkcs8FromSecret, b64encode: b64encode,
    signingMessage: signingMessage, isSharedHost: function (h) { return SHARED_HOSTS.indexOf(h) >= 0; },
    canRemember: function (h) { return REMEMBER_HOSTS.indexOf(String(h || "").toLowerCase()) >= 0; }};
  root.PMUSBet = api;
  if (typeof module !== "undefined") module.exports = api;
  if (typeof document === "undefined") return;

  // ── Browser part ─────────────────────────────────────────────────────────

  var keys = null;          // {id, secret}, in memory (and local storage if remembered)
  var remembered = false;   // true when this browser has the key saved
  var cryptoKey = null;
  var config = {};          // from sports.json: live_betting, bet_amount_usd
  var panel, status;

  function loadKeys() {
    try {
      var s = localStorage.getItem(STORE_KEY);
      if (s && api.canRemember(location.hostname)) { keys = JSON.parse(s); remembered = true; }
      else if (s) localStorage.removeItem(STORE_KEY);
    } catch (e) { /* storage off */ }
  }

  async function signer() {
    if (cryptoKey) return cryptoKey;
    cryptoKey = await crypto.subtle.importKey("pkcs8", pkcs8FromSecret(keys.secret), {name: "Ed25519"}, false, ["sign"]);
    return cryptoKey;
  }

  async function authed(method, path, body, idem) {
    var ts = Date.now();
    var sig = new Uint8Array(await crypto.subtle.sign({name: "Ed25519"}, await signer(),
      new TextEncoder().encode(signingMessage(ts, method, path))));
    var h = {"X-PM-Access-Key": keys.id, "X-PM-Timestamp": String(ts), "X-PM-Signature": b64encode(sig)};
    if (body) h["Content-Type"] = "application/json";
    if (idem) h["Idempotency-Key"] = idem;
    return fetch(API + path, {method: method, headers: h, body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", referrerPolicy: "no-referrer"});
  }

  async function getJSON(url) {
    var r = await fetch(url, {cache: "no-store", referrerPolicy: "no-referrer"});
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  async function leagueEvents(league) {
    var all = [];
    for (var off = 0; off < 400; off += 100) {
      var d = await getJSON(GATEWAY + "/v2/leagues/" + encodeURIComponent(league) + "/events?limit=100&offset=" + off);
      var evs = d.events || [];
      all = all.concat(evs);
      if (evs.length < 100) break;
    }
    return all;
  }

  function cents(x) { return x == null ? "–" : Math.round(x * 100) + "¢"; }
  function pct(x) { return x == null ? "–" : Math.round(x * 100) + "%"; }
  function money(x) { return "$" + Number(x).toFixed(2); }

  function setStatus(t) { status.textContent = t || ""; }

  // ── Game cards ──────────────────────────────────────────────────────────
  // index.html hands over the page area; for a sport with a picks file the
  // cards replace that sport's report frame. Prices refresh every 30 s while
  // the page is open and visible.
  var REFRESH_MS = 30000;
  var view = null;   // {sport, el, games, rows, timer}

  function defaultAmount() { return amountChoices(config)[0]; }

  function paint(i) {
    var g = view.games[i], r = view.rows[i];
    var card = view.cards[i];
    card.innerHTML = cardHTML({g: g, r: r, amount: defaultAmount(), liveBetting: !!config.live_betting,
      hasKey: !!keys, now: Date.now(), loading: view.loading});
    var b = card.querySelector(".gc-bet");
    if (b && !b.disabled) b.addEventListener("click", function () { openConfirm(r, b); });
  }

  async function loadPrices() {
    if (!view) return;
    var v = view, events;
    try {
      events = await leagueEvents(v.sport.polymarket_league);
    } catch (e) {
      if (v !== view) return;
      v.loading = false;
      setStatus("Couldn't load Polymarket US prices (" + e.message + "). Predictions are below.");
      v.games.forEach(function (_, i) { paint(i); });
      return;
    }
    if (v !== view) return;
    v.loading = false;
    v.rows = v.games.map(function (g) {
      var m = matchPick(g, events);
      if (!m) return null;
      return {g: g, m: m, team: g[g.pick], q: sideQuote(m.market, (g.pick === "home" ? m.home : m.away).id)};
    });
    v.games.forEach(function (_, i) { paint(i); });
    var matched = v.rows.filter(Boolean).length;
    setStatus("Polymarket US prices for " + matched + " of " + v.games.length + " games, as of " +
      new Date().toLocaleTimeString([], {hour: "numeric", minute: "2-digit", second: "2-digit"}) +
      ". Winnings shown before fees. " +
      (config.live_betting ? (keys ? "Each bet takes two taps." : "Connect your API key to bet.") : "Betting is off."));
  }

  // Returns true when cards were drawn; false means "show the report instead".
  var seq = 0;
  async function renderCards(sport, el) {
    stopCards();
    var token = ++seq;
    if (!sport || !sport.polymarket_league) { bar.hidden = true; return false; }
    var picks;
    try { picks = await getJSON("picks/" + sport.id + ".json"); } catch (e) { bar.hidden = true; return false; }
    if (token !== seq) return true;   // another sport was opened meanwhile
    var games = (picks.games || []).filter(function (g) {
      return !g.start_time || Date.parse(g.start_time) > Date.now() - 3 * 3600e3;
    }).sort(function (a, b) { return Date.parse(a.start_time || 0) - Date.parse(b.start_time || 0); });
    if (!games.length) { bar.hidden = true; return false; }
    bar.hidden = false;
    var list = document.createElement("div");
    list.className = "gc-list";
    el.appendChild(list);
    view = {sport: sport, el: el, games: games, rows: games.map(function () { return null; }), cards: [], loading: true};
    games.forEach(function (g, i) {
      var c = document.createElement("article");
      c.className = "gc";
      list.appendChild(c);
      view.cards.push(c);
      paint(i);
    });
    var gen = picks.generated_at ? new Date(picks.generated_at) : null;
    var foot = document.createElement("p");
    foot.className = "gc-foot";
    foot.innerHTML = (gen ? "Model picks from " + esc(gen.toLocaleString([], {weekday: "short", hour: "numeric", minute: "2-digit"})) + ". " : "") +
      '<a href="' + esc(sport.page) + '" target="_blank" rel="noopener">Full ' + esc(sport.short || sport.name) + ' report</a>';
    el.appendChild(foot);
    setStatus("Loading Polymarket US prices…");
    loadPrices();
    view.timer = setInterval(function () { if (!document.hidden && !(sheet && sheet.open)) loadPrices(); }, REFRESH_MS);
    return true;
  }

  function stopCards() {
    if (view && view.timer) clearInterval(view.timer);
    view = null;
  }

  // ── Confirm sheet: the only place an order is sent ──────────────────────
  var sheet;
  function openConfirm(r, btn) {
    if (!config.live_betting || !keys) return;
    var choices = amountChoices(config), amount = choices[0];
    var chips = choices.map(function (v, i) {
      return '<button type="button" class="pm-chip' + (i === 0 ? ' pm-on' : '') + '" data-amt="' + esc(v) + '">$' + esc(v % 1 ? v.toFixed(2) : v) + '</button>';
    }).join(" ") + ' <button type="button" class="pm-chip" data-amt="custom">Custom</button>';
    sheet.innerHTML =
      '<form method="dialog" class="pm-sheet">' +
      '<h2>Bet on ' + esc(r.team.name) + ' to win?</h2>' +
      '<p>' + esc(r.g.away.name) + ' @ ' + esc(r.g.home.name) + '</p>' +
      '<div class="pm-chips" role="group" aria-label="Amount">' + chips + '</div>' +
      '<label>Amount (USD) <input name="amt" type="number" min="1" step="0.01" inputmode="decimal" value="' + esc(amount) + '"></label>' +
      '<p class="pm-sum"></p>' +
      '<p class="pm-dim">One limit order on Polymarket US that fills now at this price or better, or is cancelled. Nothing is sent until you press Place bet.</p>' +
      '<div class="pm-actions"><button value="cancel">Cancel</button> <button value="go" class="pm-go">Place bet</button></div>' +
      '<p class="pm-result" role="status"></p></form>';
    var form = sheet.querySelector("form"), sum = sheet.querySelector(".pm-sum"), go = sheet.querySelector(".pm-go"), out = sheet.querySelector(".pm-result");
    function refresh() {
      var s = sizeBet(Number(form.amt.value), r.q.cost, r.m.market);
      go.disabled = !s;
      sum.textContent = s ? s.quantity + " contracts at " + cents(r.q.cost) + " each: costs up to " + money(s.maxCost) +
        ", pays " + money(s.payout) + " if " + r.team.name + " wins." : "That amount buys less than one contract.";
      return s;
    }
    function pickChip(chip) {
      sheet.querySelectorAll(".pm-chip").forEach(function (c) { c.classList.toggle("pm-on", c === chip); });
    }
    sheet.querySelectorAll(".pm-chip").forEach(function (chip) {
      chip.addEventListener("click", function () {
        pickChip(chip);
        if (chip.dataset.amt === "custom") { form.amt.focus(); form.amt.select(); }
        else { form.amt.value = chip.dataset.amt; refresh(); }
      });
    });
    form.amt.addEventListener("input", function () {
      var match = null;
      sheet.querySelectorAll(".pm-chip").forEach(function (c) { if (Number(c.dataset.amt) === Number(form.amt.value)) match = c; });
      pickChip(match || sheet.querySelector('.pm-chip[data-amt="custom"]'));
      refresh();
    });
    refresh();
    go.addEventListener("click", async function (e) {
      e.preventDefault();
      var s = refresh();
      if (!s) return;
      go.disabled = true;
      out.textContent = "Checking the price…";
      try {
        // Re-read the price; stop if it moved against the summary shown.
        var bbo = (await getJSON(GATEWAY + "/v1/markets/" + encodeURIComponent(r.m.market.slug) + "/bbo")).marketData;
        var q = sideQuote(r.m.market, (r.g.pick === "home" ? r.m.home : r.m.away).id, bbo);
        if (!q || q.cost == null || q.cost > r.q.cost + 1e-9) {
          out.textContent = "The price moved to " + cents(q && q.cost) + ". Nothing was sent. Close this and tap Bet again to see the new price.";
          return;
        }
        out.textContent = "Sending…";
        var order = buildOrder(r.m.market, r.q, s.quantity);
        var idem = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
        var res = await authed("POST", "/v1/orders", order, idem);
        var body = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          out.textContent = "Polymarket US refused the order (" + res.status + "): " + (body.message || body.error || "no reason given") + ".";
          go.disabled = false;
          return;
        }
        btn.disabled = true; btn.textContent = "Sent";
        out.textContent = "Order sent (id " + (body.id || "?") + "). Check the Polymarket US app for whether it filled.";
      } catch (err) {
        // Never retry a POST automatically: a lost reply may still be an order.
        out.textContent = "Couldn't confirm the order (" + err.message + "). Check the Polymarket US app before trying again.";
      }
    });
    sheet.showModal();
  }

  // ── Key entry ───────────────────────────────────────────────────────────
  function forgetKey() {
    keys = null; cryptoKey = null; remembered = false;
    try { localStorage.removeItem(STORE_KEY); } catch (x) {}
    refreshAll();
  }

  function openKeys() {
    var canKeep = api.canRemember(location.hostname);
    sheet.innerHTML =
      '<form method="dialog" class="pm-sheet">' +
      '<h2>Polymarket US API key</h2>' +
      '<p class="pm-dim">Make a key at polymarket.us/developer. It stays on this device and goes only to api.polymarket.us.</p>' +
      '<label>Key ID <input name="id" autocomplete="off" spellcheck="false"></label>' +
      '<label>Secret Key <input name="secret" type="password" autocomplete="off" spellcheck="false"></label>' +
      '<label class="pm-check"><input name="keep" type="checkbox"' + (canKeep ? " checked" : " disabled") + '> Remember on this device</label>' +
      (canKeep ? '<p class="pm-dim">Saved in this browser only, until you tap Forget key. Any other page you publish at ' + esc(location.hostname) + ' could read it, so publish only your own pages there.</p>'
               : '<p class="pm-dim">Remembering works only at ' + esc(REMEMBER_HOSTS[0]) + '. Here the key lasts until you close this tab.</p>') +
      '<div class="pm-actions"><button value="cancel">Cancel</button> <button value="ok" class="pm-go">Use key</button>' +
      (keys ? ' <button value="forget">Forget key</button>' : "") + '</div><p class="pm-result" role="status"></p></form>';
    var form = sheet.querySelector("form");
    form.addEventListener("submit", async function (e) {
      var v = e.submitter && e.submitter.value;
      if (v === "forget") { forgetKey(); return; }
      if (v !== "ok") return;
      e.preventDefault();
      var out = form.querySelector(".pm-result");
      var k = {id: form.id.value.trim(), secret: form.secret.value.trim()};
      try { pkcs8FromSecret(k.secret); } catch (x) { out.textContent = x.message; return; }
      keys = k; cryptoKey = null;
      out.textContent = "Checking the key…";
      try {
        var r = await authed("GET", "/v1/orders/open");
        if (!r.ok) throw new Error("Polymarket US answered " + r.status);
        if (form.keep.checked && canKeep) { localStorage.setItem(STORE_KEY, JSON.stringify(keys)); remembered = true; }
        else { try { localStorage.removeItem(STORE_KEY); } catch (x) {} remembered = false; }
        sheet.close(); refreshAll();
      } catch (x) {
        keys = null; cryptoKey = null;
        out.textContent = "The key didn't work: " + x.message + ".";
      }
    });
    sheet.showModal();
  }

  async function probe() {
    var out = document.createElement("p");
    out.className = "pm-probe";
    panel.appendChild(out);
    var res = [];
    try { await getJSON(GATEWAY + "/v2/leagues"); res.push("market data: reachable"); }
    catch (e) { res.push("market data: blocked (" + e.message + ")"); }
    try {
      var r = await fetch(API + "/v1/orders/open", {headers: {"X-PM-Access-Key": "probe", "X-PM-Timestamp": String(Date.now()), "X-PM-Signature": "probe"}, cache: "no-store", referrerPolicy: "no-referrer"});
      res.push("order API: reachable from the browser (answered " + r.status + " to a request with no valid key)");
    } catch (e) { res.push("order API: blocked by the browser (" + e.message + ")"); }
    out.textContent = "Connection check: " + res.join("; ") + ".";
  }

  var bar;
  function refreshAll() {
    document.getElementById("pm-connect").textContent = keys ? (remembered ? "API key remembered" : "API key connected") : "Connect API key";
    // Forget key shows whenever a key is held, even with betting off.
    document.getElementById("pm-forget").hidden = !keys;
    if (view) view.games.forEach(function (_, i) { paint(i); });
  }

  root.PMUSBet.init = function (cfg, barEl) {
    config = cfg || {};
    bar = panel = barEl;
    bar.innerHTML =
      '<span class="pm-status" role="status"></span>' +
      '<span class="pm-btns"><button id="pm-reload" type="button">Refresh</button> <button id="pm-connect" type="button"></button> <button id="pm-forget" type="button" hidden>Forget key</button></span>' +
      '<dialog class="pm-dialog"></dialog>';
    status = bar.querySelector(".pm-status");
    sheet = bar.querySelector("dialog");
    loadKeys();
    document.getElementById("pm-connect").addEventListener("click", openKeys);
    document.getElementById("pm-forget").addEventListener("click", forgetKey);
    document.getElementById("pm-reload").addEventListener("click", function () { setStatus("Refreshing prices…"); loadPrices(); });
    if (!config.live_betting) document.getElementById("pm-connect").hidden = true;
    refreshAll();
    // index.html?pmprobe=1 checks, with no key, whether this browser may call
    // the order API from this page (a cross-origin check). Sends no order.
    if (/[?&]pmprobe=1/.test(location.search)) probe();
  };
  root.PMUSBet.renderCards = renderCards;
  root.PMUSBet.stop = stopCards;
})(typeof window === "undefined" ? globalThis : window);
