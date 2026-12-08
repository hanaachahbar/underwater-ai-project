// Run with: node test.js
const E = require('./engine.js');
const S = require('./scenarios.js');
let failures = 0;
const check = (ok, text) => { console.log((ok ? 'PASS ' : 'FAIL ') + text); if (!ok) failures++; };

for (const sc of S.SCENARIOS) {
  const r = S.run(sc);
  const got = r.verdict ? r.verdict.priority : null;
  let info = `${sc.key}: expected ${sc.expect}, got ${got}; detector ${r.detection.snrDb.toFixed(1)} dB`;
  if (r.cls) {
    info += `; ${r.cls.top} p=${r.cls.pMax.toFixed(2)} d=${r.cls.match.distance.toFixed(2)} ${r.cls.match.id}`;
    const err = Math.hypot(r.position.x - sc.pos.x, r.position.y - sc.pos.y);
    info += `; position error ${(err * 1000).toFixed(0)} m`;
    check(err < 0.4, `${sc.key}: localisation within 400 m (${(err * 1000).toFixed(0)} m)`);
  }
  check(got === sc.expect, info);
}

// Behaviour should not depend on one lucky noise draw or sea state.
for (const snrDb of [6, 9, 12, 16]) {
  for (const sc of S.SCENARIOS) {
    let ok = 0;
    for (let i = 0; i < 6; i++) {
      const r = S.run(Object.assign({}, sc, { seed: sc.seed + i * 13 }), { snrDb });
      if ((r.verdict ? r.verdict.priority : null) === sc.expect) ok++;
    }
    console.log(`robustness snr=${snrDb} ${sc.key}: ${ok}/6`);
  }
}

for (const delta of [0.4, 0.5, 0.62, 0.8, 1.0]) {
  const v = E.evaluate(0.6, delta);
  console.log(`delta=${delta} falseAccept=${v.falseAccept.toFixed(2)} falseReject=${v.falseReject.toFixed(2)}`);
}
console.log(E.evaluate(0.6, 0.62).perClass);
console.log(failures ? `${failures} failure(s)` : 'all checks passed');
process.exit(failures ? 1 : 0);
