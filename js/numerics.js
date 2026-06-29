/*
 * QuantDesk — numerics.js
 * =======================
 * Zero-dependency numerical primitives for the browser AND JavaScriptCore (`jsc`).
 *
 * Loading model (the file:// / no-build constraint):
 *   - Browser: included via <script src="js/numerics.js"></script>. It attaches
 *     `QDNum` to the global scope. NO ES modules (file:// blocks module CORS).
 *   - Headless test: `jsc js/numerics.js test/...` — same global attach works.
 *   - Node-style: module.exports is also set, so `require()` works if Node exists.
 *
 * Everything here is deterministic given a seed, and uses Float64Array internally
 * where it matters for speed and numerical consistency.
 */
var QDNum = (function () {
  'use strict';

  // ----------------------------------------------------------------------------
  // 1. Seedable PRNG — mulberry32. Fast, tiny, good enough for Monte Carlo viz.
  //    Returns a function () -> float in [0, 1). Reproducible given the same seed.
  // ----------------------------------------------------------------------------
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // A small wrapper PRNG object that can produce uniforms and normals and is
  // seedable/reseedable. Uses Marsaglia polar method (cached pair) for normals —
  // avoids Math.sin/cos of Box-Muller and is numerically clean.
  function RNG(seed) {
    if (!(this instanceof RNG)) return new RNG(seed);
    this.seed(seed == null ? 1 : seed);
  }
  RNG.prototype.seed = function (s) {
    this._next = mulberry32(s >>> 0);
    this._spare = null;       // cached normal from the polar method
    this._hasSpare = false;
    return this;
  };
  RNG.prototype.uniform = function () { return this._next(); };
  RNG.prototype.range = function (lo, hi) { return lo + (hi - lo) * this._next(); };
  // Standard normal N(0,1) via Marsaglia polar method.
  RNG.prototype.normal = function () {
    if (this._hasSpare) { this._hasSpare = false; return this._spare; }
    var u, v, s;
    do {
      u = this._next() * 2 - 1;
      v = this._next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    var mul = Math.sqrt(-2 * Math.log(s) / s);
    this._spare = v * mul;
    this._hasSpare = true;
    return u * mul;
  };
  // N(mu, sigma^2)
  RNG.prototype.gauss = function (mu, sigma) { return mu + sigma * this.normal(); };
  // Standard Student-t with `nu` degrees of freedom (fat tails), via the
  // normal / sqrt(chi2/nu) construction. chi2_nu = sum of nu squared normals.
  // NOTE: this has variance nu/(nu-2), NOT 1. For a fat-tailed shock that is
  // directly comparable to a Gaussian shock (same vol), use studentTStandardized.
  RNG.prototype.studentT = function (nu) {
    // Integer dof only: a sum of squared normals is a chi-square with INTEGER
    // dof, so round nu for the chi-square construction (a fractional loop bound
    // would silently use ceil(nu) and misreport the realized dof).
    var k = Math.max(1, Math.round(nu));
    var z = this.normal();
    var chi2 = 0;
    for (var i = 0; i < k; i++) { var n = this.normal(); chi2 += n * n; }
    return z / Math.sqrt(chi2 / k);
  };
  // Unit-variance Student-t: scales by sqrt((nu-2)/nu) so Var = 1 (requires nu>2).
  // This is the correct primitive for fat-tailed return shocks — it keeps the
  // standardization at the source so no downstream caller can forget it.
  RNG.prototype.studentTStandardized = function (nu) {
    if (nu <= 2) throw new Error('QDNum.studentTStandardized requires nu > 2 (variance undefined otherwise)');
    return this.studentT(nu) * Math.sqrt((nu - 2) / nu);
  };

  // ----------------------------------------------------------------------------
  // 2. Streaming statistics — Welford's online mean/variance (numerically stable).
  // ----------------------------------------------------------------------------
  function Welford() {
    if (!(this instanceof Welford)) return new Welford();
    this.n = 0; this.mean = 0; this.M2 = 0;
  }
  Welford.prototype.push = function (x) {
    this.n++;
    var d = x - this.mean;
    this.mean += d / this.n;
    this.M2 += d * (x - this.mean);
    return this;
  };
  Welford.prototype.varianceSample = function () { return this.n > 1 ? this.M2 / (this.n - 1) : 0; };
  Welford.prototype.variancePopulation = function () { return this.n > 0 ? this.M2 / this.n : 0; };
  Welford.prototype.std = function () { return Math.sqrt(this.varianceSample()); };

  // ----------------------------------------------------------------------------
  // 3. Plain array statistics. `ddof` = delta degrees of freedom: 1 = sample, 0 = population.
  // ----------------------------------------------------------------------------
  function mean(xs) {
    var n = xs.length; if (!n) return NaN;
    var s = 0; for (var i = 0; i < n; i++) s += xs[i];
    return s / n;
  }
  function variance(xs, ddof) {
    ddof = (ddof == null) ? 1 : ddof;
    var n = xs.length; if (n - ddof <= 0) return NaN;
    var m = mean(xs), s = 0;
    for (var i = 0; i < n; i++) { var d = xs[i] - m; s += d * d; }
    return s / (n - ddof);
  }
  function std(xs, ddof) { return Math.sqrt(variance(xs, ddof)); }

  // Population skewness and excess kurtosis (used by Cornish-Fisher VaR).
  function skewness(xs) {
    var n = xs.length; if (n < 3) return 0;
    var m = mean(xs), s = std(xs, 0);
    if (s === 0) return 0;
    var acc = 0; for (var i = 0; i < n; i++) { var z = (xs[i] - m) / s; acc += z * z * z; }
    return acc / n;
  }
  function excessKurtosis(xs) {
    var n = xs.length; if (n < 4) return 0;
    var m = mean(xs), s = std(xs, 0);
    if (s === 0) return 0;
    var acc = 0; for (var i = 0; i < n; i++) { var z = (xs[i] - m) / s; acc += z * z * z * z; }
    return acc / n - 3;
  }

  // Bias-corrected (Fisher-Pearson adjusted) sample skewness.
  //   G1 = [n/((n-1)(n-2))] · Σ((x-μ)/s)³ , s = SAMPLE std (ddof=1).
  // Use these for small-n inference (e.g. Cornish-Fisher VaR on monthly data),
  // where the population (÷n) moments are materially biased toward zero.
  function sampleSkewness(xs) {
    var n = xs.length; if (n < 3) return 0;
    var m = mean(xs), s = std(xs, 1);
    if (s === 0) return 0;
    var acc = 0; for (var i = 0; i < n; i++) { var z = (xs[i] - m) / s; acc += z * z * z; }
    return (n / ((n - 1) * (n - 2))) * acc;
  }
  // Bias-corrected sample EXCESS kurtosis (Fisher), matches NumPy/Excel KURT.
  //   G2 = [n(n+1)/((n-1)(n-2)(n-3))]·Σz⁴ − 3(n-1)²/((n-2)(n-3)), z=(x-μ)/s_sample
  function sampleExcessKurtosis(xs) {
    var n = xs.length; if (n < 4) return 0;
    var m = mean(xs), s = std(xs, 1);
    if (s === 0) return 0;
    var acc = 0; for (var i = 0; i < n; i++) { var z = (xs[i] - m) / s; acc += z * z * z * z; }
    var term1 = (n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3)) * acc;
    var term2 = 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3));
    return term1 - term2;
  }

  // Linear-interpolated percentile (q in [0,1]). Sorts a copy; safe for small arrays.
  function quantile(xs, q) {
    var n = xs.length; if (!n) return NaN;
    var a = Array.prototype.slice.call(xs).sort(function (x, y) { return x - y; });
    if (q <= 0) return a[0];
    if (q >= 1) return a[n - 1];
    var pos = (n - 1) * q;
    var lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return a[lo];
    var frac = pos - lo;
    return a[lo] * (1 - frac) + a[hi] * frac;
  }

  // ----------------------------------------------------------------------------
  // 4. Normal distribution helpers.
  //    erf via Abramowitz & Stegun 7.1.26 (max abs error ~1.5e-7).
  // ----------------------------------------------------------------------------
  function erf(x) {
    var sign = x < 0 ? -1 : 1;
    x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return sign * y;
  }
  function normCdf(x, mu, sigma) {
    mu = mu || 0; sigma = (sigma == null) ? 1 : sigma;
    // Degenerate σ=0 → a point mass at mu (step function), avoids divide-by-zero.
    if (sigma === 0) return x < mu ? 0 : (x > mu ? 1 : 0.5);
    return 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)));
  }
  // Inverse standard normal CDF (probit) — Acklam's rational approximation.
  // Achieves ~3e-9 absolute error across the domain (measured against R's qnorm).
  // NOTE: the usual Halley refinement step is deliberately OMITTED — it relies on
  // Φ (normCdf), and our erf is only ~1.5e-7 accurate, so a refinement step here
  // would INCREASE error to ~1e-4 rather than reduce it. The bare rational form
  // is both faster and more accurate given this erf. (Verified empirically.)
  function normInv(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var plow = 0.02425, phigh = 1 - plow, q, r;
    if (p < plow) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
             ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    } else if (p <= phigh) {
      q = p - 0.5; r = q * q;
      return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
             (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
              ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
  }

  // ----------------------------------------------------------------------------
  // 5. Linear algebra (dense, row-major arrays-of-arrays for clarity).
  // ----------------------------------------------------------------------------
  function zeros(n, m) {
    var A = new Array(n);
    for (var i = 0; i < n; i++) { A[i] = new Float64Array(m == null ? n : m); }
    return A;
  }
  function identity(n) {
    var A = zeros(n, n);
    for (var i = 0; i < n; i++) A[i][i] = 1;
    return A;
  }
  function clone2d(A) {
    var n = A.length, B = new Array(n);
    for (var i = 0; i < n; i++) B[i] = Float64Array.from(A[i]);
    return B;
  }
  function matVec(A, x) {
    var n = A.length, m = x.length, y = new Float64Array(n);
    for (var i = 0; i < n; i++) { var s = 0, Ai = A[i]; for (var j = 0; j < m; j++) s += Ai[j] * x[j]; y[i] = s; }
    return y;
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  // x' A x  (quadratic form) — used everywhere for portfolio variance.
  function quadForm(A, x) {
    return dot(x, matVec(A, x));
  }

  // Gauss-Jordan inverse with partial pivoting. Throws on singular matrices.
  function inverse(Ain) {
    var n = Ain.length;
    var A = clone2d(Ain);
    var I = identity(n);
    for (var col = 0; col < n; col++) {
      // partial pivot: find max-abs in this column at/below the diagonal
      var piv = col, maxv = Math.abs(A[col][col]);
      for (var r = col + 1; r < n; r++) {
        var v = Math.abs(A[r][col]);
        if (v > maxv) { maxv = v; piv = r; }
      }
      if (maxv < 1e-14) throw new Error('QDNum.inverse: matrix is singular or near-singular (col ' + col + ')');
      if (piv !== col) {
        var tA = A[piv]; A[piv] = A[col]; A[col] = tA;
        var tI = I[piv]; I[piv] = I[col]; I[col] = tI;
      }
      var pivVal = A[col][col];
      for (var k = 0; k < n; k++) { A[col][k] /= pivVal; I[col][k] /= pivVal; }
      for (var rr = 0; rr < n; rr++) {
        if (rr === col) continue;
        var f = A[rr][col];
        if (f === 0) continue;
        for (var c = 0; c < n; c++) { A[rr][c] -= f * A[col][c]; I[rr][c] -= f * I[col][c]; }
      }
    }
    return I;
  }

  // Cholesky: A = L L'. Requires A symmetric positive-definite. Returns lower L.
  // Throws if a non-positive pivot appears (i.e. A is not SPD).
  function cholesky(A) {
    var n = A.length;
    var L = zeros(n, n);
    for (var i = 0; i < n; i++) {
      for (var j = 0; j <= i; j++) {
        var sum = A[i][j];
        for (var k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
        if (i === j) {
          if (sum <= 0) throw new Error('QDNum.cholesky: matrix not positive-definite at index ' + i + ' (pivot ' + sum + ')');
          L[i][j] = Math.sqrt(sum);
        } else {
          L[i][j] = sum / L[j][j];
        }
      }
    }
    return L;
  }

  // Nudge a symmetric matrix toward positive-definite by inflating the diagonal
  // until Cholesky succeeds. Returns {L, jitter}. Used so correlated MC never
  // crashes on a slightly non-PD covariance estimate.
  function choleskyWithJitter(A, maxTries) {
    maxTries = maxTries || 8;
    var n = A.length;
    // mean of |diagonal| as a positive scale reference for jitter (abs guards
    // against a malformed non-positive-definite input producing negative jitter)
    var diagMean = 0; for (var i = 0; i < n; i++) diagMean += Math.abs(A[i][i]);
    diagMean = (diagMean / n) || 1;
    var jitter = 0;
    for (var attempt = 0; attempt <= maxTries; attempt++) {
      try {
        var B;
        if (jitter === 0) { B = A; }
        else {
          B = clone2d(A);
          for (var d = 0; d < n; d++) B[d][d] += jitter;
        }
        return { L: cholesky(B), jitter: jitter };
      } catch (e) {
        jitter = jitter === 0 ? diagMean * 1e-9 : jitter * 10;
      }
    }
    throw new Error('QDNum.choleskyWithJitter: failed to condition matrix after ' + maxTries + ' tries');
  }

  // Correlate a vector of independent standard normals z into draws with the
  // given Cholesky factor and mean vector: x = mu + L z.
  function correlatedDraw(L, mu, z) {
    var n = L.length, x = new Float64Array(n);
    for (var i = 0; i < n; i++) {
      var s = 0, Li = L[i];
      for (var j = 0; j <= i; j++) s += Li[j] * z[j];   // L is lower-triangular
      x[i] = (mu ? mu[i] : 0) + s;
    }
    return x;
  }

  // ----------------------------------------------------------------------------
  // 6. Covariance / correlation construction.
  // ----------------------------------------------------------------------------
  // Build covariance from a correlation matrix R and a vol vector sigma:
  //   Cov_ij = R_ij * sigma_i * sigma_j
  function covFromCorr(R, sigma) {
    var n = R.length, C = zeros(n, n);
    for (var i = 0; i < n; i++)
      for (var j = 0; j < n; j++)
        C[i][j] = R[i][j] * sigma[i] * sigma[j];
    return C;
  }
  // Extract correlation matrix from covariance.
  function corrFromCov(C) {
    var n = C.length, R = zeros(n, n), s = new Float64Array(n);
    for (var i = 0; i < n; i++) s[i] = Math.sqrt(C[i][i]);
    for (var a = 0; a < n; a++)
      for (var b = 0; b < n; b++) {
        var den = s[a] * s[b];
        R[a][b] = den === 0 ? 0 : C[a][b] / den;
      }
    return R;
  }
  // Sample covariance matrix from a returns matrix `X` shaped [T rows][N cols].
  // ddof=1 (sample). Returns N×N covariance.
  function sampleCov(X, ddof) {
    ddof = (ddof == null) ? 1 : ddof;
    var T = X.length, N = X[0].length;
    var mu = new Float64Array(N);
    for (var t = 0; t < T; t++) for (var i = 0; i < N; i++) mu[i] += X[t][i];
    for (var k = 0; k < N; k++) mu[k] /= T;
    var C = zeros(N, N);
    for (var tt = 0; tt < T; tt++) {
      var row = X[tt];
      for (var a = 0; a < N; a++) {
        var da = row[a] - mu[a];
        for (var b = a; b < N; b++) {
          C[a][b] += da * (row[b] - mu[b]);
        }
      }
    }
    var denom = (T - ddof) > 0 ? (T - ddof) : 1;
    for (var p = 0; p < N; p++)
      for (var q = p; q < N; q++) {
        var v = C[p][q] / denom;
        C[p][q] = v; C[q][p] = v;          // symmetrize
      }
    return C;
  }

  // Ledoit-Wolf style shrinkage toward a CONSTANT-CORRELATION target.
  //   Target F: F_ii = S_ii ; F_ij = rbar·sqrt(S_ii·S_jj), rbar = mean off-diag
  //   sample correlation. Shrunk Σ = δ·F + (1−δ)·S, δ clamped to [0,1].
  // This is the practical fix for the ill-conditioned sample covariance you get
  // from a handful of highly-correlated assets — it pulls the knife-edge
  // optimizer weights back to something sane and keeps Σ invertible.
  function shrinkCovConstCorr(S, delta) {
    var n = S.length;
    delta = clamp(delta == null ? 0.4 : delta, 0, 1);
    var sd = new Float64Array(n);
    for (var i = 0; i < n; i++) sd[i] = Math.sqrt(S[i][i]);
    // average off-diagonal sample correlation
    var sumCorr = 0, cnt = 0;
    for (var a = 0; a < n; a++)
      for (var b = a + 1; b < n; b++) {
        var den = sd[a] * sd[b];
        if (den > 0) { sumCorr += S[a][b] / den; cnt++; }
      }
    var rbar = cnt > 0 ? sumCorr / cnt : 0;
    var out = zeros(n, n);
    for (var p = 0; p < n; p++)
      for (var q = 0; q < n; q++) {
        var F = (p === q) ? S[p][p] : rbar * sd[p] * sd[q];
        out[p][q] = delta * F + (1 - delta) * S[p][q];
      }
    return out;
  }

  // ----------------------------------------------------------------------------
  // 7. Small vector helpers.
  // ----------------------------------------------------------------------------
  function sum(xs) { var s = 0; for (var i = 0; i < xs.length; i++) s += xs[i]; return s; }
  function scale(xs, k) { var y = new Float64Array(xs.length); for (var i = 0; i < xs.length; i++) y[i] = xs[i] * k; return y; }
  function normalizeToOne(xs) {
    var s = sum(xs);
    if (s === 0) return Float64Array.from(xs);
    return scale(xs, 1 / s);
  }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }

  return {
    mulberry32: mulberry32, RNG: RNG, Welford: Welford,
    mean: mean, variance: variance, std: std,
    skewness: skewness, excessKurtosis: excessKurtosis,
    sampleSkewness: sampleSkewness, sampleExcessKurtosis: sampleExcessKurtosis,
    quantile: quantile,
    erf: erf, normCdf: normCdf, normInv: normInv,
    zeros: zeros, identity: identity, clone2d: clone2d, matVec: matVec, dot: dot,
    quadForm: quadForm, inverse: inverse, cholesky: cholesky,
    choleskyWithJitter: choleskyWithJitter, correlatedDraw: correlatedDraw,
    covFromCorr: covFromCorr, corrFromCov: corrFromCov, sampleCov: sampleCov,
    shrinkCovConstCorr: shrinkCovConstCorr,
    sum: sum, scale: scale, normalizeToOne: normalizeToOne, clamp: clamp,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDNum;
if (typeof globalThis !== 'undefined') globalThis.QDNum = QDNum;
