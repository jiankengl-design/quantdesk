/*
 * QuantDesk — charts.js
 * =====================
 * Zero-dependency Canvas 2D charting. No D3, no Chart.js. Browser-only (guards
 * so it loads harmlessly under jsc, where there is no document/canvas).
 *
 * Charts provided:
 *   QDChart.LineFan   — Monte Carlo percentile fan (shaded bands + median line)
 *   QDChart.Scatter   — efficient frontier cloud + frontier line + highlights
 *   QDChart.Histogram — return / outcome distribution
 *   QDChart.Heatmap   — correlation matrix
 *
 * Shared features: devicePixelRatio crispness, "nice number" axis ticks,
 * data→pixel mapping, mouse hover tooltips with hit-testing, and entrance
 * animations that respect prefers-reduced-motion.
 */
var QDChart = (function () {
  'use strict';

  var hasDOM = (typeof document !== 'undefined' && typeof window !== 'undefined');

  // --- prefers-reduced-motion ------------------------------------------------
  function reducedMotion() {
    if (!hasDOM || !window.matchMedia) return false;
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch (e) { return false; }
  }

  // --- "nice numbers" axis algorithm (Heckbert) ------------------------------
  function niceNum(range, round) {
    var exp = Math.floor(Math.log(range) / Math.LN10);
    var frac = range / Math.pow(10, exp);
    var nf;
    if (round) {
      if (frac < 1.5) nf = 1; else if (frac < 3) nf = 2; else if (frac < 7) nf = 5; else nf = 10;
    } else {
      if (frac <= 1) nf = 1; else if (frac <= 2) nf = 2; else if (frac <= 5) nf = 5; else nf = 10;
    }
    return nf * Math.pow(10, exp);
  }
  // Returns {min, max, step, ticks:[...]} covering [lo,hi] with ~maxTicks ticks.
  function niceTicks(lo, hi, maxTicks) {
    maxTicks = maxTicks || 6;
    if (lo === hi) { lo -= 0.5; hi += 0.5; }
    var range = niceNum(hi - lo, false);
    var step = niceNum(range / (maxTicks - 1), true);
    var niceMin = Math.floor(lo / step) * step;
    var niceMax = Math.ceil(hi / step) * step;
    var ticks = [];
    // guard against fp accumulation
    var n = Math.round((niceMax - niceMin) / step);
    for (var i = 0; i <= n; i++) ticks.push(niceMin + i * step);
    return { min: niceMin, max: niceMax, step: step, ticks: ticks };
  }

  // --- formatting helpers ----------------------------------------------------
  function fmtMoney(v) {
    var abs = Math.abs(v);
    if (abs >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    if (abs >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
    return '$' + v.toFixed(0);
  }
  function fmtPct(v, dp) { return (v * 100).toFixed(dp == null ? 1 : dp) + '%'; }

  // --- base setup: HiDPI canvas + theme --------------------------------------
  var THEME = {
    bg: '#0a0e14',
    panel: '#0f1620',
    grid: '#1c2733',
    gridStrong: '#2a3947',
    axis: '#5b6b7b',
    text: '#c9d4df',
    textDim: '#7d8b99',
    accent: '#4ea1ff',
    accent2: '#b48cff',
    pos: '#3fb950',          // semantic "up" — overwritten by setPalette()
    neg: '#f0506e',          // semantic "down"
    gold: '#e3b341',
    fanBands: ['rgba(78,161,255,0.10)', 'rgba(78,161,255,0.18)'],
    fontMono: '11px ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    fontSans: '12px -apple-system, system-ui, "Segoe UI", Roboto, sans-serif',
  };

  // Two semantic palettes. Default is colorblind-safe (Okabe-Ito-derived):
  // blue = up, amber = down — distinguishable under deuteranopia/protanopia,
  // where classic green/red collapse to the same hue. The UI can flip to
  // 'classic' for users who prefer the traditional convention.
  var PALETTES = {
    cbSafe:  { pos: '#4da3ff', neg: '#f0883e' },
    classic: { pos: '#3fb950', neg: '#f0506e' },
  };
  function setPalette(name) {
    var p = PALETTES[name] || PALETTES.cbSafe;
    THEME.pos = p.pos; THEME.neg = p.neg;
    THEME.posBand = 'rgba(' + hexToRgb(p.pos) + ',0.55)';
    THEME.negBand = 'rgba(' + hexToRgb(p.neg) + ',0.55)';
    return THEME;
  }
  function hexToRgb(hex) {
    var h = hex.replace('#', '');
    return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)].join(',');
  }
  setPalette('cbSafe');     // colorblind-safe by default

  function setupCanvas(canvas) {
    var dpr = (hasDOM && window.devicePixelRatio) ? window.devicePixelRatio : 1;
    var rect = canvas.getBoundingClientRect();
    var cssW = rect.width || canvas.clientWidth || 600;
    var cssH = rect.height || canvas.clientHeight || 320;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);   // 1 unit = 1 css px
    return { ctx: ctx, w: cssW, h: cssH, dpr: dpr };
  }

  // Linear scale factory: maps data domain → pixel range.
  function scale(d0, d1, p0, p1) {
    var m = (p1 - p0) / ((d1 - d0) || 1);
    function f(x) { return p0 + (x - d0) * m; }
    f.invert = function (px) { return d0 + (px - p0) / m; };
    return f;
  }

  // Easing for entrance animation.
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // Generic animation runner; calls draw(progress in [0,1]) until done.
  // Falls back to a single final-frame paint when reduced-motion is set, when
  // duration is 0, or when requestAnimationFrame is unavailable — so the chart
  // always renders even in non-animating environments.
  //
  // `canvas` (optional) keys the loop: starting a new animation on the same
  // canvas CANCELS the previous one, so repeated re-renders (slider drags, tab
  // switches, resizes) never stack overlapping rAF loops. Returns a cancel fn.
  var _rafByCanvas = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function animate(durationMs, draw, canvas) {
    var raf = (hasDOM && typeof window.requestAnimationFrame === 'function') ? window.requestAnimationFrame : null;
    var caf = (hasDOM && typeof window.cancelAnimationFrame === 'function') ? window.cancelAnimationFrame : null;
    // cancel any in-flight loop on this canvas before starting/painting anew
    if (canvas && _rafByCanvas && _rafByCanvas.has(canvas)) {
      var prev = _rafByCanvas.get(canvas);
      if (prev && caf) caf(prev.id);
      if (prev) prev.cancelled = true;
    }
    if (!hasDOM || !raf || reducedMotion() || durationMs <= 0) { draw(1); return function () {}; }
    var token = { id: 0, cancelled: false };
    var start = null;
    function frame(ts) {
      if (token.cancelled) return;
      if (start === null) start = ts;
      var t = Math.min(1, (ts - start) / durationMs);
      draw(easeOutCubic(t));
      if (t < 1) token.id = raf(frame);
    }
    token.id = raf(frame);
    if (canvas && _rafByCanvas) _rafByCanvas.set(canvas, token);
    return function () { token.cancelled = true; if (caf) caf(token.id); };
  }

  // Attach a tooltip div lazily (shared across charts).
  var _tooltip = null;
  function tooltip() {
    if (!hasDOM) return null;
    if (_tooltip) return _tooltip;
    var d = document.createElement('div');
    d.className = 'qd-tooltip';
    d.style.cssText = 'position:fixed;pointer-events:none;z-index:9999;display:none;' +
      'background:#131c27;border:1px solid #2a3947;border-radius:6px;padding:6px 9px;' +
      'font:11px ui-monospace,Menlo,monospace;color:#c9d4df;box-shadow:0 6px 18px rgba(0,0,0,0.5);' +
      'white-space:nowrap;line-height:1.45;';
    document.body.appendChild(d);
    _tooltip = d;
    return d;
  }
  function showTip(html, clientX, clientY) {
    var t = tooltip(); if (!t) return;
    t.innerHTML = html;
    t.style.display = 'block';
    // position, flipping near right/bottom edges
    var pad = 14, tw = t.offsetWidth, th = t.offsetHeight;
    var x = clientX + pad, y = clientY + pad;
    if (x + tw > window.innerWidth) x = clientX - tw - pad;
    if (y + th > window.innerHeight) y = clientY - th - pad;
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  function hideTip() { var t = tooltip(); if (t) t.style.display = 'none'; }

  // Common margins.
  function margins(m) { return Object.assign({ top: 16, right: 18, bottom: 34, left: 58 }, m || {}); }

  // Draw axes + grid given scales. opts: {xTicks, yTicks, xFmt, yFmt, xLabel, yLabel}
  function drawFrame(ctx, w, h, M, xs, ys, xt, yt, opts) {
    opts = opts || {};
    var plotL = M.left, plotR = w - M.right, plotT = M.top, plotB = h - M.bottom;
    // grid
    ctx.lineWidth = 1;
    ctx.font = THEME.fontMono;
    ctx.textBaseline = 'middle';
    // y grid + labels
    ctx.textAlign = 'right';
    for (var i = 0; i < yt.ticks.length; i++) {
      var yv = yt.ticks[i];
      if (yv < ys.invert(plotB) - 1e-9 || yv > ys.invert(plotT) + 1e-9) { /* still draw within range */ }
      var py = ys(yv);
      if (py < plotT - 0.5 || py > plotB + 0.5) continue;
      ctx.strokeStyle = THEME.grid;
      ctx.beginPath(); ctx.moveTo(plotL, py); ctx.lineTo(plotR, py); ctx.stroke();
      ctx.fillStyle = THEME.textDim;
      ctx.fillText((opts.yFmt ? opts.yFmt(yv) : String(yv)), plotL - 8, py);
    }
    // x grid + labels
    ctx.textAlign = 'center';
    for (var j = 0; j < xt.ticks.length; j++) {
      var xv = xt.ticks[j];
      var px = xs(xv);
      if (px < plotL - 0.5 || px > plotR + 0.5) continue;
      ctx.strokeStyle = THEME.grid;
      ctx.beginPath(); ctx.moveTo(px, plotT); ctx.lineTo(px, plotB); ctx.stroke();
      ctx.fillStyle = THEME.textDim;
      ctx.textBaseline = 'top';
      ctx.fillText((opts.xFmt ? opts.xFmt(xv) : String(xv)), px, plotB + 7);
      ctx.textBaseline = 'middle';
    }
    // axis border
    ctx.strokeStyle = THEME.axis;
    ctx.strokeRect(plotL, plotT, plotR - plotL, plotB - plotT);
    // axis labels
    ctx.fillStyle = THEME.text;
    ctx.font = THEME.fontSans;
    if (opts.xLabel) { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(opts.xLabel, (plotL + plotR) / 2, h - 2); }
    if (opts.yLabel) {
      ctx.save(); ctx.translate(12, (plotT + plotB) / 2); ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(opts.yLabel, 0, 0); ctx.restore();
    }
    return { plotL: plotL, plotR: plotR, plotT: plotT, plotB: plotB };
  }

  // ===========================================================================
  // 1. LINE FAN — Monte Carlo percentile bands.
  //    series: { fan: {10:[],25:[],50:[],75:[],90:[]}, stepsPerYear, totalSteps }
  //    opts:   { yFmt, target, targetLabel, xLabelYears }
  // ===========================================================================
  function LineFan(canvas, sim, opts) {
    if (!hasDOM) return;
    opts = opts || {};
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    var M = margins(opts.margins);
    var steps = sim.totalSteps, spy = sim.stepsPerYear;
    var fan = sim.fan;

    // y-domain from p10 lowest to p90 highest (with the target included).
    var lo = Infinity, hi = -Infinity;
    var lowB = fan[10], highB = fan[90];
    for (var i = 0; i <= steps; i++) { if (lowB[i] < lo) lo = lowB[i]; if (highB[i] > hi) hi = highB[i]; }
    if (opts.target) hi = Math.max(hi, opts.target);
    lo = Math.min(lo, 0);
    var yt = niceTicks(lo, hi, 6);
    var xt = niceTicks(0, steps / spy, 6);
    // ONE canonical x-scale, in YEARS domain, used by render, drawFrame, hover
    // inversion, and the crosshair alike. (Previously render used a years scale
    // while the crosshair used a step-index scale — a coordinate mismatch that
    // drew the crosshair at the wrong x.)
    var xs = scale(0, steps / spy, M.left, w - M.right);
    var ys = scale(yt.min, yt.max, h - M.bottom, M.top);

    function xpx(stepIdx) { return xs(stepIdx / spy); }   // step index → years → px

    function render(progress) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = THEME.panel; ctx.fillRect(0, 0, w, h);
      var fr = drawFrame(ctx, w, h, M, xs, ys, xt, yt, {
        yFmt: opts.yFmt || fmtMoney, xFmt: function (v) { return v.toFixed(0) + 'y'; },
        xLabel: 'Years', yLabel: opts.yLabel || 'Net worth',
      });
      var nVisible = Math.max(1, Math.floor((steps + 1) * progress));

      // shaded bands: 10–90 (outer) and 25–75 (inner)
      function band(loArr, hiArr, fill) {
        ctx.beginPath();
        for (var k = 0; k < nVisible; k++) { var x = xpx(k); var y = ys(hiArr[k]); if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        for (var k2 = nVisible - 1; k2 >= 0; k2--) { ctx.lineTo(xpx(k2), ys(loArr[k2])); }
        ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
      }
      band(fan[10], fan[90], THEME.fanBands[0]);
      band(fan[25], fan[75], THEME.fanBands[1]);

      // median line
      function line(arr, color, width) {
        ctx.beginPath();
        for (var k = 0; k < nVisible; k++) { var x = xpx(k), y = ys(arr[k]); if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
      }
      line(fan[50], THEME.accent, 2);
      line(fan[90], THEME.posBand, 1);
      line(fan[10], THEME.negBand, 1);

      // target line
      if (opts.target) {
        var ty = ys(opts.target);
        ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = THEME.gold; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(M.left, ty); ctx.lineTo(w - M.right, ty); ctx.stroke(); ctx.restore();
        ctx.fillStyle = THEME.gold; ctx.font = THEME.fontMono; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText((opts.targetLabel || 'Target') + ' ' + fmtMoney(opts.target), M.left + 6, ty - 3);
      }
    }

    animate(opts.animate === false ? 0 : 900, render, canvas);

    // hover: nearest step, show all percentiles. Invert through the SAME xs
    // (years domain) the renderer uses, then map years → step index.
    canvas.onmousemove = function (ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var years = xs.invert(mx);
      var stepIdx = Math.round(years * spy);
      if (stepIdx < 0) stepIdx = 0; if (stepIdx > steps) stepIdx = steps;
      if (mx < M.left - 2 || mx > w - M.right + 2) { hideTip(); render(1); return; }
      var yr = (stepIdx / spy).toFixed(1);
      var html = '<b>Year ' + yr + '</b><br>' +
        'P90 ' + fmtMoney(fan[90][stepIdx]) + '<br>' +
        'P75 ' + fmtMoney(fan[75][stepIdx]) + '<br>' +
        '<span style="color:#4ea1ff">P50 ' + fmtMoney(fan[50][stepIdx]) + '</span><br>' +
        'P25 ' + fmtMoney(fan[25][stepIdx]) + '<br>' +
        'P10 ' + fmtMoney(fan[10][stepIdx]);
      showTip(html, ev.clientX, ev.clientY);
      // redraw + crosshair (crosshair x uses the canonical xs at this step's years)
      render(1);
      var cx = xpx(stepIdx);
      ctx.save(); ctx.strokeStyle = 'rgba(201,212,223,0.25)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(cx, M.top); ctx.lineTo(cx, h - M.bottom); ctx.stroke(); ctx.restore();
      ctx.fillStyle = THEME.accent;
      ctx.beginPath(); ctx.arc(cx, ys(fan[50][stepIdx]), 3.5, 0, Math.PI * 2); ctx.fill();
    };
    canvas.onmouseleave = function () { hideTip(); render(1); };
    return { redraw: function () { render(1); } };
  }

  // ===========================================================================
  // 2. SCATTER — efficient frontier. cloud points + frontier line + highlights.
  //    data: { cloud:[{vol,ret,sharpe}], frontier:[{vol,ret}], points:[{vol,ret,label,color}] }
  // ===========================================================================
  function Scatter(canvas, data, opts) {
    if (!hasDOM) return;
    opts = opts || {};
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    var M = margins(opts.margins);
    var cloud = data.cloud || [], frontier = data.frontier || [], pts = data.points || [];

    var lo = Infinity, hiX = -Infinity, loY = Infinity, hiY = -Infinity;
    function expand(p) { if (p.vol < lo) lo = p.vol; if (p.vol > hiX) hiX = p.vol; if (p.ret < loY) loY = p.ret; if (p.ret > hiY) hiY = p.ret; }
    cloud.forEach(expand); frontier.forEach(expand); pts.forEach(expand);
    if (!isFinite(lo)) { lo = 0; hiX = 0.4; loY = 0; hiY = 0.2; }
    var xt = niceTicks(Math.min(0, lo), hiX, 6);
    var yt = niceTicks(loY, hiY, 6);
    var xs = scale(xt.min, xt.max, M.left, w - M.right);
    var ys = scale(yt.min, yt.max, h - M.bottom, M.top);

    // color cloud by Sharpe (blue→gold)
    var maxSh = 0; cloud.forEach(function (c) { if (c.sharpe > maxSh) maxSh = c.sharpe; });
    function sharpeColor(sh) {
      var t = maxSh > 0 ? Math.max(0, Math.min(1, sh / maxSh)) : 0;
      var r = Math.round(78 + t * (227 - 78));
      var g = Math.round(161 + t * (179 - 161));
      var b = Math.round(255 + t * (65 - 255));
      return 'rgba(' + r + ',' + g + ',' + b + ',0.5)';
    }

    function render(progress) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = THEME.panel; ctx.fillRect(0, 0, w, h);
      drawFrame(ctx, w, h, M, xs, ys, xt, yt, {
        xFmt: function (v) { return fmtPct(v, 0); }, yFmt: function (v) { return fmtPct(v, 0); },
        xLabel: 'Volatility (annual σ)', yLabel: 'Expected return',
      });
      // cloud
      var nc = Math.floor(cloud.length * progress);
      for (var i = 0; i < nc; i++) {
        var c = cloud[i];
        ctx.fillStyle = sharpeColor(c.sharpe);
        ctx.beginPath(); ctx.arc(xs(c.vol), ys(c.ret), 2.2, 0, Math.PI * 2); ctx.fill();
      }
      // frontier line
      if (frontier.length > 1) {
        ctx.beginPath();
        for (var f = 0; f < frontier.length; f++) { var x = xs(frontier[f].vol), y = ys(frontier[f].ret); if (f === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.strokeStyle = THEME.text; ctx.lineWidth = 2; ctx.stroke();
      }
      // highlighted points
      for (var p = 0; p < pts.length; p++) {
        var pt = pts[p];
        var px = xs(pt.vol), py = ys(pt.ret);
        ctx.fillStyle = pt.color || THEME.gold;
        ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#0a0e14'; ctx.lineWidth = 2; ctx.stroke();
        if (pt.label) {
          ctx.fillStyle = THEME.text; ctx.font = THEME.fontMono; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(pt.label, px + 10, py);
        }
      }
    }
    animate(opts.animate === false ? 0 : 700, render, canvas);

    // hover over cloud / highlights
    var allHover = cloud.concat(pts);
    canvas.onmousemove = function (ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      var best = null, bestD = 64;   // 8px radius²
      for (var i = 0; i < allHover.length; i++) {
        var dx = xs(allHover[i].vol) - mx, dy = ys(allHover[i].ret) - my;
        var d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = allHover[i]; }
      }
      if (!best) { hideTip(); return; }
      var html = (best.label ? '<b>' + best.label + '</b><br>' : '') +
        'Return ' + fmtPct(best.ret, 1) + '<br>Vol ' + fmtPct(best.vol, 1) +
        '<br>Sharpe ' + (best.sharpe != null ? best.sharpe.toFixed(2) : '—');
      showTip(html, ev.clientX, ev.clientY);
    };
    canvas.onmouseleave = hideTip;
    return { redraw: function () { render(1); } };
  }

  // ===========================================================================
  // 3. HISTOGRAM — distribution of values (e.g. MC final outcomes).
  // ===========================================================================
  function Histogram(canvas, values, opts) {
    if (!hasDOM) return;
    opts = opts || {};
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    var M = margins(Object.assign({ left: 52 }, opts.margins));
    var bins = opts.bins || 40;

    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < values.length; i++) { var v = values[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (lo === hi) { hi = lo + 1; }
    // clip extreme right tail for readability (99th pct) if requested
    if (opts.clipP99) { var sorted = Array.prototype.slice.call(values).sort(function (a, b) { return a - b; }); hi = sorted[Math.floor(sorted.length * 0.99)]; }
    var width = (hi - lo) / bins;
    var counts = new Array(bins).fill(0);
    for (var j = 0; j < values.length; j++) {
      var b = Math.floor((values[j] - lo) / width);
      if (b < 0) b = 0; if (b >= bins) b = bins - 1;
      counts[b]++;
    }
    var maxCount = 0; for (var k = 0; k < bins; k++) if (counts[k] > maxCount) maxCount = counts[k];

    var xt = niceTicks(lo, hi, 6);
    var yt = niceTicks(0, maxCount, 5);
    var xs = scale(lo, hi, M.left, w - M.right);
    var ys = scale(0, yt.max, h - M.bottom, M.top);

    function render(progress) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = THEME.panel; ctx.fillRect(0, 0, w, h);
      drawFrame(ctx, w, h, M, xs, ys, xt, yt, {
        xFmt: opts.xFmt || fmtMoney, yFmt: function (v) { return v.toFixed(0); },
        xLabel: opts.xLabel || 'Outcome', yLabel: 'Frequency',
      });
      var bw = (xs(lo + width) - xs(lo));
      for (var i = 0; i < bins; i++) {
        var x = xs(lo + i * width);
        var barH = (ys(0) - ys(counts[i])) * progress;
        // color: below target reddish, above greenish if target set
        var mid = lo + (i + 0.5) * width;
        ctx.fillStyle = opts.target != null
          ? (mid >= opts.target ? 'rgba(' + hexToRgb(THEME.pos) + ',0.72)' : 'rgba(' + hexToRgb(THEME.neg) + ',0.62)')
          : THEME.accent;
        ctx.fillRect(x + 0.5, ys(0) - barH, Math.max(1, bw - 1), barH);
      }
      // median + target markers. `row` staggers the label vertically so two
      // nearby markers (e.g. median ≈ target ≈ 0) don't overprint each other.
      function vline(val, color, label, row) {
        if (val == null || val < lo || val > hi) return;
        var px = xs(val);
        ctx.save(); ctx.strokeStyle = color; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(px, M.top); ctx.lineTo(px, h - M.bottom); ctx.stroke(); ctx.restore();
        ctx.fillStyle = color; ctx.font = THEME.fontMono; ctx.textBaseline = 'top';
        // nudge the label left/right of its line and onto its own row to avoid collisions
        var nearEdgeRight = px > w - M.right - 40;
        ctx.textAlign = nearEdgeRight ? 'right' : 'left';
        var dx = nearEdgeRight ? -4 : 4;
        ctx.fillText(label, px + dx, M.top + 2 + (row || 0) * 14);
      }
      vline(opts.median, THEME.accent2, 'median', 0);
      vline(opts.target, THEME.gold, 'target', 1);
    }
    animate(opts.animate === false ? 0 : 650, render, canvas);

    canvas.onmousemove = function (ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left;
      var val = xs.invert(mx);
      var b = Math.floor((val - lo) / width);
      if (b < 0 || b >= bins) { hideTip(); return; }
      var binLo = lo + b * width, binHi = binLo + width;
      var pct = (counts[b] / values.length * 100).toFixed(1);
      showTip('<b>' + (opts.xFmt || fmtMoney)(binLo) + '–' + (opts.xFmt || fmtMoney)(binHi) + '</b><br>' +
        counts[b] + ' paths (' + pct + '%)', ev.clientX, ev.clientY);
    };
    canvas.onmouseleave = hideTip;
    return { redraw: function () { render(1); } };
  }

  // ===========================================================================
  // 4. HEATMAP — correlation matrix. R is N×N in [-1,1]; labels length N.
  // ===========================================================================
  function Heatmap(canvas, R, labels, opts) {
    if (!hasDOM) return;
    opts = opts || {};
    var s = setupCanvas(canvas), ctx = s.ctx, w = s.w, h = s.h;
    var n = R.length;
    var M = { top: 56, right: 16, bottom: 16, left: 56 };
    var gridW = w - M.left - M.right, gridH = h - M.top - M.bottom;
    var cell = Math.min(gridW / n, gridH / n);
    var ox = M.left, oy = M.top;

    // diverging color: -1 red → 0 dark → +1 blue
    function corrColor(v) {
      v = Math.max(-1, Math.min(1, v));
      if (v >= 0) {
        var t = v;
        return 'rgb(' + Math.round(15 + (78 - 15) * (1 - t)) + ',' + Math.round(22 + (161 - 22) * t * 0.6 + (22) * 0) + ',' + Math.round(32 + (255 - 32) * t) + ')';
      } else {
        var u = -v;
        return 'rgb(' + Math.round(15 + (240 - 15) * u) + ',' + Math.round(22 + (80 - 22) * u * 0.4) + ',' + Math.round(32 + (110 - 32) * u * 0.4) + ')';
      }
    }

    function render(progress) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = THEME.panel; ctx.fillRect(0, 0, w, h);
      ctx.font = THEME.fontMono;
      var reveal = Math.floor(n * n * progress);
      var drawn = 0;
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) {
          if (drawn++ > reveal) break;
          var x = ox + j * cell, y = oy + i * cell;
          ctx.fillStyle = corrColor(R[i][j]);
          ctx.fillRect(x, y, cell - 1.5, cell - 1.5);
          // value text if cell big enough
          if (cell >= 30) {
            ctx.fillStyle = Math.abs(R[i][j]) > 0.55 ? '#ffffff' : THEME.textDim;
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(R[i][j].toFixed(2), x + cell / 2, y + cell / 2);
          }
        }
      }
      // labels
      ctx.fillStyle = THEME.text; ctx.font = THEME.fontMono;
      for (var k = 0; k < n; k++) {
        // left (rows)
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(labels[k], ox - 6, oy + k * cell + cell / 2);
        // top (cols), rotated
        ctx.save(); ctx.translate(ox + k * cell + cell / 2, oy - 6); ctx.rotate(-Math.PI / 4);
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(labels[k], 0, 0); ctx.restore();
      }
    }
    animate(opts.animate === false ? 0 : 600, render, canvas);

    canvas.onmousemove = function (ev) {
      var rect = canvas.getBoundingClientRect();
      var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      var j = Math.floor((mx - ox) / cell), i = Math.floor((my - oy) / cell);
      if (i < 0 || j < 0 || i >= n || j >= n) { hideTip(); return; }
      showTip('<b>' + labels[i] + ' × ' + labels[j] + '</b><br>ρ = ' + R[i][j].toFixed(3), ev.clientX, ev.clientY);
    };
    canvas.onmouseleave = hideTip;
    return { redraw: function () { render(1); } };
  }

  return {
    THEME: THEME, niceTicks: niceTicks, niceNum: niceNum,
    fmtMoney: fmtMoney, fmtPct: fmtPct, scale: scale, reducedMotion: reducedMotion,
    setPalette: setPalette, PALETTES: PALETTES,
    LineFan: LineFan, Scatter: Scatter, Histogram: Histogram, Heatmap: Heatmap,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDChart;
if (typeof globalThis !== 'undefined') globalThis.QDChart = QDChart;
