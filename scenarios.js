/* Sample inputs. Vessel names, IDs and the protected area are fictional. */
(function (root) {
  'use strict';
  const E = typeof require !== 'undefined' ? require('./engine.js') : root.Engine;
  const reg = id => E.REGISTRY.find(r => r.id === id).vessel;

  const SCENARIOS = [
    { key: 'dark', title: 'Dark trawler at night', time: '02:14',
      story: 'An unlicensed trawler enters the zone with its AIS switched off.',
      vessel: { type: 'trawler', blade: 6, tone: 52, band: [90, 1300], depth: 0.75, tonal: 0.9 },
      ais: null, pos: { x: 3.1, y: 2.9 }, seed: 11, expect: 'P1' },
    { key: 'noais', title: 'Licensed boat without AIS', time: '06:40',
      story: 'A local licensed boat that carries no AIS transmitter passes the entry point.',
      vessel: reg('DEMO-SB-042'), ais: null, pos: { x: 4.3, y: 2.2 }, seed: 23, expect: 'P2' },
    { key: 'spoof', title: 'False AIS identity', time: '23:05',
      story: 'A trawler broadcasts an AIS message claiming to be a cargo ship.',
      vessel: { type: 'trawler', blade: 7.4, tone: 64, band: [105, 1550], depth: 0.75, tonal: 0.9 },
      ais: { id: 'AIS-DEMO-5521', declared: 'cargo' }, pos: { x: 2.6, y: 3.3 }, seed: 37, expect: 'P2' },
    { key: 'novel', title: 'Unfamiliar vessel', time: '11:32',
      story: 'A craft of a type the model never learned crosses while broadcasting AIS.',
      vessel: { type: 'novel', blade: 47, tone: 520, band: [2200, 3800], depth: 0.4, tonal: 1.3 },
      ais: { id: 'AIS-DEMO-9034', declared: 'small' }, pos: { x: 4.8, y: 3.0 }, seed: 41, expect: 'P3' },
    { key: 'ferry', title: 'Registered ferry', time: '08:00',
      story: 'A scheduled ferry passes with AIS on. Nothing to enforce.',
      vessel: reg('DEMO-PF-003'), ais: { id: 'DEMO-PF-003', declared: 'ferry' },
      pos: { x: 3.7, y: 3.6 }, seed: 53, expect: 'P4' },
    { key: 'small', title: 'Small unlicensed craft', time: '17:48',
      story: 'A small subsistence boat, not in the registry, with no AIS.',
      vessel: { type: 'small', blade: 33, tone: 255, band: [720, 3400], depth: 0.6, tonal: 0.8 },
      ais: null, pos: { x: 2.2, y: 2.4 }, seed: 67, expect: 'ADV' },
    { key: 'empty', title: 'Empty water', time: '04:20',
      story: 'Only waves and background noise. The detector should discard it.',
      vessel: null, ais: null, pos: null, seed: 71, expect: null }
  ];

  const DEFAULTS = { tau: 0.6, delta: 0.62, snrDb: 12 };

  // Runs one sample through S1-S7 and returns every intermediate result.
  function run(sc, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const channels = E.NODES.map((node, i) => E.record(sc.vessel, {
      seed: sc.seed * 100 + i * 10, snrDb: o.snrDb,
      bearingDeg: sc.pos ? E.trueBearing(node, sc.pos) : 0
    }));
    const audio = channels[0][0];
    const detection = E.detect(audio);
    const result = { scenario: sc, audio, detection };
    if (!detection.detected) return result;
    result.features = E.features(audio);
    result.cls = E.classify(result.features.vec);
    result.set = E.openSet(result.cls, o.tau, o.delta);
    result.bearings = channels.map(ch => E.gccPhat(ch[0], ch[1]).bearingDeg);
    result.position = E.intersect(result.bearings[0], result.bearings[1]);
    result.verdict = E.score(result.cls, result.set, sc.ais);
    return result;
  }

  const api = { SCENARIOS, DEFAULTS, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Scenarios = api;
})(this);
