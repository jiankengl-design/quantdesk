# QuantDesk

A **zero-dependency, fully-offline quant portfolio analytics + FIRE Monte Carlo dashboard**.
Open `index.html` in any modern browser — no install, no build step, no server, no
internet. Pure HTML + CSS + vanilla JavaScript, with all charts hand-drawn on the
HTML5 Canvas 2D API (no D3, no Chart.js).

> **Educational analysis, not personalized investment advice.** Every number is
> illustrative and user-editable — there is no live market data, no brokerage
> hookup, and nothing is transmitted anywhere.

---

## What it does

| Tab | Contents |
|-----|----------|
| **Positions** | Editable holdings blotter — **add any ticker** (offline autocomplete over 284 names, or type any symbol), per-row remove, edit shares/price/return/vol. Optional **↻ Refresh prices** when hosted online. Live weight/value/portfolio-moment recompute. |
| **Allocation** | Concentration-by-bucket bar, diversification reality-check (effective holdings, diversification ratio, avg correlation), and a full correlation heatmap. |
| **Optimize** | Markowitz **efficient frontier**: long-only Monte-Carlo cloud colored by Sharpe, the exact closed-form frontier hyperbola, GMV + max-Sharpe + your portfolio marked. Live **Ledoit-Wolf shrinkage** slider. |
| **Risk** | Sharpe / Sortino / Calmar / max drawdown / beta / alpha, plus **VaR & CVaR** by three methods (historical, Gaussian, Cornish-Fisher) and a return-distribution histogram. |
| **FIRE Plan** | Cholesky-aware **Monte Carlo** accumulation simulator with contributions, inflation, fat-tail engine, a 10/25/50/75/90 percentile fan chart, P(reach target), and an honest **goal-seek** reframe (required monthly contribution / required years). |
| **Settings** | Colorblind-safe ↔ classic palette, risk-free rate, VaR confidence, localStorage save/restore. |

## Run it

```
open index.html          # macOS
# or just double-click the file in any OS
```

Everything works from `file://` — including add/remove stock and the offline
ticker autocomplete. The **only** feature that needs hosting is live price refresh.

## Add any stock

Type a symbol or company name in the **Add a ticker** box on the Positions tab.
An offline library of **284 common tickers** (stocks + ETFs across 8 sectors)
autocompletes with name, sector, and illustrative return/vol defaults. Not in the
list? Type any symbol and it's added with sensible defaults you can edit. New
holdings get **sector-based default correlations**, and the covariance is
automatically conditioned to stay positive-definite so the optimizer never breaks.

## Optional live prices (needs hosting)

The **↻ Refresh prices** button fetches recent closes from Stooq's keyless CSV
endpoint. Because browsers block cross-origin requests from `file://`, this only
works when the page is **served over http(s)** and the machine is online — the
button is disabled (with an explanation) otherwise. It degrades gracefully:
timeouts/failures keep your current prices and report what happened.

## Host it (make it shareable)

QuantDesk is fully static — host the folder anywhere:

```
# Local test:
python3 -m http.server 8000      # then open http://localhost:8000

# GitHub Pages:
#   1. push this folder to a repo
#   2. Settings → Pages → deploy from branch (root)
#   3. share the https://<user>.github.io/<repo>/ URL
# Or drag the folder onto Netlify / Cloudflare Pages / Vercel.
```

Hosting over https is also what makes the live-price refresh work.

## The math (all real, all tested)

- **`js/numerics.js`** — Gauss-Jordan matrix inverse (partial pivoting), Cholesky
  decomposition (+ jittered variant for near-singular matrices), seedable
  `mulberry32` PRNG, Marsaglia-polar normals, unit-variance Student-t, Welford
  streaming variance, Acklam inverse-normal CDF, Ledoit-Wolf constant-correlation
  shrinkage, sample/population moments.
- **`js/quant.js`** — mean-variance optimization (closed-form GMV & tangency;
  long-only max-Sharpe & min-variance via projected-gradient + exact simplex
  projection), closed-form two-fund frontier scalars, Sharpe/Sortino/Calmar,
  beta/alpha, max drawdown, historical/Gaussian/Cornish-Fisher VaR + CVaR,
  effective-holdings & diversification ratio, goal-seek, and the correlated
  Monte-Carlo FIRE simulator.
- **`js/charts.js`** — Canvas line-fan, scatter, histogram, heatmap with HiDPI
  crispness, "nice number" axis ticks, hover hit-testing, and reduced-motion-aware
  animation.

## Tests — run headless, no Node required

The math is proven against known analytical values using macOS's built-in
**JavaScriptCore** (`jsc`). The same source files load unchanged in the browser.

```
bash test/run.sh
# → ✅ ALL SUITES PASSED  (171 assertions across 3 suites)
```

Highlights of what's asserted: matrix inverse vs. a known inverse, Cholesky vs.
the textbook example, GMV vs. the closed-form 2-asset formula, the
`VaR = 1.645σ − μ` identity, `CVaR ≥ VaR` on adversarial small samples,
bit-for-bit Monte Carlo determinism per seed, unbiased simulator drift (no double
Itô correction), and a unit-variance Student-t.

## Design

Dark, data-dense trading-desk aesthetic. **Colorblind-safe by default**
(blue = up, amber = down — Okabe-Ito-derived), system fonts only, WAI-ARIA tabs
with roving tabindex and keyboard navigation, `prefers-reduced-motion` honored,
and a `<details>` data-table fallback behind every canvas.

## File layout

```
index.html              entry point (classic <script> includes, never type=module)
css/quantdesk.css        design tokens + components
js/numerics.js           numerical core         → global QDNum
js/quant.js              portfolio engine       → global QDQuant
js/charts.js             Canvas charting        → global QDChart
js/universe.js           284-ticker metadata DB → global QDUniverse
js/data.js               editable scenario      → global QDData
js/prices.js             optional live fetch    → global QDPrices
js/app.js                controller / wiring    → global QDApp
test/harness.js          micro test harness (jsc + browser)
test/test_*.js           the suites (numerics, quant, charts, data, prices)
test/run.sh              headless runner
```

## Provenance

Built end-to-end with Claude Code: a 6-agent deep-research pass informed the
spec, an adversarial critique pass found three real bugs (which became regression
tests), and a final multi-reviewer audit verified the complete codebase — each
finding independently re-checked before it was trusted.
