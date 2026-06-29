/* Tests for charts.js pure helpers — run under jsc (no DOM; module must load safely). */
(function () {
  'use strict';
  var T = QDTest, C = QDChart;

  T.section('Charts module loads safely without DOM');
  T.ok(typeof C === 'object', 'QDChart defined under jsc');
  T.ok(typeof C.LineFan === 'function', 'LineFan exported');
  T.ok(typeof C.Scatter === 'function', 'Scatter exported');
  T.ok(typeof C.Histogram === 'function', 'Histogram exported');
  T.ok(typeof C.Heatmap === 'function', 'Heatmap exported');
  // calling a chart with no DOM must not throw (returns undefined)
  T.ok(C.LineFan(null, {}, {}) === undefined, 'LineFan no-ops without DOM');

  T.section('niceNum / niceTicks');
  T.close(C.niceNum(10, false), 10, 1e-12, 'niceNum(10) = 10');
  // ticks cover the range and are evenly spaced
  var t = C.niceTicks(0, 95, 6);
  T.ok(t.min <= 0 && t.max >= 95, 'ticks span [0,95]');
  var even = true;
  for (var i = 2; i < t.ticks.length; i++) {
    if (Math.abs((t.ticks[i] - t.ticks[i - 1]) - (t.ticks[i - 1] - t.ticks[i - 2])) > 1e-9) even = false;
  }
  T.ok(even, 'tick spacing is uniform');
  T.ok(t.ticks.length >= 3 && t.ticks.length <= 12, 'reasonable number of ticks (' + t.ticks.length + ')');

  // negative-to-positive range
  var t2 = C.niceTicks(-0.05, 0.18, 6);
  T.ok(t2.min <= -0.05 && t2.max >= 0.18, 'handles negative ranges');
  // degenerate equal range
  var t3 = C.niceTicks(5, 5, 6);
  T.ok(t3.min < 5 && t3.max > 5, 'degenerate range expanded');

  T.section('Formatting');
  T.eq(C.fmtMoney(1500000), '$1.50M', 'fmtMoney millions');
  T.eq(C.fmtMoney(2300), '$2.3K', 'fmtMoney thousands');
  T.eq(C.fmtMoney(950), '$950', 'fmtMoney small');
  T.eq(C.fmtMoney(1.25e9), '$1.25B', 'fmtMoney billions');
  T.eq(C.fmtPct(0.1234, 1), '12.3%', 'fmtPct 1dp');
  T.eq(C.fmtPct(0.05, 0), '5%', 'fmtPct 0dp');

  T.section('scale() maps & inverts');
  var sc = C.scale(0, 100, 0, 500);
  T.close(sc(50), 250, 1e-12, 'scale midpoint');
  T.close(sc(0), 0, 1e-12, 'scale at lo');
  T.close(sc(100), 500, 1e-12, 'scale at hi');
  T.close(sc.invert(250), 50, 1e-12, 'scale inverts');

  T.section('reducedMotion safe without DOM');
  T.ok(C.reducedMotion() === false, 'reducedMotion false in headless');

  // === REGRESSION: scale invert round-trip (LineFan crosshair bug #5) ===
  // The crosshair bug was a domain mismatch: render used a years-domain scale
  // while hover inverted with a step-index scale. The fix unifies on one scale;
  // this asserts the core invariant invert(scale(v)) == v that the fix relies on.
  T.section('Scale invert round-trip (crosshair fix invariant)');
  var yearsScale = C.scale(0, 10, 58, 600);   // years domain → pixels
  for (var v = 0; v <= 10; v += 2.5) {
    T.close(yearsScale.invert(yearsScale(v)), v, 1e-9, 'invert(scale(' + v + ')) = ' + v);
  }
  // The exact scenario the critic measured: with a UNIFIED years-domain scale,
  // inverting a pixel then re-applying the scale lands back at the same pixel —
  // no 320px→80px divergence.
  var spy = 12, steps = 120;
  var xs = C.scale(0, steps / spy, 58, 600);    // canonical years scale (matches charts.js)
  var mousePx = 320;
  var years = xs.invert(mousePx);
  var stepIdx = Math.round(years * spy);
  var crosshairPx = xs(stepIdx / spy);          // charts.js xpx(stepIdx)
  T.close(crosshairPx, mousePx, 3, 'crosshair lands within 3px of mouse (was off by ~240px)');

})();
