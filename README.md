# Predictions

Daily game predictions for every sport the models cover, on one page:

https://raw.githack.com/I-R0N/MLB-Predictions/main/index.html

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
With a fine-grained token limited to that repo's Actions, pasted on the page,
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
team, the edge, what the default bet (`bet_amount_usd`) would cost and pay
at that price (before fees), and the Bet button. Prices come from
Polymarket US's public market data and refresh every 30 seconds while the
page is open. The full report stays one tap away at the bottom. The layout
is built for phones first: one column, the whole page scrolls, large tap
targets; two columns on wider screens.

Betting is off until `live_betting` in `sports.json` is `true`. Then each
pick gets a Bet button, which works only after a Polymarket US API key is
typed in on that device (Connect API key). A bet takes two taps: Bet shows
the team, price, contracts and most it can cost; Place bet sends one
fill-now-or-cancel limit order, after re-reading the price and stopping if
it moved. Nothing is placed automatically, and orders are never retried.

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

## Disclaimer

These predictions are for informational and entertainment purposes only. They do not constitute financial or betting advice.
