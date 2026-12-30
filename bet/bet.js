/*
 * Polymarket US prices and tap-to-bet for the predictions page.
 *
 * What this does
 *   - Reads the model's picks for the open sport from picks/<sport>.json.
 *   - Reads public Polymarket US market data (no key needed) and shows the
 *     price of each team beside the model's probability, highlighting a team
 *     the model rates well above its price. Games with no market are left out.
 *   - Keeps a game that has tipped off on the page, marked Live and first in
 *     the list, with its card from before tip-off, until the game ends.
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
  var SAME_TIP_MS = 3600e3;

  // ── Pure helpers (tested in tests/bet.test.cjs) ─────────────────────────

  function esc(x) {
    return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) {
      return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c];
    });
  }

  function norm(s) {
    return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()   // San José = San Jose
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

  function lastWord(s) { return norm(s).split(" ").pop(); }

  function marketFor(ev, team) {
    return (ev.markets || []).filter(function (m) {
      return isMoneyline(m) && (m.marketSides || []).some(function (s) { return s.teamId === team.id || (s.team && s.team.id === team.id); });
    })[0];
  }

  // For schools the two sites spell differently ("Florida State" / "FSU").
  // All of this has to hold, or the game shows no market: one team fits by its
  // full name and nickname, the other team's nickname fits, tip-off is within
  // an hour, and only one event qualifies. A team plays one game at a time, so
  // the first and third settle the game; the nickname confirms the opponent.
  function matchBySpelling(pick, events) {
    var start = pick.start_time ? Date.parse(pick.start_time) : NaN;
    if (!isFinite(start)) return null;
    var found = [];
    (events || []).forEach(function (ev) {
      var es = eventStart(ev), teams = eventTeams(ev);
      if (es == null || Math.abs(es - start) > SAME_TIP_MS || teams.length !== 2) return;
      [["home", "away"], ["away", "home"]].forEach(function (k) {
        [0, 1].forEach(function (i) {
          var known = teams[i], other = teams[1 - i], name = pick[k[1]].name;
          if (!known.alias || !other.alias || known.id === other.id) return;
          if (teamScore(pick[k[0]].name, known) !== 2 || lastWord(name) !== lastWord(other.alias)) return;
          var market = marketFor(ev, known);
          if (!market || marketFor(ev, other) !== market) return;
          var m = {event: ev, market: market, score: 3, gap: Math.abs(es - start), by: "one team, nickname and tip-off"};
          m[k[0]] = known; m[k[1]] = other;
          found.push(m);
        });
      });
    });
    return found.length === 1 ? found[0] : null;
  }

  // Find the Polymarket US event and moneyline market for one pick.
  // Returns null unless both teams fit and the start times are within 36 h,
  // or the stricter matchBySpelling finds exactly one event.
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
      var market = marketFor(ev, home);
      if (!market) return;
      var score = hs + as;
      if (!best || score > best.score || (score === best.score && gap < best.gap))
        best = {event: ev, market: market, home: home, away: away, score: score, gap: gap, by: "both teams"};
    });
    return best || matchBySpelling(pick, events);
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

  // ── Presentation helpers (tested in tests/cards.test.cjs) ───────────────
  // Everything on the page is shown in Eastern time, like the controls.
  var TZ = "America/New_York";

  function dayKey(ms) { return new Date(ms).toLocaleDateString("en-US", {timeZone: TZ}); }

  // "Today · 7:00 PM ET", "Tomorrow · 1:00 PM ET", "Tue · 8:30 PM ET".
  function whenET(iso, now) {
    var t = iso ? Date.parse(iso) : NaN;
    if (!isFinite(t)) return "";
    now = now == null ? Date.now() : now;
    var day = dayKey(t) === dayKey(now) ? "Today" : dayKey(t) === dayKey(now + 864e5) ? "Tomorrow" :
      dayKey(t) === dayKey(now - 864e5) ? "Yesterday" :
      new Date(t).toLocaleDateString("en-US", {timeZone: TZ, weekday: "short", month: "short", day: "numeric"});
    return day + " · " + new Date(t).toLocaleTimeString("en-US", {timeZone: TZ, hour: "numeric", minute: "2-digit"}) + " ET";
  }

  function hasStarted(g, now) {
    var t = g && g.start_time ? Date.parse(g.start_time) : NaN;
    return isFinite(t) && t <= (now == null ? Date.now() : now);
  }

  // Where a game stands: "upcoming", "live" or "over". r: its market, or null.
  // Polymarket US says when a game has ended, and stops listing it. Without a
  // market there is no such word, so the clock decides: NO_WORD_MS after
  // tip-off the game counts as over. LIVE_MAX_MS is a backstop for a market
  // that never reports the end (cbb_predictor's keep_started.py keeps a
  // started game in the picks file for the same time).
  var NO_WORD_MS = 3 * 3600e3, LIVE_MAX_MS = 5 * 3600e3;
  function gameState(g, r, now) {
    now = now == null ? Date.now() : now;
    if (!hasStarted(g, now)) return "upcoming";
    var ev = r && r.m ? r.m.event || {} : null, es = ev && ev.eventState || {};
    if (ev && (ev.ended === true || es.ended === true || ev.closed === true)) return "over";
    return now - Date.parse(g.start_time) < (ev ? LIVE_MAX_MS : NO_WORD_MS) ? "live" : "over";
  }

  // What each team cost the last time this device saw the game's price before
  // tip-off, so a live card can still show it. saved: {game id: {home, away,
  // at}}. Returns a new map with the upcoming games' prices added and entries
  // older than two days dropped.
  function savePregame(saved, games, rows, now) {
    var out = {};
    Object.keys(saved || {}).forEach(function (k) { if (saved[k] && now - saved[k].at < 48 * 3600e3) out[k] = saved[k]; });
    games.forEach(function (g, i) {
      var s = rows[i] && rows[i].sides;
      if (!g.id || !s || hasStarted(g, now)) return;
      var c = function (k) { return s[k] && s[k].q && s[k].q.tradable ? s[k].q.cost : null; };
      out[g.id] = {home: c("home"), away: c("away"), at: now};
    });
    return out;
  }

  // The saved prices for a game that has started, or null.
  function pregameOf(saved, g, now) {
    var p = saved && g.id ? saved[g.id] : null;
    if (!p || !hasStarted(g, now) || !(p.at < Date.parse(g.start_time)) || (p.home == null && p.away == null)) return null;
    return p;
  }

  // The same prices in the shape of a market row, for gapText.
  function pregameRow(g, p) {
    var side = function (k) { return {side: k, team: g[k], q: {cost: p[k]}}; };
    return {sides: {home: side("home"), away: side("away")}};
  }

  // Model chance minus the price of the picked side, in points (null = no price).
  function edgePts(g, r) {
    var cost = r && r.q ? r.q.cost : null;
    if (cost == null || g.pick_prob == null) return null;
    return Math.round((g.pick_prob - cost) * 100);
  }

  // One side of a game's market: the team, and what buying it costs.
  function sideRow(g, m, side) {
    return {g: g, m: m, side: side, team: g[side], q: sideQuote(m.market, (side === "home" ? m.home : m.away).id)};
  }

  // Both sides of a matched game. The row itself is the model's pick (as
  // before); row.sides holds each team, so either can be bet.
  function priceRow(g, m) {
    var other = g.pick === "home" ? "away" : "home";
    var r = sideRow(g, m, g.pick);
    r.sides = {};
    r.sides[g.pick] = r;
    r.sides[other] = sideRow(g, m, other);
    return r;
  }

  // Model chance for that team minus its price to buy, in points (null = no
  // price). Counted from the whole numbers on the card, so it always adds up.
  function sideEdge(rs) {
    var cost = whole(rs && rs.q ? rs.q.cost : null), p = whole(rs && rs.team ? rs.team.win_prob : null);
    return cost == null || p == null ? null : p - cost;
  }

  // The market edges a card highlights: the model's chance is at least
  // EDGE_MIN points above what Polymarket US charges for that team now.
  // Smaller gaps are noise and stay plain; from EDGE_BIG the mark is stronger.
  // It says how the two numbers differ, not that the bet wins: on past games
  // gaps of 5+ points didn't beat the sportsbook line (cbb_predictor,
  // evaluation/RESULTS.md), and the page says so beside the legend.
  var EDGE_MIN = 5, EDGE_BIG = 10;

  // The edge on one side of a card, or null. None without a seller or while
  // the prices shown aren't current. Once the game has started the live price
  // says nothing about the model's pre-game chance, so the only edge is the
  // one from before tip-off, if this device saved that price (v.pre).
  // v: as for cardHTML.
  function cardEdge(v, side) {
    if (hasStarted(v.g, v.now)) {
      var was = v.pre && v.pre[side] > 0 ? sideEdge({team: v.g[side], q: {cost: v.pre[side]}}) : null;
      return was != null && was >= EDGE_MIN ? {side: side, team: v.g[side], pts: was, big: was >= EDGE_BIG, pre: true} : null;
    }
    var rs = v.r && v.r.sides ? v.r.sides[side] : null;
    if (!rs || !rs.q || !rs.q.tradable || !(rs.q.cost > 0) || v.loading || v.failed) return null;
    var pts = sideEdge(rs);
    return pts != null && pts >= EDGE_MIN ? {side: side, team: v.g[side], pts: pts, big: pts >= EDGE_BIG} : null;
  }

  // The larger edge of a card's two sides, or null.
  function bestCardEdge(v) {
    return ["away", "home"].map(function (k) { return cardEdge(v, k); }).filter(Boolean)
      .sort(function (a, b) { return b.pts - a.pts; })[0] || null;
  }

  function fmtEdge(pts) {
    if (pts == null) return "–";
    return (pts > 0 ? "+" : pts < 0 ? "−" : "") + Math.abs(pts);
  }

  // The cards in order of start time. items: [{g}], returns a new array.
  function sortItems(items) {
    var t = function (x) { var v = Date.parse(x.g.start_time || ""); return isFinite(v) ? v : Infinity; };
    return items.slice().sort(function (a, b) { return t(a) - t(b); });
  }

  // The three lines about the list as a whole. items: [{started, market,
  // edge}], market = a Polymarket US market was found for the game, edge = the
  // card highlights one. state: "loading", "failed" (prices never loaded, so
  // every game is listed), "ok" (only games with a market are listed) or "stale"
  // (the same, but the last refresh failed, so no edges are marked).
  function plural(n, one) { return n + " " + one + (n === 1 ? "" : "s"); }

  function summaryText(items, state) {
    var up = items.filter(function (x) { return !x.started; });
    if (state === "loading") return plural(up.length, "upcoming game") + " · loading prices…";
    if (state === "failed") return plural(up.length, "upcoming game") + " · prices didn't load, so every game is listed";
    var m = up.filter(function (x) { return x.market; }), e = m.filter(function (x) { return x.edge; }).length;
    var on = items.filter(function (x) { return x.started && x.market; }).length;
    return (on ? plural(on, "live game") + " · " : "") + plural(m.length, "upcoming game") + " with a market" +
      (state === "stale" ? " · prices didn't refresh" : m.length ? " · " + (e || "none") + " with an edge" : "");
  }

  // How many games the list leaves out, so a missing one isn't a mystery.
  function leftOutText(items, state) {
    if (state !== "ok" && state !== "stale") return "";
    var out = items.filter(function (x) { return !x.market; }), on = out.filter(function (x) { return x.started; }).length;
    if (!out.length) return "";
    return plural(out.length, "game") + " left out with no Polymarket US market" +
      (on ? on === out.length ? ", already started" : ", " + on + " of them already started" : "") + ".";
  }

  // In place of the upcoming list when it has nothing to show.
  function emptyText(items, state) {
    var up = items.filter(function (x) { return !x.started; });
    if (!up.length) return "Every game in these picks has started. New picks come with the next model run.";
    if (state === "loading" || state === "failed" || up.some(function (x) { return x.market; })) return "";
    return "No upcoming game has a Polymarket US market right now. This list checks again every 30 seconds.";
  }

  // Picks older than this many hours get a warning.
  function staleHours(generatedAt, now) {
    var t = generatedAt ? Date.parse(generatedAt) : NaN;
    if (!isFinite(t)) return null;
    return ((now == null ? Date.now() : now) - t) / 3600e3;
  }

  // The two sources on a card. Each has its own name, mark (square, diamond)
  // and color everywhere on the page, so color is never the only difference.
  // The edge mark is a third: a green up arrow, always with the word or points.
  var MARK = {
    edge: '<span class="src-mark src-mark-edge" aria-hidden="true"></span>',
    model: '<span class="src-mark src-mark-model" aria-hidden="true"></span>',
    pm: '<span class="src-mark src-mark-pm" aria-hidden="true"></span>'
  };

  // Whole-number percent, as shown on the card (null = nothing to show).
  function whole(x) { return x == null || !isFinite(x) ? null : Math.round(x * 100); }

  // What the Polymarket column says for one team: its price to buy, written
  // as a percent, or why there is none. It only ever reads the market, never
  // the model's chance.
  function pmCell(rs) {
    var c = rs && rs.q ? rs.q.cost : null;
    return c == null ? '<span class="gc-none">No sellers</span>' : fmtPct(c);
  }

  // The model's chance and Polymarket's price side by side, one row a team.
  // The Model column only ever reads the picks file.
  function compareHTML(v) {
    var g = v.g, r = v.r, sides = r ? r.sides || {} : {}, live = hasStarted(g, v.now), pre = live ? v.pre : null;
    if (pre) { r = pregameRow(g, pre); sides = r.sides; }   // the card as it was before tip-off
    // One note across both rows when the whole column has no price.
    var note = pre ? "" : v.loading ? '<span class="gc-none">Loading…</span>' :
      r ? "" : '<span class="gc-none">' + (v.failed ? "Didn't load" : "No market") + '</span>';
    function row(side) {
      var t = g[side], picked = g.pick === side, rs = sides[side] || (r && picked ? r : null);
      var e = cardEdge(v, side);
      return '<tr class="gc-team' + (picked ? " gc-picked" : "") + '"><th scope="row">' +
        '<span class="gc-id"><span class="gc-abbr">' + esc(t.abbr || "") + '</span>' +
          (picked ? '<span class="gc-tag">Model pick</span>' : "") + '</span>' +
        '<span class="gc-name">' + (side === "home" ? '<span class="gc-at" aria-label="at">@ </span>' : "") + esc(t.name) + '</span>' +
        (e ? '<span class="gc-edge' + (e.big ? " gc-edge-big" : "") + '">' + MARK.edge + 'Edge ' + fmtEdge(e.pts) + '</span>' : "") + '</th>' +
        '<td class="gc-c-model">' + fmtPct(t.win_prob) + '</td>' +
        (note ? (side === "away" ? '<td class="gc-c-pm" rowspan="2">' + note + '</td>' : "") :
          '<td class="gc-c-pm">' + pmCell(rs) + '</td>') + '</tr>';
    }
    return '<table class="gc-two"><caption class="sr-only">Chance to win: the model and Polymarket US</caption><thead><tr>' +
      '<td></td>' +
      '<th scope="col" class="gc-c-model"><span class="gc-src">' + MARK.model + 'Model</span><small>win chance</small></th>' +
      '<th scope="col" class="gc-c-pm"><span class="gc-src">' + MARK.pm + 'Polymarket</span><small>' + (pre ? "before tip" : live ? "live price" : "price as %") + '</small></th>' +
      '</tr></thead><tbody>' + row("away") + row("home") + '</tbody></table>';
  }

  // A highlighted edge in words: which team, how much, and against what.
  function edgeText(e) {
    return (e.pre ? "Before tip-off, the model rated " : "The model rates ") + (e.team.abbr || e.team.name) + " " + e.pts + " points above Polymarket's price.";
  }

  // With no edge to highlight: how far apart the two shown numbers are, in
  // plain words, for the model's pick, or the other team when the pick has no
  // sellers. Counted from the whole numbers on the card so it always adds up.
  function gapText(g, r) {
    if (!r) return "";
    var other = g.pick === "home" ? "away" : "home", sides = r.sides || {};
    var rs = [sides[g.pick] || r, sides[other]].filter(function (x) { return x && x.q && x.q.cost != null; })[0];
    if (!rs) return "";
    var t = g[rs.side || g.pick], m = whole(t.win_prob), p = whole(rs.q.cost), name = t.abbr || t.name;
    if (m == null) return "";
    if (m === p) return "Model and Polymarket agree on " + name + ": both " + m + "%.";
    var d = Math.abs(m - p);
    return "On " + name + ", the model is " + d + " point" + (d === 1 ? "" : "s") + (m < p ? " below" : " above") + " Polymarket.";
  }

  // One Polymarket outcome button: team, price and what the default bet pays.
  // Nothing from the model goes in here.
  function outcomeHTML(v, rs) {
    var t = rs.team, cost = rs.q ? rs.q.cost : null;
    var est = cost == null ? null : estimate(v.amount, cost, rs.m.market);
    // With betting on, a tradable side stays tappable before a key is
    // connected: the tap opens key entry first (paint()).
    var can = v.liveBetting && est && rs.q.tradable;
    var pay = est ? fmtAmt(v.amount) + ' pays <b>' + fmtMoney(est.payout) + '</b>' :
      cost == null ? "No sellers" : fmtAmt(v.amount) + " buys less than 1";
    var label = "Bet " + fmtAmt(v.amount) + " on " + t.name +
      (cost == null ? ", no Polymarket price" : " at Polymarket's price of " + Math.round(cost * 100) + " cents") +
      (est ? ", pays " + fmtMoney(est.payout) : "") + (can ? "" : ". Not available now");
    return '<button type="button" class="gc-out gc-out-' + rs.side +
        '" data-side="' + rs.side + '"' + (can ? "" : " disabled") +
        ' aria-label="' + esc(label) + '">' +
      '<span class="gc-out-top"><span class="gc-out-team">' + esc(t.abbr || t.name) + '</span>' +
        '<span class="gc-out-price">' + fmtCents(cost) + '</span></span>' +
      '<span class="gc-out-pay">' + pay + '</span>' +
    '</button>';
  }

  // What on a live card is from before the game, and what isn't.
  function liveNote(g, pre) {
    if (!pre) return "Prices are live; the model's numbers are from before the game.";
    return "The table is the card from before tip-off, with Polymarket's price at " +
      new Date(pre.at).toLocaleTimeString("en-US", {timeZone: TZ, hour: "numeric", minute: "2-digit"}) + " ET. The buttons show the live price.";
  }

  // One game card: the model's chance beside Polymarket US's price for each
  // team, the edge if there is one (or how far apart they are), the model's
  // score forecast, and a Bet button for each side.
  // Once the game starts it's the same card, marked Live: the model's numbers
  // and, where this device saved it, the price from before tip-off. Only the
  // Bet buttons follow the live price.
  // v: {g, r (match or null), pre (pregameOf), amount, liveBetting, hasKey, now, loading, failed}
  function cardHTML(v) {
    var g = v.g, r = v.r;
    var live = hasStarted(g, v.now);
    var ps = projScores(g);
    var fav = g.spread == null ? null : (g.spread >= 0 ? g.home : g.away);
    // No gap to a live price: the model's chance is from before the game.
    var pre = live ? v.pre : null;
    var gap = pre ? gapText(g, pregameRow(g, pre)).replace(/^On /, "Before tip-off, on ").replace("the model is ", "the model was ").replace(/^Model and Polymarket agree/, "Before tip-off, the model and Polymarket agreed") :
      live || v.loading ? "" : gapText(g, r);
    var edge = bestCardEdge(v);
    var meta = [];
    if (fav) meta.push(esc(fav.abbr || fav.name) + " −" + Math.abs(g.spread).toFixed(1));
    if (ps) meta.push("Proj " + esc(g.away.abbr || "Away") + " " + ps.away + "–" + ps.home + " " + esc(g.home.abbr || "Home"));
    if (g.total != null) meta.push("O/U " + Number(g.total).toFixed(1));

    var h =
      '<header class="gc-head"><span class="gc-when">' + (live ? '<span class="gc-live">Live</span>' : "") +
        esc(whenET(g.start_time, v.now)) + '</span>' +
        (g.neutral_site ? '<span class="gc-badge">Neutral</span>' : "") +
      '</header>' +
      compareHTML(v) + (edge ? '<p class="gc-gap gc-gap-edge">' + esc(edgeText(edge)) + '</p>' : gap ? '<p class="gc-gap">' + esc(gap) + '</p>' : "") +
      (meta.length ? '<p class="gc-meta"><b>' + MARK.model + 'Model forecast</b> ' + meta.map(function (m) { return "<span>" + m + "</span>"; }).join('<span aria-hidden="true"> · </span>') + '</p>' : "") +
      '<div class="gc-pm">';
    if (v.loading) return h + '<div class="gc-outcomes" aria-hidden="true"><div class="sk sk-b"></div><div class="sk sk-b"></div></div><p class="gc-dim">Loading Polymarket US prices…</p></div>';
    if (!r) return h + '<p class="gc-dim gc-nomkt">' + (v.failed ? "Polymarket US prices didn't load, so there's nothing to compare or bet on yet." : "No Polymarket US market for this game, so there's no second number or bet.") + '</p></div>';

    var sides = r.sides || {};
    sides[g.pick] = sides[g.pick] || r;
    h += '<p class="gc-bet-h">' + MARK.pm + 'Bet at Polymarket\'s ' + (live ? "live " : "") + 'price</p>' +
      '<div class="gc-outcomes" role="group" aria-label="Bet on a team">' +
      ["away", "home"].map(function (k) {
        return sides[k] ? outcomeHTML(v, sides[k]) : '<span class="gc-out gc-out-none">No price</span>';
      }).join("") + '</div>';
    var why = !v.liveBetting ? "Betting is off." : !v.hasKey ? "Tap a team to add your API key." : "";
    h += '<p class="gc-fine">' + (live ? '<span class="gc-note">' + esc(liveNote(g, pre)) + '</span> ' : "") +
      (why ? '<b>' + why + '</b> ' : "") + 'Pays $1 a contract if that team wins, before fees.</p>';
    return h + '</div>';
  }

  // ---- Drop-downs under each card: the agent team's view and team stats ----
  // The picks file carries these when the daily run includes them (see the
  // "agents" and "stats" keys written by cbb_predictor's make_picks.py). They
  // don't change while the page is open, so they're drawn once per card.

  var ROLE_NAMES = {efficiency: "Efficiency analyst", form: "Form analyst",
    situational: "Situational analyst", skeptic: "Risk reviewer"};
  var ROLE_FOCUS = {efficiency: "Team strength and schedule", form: "Recent form against season level",
    situational: "Home court, rest and workload", skeptic: "Where the obvious read could be wrong"};

  function roleName(r) { return ROLE_NAMES[r] || String(r || "").replace(/^./, function (c) { return c.toUpperCase(); }); }

  // A home-win probability as the side it favours: {side, team, p}.
  function lean(g, hp) {
    if (hp == null || !isFinite(hp)) return null;
    var side = hp >= 0.5 ? "home" : "away";
    return {side: side, team: g[side], p: side === "home" ? hp : 1 - hp};
  }

  function leanText(g, hp) {
    var l = lean(g, hp);
    return l ? esc(l.team.abbr || l.team.name) + " " + fmtPct(l.p) : "–";
  }

  function confText(c) { return c ? esc(c) + " confidence" : ""; }

  function hasAgents(g) { return !!(g && g.agents && g.agents.home_prob != null); }

  function agentsHTML(g) {
    if (!hasAgents(g)) return "";
    var a = g.agents;
    var team = lean(g, a.home_prob);
    var model = lean(g, a.model_home_prob != null ? a.model_home_prob : g.home && g.home.win_prob);
    var split = team && model && team.side !== model.side;
    var relied = a.relied_on || [];
    var h = '<details class="gc-dd gc-dd-agents"><summary>' +
      '<span class="gc-dd-title">Agent team says</span>' +
      '<span class="gc-dd-peek">' + (split ? '<span class="gc-split">Disagrees with model</span>' : "") +
        leanText(g, a.home_prob) + '</span></summary><div class="gc-dd-body">';
    h += '<div class="gc-verdict"><p class="gc-dd-label">Lead analyst' +
      (a.confidence ? ' <span class="gc-conf">' + confText(a.confidence) + '</span>' : "") + '</p>' +
      (a.summary ? '<p class="gc-verdict-text">' + esc(a.summary) + '</p>' : "") + '</div>';
    var cmp = [["Agents", a.home_prob], ["Model", model ? (model.side === "home" ? model.p : 1 - model.p) : null]];
    if (a.rating_home_prob != null) cmp.push(["Rating", a.rating_home_prob]);
    if (a.blend_home_prob != null) cmp.push(["Blend", a.blend_home_prob]);
    h += '<dl class="gc-cmp">' + cmp.filter(function (c) { return c[1] != null; }).map(function (c) {
      return '<div><dt>' + c[0] + '</dt><dd>' + leanText(g, c[1]) + '</dd></div>';
    }).join("") + '</dl>';
    var notes = [];
    if (split) notes.push("The agents and the model favour different teams.");
    if (a.huddled) notes.push("The specialists disagreed at first, so they compared notes before the lead decided.");
    notes.push(a.applied ? "The Model column on this card blends the model with the agents." :
      "The Model column on this card is the model's alone; the agents' view is shown here for reference.");
    h += '<p class="gc-dd-note">' + notes.join(" ") + '</p>';
    (a.notes || []).forEach(function (n) {
      var used = relied.indexOf(n.role) >= 0;
      h += '<details class="gc-dd gc-dd-agent"><summary><span class="gc-dd-title">' + esc(roleName(n.role)) +
        (used ? ' <span class="gc-tag gc-tag-used">Lead relied on</span>' : "") + '</span>' +
        '<span class="gc-dd-peek">' + leanText(g, n.home_prob) + (n.confidence ? '<small> ' + esc(n.confidence) + '</small>' : "") +
        '</span></summary><div class="gc-dd-body">' +
        (ROLE_FOCUS[n.role] ? '<p class="gc-dd-label">' + ROLE_FOCUS[n.role] + '</p>' : "") +
        (n.evidence ? '<p>' + esc(n.evidence) + '</p>' : "") +
        (n.flag ? '<p class="gc-dd-flag"><b>Asked the team to check:</b> ' + esc(n.flag) + '</p>' : "") +
        (n.reply ? '<p class="gc-dd-flag"><b>After comparing notes:</b> ' + esc(n.reply) + '</p>' : "") +
        '</div></details>';
    });
    return h + '</div></details>';
  }

  // Label, key, which way is better (1 higher, -1 lower, 0 neither).
  var STAT_ROWS = [["Record", "record", 0], ["Home", "home_record", 0], ["Road", "road_record", 0],
    ["Points per game", "ppg", 1], ["Points allowed", "opp_ppg", -1], ["Field goal %", "fg_pct", 1],
    ["3-point %", "3p_pct", 1], ["Free throw %", "ft_pct", 1], ["Rebounds", "rpg", 1], ["Turnovers", "topg", -1]];

  function statText(k, v) {
    if (v == null || v === "") return "–";
    if (typeof v === "string") return esc(v);
    if (/_pct$/.test(k)) return (v <= 1 ? v * 100 : v).toFixed(1) + "%";
    return Number(v).toFixed(1);
  }

  function statsHTML(g) {
    var A = (g.away && g.away.stats) || {}, H = (g.home && g.home.stats) || {};
    var rows = STAT_ROWS.filter(function (r) { return A[r[1]] != null || H[r[1]] != null; });
    if (!rows.length) return "";
    var h = '<details class="gc-dd gc-dd-stats"><summary><span class="gc-dd-title">Team stats</span>' +
      '<span class="gc-dd-peek">' + esc(g.away.abbr || "Away") + ' ' + statText("record", A.record) +
      ' · ' + esc(g.home.abbr || "Home") + ' ' + statText("record", H.record) + '</span></summary>' +
      '<div class="gc-dd-body"><table class="gc-stats"><caption class="sr-only">Season stats</caption>' +
      '<thead><tr><th scope="col">' + esc(g.away.abbr || "Away") + '</th><th scope="col"><span class="sr-only">Stat</span></th>' +
      '<th scope="col">' + esc(g.home.abbr || "Home") + '</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var a = A[r[1]], b = H[r[1]], better = "";
      if (r[2] && typeof a === "number" && typeof b === "number" && a !== b) better = (a > b) === (r[2] > 0) ? "away" : "home";
      h += '<tr><td' + (better === "away" ? ' class="gc-better"' : "") + '>' + statText(r[1], a) + '</td>' +
        '<th scope="row">' + r[0] + '</th>' +
        '<td' + (better === "home" ? ' class="gc-better"' : "") + '>' + statText(r[1], b) + '</td></tr>';
    });
    return h + '</tbody></table><p class="gc-dd-note">Season to date, from ESPN. Highlighted is the better number.</p></div></details>';
  }

  function moreHTML(g) {
    var x = agentsHTML(g) + statsHTML(g);
    return x ? '<div class="gc-more">' + x + '</div>' : "";
  }

  // Preview only: made-up games with sample agent notes, so the drop-downs
  // can be seen before the agent team runs daily. Start times are moved to
  // the coming hours so the games show as upcoming.
  function sampleGames(picks, now) {
    return (picks.games || []).map(function (g, i) {
      var c = JSON.parse(JSON.stringify(g));
      c.start_time = new Date((now || Date.now()) + (i + 1) * 5400e3).toISOString();
      c.sample = true;
      return c;
    });
  }

  function skeletonHTML(n) {
    var one = '<article class="gc gc-skel" aria-hidden="true"><div class="sk sk-s"></div><div class="sk"></div><div class="sk"></div><div class="sk sk-s"></div><div class="sk sk-b"></div></article>';
    return '<div class="gc-list" aria-busy="true" aria-label="Loading games">' + new Array((n || 4) + 1).join(one) + '</div>';
  }

  // The Polymarket US bar when a sport has no upcoming games to show (no
  // picks file, or every game started): with betting on it still shows, so
  // the key can be connected or forgotten before games are listed.
  // Returns {show, text}.
  function noGamesBar(cfg, sport, hasKey) {
    if (!cfg || !cfg.live_betting || !sport || !sport.polymarket_league) return {show: false, text: ""};
    var name = sport.short || sport.name || "";
    return {show: true, text: "No upcoming " + (name ? name + " " : "") + "games to bet on right now. " +
      (hasKey ? "Your API key is saved, so Bet buttons appear when the next picks list games."
              : "You can add your API key now in Model controls.")};
  }

  // The Polymarket US key row inside Model controls. Returns null when
  // betting is off; otherwise the line to show and the buttons it offers.
  function keyRow(cfg, hasKey, remembered) {
    if (!cfg || !cfg.live_betting) return null;
    if (!hasKey) return {line: "No Polymarket US API key on this device. Add it once and it's remembered here.", main: "Add API key", forget: false};
    return {line: remembered ? "Polymarket US API key saved on this device." : "Polymarket US API key connected until this tab closes.",
      main: "Change key", forget: true};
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
    sizeBet: sizeBet, estimate: estimate, projScores: projScores, cardHTML: cardHTML, gapText: gapText, cardEdge: cardEdge, bestCardEdge: bestCardEdge, whenET: whenET, hasStarted: hasStarted, gameState: gameState, savePregame: savePregame, pregameOf: pregameOf,
    edgePts: edgePts, sideRow: sideRow, priceRow: priceRow, sideEdge: sideEdge, fmtEdge: fmtEdge, sortItems: sortItems, summaryText: summaryText, leftOutText: leftOutText, emptyText: emptyText, staleHours: staleHours,
    skeletonHTML: skeletonHTML, agentsHTML: agentsHTML, statsHTML: statsHTML, moreHTML: moreHTML, hasAgents: hasAgents, lean: lean, sampleGames: sampleGames, amountChoices: amountChoices, noGamesBar: noGamesBar, keyRow: keyRow, buildOrder: buildOrder, pkcs8FromSecret: pkcs8FromSecret, b64encode: b64encode,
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
  var panel, status, stamp;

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

  // Messages worth announcing (first load, errors, a tapped Refresh) go in
  // the live region; the 30-second refresh only changes the quiet time stamp.
  function setStatus(t) { status.textContent = t || ""; }
  function setStamp(t) { if (stamp) stamp.textContent = t || ""; }

  // ── Game cards ──────────────────────────────────────────────────────────
  // index.html hands over the page area; for a sport with a picks file the
  // cards replace that sport's report frame. Prices refresh every 30 s while
  // the page is open and visible.
  var REFRESH_MS = 30000;
  var SLOW_MS = 5000;   // how long placeholders wait for prices
  var STALE_HOURS = 18;
  var view = null;   // {sport, el, games, rows, cards, html, loading, timer, ...}

  function defaultAmount() { return amountChoices(config)[0]; }

  // Prices seen before tip-off, on this device only (savePregame).
  var PREGAME_KEY = "pm-pregame-v1", pregame = {};
  function loadPregame() {
    try { pregame = JSON.parse(localStorage.getItem(PREGAME_KEY)) || {}; } catch (e) { /* storage off: this visit only */ }
  }
  function keepPregame(v) {
    pregame = savePregame(pregame, v.games, v.rows, Date.now());
    try { localStorage.setItem(PREGAME_KEY, JSON.stringify(pregame)); } catch (e) { /* storage off or full */ }
  }

  // What card i is drawn from right now.
  function cardView(i) {
    return {g: view.games[i], r: view.rows[i], pre: pregameOf(pregame, view.games[i], Date.now()), amount: defaultAmount(), liveBetting: !!config.live_betting,
      hasKey: !!keys, now: Date.now(), loading: view.loading, failed: view.failed};
  }

  function paint(i) {
    var g = view.games[i], r = view.rows[i];
    var card = view.cards[i];
    var v = cardView(i), html = cardHTML(v), edge = bestCardEdge(v);
    // Repaint only what changed, so a refresh doesn't move focus or flicker.
    if (view.html[i] === html) return;
    view.html[i] = html;
    // The drop-downs live outside the part that repaints, so a price refresh
    // never closes one that's open.
    var main = card.querySelector(".gc-main");
    if (!main) {
      card.innerHTML = '<div class="gc-main"></div>' + moreHTML(g);
      main = card.querySelector(".gc-main");
    }
    main.innerHTML = html;
    card.classList.toggle("gc-has-edge", !!edge);
    card.classList.toggle("gc-has-edge-big", !!(edge && edge.big));
    card.setAttribute("aria-label", g.away.name + " at " + g.home.name);
    main.querySelectorAll(".gc-out[data-side]").forEach(function (b) {
      var rs = r && r.sides ? r.sides[b.dataset.side] : null;
      if (rs && !b.disabled) b.addEventListener("click", function () {
        if (keys) openConfirm(rs, b);
        else openKeys(function () { openConfirm(rs, b); });
      });
    });
  }

  function items() {
    var now = Date.now();
    return view.games.map(function (g, i) {
      var st = gameState(g, view.rows[i], now);
      return {g: g, i: i, started: st !== "upcoming", over: st === "over", market: !!view.rows[i] || !!g.sample, edge: !!bestCardEdge(cardView(i))};
    });
  }

  // Put each card in its section, by start time. Moving the same nodes keeps
  // their state. Once prices have loaded, a game with no market is left out;
  // until then nobody knows which those are, so placeholders stand in for the
  // first seconds, and every game is listed if prices are slow or fail.
  // A game that is over leaves the list and the counts.
  function layout() {
    var v = view, all = items();
    all.forEach(function (x) { if (x.over) v.cards[x.i].remove(); });
    all = all.filter(function (x) { return !x.over; });
    var state = v.loaded ? (v.failed ? "stale" : "ok") : v.loading ? "loading" : "failed";
    var wait = state === "loading" && !v.slow;
    var shown = sortItems(all.filter(function (x) { return !v.loaded || x.market; }));
    var up = shown.filter(function (x) { return !x.started; });
    var on = shown.filter(function (x) { return x.started; });
    all.forEach(function (x) { if (shown.indexOf(x) < 0) v.cards[x.i].remove(); });
    up.forEach(function (x) { v.upList.appendChild(v.cards[x.i]); });
    on.forEach(function (x) { v.liveList.appendChild(v.cards[x.i]); });
    v.skel.hidden = !wait;
    v.upList.hidden = wait;
    v.liveBox.hidden = wait || !on.length;
    v.liveCount.textContent = on.length;
    v.empty.textContent = emptyText(all, state);
    v.empty.hidden = wait || !v.empty.textContent;
    v.summary.textContent = summaryText(all, state);
    v.leftText.textContent = leftOutText(all, state);
    v.left.hidden = !v.leftText.textContent;
  }

  async function loadPrices(manual) {
    if (!view) return;
    var v = view, events;
    try {
      events = await leagueEvents(v.sport.polymarket_league);
    } catch (e) {
      if (v !== view) return;
      v.loading = false;
      v.failed = true;
      setStatus("Couldn't load Polymarket US prices (" + e.message + "). " + (v.loaded ? "The prices below are the last ones that loaded, with no edges marked" : "The model's picks are below") + "; prices try again in 30 seconds.");
      v.games.forEach(function (_, i) { paint(i); });
      layout();
      return;
    }
    if (v !== view) return;
    var first = v.loading || v.failed;   // also after a failure, to clear its message
    v.loading = false;
    v.failed = false;
    v.loaded = true;
    v.rows = v.games.map(function (g) {
      var m = matchPick(g, events);
      if (!m) return null;
      return priceRow(g, m);
    });
    keepPregame(v);
    v.games.forEach(function (_, i) { paint(i); });
    layout();
    var there = items().filter(function (x) { return !x.over; });
    var matched = there.filter(function (x) { return v.rows[x.i]; }).length;
    setStamp("Prices " + new Date().toLocaleTimeString("en-US", {timeZone: TZ, hour: "numeric", minute: "2-digit", second: "2-digit"}) + " ET");
    if (first || manual) {
      setStatus(matched + " of " + there.length + " games have a market · " +
        (config.live_betting ? (keys ? "each bet takes two taps" : "tap a team to add your API key") : "betting is off"));
    }
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // Returns true when cards were drawn; false means "show the report instead".
  var seq = 0;
  async function renderCards(sport, host) {
    stopCards();
    noGamesSport = null;
    var token = ++seq;
    if (!sport || !sport.polymarket_league) { bar.hidden = true; return false; }
    var skel = el("div", "gc-wrap");
    skel.innerHTML = skeletonHTML(4);
    host.appendChild(skel);
    var picks;
    var sample = sport.id === "cbb" && /(?:^|[?&])sample=agents(?:&|$)/.test(location.search);
    try { picks = await getJSON(sample ? "picks/sample/cbb-agents.json" : "picks/" + sport.id + ".json"); } catch (e) { skel.remove(); if (token === seq) showNoGames(sport); return false; }
    if (token !== seq) { skel.remove(); return true; }   // another sport was opened meanwhile
    if (sample) picks = {generated_at: new Date().toISOString(), games: sampleGames(picks)};
    var games = (picks.games || []).filter(function (g) {
      return !g.start_time || Date.parse(g.start_time) > Date.now() - LIVE_MAX_MS;
    }).sort(function (a, b) { return Date.parse(a.start_time || 0) - Date.parse(b.start_time || 0); });
    skel.remove();
    if (!games.length) { showNoGames(sport); return false; }
    bar.hidden = false;
    document.getElementById("pm-reload").hidden = false;

    var wrap = el("div", "gc-wrap");
    if (sample) {
      var note = el("p", "gc-stale gc-sample");
      note.setAttribute("role", "note");
      note.textContent = "Sample games with made-up teams and agent notes, to show how the drop-downs look. These are not real games.";
      wrap.appendChild(note);
    }
    var age = staleHours(picks.generated_at);
    if (age != null && age >= STALE_HOURS) {
      var stale = el("p", "gc-stale");
      stale.setAttribute("role", "note");
      stale.textContent = "These picks are from " + whenET(picks.generated_at) + ", " + Math.round(age) +
        " hours ago. Run predictions in Model controls for fresh ones.";
      wrap.appendChild(stale);
    }
    var tools = el("div", "gc-tools");
    var summary = el("p", "gc-summary");
    tools.appendChild(summary);
    var key = el("p", "gc-key");
    key.innerHTML = '<span class="gc-key-model">' + MARK.model + '<b>Model</b> your model\'s chance</span> ' +
      '<span class="gc-key-pm">' + MARK.pm + '<b>Polymarket</b> its price to buy now, 96¢ = 96%</span> ' +
      '<span class="gc-key-edge">' + MARK.edge + '<b>Edge</b> model at least ' + EDGE_MIN + ' points above the price</span>' +
      '<small>An edge isn\'t a forecast that the bet wins. On past games, gaps of 5 or more points didn\'t beat the sportsbook line.</small>';
    tools.appendChild(key);
    // Which games aren't listed, with the report that lists them all.
    var left = el("p", "gc-left"), leftText = el("span");
    left.appendChild(leftText);
    left.insertAdjacentHTML("beforeend", ' <a href="' + esc(sport.page) + '" target="_blank" rel="noopener">See every game in the full report ↗</a>');
    left.hidden = true;
    tools.appendChild(left);
    wrap.appendChild(tools);
    if (sport.id === "cbb" && !games.some(hasAgents)) {
      var off = el("p", "gc-dim gc-agents-off");
      off.textContent = "The agent team's view of each game will show under its card once the agents run with the daily predictions.";
      wrap.appendChild(off);
    }

    var wait = el("div");
    wait.innerHTML = skeletonHTML(4);
    wrap.appendChild(wait);
    // Games being played come first, open; the heading closes the list.
    var liveBox = el("details", "gc-started");
    liveBox.open = true;
    var liveSum = el("summary");
    var liveCount = el("span", "gc-count");
    liveSum.appendChild(document.createTextNode("Live now "));
    liveSum.appendChild(liveCount);
    liveSum.appendChild(el("span", "gc-dim", " · original cards, live prices to bet"));
    liveBox.appendChild(liveSum);
    var liveList = el("div", "gc-list");
    liveBox.appendChild(liveList);
    wrap.appendChild(liveBox);
    var upList = el("div", "gc-list");
    wrap.appendChild(upList);
    var empty = el("p", "gc-empty");
    empty.hidden = true;
    wrap.appendChild(empty);

    var foot = el("p", "gc-foot");
    foot.innerHTML = (picks.generated_at ? "Model picks from " + esc(whenET(picks.generated_at)) + " · " : "") +
      '<a href="' + esc(sport.page) + '" target="_blank" rel="noopener">Full ' + esc(sport.short || sport.name) + ' report ↗</a>' +
      '<br>Model and Polymarket are separate sources: neither number is worked out from the other. A Polymarket price is close to a chance but not the same thing, so the two teams can add to more than 100%. Estimates are before Polymarket US fees.';
    wrap.appendChild(foot);
    host.appendChild(wrap);

    view = {sport: sport, el: host, games: games, rows: games.map(function () { return null; }), cards: [], html: [],
      loading: true, loaded: false, slow: false, skel: wait, left: left, leftText: leftText,
      upList: upList, liveList: liveList, liveBox: liveBox, liveCount: liveCount, empty: empty, summary: summary};
    games.forEach(function (g, i) {
      var c = el("article", "gc");
      view.cards.push(c);
      paint(i);
    });
    layout();
    setStatus("Loading Polymarket US prices…");
    setStamp("");
    loadPrices();
    var mine = view;
    setTimeout(function () { mine.slow = true; if (mine === view && mine.loading) layout(); }, SLOW_MS);
    view.timer = setInterval(function () { if (!document.hidden && !(sheet && sheet.open)) loadPrices(); }, REFRESH_MS);
    return true;
  }

  // No cards to draw: keep the bar (key buttons and a short line) while
  // betting is on, so the key can be connected from the report view too.
  var noGamesSport = null;
  function showNoGames(sport) {
    noGamesSport = sport;
    var st = noGamesBar(config, sport, !!keys);
    bar.hidden = !st.show;
    // Refresh only reloads prices for listed games, so it has nothing to do here.
    document.getElementById("pm-reload").hidden = true;
    setStamp("");
    setStatus(st.text);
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
      '<p class="pm-dim">Polymarket price ' + cents(r.q.cost) + ' · model gives ' + esc(r.team.name) + ' ' + pct(r.team.win_prob) + '</p>' +
      '<div class="pm-chips" role="group" aria-label="Amount">' + chips + '</div>' +
      '<label>Amount (USD) <input name="amt" type="number" min="1" step="0.01" inputmode="decimal" value="' + esc(amount) + '"></label>' +
      '<p class="pm-sum"></p>' +
      '<p class="pm-dim">One limit order on Polymarket US that fills now at this price or better, or is cancelled. Nothing is sent until you press Place bet.</p>' +
      '<div class="pm-actions"><button value="cancel">Cancel</button> <button value="go" class="pm-go">Place bet</button></div>' +
      '<p class="pm-result" role="status"></p></form>';
    var form = sheet.querySelector("form"), sum = sheet.querySelector(".pm-sum"), go = sheet.querySelector(".pm-go"), out = sheet.querySelector(".pm-result");
    var stop = sheet.querySelector('button[value="cancel"]');
    // While an order is on its way the sheet can't be closed, so its answer
    // is always seen before another bet can be started.
    var busy = false;
    function setBusy(b) { busy = b; stop.disabled = b; }
    sheet.oncancel = function (ev) { if (busy) ev.preventDefault(); };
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
      if (!s || busy) return;
      go.disabled = true;
      setBusy(true);
      out.textContent = "Checking the price…";
      try {
        // Re-read the price; stop if it moved against the summary shown.
        var bbo = (await getJSON(GATEWAY + "/v1/markets/" + encodeURIComponent(r.m.market.slug) + "/bbo")).marketData;
        var side = r.side || r.g.pick;   // the team whose button was tapped
        var q = sideQuote(r.m.market, (side === "home" ? r.m.home : r.m.away).id, bbo);
        if (!q || q.cost == null || q.cost > r.q.cost + 1e-9) {
          out.textContent = "The price moved to " + cents(q && q.cost) + ". Nothing was sent. Close this and tap Bet again to see the new price.";
          setBusy(false);
          return;
        }
        out.textContent = "Sending…";
        var order = buildOrder(r.m.market, r.q, s.quantity);
        var idem = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
        var res = await authed("POST", "/v1/orders", order, idem);
        var body = await res.json().catch(function () { return {}; });
        if (!res.ok) {
          setBusy(false);
          if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 409) {
            // A clear refusal: no order was made, so trying again is safe.
            out.textContent = "Polymarket US refused the order (" + res.status + "): " + (body.message || body.error || "no reason given") + ". Nothing was bought.";
            go.disabled = false;
          } else {
            // A server error or timeout may still have made an order: no retry here.
            out.textContent = "Polymarket US answered " + res.status + ", so the order may or may not exist. Check the Polymarket US app before betting again.";
          }
          return;
        }
        setBusy(false);
        btn.disabled = true; btn.textContent = "Sent";
        out.textContent = "Order sent (id " + (body.id || "?") + "). Check the Polymarket US app for whether it filled.";
      } catch (err) {
        // Never retry a POST automatically: a lost reply may still be an order.
        setBusy(false);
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

  // then: what to open once the key works (the bet sheet for a tapped team).
  function openKeys(then) {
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
        if (typeof then === "function") then();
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

  // Key settings live in Model controls: added once, then out of the way.
  var keyBox = null;
  function keySection(panel, sport) {
    keyBox = null;
    if (!sport || !sport.polymarket_league || !config.live_betting) return;
    keyBox = document.createElement("div");
    keyBox.className = "ctl-pm";
    panel.appendChild(keyBox);
    paintKeyRow();
  }
  function paintKeyRow() {
    if (!keyBox || !keyBox.isConnected) return;
    var k = keyRow(config, !!keys, remembered);
    keyBox.innerHTML = "";
    if (!k) return;
    var line = document.createElement("span");
    line.className = "ctl-pm-line";
    line.textContent = k.line;
    var btns = document.createElement("span");
    btns.className = "ctl-pm-btns";
    var main = document.createElement("button");
    main.type = "button"; main.textContent = k.main;
    main.addEventListener("click", function () { openKeys(); });
    btns.appendChild(main);
    if (k.forget) {
      var f = document.createElement("button");
      f.type = "button"; f.textContent = "Forget key";
      f.addEventListener("click", forgetKey);
      btns.appendChild(f);
    }
    keyBox.appendChild(line);
    keyBox.appendChild(btns);
  }

  var bar;
  function refreshAll() {
    paintKeyRow();
    if (view) view.games.forEach(function (_, i) { paint(i); });
    else if (noGamesSport) showNoGames(noGamesSport);
  }

  root.PMUSBet.init = function (cfg, barEl) {
    config = cfg || {};
    bar = panel = barEl;
    bar.innerHTML =
      '<span class="pm-src"><span class="pm-logo" aria-hidden="true"></span>Polymarket US <span class="pm-stamp"></span></span>' +
      '<span class="pm-status" role="status" aria-live="polite"></span>' +
      '<span class="pm-btns"><button id="pm-reload" type="button" aria-label="Refresh prices">Refresh</button></span>';
    status = bar.querySelector(".pm-status");
    stamp = bar.querySelector(".pm-stamp");
    // The key and bet sheets sit outside the bar, so they open even while
    // the bar is hidden (no games listed, key opened from Model controls).
    sheet = document.createElement("dialog");
    sheet.className = "pm-dialog";
    document.body.appendChild(sheet);
    loadKeys();
    loadPregame();
    if (root.PredControls && root.PredControls.addSection) root.PredControls.addSection(keySection);
    document.getElementById("pm-reload").addEventListener("click", function () { setStatus("Refreshing prices…"); loadPrices(true); });
    refreshAll();
    // index.html?pmprobe=1 checks, with no key, whether this browser may call
    // the order API from this page (a cross-origin check). Sends no order.
    if (/[?&]pmprobe=1/.test(location.search)) probe();
  };
  root.PMUSBet.renderCards = renderCards;
  root.PMUSBet.stop = stopCards;
})(typeof window === "undefined" ? globalThis : window);
