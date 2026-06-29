/*
 * QuantDesk — prices.js
 * =====================
 * OPTIONAL live-price refresh. Attached to global QDPrices.
 *
 * Honest constraints (stated loudly because they matter):
 *   - QuantDesk's core value is being 100% offline. Live prices are a bonus that
 *     only works when the page is served over http(s) AND the machine is online.
 *   - From file://, browsers block cross-origin fetches (the response is opaque /
 *     the request fails with a CORS "null origin" error). We DETECT that and tell
 *     the user instead of failing silently.
 *   - We use Stooq's keyless CSV endpoint (no API key, permissive CORS). If it's
 *     unreachable, times out, or returns junk, we keep the user's current prices.
 *
 * Nothing here ever runs unless the user explicitly clicks "Refresh prices", and
 * no data is sent anywhere — it's a GET of a public quote CSV.
 */
var QDPrices = (function () {
  'use strict';

  var hasDOM = (typeof window !== 'undefined');

  // True when loaded from a file:// URL (live fetch will be blocked by CORS).
  function isFileProtocol() {
    return hasDOM && window.location && window.location.protocol === 'file:';
  }

  // Map our ticker to Stooq's symbol convention: US equities/ETFs use ".us";
  // class shares like BRK.B → brk-b.us. ADRs generally work as plain ".us".
  function toStooqSymbol(ticker) {
    var t = String(ticker).toLowerCase().replace(/\./g, '-');
    return t + '.us';
  }

  // Parse Stooq CSV. Format: Symbol,Date,Time,Open,High,Low,Close,Volume
  // Returns the Close as a number, or null if not parseable / "N/D".
  function parseStooqCsv(csv) {
    if (!csv) return null;
    var lines = csv.trim().split(/\r?\n/);
    if (lines.length < 2) return null;
    var header = lines[0].toLowerCase().split(',');
    var closeIdx = header.indexOf('close');
    if (closeIdx < 0) return null;
    var cells = lines[1].split(',');
    var raw = cells[closeIdx];
    if (raw == null || raw === 'N/D' || raw === '') return null;
    var px = parseFloat(raw);
    return (isFinite(px) && px > 0) ? px : null;
  }

  // Fetch one quote with a timeout. Resolves {ticker, price} or {ticker, error}.
  function fetchOne(ticker, timeoutMs) {
    timeoutMs = timeoutMs || 6000;
    var url = 'https://stooq.com/q/l/?s=' + encodeURIComponent(toStooqSymbol(ticker)) + '&f=sd2t2ohlcv&h&e=csv';
    if (typeof fetch !== 'function') return Promise.resolve({ ticker: ticker, error: 'no-fetch' });
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, timeoutMs) : null;
    return fetch(url, controller ? { signal: controller.signal } : undefined)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (txt) {
        if (timer) clearTimeout(timer);
        var px = parseStooqCsv(txt);
        return px != null ? { ticker: ticker, price: px } : { ticker: ticker, error: 'no-data' };
      })
      .catch(function (e) {
        if (timer) clearTimeout(timer);
        return { ticker: ticker, error: (e && e.name === 'AbortError') ? 'timeout' : 'network' };
      });
  }

  // Refresh prices for a list of tickers. Returns a Promise resolving to:
  //   { ok:boolean, updated:[{ticker,price}], failed:[{ticker,error}], reason }
  // Never throws; degrades gracefully. `onProgress(done,total)` optional.
  function refresh(tickers, opts) {
    opts = opts || {};
    if (isFileProtocol()) {
      return Promise.resolve({ ok: false, updated: [], failed: [], reason: 'file-protocol' });
    }
    if (typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, updated: [], failed: [], reason: 'no-fetch' });
    }
    var done = 0, total = tickers.length;
    var jobs = tickers.map(function (t) {
      return fetchOne(t, opts.timeoutMs).then(function (res) {
        done++; if (opts.onProgress) opts.onProgress(done, total);
        return res;
      });
    });
    return Promise.all(jobs).then(function (results) {
      var updated = [], failed = [];
      results.forEach(function (r) { if (r.price != null) updated.push(r); else failed.push(r); });
      return {
        ok: updated.length > 0,
        updated: updated,
        failed: failed,
        reason: updated.length ? 'ok' : (failed.length ? 'all-failed' : 'empty'),
      };
    });
  }

  // Human-readable status for a refresh result / precondition.
  function statusMessage(result) {
    if (!result) return '';
    switch (result.reason) {
      case 'file-protocol': return 'Live prices need the page served over http(s). Opened from a file, so prices stay as-is. (See README → hosting.)';
      case 'no-fetch': return 'This browser has no fetch API; live prices unavailable.';
      case 'all-failed': return 'Could not reach the quote service (offline or blocked). Prices unchanged.';
      case 'empty': return 'No tickers to refresh.';
      case 'ok': return 'Updated ' + result.updated.length + ' price' + (result.updated.length === 1 ? '' : 's') +
        (result.failed.length ? ' · ' + result.failed.length + ' unavailable' : '') + '.';
      default: return '';
    }
  }

  return {
    isFileProtocol: isFileProtocol, toStooqSymbol: toStooqSymbol,
    parseStooqCsv: parseStooqCsv, fetchOne: fetchOne, refresh: refresh,
    statusMessage: statusMessage,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QDPrices;
if (typeof globalThis !== 'undefined') globalThis.QDPrices = QDPrices;
