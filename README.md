# Predictions

Daily game predictions for every sport the models cover, on one page:

https://i-r0n.github.io/MLB-Predictions/ (GitHub Pages, from `main`)

`index.html` shows a tab for each sport listed in `sports.json`, in that
order, and each tab shows that sport's latest report. Link straight to one
with its id, for example `index.html#cbb`.

| Sport | Page | Status | Published by |
|---|---|---|---|
| College basketball | `cbb.html` | Active | GitHub Actions in [cbb_predictor](https://github.com/I-R0N/cbb_predictor) (private), twice a day in season |
| MLB | `mlb.html` | Paused until next season | [MLB-Model](https://github.com/I-R0N/MLB-Model) (private) |
| NBA | `nba.html` | Off | MLB-Model |
| NFL | `nfl.html` | Off | MLB-Model |

## Controls

Under the tabs, each active sport with a `controls` entry in `sports.json`
gets buttons that start its GitHub Actions workflows (for CBB: run
predictions, retrain). By default a button opens GitHub's Run workflow page.
With a fine-grained token limited to that repo (Actions: read and write, plus
Contents: read-only for Model data), pasted on the page,
the page starts runs itself and shows their status. See
`docs/one-page-plan.md` for how the token is kept and what it can do.

`archive/` keeps dated copies of each report for 30 days.

To add a sport, publish its report here as `<id>.html` and add an entry to
`sports.json`. To pause or turn one off, change its `status` there.

## Polymarket US prices and bets

For a sport with a picks file (`picks/<id>.json`, written by that sport's
model run) and a `polymarket_league` in `sports.json`, the page shows one
card per game instead of the report frame: the model's win probabilities,
spread, projected score and total, the Polymarket US price for the picked
team, how far apart the two are, what the default bet (`bet_amount_usd`) would cost and pay
at that price (before fees), and the Bet button. Prices come from
Polymarket US's public market data and refresh every 30 seconds while the
page is open. The full report stays one tap away at the bottom. The layout
is built for phones first: one column, the whole page scrolls, large tap
targets; two columns on wider screens.

Games are sorted into four tabs, and in each tab into Live, Today and Tomorrow
(Eastern time), by game time. Live and Today start open, Tomorrow closed.

- **All**: every listed game.
- **High edge** and **Low edge**: by the game's better side, the team whose model
  chance is furthest above its price. High is `EDGE_MIN` (5) points and up, low is
  1 to 4. A switch keeps the edges on the predicted winner or the predicted loser.
  A live game sorts by its edge from before tip-off, so one without a saved price
  is only under All, and a line says how many there are.
- **My bets**: games this device's API key holds a position in, read from
  `/v1/portfolio/positions` on api.polymarket.us (`loadBets`, a signed GET). The
  answer stays in the page's memory. Positions on something that isn't listed are
  counted in a line. No key, no bets and a failed read each say so.

A card starts closed: both teams' full names, game date and time, and the edge.
A tap opens the full card, with the Bet buttons, under that line. The 30-second
refresh keeps the tab, open sections, open cards and scroll place, and a game
whose edge passes a cutoff stays in the tab until its card is closed.

Only games with a Polymarket US market are listed, upcoming or in progress; a
line at the top counts the ones left out, and the full report lists them all.
A market with a seller on just one side still counts. Until prices load
nobody knows which games those are, so placeholders show first, and every game
is listed if prices are slow or fail.

A game that has tipped off stays until it ends, first on the page under
"Live", marked Live and with the card it had before tip-off: cbb_predictor's
`deploy/keep_started.py` keeps the published card in the picks file when a later
run comes, and the Polymarket column and edge show the last price this device
saw before tip-off (kept in the browser under `pm-pregame-v1`, never published).
On a device that didn't have the page open before tip-off, that column shows the
live price and no edge. The Bet buttons always show the live price. A game
leaves the page when Polymarket US says it ended or stops listing it, and at the
latest 5 hours after tip-off (`gameState` in `bet/bet.js`).

A market edge is highlighted in green on the team's own row: the model's
chance is at least 5 points above Polymarket US's price to buy that team
(`EDGE_MIN` in `bet/bet.js`), with a stronger mark from 10 points
(`EDGE_BIG`). No edge shows on a side with no seller or when the last
price refresh failed, and a live price never makes one. It is a comparison, not a
forecast: on past games, gaps of 5 or more points didn't beat the sportsbook
line, and the page says so beside the legend. The edge tabs sort games by it.

A pick is matched to its market by both teams' names. Where the two sites spell
a school differently ("Florida State" and "FSU"), it takes the other team's full
name, the school's nickname, a tip-off within an hour and only one event that
fits (`matchBySpelling` in `bet/bet.js`). Anything less shows no market.
cbb_predictor's `prices.py` follows the same rule for the price log.

Betting is on while `live_betting` in `sports.json` is `true` (set to
`false` to turn every Bet button off). Each team's button works only after a
Polymarket US API key is typed in on that device: the first tap on a team
opens key entry, then the bet sheet. The key's own settings (Add API key,
Change key, Forget key) live in Model controls, so they stay out of the way
once a key is saved and are there whether or not games are listed. With no upcoming games, the Polymarket US bar shows a line
saying so above the report. A bet takes
two taps: the team shows the price, contracts and most it can cost; Place
bet sends one fill-now-or-cancel limit order, after re-reading the price and
stopping if it moved. The sheet can't be closed while the order is on its
way. Nothing is placed automatically, and orders are never retried: Place
bet comes back only after a clear refusal (a 4xx answer), never after a
server error or a lost reply, which may still have made an order.

The bet sheet starts at `bet_amount_usd` ($2) with quick picks from
`bet_amount_options` ($4, $8) and a Custom amount.

The key never goes in this repo. It stays in the open tab, and signed
requests go only to `api.polymarket.us`. "Remember on this device" saves it
in that browser's local storage, but only on the GitHub Pages address
(`i-r0n.github.io`), so it is typed once per device; Forget key clears it.
Remembering is refused on raw.githack.com, where every GitHub repo's pages
share browser storage. Any other page published at `i-r0n.github.io` shares
that storage too, so publish only your own pages there.
Revoke a key at polymarket.us/developer if a device is lost. Code:
`bet/bet.js`; tests: `node --test tests/bet.test.cjs`.

## Model data

**Model data** in the header opens `data.html`, a read-only viewer of the
numbers behind each prediction (the CBB counterpart of the MLB model's `/db`
page). It has four tabs:

- **Games**: every predicted game of the last 30 days. Tap one for all 31
  numbers the model got, which ones moved the result most, and when they were
  read from ESPN.
- **Teams**: each team's 15 numbers, searchable and sortable, as last used in a
  prediction and as of the last retrain.
- **Players**: says that the CBB model uses no player data.
- **About the model**: training facts, where each number comes from, and what
  the code does when ESPN sends nothing.

Numbers that ESPN didn't send and the code filled in are marked wherever they
show.

**The data is private and must never be committed here.** Each CBB run writes
it to the `data-store` branch of cbb_predictor (`deploy/make_data.py` there),
and the viewer reads it from GitHub with the key saved on the device under
Model controls, which needs Contents: Read-only besides Actions. Without that
key the viewer shows only how to connect. `.gitignore` and a test keep
`data/cbb/` out of this repo. A sport gets the link when its entry in
`sports.json` has a `data` block (repo, branch, folder).
`data.html?sample=1` shows made-up teams. Code: `assets/data.js`,
`assets/data.css`; tests: `tests/data.test.cjs`.

## Page design

`index.html` is built for phones first and grows to two and three columns on
wider screens. Styles live in `assets/app.css` (dark by default, light when the
device is light; text colors meet WCAG AA). Game cards show times in Eastern
time and keep the two sources apart: a **Model** column (win chance from the
picks file, blue, square mark) beside a **Polymarket** column (the price to buy
that team, written as a percent, plum, diamond mark). Neither column is ever
filled in from the other; a missing price reads "No sellers", "No market" or
"Didn't load". A buy price is close to a chance but not the same, so the two
teams can add to more than 100%. One line says in words how far apart the two
are. Below, like Polymarket's own game cards, is one bet button per team with
only its price and what the default bet pays. Either team can be bet. The edge
tabs group games by the gap, and the page says beside the legend that it is no forecast: in cbb_predictor's test on past games
(`evaluation/RESULTS.md` there, Dec 2026) teams with a gap of 5 points or more
over the sportsbook line won no more often than the line said. Games are in
order of start time. Games in progress come first. Model controls sit in a
drawer at the top. Paused and off sports show a short panel; their last report
opens on tap.

Under each CBB card are drop-downs, like the MLB page's: **Agent team** (the
lead analyst's verdict, agents vs model vs rating, and one drop-down per
specialist with their evidence and anything they asked the team to check) and
**Team stats** (season numbers side by side, the better one highlighted). They
read the optional `agents` and `stats` keys that cbb_predictor's
`deploy/make_picks.py` writes into `picks/cbb.json`; a game without them shows
no drop-down. The drop-downs are drawn once and sit outside the part of the
card that refreshes with prices, so an open one stays open. To see them with
made-up games, open the page with `?sample=agents`
(`picks/sample/cbb-agents.json`).

When you change a css or js file, bump the `?v=` value on every asset in
`index.html` and `data.html` (one shared value; the tests check). GitHub Pages
lets browsers keep files for 10 minutes, and without the bump a phone can load
the new page with an old script.

Tests: `node --test tests/*.cjs`.

## Disclaimer

These predictions are for informational and entertainment purposes only. They do not constitute financial or betting advice.
