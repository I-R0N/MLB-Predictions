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

## Disclaimer

These predictions are for informational and entertainment purposes only. They do not constitute financial or betting advice.
