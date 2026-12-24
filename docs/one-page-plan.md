# One predictions page, with controls

Goal (Ryan, Dec 19): one page that hosts all of the predictions along with
controls. CBB first. MLB, NFL and NBA stay shut down or paused; plan the MLB
move before the 2027 season.

## Where the page lives

- **Repo:** stays in `I-R0N/MLB-Predictions`. Every model already publishes its
  report there (`cbb.html`, `mlb.html`, ...), and `index.html` already shows them
  as tabs from `sports.json`. Nothing new to host. (Renaming the repo to
  something like `predictions` later is optional; GitHub redirects the old name.)
- **Address:** move from raw.githack.com to **GitHub Pages** on `main`, which
  gives `https://i-r0n.github.io/MLB-Predictions/`. Reasons:
  - raw.githack.com serves every GitHub repo from one address, so a page there
    can't safely keep anything private between visits. Pages gives the site an
    address shared only with Ryan's own Pages sites.
  - No githack "first visit" interstitial, no third-party CDN in the path.
  - Free for a public repo. Turning it on is a repo setting (Settings > Pages >
    Deploy from branch > main, / (root)). **Needs Ryan's yes.**
- Until Pages is on, the raw.githack link keeps working; the controls work in
  "open GitHub" mode there and keep a token only for the visit.

## The controls panel (this PR)

A bar under the tabs, filled per sport from `sports.json` (`controls/controls.js`):

| Control | Without a token | With a token |
|---|---|---|
| Report updated (time) | Yes (public GitHub API) | Yes |
| **Run CBB predictions** (`cbb-predict.yml`, 24 h) | Opens GitHub's Run workflow page; one more tap there | Starts the run from the page, then follows it to the end |
| Retrain CBB model (`cbb-retrain.yml`) | Same, opens GitHub | Starts it after a "are you sure" (20 to 40 min) |
| Last run status (finished/failed, Mac or GitHub, time, link) | Not shown (private repo) | Shown for each button |
| MLB / NBA / NFL | Tab shows "paused" or "turned off", no buttons | Same |

Room is kept for the two other pieces in flight:
- **Polymarket US prices and Bet buttons** (MLB-Predictions PR #3): its own
  section between the tabs and the report, betting switched off. It slots in
  beside this panel; both PRs touch `index.html`, so whichever merges second
  gets a small rebase.
- **CBB agent team** (cbb_predictor PR #4): once merged, an on/off for it fits
  best as a `workflow_dispatch` input on `cbb-predict.yml` (for one run) rather
  than a repo variable, because changing variables would need a wider token.

### How the Run button signs in

A static page can't hold a GitHub token safely for everyone, so the token is
Ryan's, made by him and kept only in his browser:

- **Token:** a GitHub *fine-grained* personal access token, Repository access
  "Only select repositories: I-R0N/cbb_predictor", Permissions "Actions: Read
  and write" and, for the data viewer, "Contents: Read-only", nothing else,
  90-day expiry. The page's "run from this page instead" link walks through it
  and checks it with GitHub (warns if it's a classic all-repos token). One
  token does both jobs because both would sit in the same browser storage, so
  a second one would add typing and protect nothing.
- **Kept:** in page memory for the visit. On GitHub Pages only, he can tick
  "Remember on this device" to keep it in that browser's localStorage. It is
  only ever sent to api.github.com. "Disconnect" removes it.
- **What a leaked token could do:** start, cancel, re-run or delete runs and
  read run logs and artifacts in cbb_predictor, and turn its workflows on or
  off, and read cbb_predictor's files, including its code and the model data.
  It can't change code or settings, read secrets, or touch any other repo. Runs can't be made to run new code; the worst case is wasted Actions
  minutes, and the `cbb-pipeline` concurrency group stops a pile-up.
- **Report frames run no scripts.** The reports are built from outside data
  (ESPN team names are not escaped in `report.py`) and share the page's
  address, so they are now loaded sandboxed without scripts; nothing in a
  report can reach the token. Side effect: the old MLB VM buttons in
  `mlb.html` stop doing anything, which matches MLB being paused.
- **Safer alternatives considered:** a small server (e.g. a Cloudflare Worker)
  holding the token behind a login would keep the token off the device, but
  adds an account and a service to run. Link mode (no token at all) is the
  zero-risk option and is what the page does by default.

## What needs Ryan's yes

1. Merge this PR (MLB-Predictions, branch `claude/one-page-controls`).
2. Turn on GitHub Pages for MLB-Predictions (main, root).
3. Create the fine-grained token (his step on GitHub) if he wants one-tap runs.

No workflows, secrets or settings in cbb_predictor change for any of this.

## MLB move onto this page (before the 2027 season, not built)

Today MLB-Model has no GitHub workflows; it ran as cron jobs on a cloud VM
(predict 10 AM and 5 PM ET, Monday retrain and agent evolution, daily commit),
with about 1.1 GB of local data (SQLite, Parquet, model files) that isn't in git.

1. **Where it runs (January):** the Mac, as its own self-hosted runner
   registered to MLB-Model (label e.g. `mlb`), keeping the data on the Mac's
   disk. No GitHub-hosted fallback: the hosted runners start empty and would
   have to rebuild 1.1 GB each run.
2. **Port the scripts (January to February):** replace Linux-only pieces
   (`flock`, GNU `date`, `apt-get`, `/opt` paths), and move the secrets the VM
   read from Google Secret Manager into MLB-Model's Actions secrets.
3. **Workflows (February):** `mlb-predict.yml` (two scheduled times plus
   `workflow_dispatch`), `mlb-retrain.yml`, `mlb-evolve.yml`, each publishing
   `mlb.html` to MLB-Predictions the way CBB does. Remove the dead VM buttons
   from MLB's `report.py`.
4. **Page (February):** add a `controls` entry for MLB in `sports.json`
   (Run MLB predictions, Retrain, Agent backtest/evolve with their cost in the
   "are you sure"). Ryan adds MLB-Model to the same token's repo list.
5. **Dry runs (mid-March, spring training):** run by hand from the page, check
   the Mac handles both CBB and MLB, then set MLB to `active` before Opening Day.

NBA and NFL stay off; the same pattern applies if either comes back.
