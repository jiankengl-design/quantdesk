/*
 * QuantDesk — micro test harness (zero dependencies)
 * ---------------------------------------------------
 * Runs in JavaScriptCore (`jsc`) headless AND in the browser.
 * - jsc has `print` but no `console`; the browser has `console` but no `print`.
 *   We normalize to a single `emit()`.
 * - Dual export: attaches to globalThis (for <script> / jsc) and module.exports (Node-style).
 *
 * Usage:
 *   const t = QDTest;
 *   t.eq(actual, expected, 'label');          // strict-ish equality
 *   t.close(actual, expected, 1e-9, 'label'); // float compare with tolerance
 *   t.ok(cond, 'label');
 *   t.throws(fn, 'label');
 *   t.section('Linear algebra');
 *   t.report();  // prints summary, returns exit-intent boolean (true = all passed)
 */
var QDTest = (function () {
  'use strict';

  var hasPrint = (typeof print === 'function');
  var hasConsole = (typeof console !== 'undefined' && typeof console.log === 'function');
  function emit(line) {
    if (hasConsole) console.log(line);
    else if (hasPrint) print(line);
  }

  var state = { passed: 0, failed: 0, failures: [], currentSection: '(root)' };

  // ANSI colors only when not in a browser (jsc terminal); harmless if unsupported.
  var C = hasConsole && typeof window !== 'undefined'
    ? { g: '', r: '', y: '', dim: '', x: '' }                       // browser: skip codes
    : { g: '[32m', r: '[31m', y: '[33m', dim: '[2m', x: '[0m' };

  function fmt(v) {
    if (v instanceof Float64Array || Array.isArray(v)) {
      var a = [];
      for (var i = 0; i < v.length && i < 8; i++) a.push(round(v[i]));
      return '[' + a.join(', ') + (v.length > 8 ? ', …' : '') + ']';
    }
    if (typeof v === 'number') return String(round(v));
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }
  function round(n) {
    if (typeof n !== 'number' || !isFinite(n)) return n;
    return Math.round(n * 1e10) / 1e10;
  }

  function record(ok, label, detail) {
    if (ok) {
      state.passed++;
      emit('  ' + C.g + '✓' + C.x + ' ' + label);
    } else {
      state.failed++;
      var msg = '  ' + C.r + '✗' + C.x + ' ' + label + (detail ? '  ' + C.dim + detail + C.x : '');
      emit(msg);
      state.failures.push(state.currentSection + ' › ' + label + (detail ? '  (' + detail + ')' : ''));
    }
  }

  function section(name) {
    state.currentSection = name;
    emit('\n' + C.y + '▸ ' + name + C.x);
  }

  function ok(cond, label) { record(!!cond, label, cond ? '' : 'expected truthy, got ' + fmt(cond)); }

  function eq(actual, expected, label) {
    var same = (actual === expected) ||
      (typeof actual === 'number' && typeof expected === 'number' &&
       isNaN(actual) && isNaN(expected));
    record(same, label, same ? '' : 'got ' + fmt(actual) + ', want ' + fmt(expected));
  }

  function close(actual, expected, tol, label) {
    tol = (tol == null) ? 1e-9 : tol;
    var d = Math.abs(actual - expected);
    var pass = d <= tol || (isFinite(actual) && isFinite(expected) &&
               d <= tol * Math.max(Math.abs(actual), Math.abs(expected)));
    record(pass, label, pass ? '' : 'got ' + fmt(actual) + ', want ' + fmt(expected) + ' (Δ=' + fmt(d) + ', tol=' + tol + ')');
  }

  // Element-wise vector closeness.
  function vclose(actual, expected, tol, label) {
    tol = (tol == null) ? 1e-9 : tol;
    if (!actual || actual.length !== expected.length) {
      record(false, label, 'length ' + (actual ? actual.length : 'null') + ' != ' + expected.length);
      return;
    }
    var worst = 0, idx = -1;
    for (var i = 0; i < expected.length; i++) {
      var d = Math.abs(actual[i] - expected[i]);
      if (d > worst) { worst = d; idx = i; }
    }
    var pass = worst <= tol;
    record(pass, label, pass ? '' : 'max Δ=' + fmt(worst) + ' at i=' + idx + '  got ' + fmt(actual) + ' want ' + fmt(expected));
  }

  function throws(fn, label) {
    var threw = false;
    try { fn(); } catch (e) { threw = true; }
    record(threw, label, threw ? '' : 'expected a throw, none occurred');
  }

  function report() {
    var total = state.passed + state.failed;
    emit('\n' + '─'.repeat(48));
    var head = state.failed === 0
      ? C.g + 'ALL PASSED' + C.x
      : C.r + state.failed + ' FAILED' + C.x;
    emit(head + '  ' + C.dim + '(' + state.passed + '/' + total + ' assertions)' + C.x);
    if (state.failed) {
      emit(C.r + '\nFailures:' + C.x);
      for (var i = 0; i < state.failures.length; i++) emit('  • ' + state.failures[i]);
    }
    emit('');
    return state.failed === 0;
  }

  return {
    section: section, ok: ok, eq: eq, close: close, vclose: vclose,
    throws: throws, report: report, emit: emit,
    _state: state,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDTest;
if (typeof globalThis !== 'undefined') globalThis.QDTest = QDTest;
