var P=QDPrices;
var pass=0,fail=0;
function ck(n,c){ if(c){pass++;print("  ✓ "+n);}else{fail++;print("  ✗ "+n);} }
print("▸ prices.js parsing & symbol mapping (headless, no network)");
// symbol mapping
ck("AAPL → aapl.us", P.toStooqSymbol('AAPL')==='aapl.us');
ck("BRK.B → brk-b.us", P.toStooqSymbol('BRK.B')==='brk-b.us');
ck("voo lowercases", P.toStooqSymbol('VOO')==='voo.us');
// CSV parsing (real Stooq format)
var good="Symbol,Date,Time,Open,High,Low,Close,Volume\nAAPL.US,2026-06-29,22:00:05,210.5,212.3,209.8,211.42,5000000";
ck("parses Close=211.42", Math.abs(P.parseStooqCsv(good)-211.42)<1e-9);
ck("N/D → null", P.parseStooqCsv("Symbol,Date,Time,Open,High,Low,Close,Volume\nX,N/D,N/D,N/D,N/D,N/D,N/D,N/D")===null);
ck("empty → null", P.parseStooqCsv("")===null);
ck("header-only → null", P.parseStooqCsv("Symbol,Date,Time,Open,High,Low,Close,Volume")===null);
ck("garbage → null", P.parseStooqCsv("not,a,csv")===null);
ck("negative close → null", P.parseStooqCsv("Symbol,Date,Time,Open,High,Low,Close,Volume\nX,d,t,1,1,1,-5,0")===null);
// statusMessage strings
ck("file-protocol message", P.statusMessage({reason:'file-protocol'}).indexOf('http')>=0);
ck("ok message counts updates", P.statusMessage({reason:'ok',updated:[1,2,3],failed:[]}).indexOf('Updated 3')>=0);
ck("all-failed message", P.statusMessage({reason:'all-failed'}).length>0);
print("\n"+(fail===0?"ALL PRICES TESTS PASSED ("+pass+")":fail+" FAILED"));
