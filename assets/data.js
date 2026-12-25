/* Data viewer (data.html): what the model was given for each team and game.
 *
 * THE DATA IS PRIVATE. It stays in the model's own repo and never goes in this
 * public one: "data" in sports.json names the repo, branch and folder, and
 * PredControls.readFile (controls/controls.js) reads it with the GitHub key
 * saved on this device under Model controls. This file never sees the key.
 *   index.json            model, training averages, days, teams
 *   games/YYYY-MM-DD.json games of one Eastern day
 *   training.json         every team as of the last retrain
 * They are written by each CBB run (deploy/make_data.py in cbb_predictor).
 * Text in them comes from ESPN and is always escaped. Nothing is written.
 *
 * Addresses: #cbb/games/2026-12-24/401920577, #cbb/teams/2550, #cbb/players,
 * #cbb/about. ?sample=1 shows made-up teams from data/sample/.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.PredData = api; api.start(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TZ = "America/New_York";
  var STALE_HOURS = 30;
  var PAGE = 50;   // team rows drawn at once: hundreds of pinned cells stall an iPhone

  // The 15 numbers per team, in the model's order (cbb_predictor features.py).
  var INPUTS = [
    {k: "ppg", name: "Points per game", short: "PPG", espn: "avgPoints"},
    {k: "fg_pct", name: "Field goal %", short: "FG%", unit: "%", espn: "fieldGoalPct"},
    {k: "3p_pct", name: "3-point %", short: "3P%", unit: "%", espn: "threePointFieldGoalPct"},
    {k: "ft_pct", name: "Free throw %", short: "FT%", unit: "%", espn: "freeThrowPct"},
    {k: "rpg", name: "Rebounds", short: "Reb", espn: "avgRebounds"},
    {k: "apg", name: "Assists", short: "Ast", espn: "avgAssists"},
    {k: "topg", name: "Turnovers", short: "TO", espn: "avgTurnovers"},
    {k: "spg", name: "Steals", short: "Stl", espn: "avgSteals"},
    {k: "bpg", name: "Blocks", short: "Blk", espn: "avgBlocks"},
    {k: "pace", name: "Pace", short: "Pace", calc: "Possessions per game, worked out as shots − offensive rebounds + turnovers + 0.475 × free throws attempted (ESPN sends no pace)."},
    {k: "opp_ppg", name: "Points allowed", short: "Opp", espn: "avgPointsAgainst"},
    {k: "win_pct", name: "Win rate", short: "Win", unit: "rate", calc: "Wins ÷ games, from ESPN's team record."},
    {k: "home_win_pct", name: "Win rate at home", short: "Home W", unit: "rate", calc: "Home wins ÷ home games. Neutral-site games count in neither home nor road."},
    {k: "away_win_pct", name: "Win rate on the road", short: "Road W", unit: "rate", calc: "Road wins ÷ road games."},
    {k: "games_played", name: "Games played", short: "GP", unit: "n", calc: "Wins + losses."}
  ];
  var N = INPUTS.length;

  var FLAG_TEXT = {
    missing: "Missing, used 0",
    no_games: "No games, used 50%",
    proxy: "Guessed from points",
    substitute: "Season total, not average"
  };

  // ── Pure helpers (tested in tests/data.test.cjs) ──────────────────────────

  function esc(x) {
    return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) {
      return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c];
    });
  }
  function fmt(i, v) {
    if (v == null || isNaN(v)) return "–";
    var u = INPUTS[i].unit;
    if (u === "%") return (+v).toFixed(1) + "%";
    if (u === "rate") return Math.round(v * 100) + "%";
    if (u === "n") return String(Math.round(v));
    return (+v).toFixed(1);
  }
  function pct(p) { return p == null ? "–" : (p * 100).toFixed(1) + "%"; }
  function record(raw) { return raw && raw.w != null && raw.l != null ? raw.w + "-" + raw.l : ""; }
  function clock(ts) {
    var d = new Date(ts);
    return isNaN(d) ? "" : d.toLocaleTimeString("en-US", {timeZone: TZ, hour: "numeric", minute: "2-digit"}) + " ET";
  }
  function stamp(ts) {
    var d = new Date(ts);
    return isNaN(d) ? "" : d.toLocaleDateString("en-US", {timeZone: TZ, month: "short", day: "numeric"}) + ", " + clock(ts);
  }
  // A plain date ("2026-12-24"), read as that calendar day everywhere.
  function dayName(d, long) {
    var t = new Date(String(d).slice(0, 10) + "T12:00:00Z");
    return isNaN(t) ? "" : t.toLocaleDateString("en-US", {timeZone: "UTC", weekday: long ? "long" : "short", month: long ? "long" : "short", day: "numeric"});
  }
  function flagCount(t) { return t && t.flags ? Object.keys(t.flags).length : 0; }
  function gameFlags(g) { return flagCount(g.home) + flagCount(g.away); }

  // An effect is the change in the HOME win chance. Say which team it helps.
  function effectText(e, g) {
    if (e == null) return "";
    var pts = Math.abs(e * 100).toFixed(1);
    if (pts === "0.0") return "no effect";
    return (e > 0 ? g.home.abbr : g.away.abbr) + " +" + pts;
  }
  function marginText(g) {
    if (g.spread == null || g.total == null) return "";
    var m = Math.abs(g.spread).toFixed(1);
    return " Projected margin: " + (m === "0.0" ? "even" : esc(g.spread > 0 ? g.home.abbr : g.away.abbr) + " by " + m) + ". Projected total: " + g.total.toFixed(1) + ".";
  }
  // The inputs that moved this game most, biggest first.
  function topInputs(g, n) {
    if (!g.effects) return [];
    return g.effects.map(function (e, i) {
      var side = i < N ? "home" : i < 2 * N ? "away" : null;
      return {i: i, side: side, key: i % N, effect: e};
    }).filter(function (x) { return Math.abs(x.effect) >= 0.0005; })
      .sort(function (a, b) { return Math.abs(b.effect) - Math.abs(a.effect); }).slice(0, n || 5);
  }

  function parseHash(h) {
    var p = String(h || "").replace(/^#/, "").split("/").map(function (x) {
      try { return decodeURIComponent(x); } catch (e) { return ""; }
    });
    var tab = ["games", "teams", "players", "about"].indexOf(p[1]) >= 0 ? p[1] : "games";
    var r = {sport: /^[a-z]{2,8}$/.test(p[0]) ? p[0] : "cbb", tab: tab};
    if (tab === "games") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(p[2])) r.day = p[2];
      if (r.day && p[3]) r.id = p[3];
    } else if (tab === "teams" && p[2]) r.id = p[2];
    return r;
  }

  // Last used in a prediction and as of the last retrain, one row per team.
  function mergeTeams(index, training) {
    var out = {};
    ((training && training.teams) || []).forEach(function (t) {
      out[t.id] = {id: t.id, name: t.name, abbr: t.abbr, train: t, now: t};
    });
    Object.keys(index.teams || {}).forEach(function (id) {
      var t = index.teams[id], o = out[id] || (out[id] = {id: id});
      o.name = t.name || o.name; o.abbr = t.abbr || o.abbr; o.used = t; o.now = t;
    });
    return Object.keys(out).map(function (id) { return out[id]; });
  }
  function matches(q, words) {
    q = String(q || "").trim().toLowerCase();
    return !q || words.some(function (w) { return String(w || "").toLowerCase().indexOf(q) >= 0; });
  }
  function sortTeams(rows, key, dir) {
    function val(r) {
      if (key === "name") return String(r.name || "").toLowerCase();
      if (key === "flags") return flagCount(r.now);
      var i = INPUTS.findIndex(function (x) { return x.k === key; });
      return r.now.values ? r.now.values[i] : -Infinity;
    }
    return rows.slice().sort(function (a, b) {
      var x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.name < b.name ? -1 : 1);
    });
  }

  // ── Views (return HTML) ───────────────────────────────────────────────────

  function link(parts) { return "#" + parts.map(encodeURIComponent).join("/"); }
  function flagBadge(n) { return n ? ' <span class="dv-flag">' + n + " filled in</span>" : ""; }

  function gamesHTML(sport, day, q) {
    var list = day.games.filter(function (g) { return matches(q, [g.home.name, g.away.name, g.home.abbr, g.away.abbr]); });
    if (!list.length) return '<p class="gc-empty">No games match.</p>';
    return '<div class="dv-card"><ul class="dv-list">' + list.map(function (g) {
      // The list matches the page; the game's own view explains the network's number.
      var hp = g.published_home_win_prob == null ? g.home_win_prob : g.published_home_win_prob, homePick = hp >= 0.5;
      var val = g.error || hp == null ? '<span class="dv-flag">No prediction</span>' :
        esc(homePick ? g.home.abbr : g.away.abbr) + " " + pct(homePick ? hp : 1 - hp) + "<small>model's pick</small>";
      return '<li><a class="dv-row" href="' + esc(link([sport, "games", day.date, g.id])) + '"><b>' + esc(g.away.name) +
        (g.neutral_site ? " vs. " : " at ") + esc(g.home.name) + '</b><span class="dv-sub">' + esc(clock(g.start_time)) +
        flagBadge(gameFlags(g)) + '</span><span class="dv-val">' + val + "</span></a></li>";
    }).join("") + "</ul></div>";
  }

  function inputCell(g, side, i) {
    var t = g[side], k = INPUTS[i].k, flag = t.flags && t.flags[k];
    var e = g.effects && g.effects[side === "home" ? i : N + i];
    return "<td>" + esc(fmt(i, t.values[i])) +
      (flag ? '<small class="dv-bad">' + esc(FLAG_TEXT[flag] || flag) + "</small>" : "") +
      (e == null ? "" : '<small class="dv-eff">' + esc(effectText(e, g)) + "</small>") + "</td>";
  }

  function gameHTML(sport, day, g) {
    var h = '<a class="dv-crumb" href="' + esc(link([sport, "games", day.date])) + '">‹ ' + esc(dayName(day.date)) + "</a>";
    h += '<h2 class="dv-h">' + esc(g.away.name) + (g.neutral_site ? " vs. " : " at ") + esc(g.home.name) + "</h2>";
    if (g.error) {
      return h + '<div class="dv-card dv-pad"><p><b>The model made no prediction for this game.</b></p><p class="dv-note">Reason recorded by the run: ' + esc(g.error) + "</p></div>";
    }
    h += '<div class="dv-card dv-pad"><dl class="dv-sum">' +
      "<div><dt>" + esc(g.away.name) + "</dt><dd>" + pct(1 - g.home_win_prob) + "</dd></div>" +
      "<div><dt>" + esc(g.home.name) + "</dt><dd>" + pct(g.home_win_prob) + "</dd></div></dl>" +
      (g.published_home_win_prob == null ? "" : '<p class="dv-note" style="margin-top:10px">These are the neural network\'s chances, which the numbers below explain. The page shows a different model\'s: ' +
        esc(g.away.abbr) + " " + pct(1 - g.published_home_win_prob) + ", " + esc(g.home.abbr) + " " + pct(g.published_home_win_prob) + ".</p>") +
      '<p class="dv-note" style="margin-top:10px">Predicted ' + esc(stamp(g.run_at)) + " for a " + esc(clock(g.start_time)) + " tip-off" +
      (g.neutral_site ? " at a neutral site" : "") + "." + marginText(g) +
      (g.started ? ' <span class="dv-warn">That run came after tip-off.</span>' : "") + "</p></div>";
    if (!g.home.values || !g.away.values) {
      return h + '<div class="dv-card dv-pad"><p>This run did not record the numbers behind the prediction.</p></div>';
    }
    var top = topInputs(g, 5);
    if (top.length) {
      h += '<h3 class="dv-h">What moved it most</h3><div class="dv-card dv-pad"><ol class="dv-top">' + top.map(function (x) {
        if (!x.side) return "<li>" + (g.neutral_site ? "Neutral site" : "Not a neutral site") + ": <b>" + esc(effectText(x.effect, g)) + "</b></li>";
        var t = g[x.side], flag = t.flags && t.flags[INPUTS[x.key].k];
        return "<li>" + esc(t.abbr) + " " + esc(INPUTS[x.key].name.charAt(0).toLowerCase() + INPUTS[x.key].name.slice(1)) + ", " + esc(fmt(x.key, t.values[x.key])) +
          (flag ? ' <span class="dv-flag">filled in</span>' : "") + ": <b>" + esc(effectText(x.effect, g)) + "</b></li>";
      }).join("") + '</ol><p class="dv-note" style="margin-top:10px">Points of win chance, compared with the same game where that one number is the training average. Numbers interact, so these don\'t add up to the prediction.</p></div>';
    }
    var m = (day.models || {})[g.model] || {};
    h += '<h3 class="dv-h">Every number the model got</h3><div class="dv-card"><table class="dv-in"><thead><tr><th scope="col">' +
      '<a href="' + esc(link([sport, "teams", g.away.id])) + '">' + esc(g.away.abbr) + '</a><small>' + esc(record(g.away.raw)) + '</small></th><th scope="col">Input<small>training average</small></th><th scope="col"><a href="' +
      esc(link([sport, "teams", g.home.id])) + '">' + esc(g.home.abbr) + "</a><small>" + esc(record(g.home.raw)) + "</small></th></tr></thead><tbody>";
    INPUTS.forEach(function (inp, i) {
      var avg = m.mean ? "<small>" + esc(fmt(i, m.mean[N + i])) + " · " + esc(fmt(i, m.mean[i])) + "</small>" : "";
      h += "<tr>" + inputCell(g, "away", i) + '<th scope="row">' + esc(inp.name) + avg + "</th>" + inputCell(g, "home", i) + "</tr>";
    });
    h += "</tbody></table></div>";
    h += '<p class="dv-note">The 31st input is the neutral-site flag: ' + (g.neutral_site ? "yes" : "no") +
      (g.effects ? " (" + esc(effectText(g.effects[2 * N], g)) + ")" : "") + ". The averages are for away teams, then home teams. Read from ESPN " +
      esc(stamp(g.away.fetched_at || g.run_at)) + ".</p>";
    return h;
  }

  var COLS = ["ppg", "opp_ppg", "win_pct", "fg_pct", "3p_pct", "ft_pct", "rpg", "apg", "topg", "spg", "bpg", "pace", "home_win_pct", "away_win_pct", "games_played"];
  function teamsTableHTML(sport, rows, st) {
    var list = sortTeams(rows.filter(function (r) { return matches(st.q, [r.name, r.abbr]); }), st.key, st.dir);
    if (!list.length) return '<p class="gc-empty">No teams match.</p>';
    function th(key, label, title) {
      var on = st.key === key;
      return '<th scope="col"' + (on ? ' aria-sort="' + (st.dir > 0 ? "ascending" : "descending") + '"' : "") + '><button type="button" data-sort="' + key + '" title="' + esc(title || label) + '">' +
        esc(label) + (on ? (st.dir > 0 ? " ↑" : " ↓") : "") + "</button></th>";
    }
    var h = '<div class="dv-card"><div class="dv-scroll" tabindex="0" role="region" aria-label="Team numbers, scrolls sideways"><table class="dv-t"><thead><tr>' + th("name", "Team");
    COLS.forEach(function (k) { var i = INPUTS.findIndex(function (x) { return x.k === k; }); h += th(k, INPUTS[i].short, INPUTS[i].name); });
    h += th("flags", "Filled in", "Numbers ESPN didn't send") + '<th scope="col"><button type="button" tabindex="-1" disabled>As of</button></th></tr></thead><tbody>';
    var max = st.max || PAGE;
    list.slice(0, max).forEach(function (r) {
      h += '<tr><th scope="row"><a href="' + esc(link([sport, "teams", r.id])) + '">' + esc(r.name) + "</a></th>";
      COLS.forEach(function (k) {
        var i = INPUTS.findIndex(function (x) { return x.k === k; });
        h += "<td" + (r.now.flags && r.now.flags[k] ? ' class="dv-bad"' : "") + ">" + esc(fmt(i, r.now.values[i])) + "</td>";
      });
      var n = flagCount(r.now);
      h += "<td" + (n ? ' class="dv-bad"' : "") + ">" + n + "</td><td>" + esc(stamp(r.now.fetched_at || r.now.run_at)) + "</td></tr>";
    });
    return h + "</tbody></table></div></div>" + (list.length > max ?
      '<p class="dv-more"><button class="btn" type="button" id="more">Show ' + Math.min(PAGE, list.length - max) + " more of " + (list.length - max) + "</button></p>" : "");
  }

  function teamHTML(sport, t, games) {
    var cols = [];
    if (t.used) cols.push({t: t.used, head: "Last prediction", when: stamp(t.used.fetched_at || t.used.run_at)});
    if (t.train) cols.push({t: t.train, head: "Last retrain", when: stamp(t.train.fetched_at)});
    var h = '<a class="dv-crumb" href="' + esc(link([sport, "teams"])) + '">‹ All teams</a><h2 class="dv-h">' + esc(t.name) +
      (record(t.now.raw) ? " · " + esc(record(t.now.raw)) : "") + "</h2>";
    h += '<div class="dv-card"><table class="dv-in dv-one"><thead><tr><th scope="col">Input</th>' + cols.map(function (c) {
      return '<th scope="col">' + c.head + "<small>" + esc(c.when) + "</small></th>";
    }).join("") + "</tr></thead><tbody>";
    INPUTS.forEach(function (inp, i) {
      h += '<tr><th scope="row">' + esc(inp.name) + "</th>" + cols.map(function (c) {
        var f = c.t.flags && c.t.flags[inp.k];
        return "<td>" + esc(fmt(i, c.t.values[i])) + (f ? '<small class="dv-bad">' + esc(FLAG_TEXT[f] || f) + "</small>" : "") + "</td>";
      }).join("") + "</tr>";
    });
    h += "</tbody></table></div>";
    var r = t.now.raw || {};
    if (r.fga != null && r.orb != null && r.tov != null && r.fta != null) {
      h += '<p class="dv-note">Pace: ' + r.fga.toFixed(1) + " shots − " + r.orb.toFixed(1) + " offensive rebounds + " + r.tov.toFixed(1) +
        " turnovers + 0.475 × " + r.fta.toFixed(1) + " free throws.</p>";
    }
    if (t.train) h += '<p class="dv-note">The model learned from ' + esc(t.train.games) + " of this team's games, using the Last retrain numbers for every one of them.</p>";
    if (games && games.length) h += '<h3 class="dv-h">This team\'s predictions</h3>' + games;
    return h;
  }

  function playersHTML() {
    return '<h2 class="dv-h">No player data in this model</h2><div class="dv-card dv-pad">' +
      "<p>The college basketball model uses team totals only. It doesn't read, store or learn from any player's numbers, so there are none to show here.</p>" +
      "<p>That means an injury or a missing starter changes nothing in a prediction until the team's season averages move.</p></div>";
  }

  function aboutHTML(index, training) {
    var m = index.model || {}, seasons = m.seasons || [];
    var h = '<h2 class="dv-h">The model</h2><div class="dv-card dv-pad"><p>A neural network trained ' + esc(dayName(m.trained_at)) + " on " +
      esc((m.n_train || 0).toLocaleString("en-US")) + " games" + (seasons.length ? " from " + esc(seasons[0]) + " to " + esc(seasons[seasons.length - 1]) : "") +
      ". It gets 31 numbers per game: 15 for each team and whether the site is neutral.</p>" +
      (m.final_val_acc ? "<p>It picked the winner in " + pct(m.final_val_acc) + " of " + esc((m.n_val || 0).toLocaleString("en-US")) + " games held out of training.</p>" : "") +
      '<p><b class="dv-warn">Read that score with care.</b> Training pairs every past game, even from earlier seasons, with each team\'s numbers from the day of the retrain. Those numbers already include results from after the game, so real accuracy is probably lower.</p></div>';
    if (training && training.teams) {
      var bad = training.teams.filter(function (t) { var f = t.flags || {}; return Object.keys(f).some(function (k) { return f[k] === "missing"; }); });
      var g = bad.reduce(function (s, t) { return s + (t.games || 0); }, 0);
      h += '<h2 class="dv-h">Gaps in training</h2><div class="dv-card dv-pad"><p>' + bad.length + " of " + training.teams.length +
        " teams were missing numbers at the last retrain, mostly schools outside Division I, whose records ESPN doesn't send. The model learned from " + g.toLocaleString("en-US") + " team-games with zeros in those spots.</p></div>";
    }
    h += '<h2 class="dv-h">When ESPN sends nothing</h2><div class="dv-card dv-pad"><p>The code fills the gap and the model can\'t tell. Those numbers are marked <span class="dv-flag">filled in</span> across this page.</p><ul class="dv-top">' +
      "<li>A missing stat becomes 0.</li><li>A win rate with no games yet becomes 50%.</li><li>Missing pace becomes points × 0.95.</li><li>A missing average can be replaced by a season total.</li></ul></div>";
    h += '<h2 class="dv-h">Where each number comes from</h2><div class="dv-card dv-pad"><dl class="dv-gl">' + INPUTS.map(function (x, i) {
      return "<dt>" + esc(x.name) + "</dt><dd>" + (x.calc ? esc(x.calc) : "ESPN's <code>" + esc(x.espn) + "</code>, season average.") +
        (m.mean ? " Training average " + esc(fmt(i, m.mean[i])) + " home, " + esc(fmt(i, m.mean[N + i])) + " away." : "") + "</dd>";
    }).join("") + "</dl></div>";
    return h;
  }

  function freshHTML(index, now) {
    if (!index) return "";
    var age = (now - new Date(index.generated_at)) / 36e5;
    return "Last prediction run " + esc(stamp(index.generated_at)) + "." +
      (age > STALE_HOURS ? ' <span class="dv-warn">That is more than a day old.</span>' : "");
  }

  // What to show when the private data can't be read.
  function lockedHTML(why, sport) {
    var controls = '<a class="btn" href="index.html?controls=1#' + esc(sport) + '">Open Model controls</a>';
    var t = {
      "no-key": ["This data is private", "It opens with the GitHub key saved on this device. Connect one under Model controls and tick Remember on this device.", controls],
      "bad-key": ["Your GitHub key stopped working", "It expired or was revoked. Connect a new one under Model controls.", controls],
      "no-access": ["Your GitHub key needs one more permission", "Model controls shows how to add it: Contents, set to Read-only.", controls],
      busy: ["GitHub is asking for a pause", "Too many requests for now. Try again in a few minutes.", ""]
    }[why] || ["The data didn't load", "Check the connection and try again.", ""];
    return '<section class="panel"><h2>' + t[0] + "</h2><p>" + t[1] + "</p>" + t[2] +
      (t[2] ? " " : "") + '<button class="btn" type="button" id="retry">Try again</button></section>';
  }

  // ── Page ──────────────────────────────────────────────────────────────────

  function start() {
    var $ = function (id) { return document.getElementById(id); };
    var main = $("main"), tabs = $("tabs"), fresh = $("fresh");
    var sample = /[?&]sample=/.test(location.search);
    var cache = {}, st = {q: "", key: "name", dir: 1}, gq = "", seq = 0, lastView = "";

    function json(url) {
      return fetch(url, {cache: "no-store"}).then(function (r) {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      });
    }
    function keep(key, make) {
      if (!cache[key]) {
        cache[key] = make();
        cache[key].catch(function () { delete cache[key]; });
      }
      return cache[key];
    }
    // path is <sport>/<file>. The sample is public; everything else is private.
    function get(path) {
      return keep(path, function () {
        if (sample) return json("data/sample/" + path);
        var cut = path.indexOf("/"), sport = path.slice(0, cut);
        return keep("sports.json", function () { return json("sports.json"); }).then(function (cfg) {
          var s = ((cfg && cfg.sports) || []).filter(function (x) { return x.id === sport; })[0];
          return s && s.data ? window.PredControls.readFile(s.data, path.slice(cut + 1)) : null;
        });
      });
    }
    function drawTabs(r) {
      tabs.innerHTML = [["games", "Games"], ["teams", "Teams"], ["players", "Players"], ["about", "About the model"]].map(function (t) {
        return '<a href="' + link([r.sport, t[0]]) + '"' + (t[0] === r.tab ? ' aria-current="page"' : "") + ">" + t[1] + "</a>";
      }).join("");
      $("back").href = "index.html#" + r.sport;
      $("title").textContent = r.sport.toUpperCase() + " model data";
      document.title = r.sport.toUpperCase() + " model data";
    }
    function dayPath(sport, d) { return sport + "/games/" + d + ".json"; }

    function route() {
      var r = parseHash(location.hash), me = ++seq;
      drawTabs(r);
      var view = [r.tab, r.id || ""].join("/");
      if (view !== lastView) window.scrollTo(0, 0);
      lastView = view;
      get(r.sport + "/index.json").then(function (index) {
        if (me !== seq) return;
        fresh.innerHTML = (sample ? '<span class="dv-warn">Made-up teams, to show the layout.</span> ' : "") + freshHTML(index, Date.now());
        if (!index) {
          main.innerHTML = '<section class="panel"><h2>No data yet</h2><p>The numbers behind each prediction appear here after the model\'s next run.</p></section>';
          return;
        }
        return show(r, index, function () { return me === seq; });
      }).catch(function (e) {
        if (me !== seq) return;
        fresh.textContent = "";
        main.innerHTML = lockedHTML(e && e.message, r.sport);
        $("retry").onclick = route;
      });
    }

    function show(r, index, live) {
      if (r.tab === "players") { main.innerHTML = playersHTML(); return; }
      var training = index.has_training ? get(r.sport + "/training.json") : Promise.resolve(null);
      if (r.tab === "about") return training.then(function (t) { if (live()) main.innerHTML = aboutHTML(index, t); });
      if (r.tab === "teams") return training.then(function (t) { if (live()) return showTeams(r, index, t, live); });
      return showGames(r, index, live);
    }

    function showGames(r, index, live) {
      var days = index.days || [];
      if (!days.length) { main.innerHTML = '<p class="gc-empty">No predicted games in the last ' + esc(index.keep_days || 30) + " days.</p>"; return; }
      var today = new Date().toLocaleDateString("en-CA", {timeZone: TZ});
      // Newest first in the file: open on today, else the next day with games, else the latest.
      var ahead = days.filter(function (d) { return d.date >= today; });
      var d = r.day || (ahead.length ? ahead[ahead.length - 1] : days[0]).date;
      return get(dayPath(r.sport, d)).then(function (day) {
        if (!live()) return;
        if (r.id) {
          var g = day && day.games.filter(function (x) { return x.id === r.id; })[0];
          main.innerHTML = g ? gameHTML(r.sport, day, g) : '<p class="gc-empty">That game isn\'t in the data any more.</p>';
          return;
        }
        main.innerHTML = '<div class="dv-bar"><select id="day" aria-label="Day">' + days.map(function (x) {
          return '<option value="' + esc(x.date) + '"' + (x.date === d ? " selected" : "") + ">" + esc(dayName(x.date)) + " (" + esc(x.games) + ")</option>";
        }).join("") + '</select><input id="q" type="search" placeholder="Find a team" aria-label="Find a team" autocomplete="off"></div><div id="list"></div>';
        $("q").value = gq;
        $("day").onchange = function () { location.hash = link([r.sport, "games", this.value]); };
        function draw() { $("list").innerHTML = day ? gamesHTML(r.sport, day, gq) : '<p class="gc-empty">No games saved for that day.</p>'; }
        $("q").oninput = function () { gq = this.value; draw(); };
        draw();
      });
    }

    function showTeams(r, index, training, live) {
      var rows = mergeTeams(index, training);
      if (r.id) {
        var t = rows.filter(function (x) { return x.id === r.id; })[0];
        if (!t) { main.innerHTML = '<p class="gc-empty">No numbers saved for that team.</p>'; return; }
        return Promise.all((index.days || []).map(function (d) { return get(dayPath(r.sport, d.date)); })).then(function (all) {
          if (!live()) return;
          var games = all.map(function (day) {
            if (!day) return "";
            var mine = day.games.filter(function (g) { return g.home.id === t.id || g.away.id === t.id; });
            return mine.length ? '<p class="dv-note">' + esc(dayName(day.date)) + "</p>" + gamesHTML(r.sport, {date: day.date, games: mine}, "") : "";
          }).join("");
          main.innerHTML = teamHTML(r.sport, t, games);
        });
      }
      main.innerHTML = '<div class="dv-bar"><input id="q" type="search" placeholder="Find a team" aria-label="Find a team" autocomplete="off"></div><p class="dv-note" id="count"></p><div id="list"></div>';
      $("q").value = st.q;
      $("count").textContent = rows.length + " teams" + (training ? "" : " with recent games. Every team appears after the next weekly retrain.") + (training ? ", newest numbers the model used." : "");
      function draw() {
        var box = $("list").querySelector(".dv-scroll"), x = box ? box.scrollLeft : 0;
        $("list").innerHTML = teamsTableHTML(r.sport, rows, st);
        box = $("list").querySelector(".dv-scroll");
        if (box) box.scrollLeft = x;
        if ($("more")) $("more").onclick = function () { st.max = (st.max || PAGE) + PAGE; draw(); };
        $("list").querySelectorAll("button[data-sort]").forEach(function (b) {
          b.onclick = function () {
            var k = b.dataset.sort;
            if (st.key === k) st.dir = -st.dir; else { st.key = k; st.dir = k === "name" ? 1 : -1; }
            st.max = PAGE;
            draw();
            var again = $("list").querySelector('button[data-sort="' + k + '"]');
            if (again) again.focus({preventScroll: true});
          };
        });
      }
      $("q").oninput = function () { st.q = this.value; st.max = PAGE; draw(); };
      draw();
    }

    window.addEventListener("hashchange", route);
    route();
  }

  return {start: start, INPUTS: INPUTS, fmt: fmt, effectText: effectText, topInputs: topInputs, parseHash: parseHash,
    mergeTeams: mergeTeams, sortTeams: sortTeams, gamesHTML: gamesHTML, gameHTML: gameHTML, teamHTML: teamHTML,
    teamsTableHTML: teamsTableHTML, playersHTML: playersHTML, aboutHTML: aboutHTML, freshHTML: freshHTML, dayName: dayName, lockedHTML: lockedHTML};
});
