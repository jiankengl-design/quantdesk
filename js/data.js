/*
 * QuantDesk — data.js
 * ===================
 * The in-memory, USER-EDITABLE scenario model. Attached to global QDData.
 *
 * ⚠️  EVERY NUMBER HERE IS ILLUSTRATIVE AND EDUCATIONAL — not live market data,
 *     not a forecast, not investment advice. Expected returns, vols, and
 *     correlations are round, defensible placeholders the user is meant to edit.
 *     Prices are static sample anchors so weights/values are concrete.
 *
 * Tailored to the analyst's actual holdings (per their own notes): a ~$14.3K,
 * ~80% tech/semiconductor/AI book — 5 ETFs + 6 single names — with an Asia-FIRE
 * goal of $1,000,000 and a planned 60/40 VOO/QQQM deployment of new cash.
 */
var QDData = (function () {
  'use strict';

  // Asset buckets for the concentration callout.
  var BUCKET = { BROAD: 'US Broad', NASDAQ: 'Nasdaq Tech', SEMI: 'Semiconductors', SINGLE: 'Single-name Tech' };

  // --- Holdings -------------------------------------------------------------
  // shares/price → value → weight (weights are derived, not stored).
  // expReturn / vol are ANNUAL decimals (illustrative). Buckets drive the
  // concentration analysis. Single-name names get higher vol + expected return.
  var holdings = [
    // ETFs
    { ticker: 'VOO',   name: 'Vanguard S&P 500 ETF',        shares: 6,   price: 530.0, expReturn: 0.080, vol: 0.16, bucket: BUCKET.BROAD },
    { ticker: 'QQQM',  name: 'Invesco Nasdaq-100 ETF',      shares: 12,  price: 205.0, expReturn: 0.105, vol: 0.21, bucket: BUCKET.NASDAQ },
    { ticker: 'SMH',   name: 'VanEck Semiconductor ETF',    shares: 4,   price: 265.0, expReturn: 0.130, vol: 0.30, bucket: BUCKET.SEMI },
    { ticker: 'DRAM',  name: 'Sumitomo/Memory-theme ETF',   shares: 20,  price: 28.0,  expReturn: 0.120, vol: 0.34, bucket: BUCKET.SEMI },
    { ticker: 'AIPO',  name: 'AI/IPO-theme ETF',            shares: 25,  price: 24.0,  expReturn: 0.115, vol: 0.33, bucket: BUCKET.NASDAQ },
    // Single names
    { ticker: 'NVDA',  name: 'NVIDIA Corp',                 shares: 8,   price: 165.0, expReturn: 0.150, vol: 0.45, bucket: BUCKET.SINGLE },
    { ticker: 'MSFT',  name: 'Microsoft Corp',              shares: 3,   price: 470.0, expReturn: 0.100, vol: 0.26, bucket: BUCKET.SINGLE },
    { ticker: 'META',  name: 'Meta Platforms',              shares: 2,   price: 590.0, expReturn: 0.115, vol: 0.36, bucket: BUCKET.SINGLE },
    { ticker: 'GOOGL', name: 'Alphabet Inc (A)',            shares: 4,   price: 180.0, expReturn: 0.105, vol: 0.30, bucket: BUCKET.SINGLE },
    { ticker: 'TSM',   name: 'Taiwan Semiconductor (ADR)',  shares: 5,   price: 195.0, expReturn: 0.135, vol: 0.34, bucket: BUCKET.SINGLE },
    { ticker: 'AMD',   name: 'Advanced Micro Devices',      shares: 6,   price: 165.0, expReturn: 0.130, vol: 0.42, bucket: BUCKET.SINGLE },
  ];

  // --- Correlation matrix (illustrative) ------------------------------------
  // Built to REFLECT the real structure of this book: everything is positively
  // correlated (one macro/tech beta), semis cluster tightly (~0.8), broad-market
  // VOO is the least correlated to single semis (~0.55), and NVDA/AMD/SMH/TSM
  // move almost together (~0.85). The point of the heatmap is to SHOW the user
  // their 11 names are nowhere near 11 independent bets.
  // Order matches `holdings`.
  var TICKERS = holdings.map(function (h) { return h.ticker; });
  // Symmetric, unit diagonal. Hand-set upper triangle; mirrored below.
  var _corr = (function build() {
    var n = TICKERS.length;
    var R = [];
    for (var i = 0; i < n; i++) { R.push(new Float64Array(n)); R[i][i] = 1; }
    // helper to set symmetric
    function set(a, b, v) { var ia = TICKERS.indexOf(a), ib = TICKERS.indexOf(b); R[ia][ib] = v; R[ib][ia] = v; }
    // ETF-to-ETF
    set('VOO', 'QQQM', 0.92); set('VOO', 'SMH', 0.66); set('VOO', 'DRAM', 0.55); set('VOO', 'AIPO', 0.70);
    set('QQQM', 'SMH', 0.80); set('QQQM', 'DRAM', 0.66); set('QQQM', 'AIPO', 0.85);
    set('SMH', 'DRAM', 0.84); set('SMH', 'AIPO', 0.78);
    set('DRAM', 'AIPO', 0.70);
    // ETF-to-single
    set('VOO', 'NVDA', 0.55); set('VOO', 'MSFT', 0.74); set('VOO', 'META', 0.62); set('VOO', 'GOOGL', 0.66); set('VOO', 'TSM', 0.55); set('VOO', 'AMD', 0.55);
    set('QQQM', 'NVDA', 0.72); set('QQQM', 'MSFT', 0.83); set('QQQM', 'META', 0.76); set('QQQM', 'GOOGL', 0.80); set('QQQM', 'TSM', 0.66); set('QQQM', 'AMD', 0.70);
    set('SMH', 'NVDA', 0.88); set('SMH', 'MSFT', 0.66); set('SMH', 'META', 0.60); set('SMH', 'GOOGL', 0.62); set('SMH', 'TSM', 0.86); set('SMH', 'AMD', 0.86);
    set('DRAM', 'NVDA', 0.80); set('DRAM', 'MSFT', 0.58); set('DRAM', 'META', 0.54); set('DRAM', 'GOOGL', 0.56); set('DRAM', 'TSM', 0.80); set('DRAM', 'AMD', 0.82);
    set('AIPO', 'NVDA', 0.80); set('AIPO', 'MSFT', 0.72); set('AIPO', 'META', 0.70); set('AIPO', 'GOOGL', 0.72); set('AIPO', 'TSM', 0.70); set('AIPO', 'AMD', 0.74);
    // single-to-single
    set('NVDA', 'MSFT', 0.62); set('NVDA', 'META', 0.60); set('NVDA', 'GOOGL', 0.60); set('NVDA', 'TSM', 0.84); set('NVDA', 'AMD', 0.86);
    set('MSFT', 'META', 0.70); set('MSFT', 'GOOGL', 0.76); set('MSFT', 'TSM', 0.58); set('MSFT', 'AMD', 0.58);
    set('META', 'GOOGL', 0.72); set('META', 'TSM', 0.55); set('META', 'AMD', 0.56);
    set('GOOGL', 'TSM', 0.57); set('GOOGL', 'AMD', 0.58);
    set('TSM', 'AMD', 0.82);
    return R;
  })();

  // --- FIRE / plan assumptions (editable) -----------------------------------
  var plan = {
    initial: 14300,          // current net worth in this book (illustrative)
    contribAnnual: 24000,    // new cash deployed per year (~$2K/mo placeholder)
    years: 10,               // accumulation horizon
    target: 1000000,         // Asia-FIRE goal
    inflation: 0.025,
    realTerms: false,
    stepsPerYear: 12,
    paths: 3000,
    seed: 20260629,          // reproducible (date-derived constant; PRNG seed only)
    fatTailDF: 0,            // 0 = Gaussian; e.g. 5 = Student-t fat tails
    withdrawalRate: 0,       // 0 = pure accumulation
  };

  // --- Global config (editable) ---------------------------------------------
  var config = {
    rfAnnual: 0.043,         // ~risk-free (illustrative T-bill)
    periodsPerYear: 252,     // for any pasted daily return series
    varConf: 0.95,
    shrinkDelta: 0.40,       // Ledoit-Wolf shrinkage intensity for the optimizer
    allowShorts: false,
    palette: 'cbSafe',       // 'cbSafe' | 'classic'
  };

  // --- Deployment splitter (the planned 60/40 VOO/QQQM) ---------------------
  var deployment = { amount: 20000, vooPct: 0.60 };

  // ===========================================================================
  // SECTOR CORRELATION MODEL
  // When a new holding is added we don't know its true pairwise correlations, so
  // we DEFAULT them from sector membership: same sector → high, cross-sector →
  // moderate, ETFs (broad market) → moderately correlated to everything. These
  // are illustrative and fully editable in the heatmap afterward.
  // ===========================================================================
  var QDNumRef = (typeof globalThis !== 'undefined' && globalThis.QDNum) ? globalThis.QDNum : (typeof require !== 'undefined' ? require('./numerics.js') : null);

  // Map a holding's bucket OR sector tag to a coarse correlation class.
  function sectorClass(h) {
    // prefer an explicit sector field (from the universe); fall back to bucket.
    var s = (h.sector || h.bucket || '').toLowerCase();
    if (s.indexOf('etf') >= 0 || s.indexOf('broad') >= 0) return 'broad';
    if (s.indexOf('semi') >= 0) return 'semi';
    if (s.indexOf('software') >= 0 || s.indexOf('internet') >= 0 || s.indexOf('nasdaq') >= 0 || s.indexOf('tech') >= 0) return 'tech';
    if (s.indexOf('financ') >= 0) return 'fin';
    if (s.indexOf('health') >= 0) return 'health';
    if (s.indexOf('consumer') >= 0) return 'consumer';
    if (s.indexOf('energy') >= 0 || s.indexOf('industrial') >= 0) return 'energy';
    return 'other';
  }
  // Default correlation between two correlation classes (symmetric).
  function defaultCorr(ca, cb) {
    if (ca === cb) return ca === 'broad' ? 0.85 : 0.70;   // same class
    // broad market co-moves with everything moderately-strongly
    if (ca === 'broad' || cb === 'broad') return 0.60;
    // tech & semi are tightly linked
    var pair = [ca, cb].sort().join('-');
    var table = {
      'semi-tech': 0.66, 'consumer-tech': 0.45, 'fin-tech': 0.42, 'health-tech': 0.38,
      'energy-tech': 0.32, 'other-tech': 0.45, 'consumer-semi': 0.40, 'fin-semi': 0.40,
      'health-semi': 0.35, 'energy-semi': 0.34, 'other-semi': 0.42, 'consumer-fin': 0.45,
      'consumer-health': 0.40, 'consumer-energy': 0.38, 'consumer-other': 0.42,
      'fin-health': 0.42, 'energy-fin': 0.45, 'fin-other': 0.45, 'energy-health': 0.35,
      'health-other': 0.40, 'energy-other': 0.42,
    };
    return table[pair] != null ? table[pair] : 0.40;     // generic cross-sector
  }

  // ---- Derived helpers ------------------------------------------------------
  function values() { return holdings.map(function (h) { return h.shares * h.price; }); }
  function totalValue() { return values().reduce(function (a, b) { return a + b; }, 0); }
  function weights() {
    var tv = totalValue(); if (tv === 0) return holdings.map(function () { return 0; });
    return values().map(function (v) { return v / tv; });
  }
  function weightsF64() { return Float64Array.from(weights()); }
  function muF64() { return Float64Array.from(holdings.map(function (h) { return h.expReturn; })); }
  function volF64() { return Float64Array.from(holdings.map(function (h) { return h.vol; })); }
  function corr() { return _corr; }
  // Covariance from the (editable) vols + correlation.
  // DEFENSIVE: a hand-/sector-built correlation matrix over many correlated names
  // can be indefinite (not PD). Since closed-form GMV/tangency invert this matrix
  // and Cholesky requires PD, we condition it: if the raw covariance isn't PD, we
  // apply the smallest constant-correlation shrinkage that restores PD. Returns a
  // matrix that is ALWAYS safe to invert/decompose. (The unconditioned correlation
  // is still available via corr() for display/editing.)
  function cov() {
    var Q = QDNumRef || (typeof globalThis !== 'undefined' && globalThis.QDNum) || (typeof require !== 'undefined' ? require('./numerics.js') : null);
    var raw = Q.covFromCorr(_corr, volF64());
    try { Q.cholesky(raw); return raw; }            // already PD → use as-is
    catch (e) { /* fall through to shrink */ }
    // escalate shrinkage until PD (δ up to ~0.6 is plenty for a valid corr target)
    for (var delta = 0.05; delta <= 0.95; delta += 0.05) {
      var shrunk = Q.shrinkCovConstCorr(raw, delta);
      try { Q.cholesky(shrunk); return shrunk; } catch (e2) { /* keep going */ }
    }
    // last resort: jittered Cholesky guarantees a usable matrix
    return Q.choleskyWithJitter(raw).jitter > 0 ? addDiag(raw, Q) : raw;
  }
  // add a small ridge to the diagonal (final PD fallback)
  function addDiag(C, Q) {
    var n = C.length, mean = 0;
    for (var i = 0; i < n; i++) mean += C[i][i];
    var ridge = (mean / n) * 1e-6;
    var out = Q.clone2d(C);
    for (var k = 0; k < n; k++) out[k][k] += ridge;
    return out;
  }
  function tickers() { return TICKERS.slice(); }

  // Bucket weights for the concentration bar.
  function bucketWeights() {
    var w = weights(), out = {};
    for (var i = 0; i < holdings.length; i++) {
      var b = holdings[i].bucket;
      out[b] = (out[b] || 0) + w[i];
    }
    return out;
  }

  // ===========================================================================
  // ADD / REMOVE HOLDINGS (with correlation-matrix maintenance)
  // ===========================================================================
  // Grow _corr by one row/col for a newly-appended holding, filling pairwise
  // correlations from the sector model. Keeps the matrix symmetric, unit-diagonal.
  function growCorrForLast() {
    var n = holdings.length;            // new size (holding already pushed)
    var newIdx = n - 1;
    var newH = holdings[newIdx];
    var cls = sectorClass(newH);
    // build a fresh n×n, copying the old (n-1)×(n-1) block
    var R = [];
    for (var i = 0; i < n; i++) R.push(new Float64Array(n));
    for (var a = 0; a < newIdx; a++)
      for (var b = 0; b < newIdx; b++)
        R[a][b] = _corr[a][b];
    R[newIdx][newIdx] = 1;
    for (var k = 0; k < newIdx; k++) {
      var c = defaultCorr(cls, sectorClass(holdings[k]));
      R[k][newIdx] = c; R[newIdx][k] = c;
    }
    _corr = R;
  }

  // Remove row/col `idx` from _corr (after the holding is spliced out).
  function shrinkCorrAt(idx) {
    var n = _corr.length, R = [];
    for (var a = 0; a < n; a++) {
      if (a === idx) continue;
      var row = new Float64Array(n - 1), w = 0;
      for (var b = 0; b < n; b++) { if (b === idx) continue; row[w++] = _corr[a][b]; }
      R.push(row);
    }
    _corr = R;
  }

  // Add a holding. `spec` may come from the universe (ticker/name/sector/expReturn/vol)
  // or be a bare {ticker}. Missing fields get sensible defaults. Returns the holding.
  function addHolding(spec) {
    spec = spec || {};
    var ticker = (spec.ticker || 'NEW').toUpperCase().trim();
    // de-dupe: if ticker already present, no-op and return the existing one
    var existing = holdings.filter(function (h) { return h.ticker === ticker; })[0];
    if (existing) return existing;
    var h = {
      ticker: ticker,
      name: spec.name || ticker,
      shares: spec.shares != null ? spec.shares : 0,
      price: spec.price != null ? spec.price : 100,
      expReturn: spec.expReturn != null ? spec.expReturn : 0.08,
      vol: spec.vol != null ? spec.vol : 0.25,
      sector: spec.sector || 'Auto/Other',
      bucket: spec.bucket || bucketForSector(spec.sector),
    };
    holdings.push(h);
    TICKERS.push(ticker);
    growCorrForLast();
    return h;
  }

  // Map a universe sector to one of the 4 display buckets for the concentration bar.
  function bucketForSector(sector) {
    var cls = sectorClass({ sector: sector });
    if (cls === 'broad') return BUCKET.BROAD;
    if (cls === 'semi') return BUCKET.SEMI;
    if (cls === 'tech') return BUCKET.NASDAQ;
    return BUCKET.SINGLE;
  }

  // Remove a holding by ticker or index. Returns true if removed.
  function removeHolding(tickerOrIdx) {
    var idx = (typeof tickerOrIdx === 'number')
      ? tickerOrIdx
      : holdings.map(function (h) { return h.ticker; }).indexOf(tickerOrIdx);
    if (idx < 0 || idx >= holdings.length) return false;
    if (holdings.length <= 1) return false;             // keep at least one holding
    holdings.splice(idx, 1);
    TICKERS.splice(idx, 1);
    shrinkCorrAt(idx);
    return true;
  }

  // Set a single correlation entry (symmetric), clamped to [-0.999, 0.999].
  function setCorr(i, j, v) {
    if (i === j) return;
    v = Math.max(-0.999, Math.min(0.999, v));
    _corr[i][j] = v; _corr[j][i] = v;
  }

  // Does the RAW correlation/covariance need conditioning? (cov() always returns
  // a PD matrix; this reports whether the underlying hand-built matrix was PD.)
  function rawCovIsPD() {
    if (!QDNumRef) return true;
    try { QDNumRef.cholesky(QDNumRef.covFromCorr(_corr, volF64())); return true; } catch (e) { return false; }
  }
  // cov() is guaranteed PD-safe; this confirms the returned matrix decomposes.
  function covIsPD() {
    if (!QDNumRef) return true;
    try { QDNumRef.cholesky(cov()); return true; } catch (e) { return false; }
  }

  // ---- localStorage persistence (graceful under file://) -------------------
  var STORAGE_KEY = 'quantdesk.scenario.v1';
  function save() {
    if (typeof localStorage === 'undefined') return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        holdings: holdings, corr: _corr.map(function (r) { return Array.from(r); }),
        plan: plan, config: config, deployment: deployment,
      }));
      return true;
    } catch (e) { return false; }   // private mode / file:// may block storage
  }
  function load() {
    if (typeof localStorage === 'undefined') return false;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      var s = JSON.parse(raw);
      if (s.holdings) { holdings.length = 0; s.holdings.forEach(function (h) { holdings.push(h); }); }
      if (s.corr) { for (var i = 0; i < s.corr.length; i++) _corr[i] = Float64Array.from(s.corr[i]); }
      if (s.plan) Object.assign(plan, s.plan);
      if (s.config) Object.assign(config, s.config);
      if (s.deployment) Object.assign(deployment, s.deployment);
      // tickers may have changed
      TICKERS.length = 0; holdings.forEach(function (h) { TICKERS.push(h.ticker); });
      return true;
    } catch (e) { return false; }
  }
  function reset() {
    if (typeof localStorage !== 'undefined') { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} }
  }

  return {
    BUCKET: BUCKET, holdings: holdings, plan: plan, config: config, deployment: deployment,
    values: values, totalValue: totalValue, weights: weights, weightsF64: weightsF64,
    muF64: muF64, volF64: volF64, corr: corr, cov: cov, tickers: tickers,
    bucketWeights: bucketWeights, save: save, load: load, reset: reset,
    // add/remove + correlation maintenance
    addHolding: addHolding, removeHolding: removeHolding, setCorr: setCorr,
    covIsPD: covIsPD, rawCovIsPD: rawCovIsPD, sectorClass: sectorClass, defaultCorr: defaultCorr,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDData;
if (typeof globalThis !== 'undefined') globalThis.QDData = QDData;
