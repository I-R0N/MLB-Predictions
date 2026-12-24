/* Controls panel for index.html: last report time, last run status and
 * buttons that start a sport's GitHub Actions workflows (for now, CBB in
 * I-R0N/cbb_predictor). Each sport's controls come from its "controls"
 * entry in sports.json; a sport without one, or one that is not active,
 * shows no buttons.
 *
 * Signing in to GitHub, two modes:
 *  - No token (default): the buttons open GitHub's own "Run workflow" page
 *    for that workflow in a new tab. Nothing secret lives on this page.
 *  - Token: the owner pastes a fine-grained GitHub token limited to the
 *    sport's repo with "Actions: read and write" and, for a sport whose model
 *    data stays in that private repo ("data" in sports.json), "Contents:
 *    read-only". The page then starts runs itself, shows their status and
 *    lets data.html read the data. The token is kept in this page's
 *    memory for the visit, or, only on its own origin (GitHub Pages, never
 *    raw.githack.com, which every GitHub repo shares), in this browser's
 *    localStorage if the owner ticks "Remember on this device". It is only
 *    ever sent to api.github.com.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PredControls = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var API = "https://api.github.com";
  var STORE_KEY = "predictions_gh_actions_token";
  var POLL_MS = 15000;
  var FIND_RUN_MS = 5000;

  // ── Pure helpers (tested in tests/controls.test.cjs) ──────────────────────

  // Only a page on its own origin may keep the token between visits.
  // raw.githack.com serves every GitHub repo from one origin, so any page
  // there could read what this one saves.
  function canRemember(hostname) {
    hostname = String(hostname || "").toLowerCase();
    return /\.github\.io$/.test(hostname) || hostname === "localhost" || hostname === "127.0.0.1";
  }

  function looksLikeToken(t) {
    return /^(github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})$/.test(String(t || "").trim());
  }

  function isFineGrained(t) {
    return /^github_pat_/.test(String(t || "").trim());
  }

  function workflowPage(repo, file) {
    return "https://github.com/" + repo + "/actions/workflows/" + encodeURIComponent(file);
  }

  function dispatchRequest(repo, file, ref, inputs) {
    return {
      url: API + "/repos/" + repo + "/actions/workflows/" + encodeURIComponent(file) + "/dispatches",
      body: JSON.stringify({ref: ref || "main", inputs: inputs || {}})
    };
  }

  var TZ = "America/New_York";
  function when(iso, now) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    now = now || new Date();
    var day = function (x) { return x.toLocaleDateString("en-US", {timeZone: TZ}); };
    var time = d.toLocaleTimeString("en-US", {timeZone: TZ, hour: "numeric", minute: "2-digit"});
    if (day(d) === day(now)) return time + " ET today";
    var y = new Date(now.getTime() - 864e5);
    if (day(d) === day(y)) return time + " ET yesterday";
    return d.toLocaleDateString("en-US", {timeZone: TZ, weekday: "short", month: "short", day: "numeric"}) + ", " + time + " ET";
  }

  // One line for a workflow run from the Actions API.
  function describeRun(run, runner) {
    if (!run) return {text: "No runs yet", tone: "dim"};
    var state, tone;
    if (run.status !== "completed") {
      state = run.status === "in_progress" ? "Running" : "Waiting to start";
      tone = "busy";
    } else {
      var c = run.conclusion;
      state = {success: "Finished", failure: "Failed", cancelled: "Cancelled",
               skipped: "Skipped", timed_out: "Timed out"}[c] || (c || "Done");
      tone = c === "success" ? "good" : (c === "cancelled" || c === "skipped") ? "dim" : "bad";
    }
    var how = {schedule: "scheduled", workflow_dispatch: "started by hand", push: "started by a change"}[run.event] || run.event;
    var where = runner ? (/mac/i.test(runner) ? " on the Mac" : " on GitHub") : "";
    return {text: state + ", " + how + where, tone: tone};
  }

  // ── Browser part ──────────────────────────────────────────────────────────

  var token = null;      // this visit only, in this closure (never on window)
  var cfgSport = null;   // the sport now shown
  var panel = null;
  var polls = [];

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === "class") e.className = attrs[k];
      else if (k in e && k !== "list") e[k] = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (text != null) e.textContent = text;
    return e;
  }

  function loadToken() {
    if (token) return token;
    try { token = localStorage.getItem(STORE_KEY) || null; } catch (e) { token = null; }
    return token;
  }

  function saveToken(t, remember) {
    token = t;
    try {
      if (remember && canRemember(location.hostname)) localStorage.setItem(STORE_KEY, t);
      else localStorage.removeItem(STORE_KEY);
    } catch (e) { /* storage blocked: memory only */ }
  }

  // data.html is its own page, so it only has a token that was remembered.
  function remembered() {
    try { return !!localStorage.getItem(STORE_KEY); } catch (e) { return false; }
  }

  function forgetToken() {
    token = null;
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  }

  function gh(path, opts) {
    opts = opts || {};
    var headers = {"Accept": opts.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"};
    if (opts.auth !== false && token) headers.Authorization = "Bearer " + token;
    if (opts.body) headers["Content-Type"] = "application/json";
    return fetch(path.indexOf("http") === 0 ? path : API + path,
                 {method: opts.method || "GET", headers: headers, body: opts.body, cache: "no-store"});
  }

  function contentsPath(repo, path, ref) {
    return "/repos/" + repo + "/contents/" + path.split("/").map(encodeURIComponent).join("/") +
      (ref ? "?ref=" + encodeURIComponent(ref) : "");
  }

  // One JSON file from a private repo, for data.html: {repo, ref, path} is the
  // sport's "data" in sports.json. Null when the file isn't there yet. Fails
  // with an Error whose message is no-key, bad-key, no-access or busy, or the
  // HTTP status. The token itself never leaves this file.
  function readFile(src, file) {
    loadToken();
    if (!token) return Promise.reject(new Error("no-key"));
    return gh(contentsPath(src.repo, src.path + "/" + file, src.ref), {raw: true}).then(function (r) {
      if (r.ok) return r.json();
      if (r.status === 401) { forgetToken(); throw new Error("bad-key"); }
      if (r.status === 429 || (r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0")) throw new Error("busy");
      if (r.status === 403) throw new Error("no-access");
      if (r.status !== 404) throw new Error("HTTP " + r.status);
      // GitHub also says 404 for a repo the token can't see, so ask for a file that is always there.
      return gh(contentsPath(src.repo, "README.md")).then(function (p) {
        if (p.ok) return null;
        throw new Error("no-access");
      });
    });
  }

  var TOKENS_PAGE = "https://github.com/settings/personal-access-tokens";

  // Model data line: whether this device can open data.html, and how to fix it.
  function dataRow(s) {
    var box = el("div", {class: "ctl-data"});
    var line = el("p", {class: "ctl-data-line"});
    box.appendChild(line);
    function say(text, href, label) {
      line.textContent = "";
      line.appendChild(document.createTextNode(text));
      if (href) line.appendChild(el("a", {href: href}, label));
    }
    if (!token) { say("Model data needs a GitHub key on this device. Add one with \u201crun from this page instead\u201d above."); return box; }
    if (!remembered()) { say("Model data needs a key that is remembered. Disconnect, then connect again with \u201cRemember on this device\u201d ticked."); return box; }
    function check() {
      Array.prototype.slice.call(box.children, 1).forEach(function (n) { n.remove(); });
      say("Checking access to the model data…");
      readFile(s.data, "index.json").then(function (d) {
        if (!d) return say("This key can read the model data. The first numbers arrive with the next prediction run.");
        say("This key can read the model data. ", "data.html#" + s.id, "Open it");
      }).catch(function (e) {
        if (e.message === "bad-key") return render("GitHub no longer accepts the saved key. Connect again.");
        if (e.message !== "no-access") say("Couldn't check the model data just now.");
        else {
          say("Your GitHub key needs one more permission to open the model data:");
          var ol = el("ol");
          var li = el("li", null, "Open ");
          li.appendChild(el("a", {href: TOKENS_PAGE, target: "_blank", rel: "noopener"}, "your GitHub tokens"));
          li.appendChild(document.createTextNode(", pick the one you use here and edit it."));
          ol.appendChild(li);
          ol.appendChild(el("li", null, "Under repository permissions, set Contents to Read-only. Leave Actions at Read and write."));
          ol.appendChild(el("li", null, "Save it on GitHub, then come back and check again."));
          box.appendChild(ol);
        }
        var b = el("button", {type: "button"}, "Check again");
        b.onclick = check;
        box.appendChild(b);
      });
    }
    check();
    return box;
  }

  function stopPolls() { polls.forEach(clearTimeout); polls = []; }

  // Public: no sign-in needed. When the sport's report last changed.
  function showLastReport(s, line) {
    var c = s.controls || {};
    var pageRepo = c.page_repo || "I-R0N/MLB-Predictions";
    gh("/repos/" + pageRepo + "/commits?path=" + encodeURIComponent(s.page) + "&per_page=1", {auth: false})
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (list) {
        var iso = list[0] && list[0].commit && list[0].commit.committer && list[0].commit.committer.date;
        line.textContent = iso ? "Report updated " + when(iso) : "No report published yet";
      })
      .catch(function () { line.textContent = ""; });
  }

  function lastRun(repo, file) {
    return gh("/repos/" + repo + "/actions/workflows/" + encodeURIComponent(file) + "/runs?per_page=1")
      .then(function (r) {
        if (r.status === 401) { forgetToken(); throw new Error("signed-out"); }
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (d) { return (d.workflow_runs || [])[0] || null; });
  }

  function runnerOf(repo, run) {
    if (!run) return Promise.resolve(null);
    return gh("/repos/" + repo + "/actions/runs/" + run.id + "/jobs?per_page=10")
      .then(function (r) { return r.ok ? r.json() : {jobs: []}; })
      .then(function (d) {
        var j = (d.jobs || []).filter(function (x) { return x.name !== "pick-runner / pick runner" && x.runner_name; })[0];
        return j ? j.runner_name : null;
      })
      .catch(function () { return null; });
  }

  function paintRun(row, repo, run) {
    var status = row.querySelector(".ctl-run-status");
    runnerOf(repo, run).then(function (runner) {
      var d = describeRun(run, runner);
      status.className = "ctl-run-status " + d.tone;
      status.innerHTML = "";
      status.appendChild(document.createTextNode(d.text + (run ? ", " + when(run.run_started_at || run.created_at) : "")));
      if (run) {
        status.appendChild(document.createTextNode(" · "));
        status.appendChild(el("a", {href: run.html_url, target: "_blank", rel: "noopener"}, "details"));
      }
    });
  }

  function watch(row, repo, file, sinceMs) {
    // Find the run this button started, then follow it until it ends.
    var tries = 0;
    var tick = function () {
      lastRun(repo, file).then(function (run) {
        var fresh = run && new Date(run.created_at).getTime() >= sinceMs - 60000;
        if (fresh) paintRun(row, repo, run);
        var done = fresh && run.status === "completed";
        if (done) { row.querySelector("button").disabled = false; return; }
        tries++;
        if (!fresh && tries > 24) {   // ~2 minutes with no sign of it
          row.querySelector(".ctl-run-status").textContent = "GitHub accepted the start, but the run hasn't appeared yet. Check details on GitHub.";
          row.querySelector("button").disabled = false;
          return;
        }
        polls.push(setTimeout(tick, fresh ? POLL_MS : FIND_RUN_MS));
      }).catch(function () { row.querySelector("button").disabled = false; });
    };
    tick();
  }

  function start(row, repo, w) {
    if (w.confirm && !window.confirm(w.confirm)) return;
    var btn = row.querySelector("button");
    var status = row.querySelector(".ctl-run-status");
    btn.disabled = true;
    status.className = "ctl-run-status busy";
    status.textContent = "Asking GitHub to start it…";
    var req = dispatchRequest(repo, w.file, w.ref, w.inputs);
    var since = Date.now();
    gh(req.url, {method: "POST", body: req.body}).then(function (r) {
      if (r.status === 204 || r.status === 200) {
        status.textContent = "Started. Waiting for GitHub to pick a runner…";
        watch(row, repo, w.file, since);
        return;
      }
      btn.disabled = false;
      status.className = "ctl-run-status bad";
      if (r.status === 401) { forgetToken(); status.textContent = "GitHub didn't accept the token (expired or revoked). Connect again."; render(); }
      else if (r.status === 403 || r.status === 404) status.textContent = "The token can't start runs in " + repo + ". It needs Actions: read and write on that repo.";
      else if (r.status === 422) status.textContent = "GitHub refused the start (the workflow may be off, or its inputs changed).";
      else status.textContent = "GitHub answered " + r.status + ". Nothing was started.";
    }).catch(function () {
      btn.disabled = false;
      status.className = "ctl-run-status bad";
      status.textContent = "Couldn't reach GitHub. Nothing was started.";
    });
  }

  function connectDialog() {
    var c = cfgSport.controls;
    var d = el("dialog", {class: "ctl-dialog"});
    var f = el("form", {method: "dialog", class: "ctl-sheet"});
    f.appendChild(el("h2", null, "Run from this page"));
    f.appendChild(el("p", null, cfgSport.data ?
      "Paste a GitHub fine-grained token that can start runs and read files in " + c.repo +
      " only. It can't change your code or see your secrets, and you can revoke it on GitHub at any time." :
      "Paste a GitHub fine-grained token that can only start and read workflow runs in " + c.repo +
      ". It can't read your code or secrets, and you can revoke it on GitHub at any time."));
    var steps = el("ol");
    [["Open ", "GitHub's new token page", "https://github.com/settings/personal-access-tokens/new"],
     ["Repository access: Only select repositories, then pick " + c.repo + "."],
     [cfgSport.data ?
       "Permissions: Actions, Read and write, and Contents, Read-only (for Model data). Leave everything else at No access." :
       "Permissions: Actions, Read and write. Leave everything else at No access."],
     ["Expiration: 90 days is a good start. Generate, copy, paste below."]]
      .forEach(function (s) {
        var li = el("li");
        li.appendChild(document.createTextNode(s[0]));
        if (s[1]) li.appendChild(el("a", {href: s[2], target: "_blank", rel: "noopener"}, s[1]));
        steps.appendChild(li);
      });
    f.appendChild(steps);
    var inp = el("input", {type: "password", autocomplete: "off", spellcheck: false, placeholder: "github_pat_…"});
    var lbl = el("label", null, "Token");
    lbl.appendChild(inp);
    f.appendChild(lbl);
    var rem = el("input", {type: "checkbox"});
    var remLbl = el("label", {class: "ctl-check"});
    remLbl.appendChild(rem);
    var ok = canRemember(location.hostname);
    remLbl.appendChild(document.createTextNode(ok
      ? " Remember on this device"
      : " Remember on this device (only once the page is on its own address; here it's kept for this visit only)"));
    rem.disabled = !ok;
    f.appendChild(remLbl);
    var msg = el("p", {class: "ctl-msg"});
    f.appendChild(msg);
    var actions = el("div", {class: "ctl-actions"});
    var cancel = el("button", {type: "button"}, "Cancel");
    var save = el("button", {type: "submit", class: "ctl-go"}, "Check and save");
    actions.appendChild(cancel); actions.appendChild(save);
    f.appendChild(actions);
    d.appendChild(f);
    document.body.appendChild(d);
    cancel.onclick = function () { d.close(); d.remove(); };
    f.onsubmit = function (ev) {
      ev.preventDefault();
      var t = inp.value.trim();
      if (!looksLikeToken(t)) { msg.textContent = "That doesn't look like a GitHub token."; return; }
      save.disabled = true;
      msg.textContent = "Checking with GitHub…";
      var prev = token;
      token = t;
      // It must read this repo's runs. It should read files only for a sport
      // whose model data is there; render() checks that and says what to do.
      Promise.all([
        gh("/repos/" + c.repo + "/actions/workflows?per_page=1"),
        gh("/repos/" + c.repo + "/contents/README.md")
      ]).then(function (rs) {
        save.disabled = false;
        if (!rs[0].ok) {
          token = prev;
          msg.textContent = rs[0].status === 401 ? "GitHub didn't accept that token." :
            "That token can't see runs in " + c.repo + ". Give it Actions access on that repo.";
          return;
        }
        saveToken(t, rem.checked);
        var warn = [];
        if (!isFineGrained(t)) warn.push("This is a classic token, which reaches all your repos. A fine-grained one limited to " + c.repo + " is safer.");
        else if (rs[1].ok && !cfgSport.data) warn.push("This token can also read your code. One with only Actions access is safer.");
        d.close(); d.remove();
        render(warn.join(" "));
      }).catch(function () { token = prev; save.disabled = false; msg.textContent = "Couldn't reach GitHub."; });
    };
    d.showModal();
    inp.focus();
  }

  function render(note) {
    stopPolls();
    if (!panel) return;
    panel.innerHTML = "";
    var s = cfgSport;
    if (!s) { panel.hidden = true; return; }
    panel.hidden = false;
    var c = s.controls;

    var head = el("div", {class: "ctl-head"});
    var report = el("span", {class: "ctl-report"});
    head.appendChild(report);
    showLastReport(s, report);

    if (s.status !== "active" || !c || !c.repo) {
      var why = s.status === "active" ? "No controls for " + s.name + " yet." :
        s.name + " is " + (s.status === "paused" ? "paused" : "turned off") + ", so it has no controls here." +
        (s.controls_note ? " " + s.controls_note : "");
      head.appendChild(el("span", {class: "ctl-dim"}, why));
      panel.appendChild(head);
      return;
    }

    loadToken();
    var mode = el("span", {class: "ctl-mode"});
    if (token) {
      mode.appendChild(document.createTextNode("Connected to GitHub · "));
      var out = el("a", {href: "#"}, "disconnect");
      out.onclick = function (e) { e.preventDefault(); forgetToken(); render(); };
      mode.appendChild(out);
    } else {
      mode.appendChild(document.createTextNode("Buttons open GitHub · "));
      var conn = el("a", {href: "#"}, "run from this page instead");
      conn.onclick = function (e) { e.preventDefault(); connectDialog(); };
      mode.appendChild(conn);
    }
    head.appendChild(mode);
    panel.appendChild(head);
    if (note) panel.appendChild(el("p", {class: "ctl-note"}, note));

    var list = el("div", {class: "ctl-rows"});
    (c.workflows || []).forEach(function (w) {
      var row = el("div", {class: "ctl-row"});
      var btn = el("button", {type: "button", class: w.primary ? "ctl-go" : ""}, w.label + (token ? "" : " ↗"));
      var info = el("div", {class: "ctl-info"});
      info.appendChild(el("span", {class: "ctl-what"}, w.about || ""));
      var status = el("span", {class: "ctl-run-status dim"}, token ? "Checking last run…" : "");
      info.appendChild(status);
      row.appendChild(btn);
      row.appendChild(info);
      list.appendChild(row);
      if (token) {
        btn.onclick = function () { start(row, c.repo, w); };
        lastRun(c.repo, w.file).then(function (run) {
          paintRun(row, c.repo, run);
          if (run && run.status !== "completed") { btn.disabled = true; watch(row, c.repo, w.file, new Date(run.created_at).getTime()); }
        }).catch(function (e) {
          status.className = "ctl-run-status bad";
          status.textContent = e.message === "signed-out" ? "GitHub no longer accepts the saved token. Connect again." : "Couldn't read the last run.";
        });
      } else {
        btn.onclick = function () { window.open(workflowPage(c.repo, w.file), "_blank", "noopener"); };
        status.textContent = "Opens GitHub, where you tap Run workflow.";
      }
    });
    panel.appendChild(list);
    if (s.data) panel.appendChild(dataRow(s));

    // Other parts of the page add their own settings here (bet/bet.js adds
    // the Polymarket US key), so they stay out of the way until opened.
    sections.forEach(function (fn) { try { fn(panel, s); } catch (e) { /* a section's fault stays its own */ } });

    if (c.later && c.later.length) {
      panel.appendChild(el("p", {class: "ctl-later"}, "Coming to this panel: " + c.later.join(" · ")));
    }
  }

  var sections = [];
  function addSection(fn) { sections.push(fn); if (cfgSport) render(); }

  function init(el_) { panel = el_; }
  function showSport(s) { cfgSport = s; render(); }

  return {
    init: init, showSport: showSport, addSection: addSection, readFile: readFile,
    // for tests
    canRemember: canRemember, looksLikeToken: looksLikeToken, isFineGrained: isFineGrained,
    workflowPage: workflowPage, dispatchRequest: dispatchRequest, describeRun: describeRun, when: when
  };
});
