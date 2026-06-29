/* Tests for data.js add/remove + correlation maintenance.
   run: jsc test/harness.js js/numerics.js js/quant.js js/universe.js js/data.js test/test_data.js */
(function () {
  'use strict';
  var T = QDTest, N = QDNum, D = QDData;

  // snapshot starting state
  var n0 = D.holdings.length;

  T.section('Initial scenario integrity');
  T.ok(n0 >= 2, 'starts with ≥2 holdings (' + n0 + ')');
  T.eq(D.corr().length, n0, 'corr matrix matches holdings count');
  T.ok(D.covIsPD(), 'initial covariance is positive-definite');
  // symmetry + unit diagonal
  (function () {
    var R = D.corr(), ok = true;
    for (var i = 0; i < R.length; i++) { if (Math.abs(R[i][i] - 1) > 1e-12) ok = false; for (var j = 0; j < R.length; j++) if (Math.abs(R[i][j] - R[j][i]) > 1e-12) ok = false; }
    T.ok(ok, 'corr symmetric with unit diagonal');
  })();

  T.section('addHolding grows the matrix consistently');
  var added = D.addHolding({ ticker: 'JPM', name: 'JPMorgan', sector: 'Financials', expReturn: 0.10, vol: 0.28, shares: 5, price: 200 });
  T.eq(D.holdings.length, n0 + 1, 'holdings count incremented');
  T.eq(D.corr().length, n0 + 1, 'corr grew by one row');
  T.eq(D.corr()[0].length, n0 + 1, 'corr grew by one column');
  T.eq(D.tickers()[D.tickers().length - 1], 'JPM', 'new ticker appended');
  T.ok(D.covIsPD(), 'covariance still PD after add');
  // new row symmetric + unit diagonal
  (function () {
    var R = D.corr(), k = R.length - 1, ok = true;
    if (Math.abs(R[k][k] - 1) > 1e-12) ok = false;
    for (var i = 0; i < R.length; i++) if (Math.abs(R[i][k] - R[k][i]) > 1e-12) ok = false;
    T.ok(ok, 'new row/col symmetric, diagonal 1');
  })();
  // sector-based default correlation: JPM (fin) vs an ETF should be the broad value
  T.ok(D.corr()[D.corr().length - 1].every(function (v) { return v >= -1 && v <= 1; }), 'all new correlations in [-1,1]');

  T.section('addHolding de-dupes');
  var dupCount = D.holdings.length;
  D.addHolding({ ticker: 'JPM' });
  T.eq(D.holdings.length, dupCount, 'adding existing ticker is a no-op');

  T.section('addHolding with bare ticker uses defaults');
  var bare = D.addHolding({ ticker: 'WMT' });
  T.ok(bare.expReturn > 0 && bare.vol > 0, 'bare add gets default return/vol');
  T.eq(bare.shares, 0, 'bare add starts with 0 shares');
  T.ok(D.covIsPD(), 'still PD after bare add');

  T.section('removeHolding shrinks consistently');
  var beforeRemove = D.holdings.length;
  var removed = D.removeHolding('JPM');
  T.ok(removed, 'remove returned true');
  T.eq(D.holdings.length, beforeRemove - 1, 'holdings count decremented');
  T.eq(D.corr().length, beforeRemove - 1, 'corr shrank by one row');
  T.eq(D.corr()[0].length, beforeRemove - 1, 'corr shrank by one column');
  T.ok(D.tickers().indexOf('JPM') < 0, 'JPM removed from tickers');
  T.ok(D.covIsPD(), 'covariance still PD after remove');

  T.section('removeHolding edge cases');
  T.ok(!D.removeHolding('NOTREAL'), 'removing a nonexistent ticker returns false');
  // remove by index
  var byIdxBefore = D.holdings.length;
  T.ok(D.removeHolding(0), 'remove by index works');
  T.eq(D.holdings.length, byIdxBefore - 1, 'count decremented after index remove');

  T.section('setCorr is symmetric & clamped');
  D.setCorr(0, 1, 0.42);
  T.close(D.corr()[0][1], 0.42, 1e-12, 'setCorr sets value');
  T.close(D.corr()[1][0], 0.42, 1e-12, 'setCorr is symmetric');
  D.setCorr(0, 1, 5);
  T.ok(D.corr()[0][1] <= 0.999, 'setCorr clamps above 1');
  D.setCorr(0, 1, -5);
  T.ok(D.corr()[0][1] >= -0.999, 'setCorr clamps below -1');

  T.section('Stress: add many holdings keeps matrix PD & usable');
  var Q = QDQuant;
  for (var s = 0; s < 8; s++) {
    var u = QDUniverse.LIST[s * 7];
    D.addHolding({ ticker: u.ticker, name: u.name, sector: u.sector, expReturn: u.expReturn, vol: u.vol, shares: 1, price: 100 });
  }
  T.ok(D.covIsPD(), 'covariance still PD after bulk add');
  // optimizer runs without throwing on the larger book
  var ran = true;
  try { Q.globalMinVariance(N.shrinkCovConstCorr(D.cov(), 0.4)); Q.maxSharpeLongOnly(D.muF64(), N.shrinkCovConstCorr(D.cov(), 0.4), 0.04); }
  catch (e) { ran = false; }
  T.ok(ran, 'GMV + max-Sharpe run on the expanded book (with shrinkage)');

  T.section('Universe integration');
  T.ok(QDUniverse.count > 200, 'universe has 200+ tickers (' + QDUniverse.count + ')');
  T.ok(QDUniverse.get('AAPL') != null, 'universe.get finds AAPL');
  T.ok(QDUniverse.search('nv', 5).length > 0, 'universe.search returns results');

})();
