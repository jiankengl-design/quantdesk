#!/bin/bash
# QuantDesk headless test runner — executes the full suite under JavaScriptCore.
# Usage: bash test/run.sh   (from the quantdesk/ project root)
#
# No Node required. Uses macOS's built-in jsc. Same JS files load unchanged in
# the browser; this proves the math headless.

set -uo pipefail
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -x "$JSC" ]; then
  echo "ERROR: JavaScriptCore (jsc) not found at $JSC"
  echo "On macOS it ships with the system; check Xcode/CLT install."
  exit 127
fi

fail=0
run() {
  local name="$1"; shift
  echo ""
  echo "################################################################"
  echo "#  $name"
  echo "################################################################"
  "$JSC" "$@" 2>&1
  # jsc exit code is unreliable for our harness; detect failures via the report line.
}

run "NUMERICS"  test/harness.js js/numerics.js               test/test_numerics.js
run "QUANT"     test/harness.js js/numerics.js js/quant.js   test/test_quant.js
run "CHARTS"    test/harness.js js/numerics.js js/charts.js  test/test_charts.js
run "DATA"      test/harness.js js/numerics.js js/quant.js js/universe.js js/data.js test/test_data.js
run "PRICES"    js/prices.js                 test/test_prices.js

echo ""
echo "================================================================"
# Aggregate: re-run all and grep for any FAILED banner.
ALL_OUT="$("$JSC" test/harness.js js/numerics.js test/test_numerics.js 2>&1; \
           "$JSC" test/harness.js js/numerics.js js/quant.js test/test_quant.js 2>&1; \
           "$JSC" test/harness.js js/numerics.js js/charts.js test/test_charts.js 2>&1; \
           "$JSC" test/harness.js js/numerics.js js/quant.js js/universe.js js/data.js test/test_data.js 2>&1; \
           "$JSC" js/prices.js test/test_prices.js 2>&1)"
if echo "$ALL_OUT" | grep -qE "FAILED| FAILED"; then
  echo "RESULT: ❌ SOME TESTS FAILED"
  echo "$ALL_OUT" | grep -B1 -A3 "FAILED"
  exit 1
else
  PASS=$(echo "$ALL_OUT" | grep -c "✓")
  echo "RESULT: ✅ ALL SUITES PASSED  ($PASS assertions across 5 suites)"
  exit 0
fi
