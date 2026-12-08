/* Signal-processing and decision engine for the demo.
   Everything runs on SYNTHETIC audio. A nearest-prototype classifier stands in
   for the CNN of the design report. Step names S1-S7 follow the report. */
(function (root) {
  'use strict';

  const FS = 8000;            // demo sampling rate (the design specifies 48 kHz)
  const SECONDS = 3;          // one analysis window
  const N = FS * SECONDS;
  const SOUND_SPEED = 1500;   // m/s in sea water
  const SPACING = 10;         // m between the two hydrophones of a node
  const DETECT_DB = 3;        // S2 energy detector threshold

  // ---------- random numbers (seeded, so every run is repeatable) ----------
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

  // ---------- FFT ----------
  function fft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? 2 : -2) * Math.PI / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2;
          const vr = re[b] * cr - im[b] * ci;
          const vi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
          const next = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = next;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  // ---------- synthetic acoustics ----------
  // A vessel = propeller cavitation noise pulsing at the blade rate + engine tones.
  const BASE = {
    trawler: { blade: 7,  tone: 62,  band: [100, 1500],  depth: 0.75, tonal: 0.9 },
    small:   { blade: 28, tone: 210, band: [600, 3000],  depth: 0.6,  tonal: 0.8 },
    cargo:   { blade: 4,  tone: 30,  band: [30, 500],    depth: 0.7,  tonal: 1.1 },
    ferry:   { blade: 16, tone: 115, band: [250, 2200],  depth: 0.55, tonal: 0.9 },
    // Never given to the classifier: stands for a vessel type absent from training.
    novel:   { blade: 47, tone: 520, band: [2200, 3800], depth: 0.4,  tonal: 1.3 }
  };
  const CLASSES = ['trawler', 'small', 'cargo', 'ferry'];
  const CLASS_NAMES = {
    trawler: 'Fishing trawler', small: 'Small artisanal craft',
    cargo: 'Cargo ship', ferry: 'Passenger ferry', novel: 'Unfamiliar type'
  };

  function vary(type, r, amount) {
    const b = BASE[type], j = () => 1 + (r() * 2 - 1) * amount;
    return {
      type, blade: b.blade * j(), tone: b.tone * j(),
      band: [b.band[0] * j(), Math.min(3900, b.band[1] * j())],
      depth: b.depth, tonal: b.tonal * j()
    };
  }

  function vesselSource(v, seed, length) {
    const r = rng(seed), out = new Float64Array(length);
    // band-limited noise built in the frequency domain
    let size = 1; while (size < length) size <<= 1;
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = gauss(r);
    fft(re, im, false);
    for (let k = 0; k < size; k++) {
      const f = Math.min(k, size - k) * FS / size;
      const gain = 1 / (1 + Math.pow(v.band[0] / (f + 1e-6), 6)) / (1 + Math.pow(f / v.band[1], 6));
      re[k] *= gain; im[k] *= gain;
    }
    fft(re, im, true);
    let power = 0;
    for (let i = 0; i < length; i++) power += re[i] * re[i];
    const norm = 1 / Math.sqrt(power / length + 1e-12);
    const phase = r() * 2 * Math.PI;
    const tonePhase = [r() * 6.28, r() * 6.28, r() * 6.28];
    for (let i = 0; i < length; i++) {
      const t = i / FS;
      const w = 2 * Math.PI * v.blade * t + phase;
      const envelope = 1 + v.depth * Math.cos(w) + 0.35 * v.depth * Math.cos(2 * w);
      let s = re[i] * norm * envelope;
      for (let h = 1; h <= 3; h++) {
        s += v.tonal / h * Math.sin(2 * Math.PI * v.tone * h * t + tonePhase[h - 1]);
      }
      out[i] = s;
    }
    return out;
  }

  function ambient(seed, length, level) {
    const r = rng(seed), out = new Float64Array(length);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const w = gauss(r);
      low = 0.95 * low + 0.05 * w;
      out[i] = level * (0.7 * w + 2.5 * low);
    }
    return out;
  }

  const rms = x => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };

  /* Two-channel recording. bearingDeg is measured from broadside of the array,
     positive towards the second element; it sets the inter-channel delay. */
  function record(vessel, opts) {
    const seed = opts.seed, snrDb = opts.snrDb, bearing = opts.bearingDeg || 0;
    const noiseLevel = 0.5;
    const a = ambient(seed + 1, N, noiseLevel);
    const b = ambient(seed + 2, N, noiseLevel);
    if (!vessel) return [a, b];
    const pad = 128;
    const src = vesselSource(vessel, seed + 3, N + 2 * pad);
    const gain = rms(a) * Math.pow(10, snrDb / 20) / rms(src);
    const delay = SPACING * Math.sin(bearing * Math.PI / 180) / SOUND_SPEED * FS;
    // fractional delay by windowed-sinc interpolation
    const whole = Math.floor(delay), frac = delay - whole, taps = [];
    for (let k = -15; k <= 16; k++) {
      const x = k - frac;
      const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      taps.push([k, sinc * (0.54 + 0.46 * Math.cos(Math.PI * x / 17))]);
    }
    for (let i = 0; i < N; i++) {
      a[i] += gain * src[i + pad];
      let s = 0;
      for (const [k, h] of taps) s += h * src[i + pad - whole - k];
      b[i] += gain * s;
    }
    return [a, b];
  }

  // ---------- S1: spectra ----------
  function spectrogram(x, size, hop) {
    const frames = [];
    for (let start = 0; start + size <= x.length; start += hop) {
      const re = new Float64Array(size), im = new Float64Array(size);
      for (let i = 0; i < size; i++) {
        re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)));
      }
      fft(re, im, false);
      const p = new Float64Array(size / 2);
      for (let k = 0; k < size / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
      frames.push(p);
    }
    return frames;
  }

  function meanSpectrum(x) {
    const frames = spectrogram(x, 1024, 512);
    const m = new Float64Array(512);
    for (const f of frames) for (let k = 0; k < 512; k++) m[k] += f[k] / frames.length;
    return m;
  }

  let floorCache = null;
  function noiseFloor() {
    if (!floorCache) {
      floorCache = new Float64Array(512);
      for (let i = 0; i < 8; i++) {
        const m = meanSpectrum(ambient(9000 + i, N, 0.5));
        for (let k = 0; k < 512; k++) floorCache[k] += m[k] / 8;
      }
    }
    return floorCache;
  }

  // ---------- S2: energy detector ----------
  function detect(x) {
    const m = meanSpectrum(x), floor = noiseFloor(), ratios = [];
    // strongest of several sub-bands, so narrow-band sources are not missed
    for (let start = 3; start + 32 <= 512; start += 16) {
      let s = 0, n = 0;
      for (let k = start; k < start + 32; k++) { s += m[k]; n += floor[k]; }
      ratios.push(s / n);
    }
    const db = 10 * Math.log10(Math.max(...ratios));
    return { snrDb: db, detected: db > DETECT_DB };
  }

  // ---------- S3: features ----------
  const BANDS = 24;
  function bandProfile(x) {
    const m = meanSpectrum(x), floor = noiseFloor(), out = [];
    const lo = 20, hi = 3900;
    for (let b = 0; b < BANDS; b++) {
      const f0 = lo * Math.pow(hi / lo, b / BANDS), f1 = lo * Math.pow(hi / lo, (b + 1) / BANDS);
      const k0 = Math.floor(f0 * 1024 / FS), k1 = Math.max(k0 + 1, Math.ceil(f1 * 1024 / FS));
      let s = 0;
      for (let k = k0; k < k1; k++) s += Math.max(m[k] - floor[k], 0.1 * floor[k]);
      out.push(10 * Math.log10(s / (k1 - k0)));
    }
    const peak = Math.max(...out);
    const clipped = out.map(v => Math.max(v - peak, -35));
    const mean = clipped.reduce((a, v) => a + v, 0) / BANDS;
    return clipped.map(v => v - mean);
  }

  // DEMON analysis: how fast does the broadband noise pulse? (propeller rate)
  function demon(x) {
    const size = 32768, re = new Float64Array(size), im = new Float64Array(size);
    let mean = 0;
    const env = new Float64Array(x.length);
    for (let i = 1; i < x.length; i++) { const d = x[i] - x[i - 1]; env[i] = d * d; mean += env[i]; }
    mean /= x.length;
    for (let i = 0; i < x.length; i++) re[i] = env[i] - mean;
    fft(re, im, false);
    let best = 0, bestHz = 0;
    for (let k = Math.ceil(2.5 * size / FS); k <= Math.floor(60 * size / FS); k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (p > best) { best = p; bestHz = k * FS / size; }
    }
    return bestHz;
  }

  function features(x) {
    const profile = bandProfile(x), blade = demon(x);
    const vec = profile.map(v => v / 6);
    vec.push(Math.log2(Math.max(blade, 1)) * 3.5);
    return { vec, profile, bladeHz: blade };
  }

  const distance = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) * (a[i] - b[i]);
    return Math.sqrt(s / a.length);
  };

  // ---------- registry and training prototypes ----------
  const REGISTRY = [
    { id: 'DEMO-FV-017', name: 'Licensed trawler 017', declared: 'trawler',
      vessel: { type: 'trawler', blade: 9.5, tone: 82, band: [160, 1900], depth: 0.75, tonal: 1.0 } },
    { id: 'DEMO-SB-042', name: 'Licensed artisanal boat 042', declared: 'small',
      vessel: { type: 'small', blade: 24, tone: 180, band: [500, 2600], depth: 0.6, tonal: 0.9 } },
    { id: 'DEMO-PF-003', name: 'Registered ferry 003', declared: 'ferry',
      vessel: { type: 'ferry', blade: 17, tone: 125, band: [270, 2300], depth: 0.55, tonal: 0.9 } },
    { id: 'DEMO-CG-008', name: 'Registered coaster 008', declared: 'cargo',
      vessel: { type: 'cargo', blade: 4.2, tone: 33, band: [35, 520], depth: 0.7, tonal: 1.1 } }
  ];

  let model = null;
  function train() {
    if (model) return model;
    const exemplars = [], r = rng(77);
    CLASSES.forEach((type, c) => {
      for (let i = 0; i < 24; i++) {
        const v = vary(type, r, 0.28);
        const x = record(v, { seed: 1000 + c * 100 + i * 5, snrDb: 4 + r() * 12 })[0];
        exemplars.push({ type, vec: features(x).vec });
      }
    });
    const prototypes = REGISTRY.map((entry, e) => {
      const sum = [];
      for (let i = 0; i < 5; i++) {
        const x = record(entry.vessel, { seed: 5000 + e * 100 + i * 5, snrDb: 12 })[0];
        features(x).vec.forEach((v, k) => { sum[k] = (sum[k] || 0) + v / 5; });
        exemplars.push({ type: entry.declared, vec: features(x).vec });
      }
      return { id: entry.id, name: entry.name, declared: entry.declared, vec: sum };
    });
    model = { exemplars, prototypes };
    return model;
  }

  // class probabilities (temperature-scaled softmax over nearest exemplars)
  function classify(vec) {
    const m = train();
    const d = CLASSES.map(type => {
      const near = m.exemplars.filter(e => e.type === type)
        .map(e => distance(vec, e.vec)).sort((a, b) => a - b).slice(0, 3);
      return near.reduce((a, v) => a + v, 0) / near.length;
    });
    const lowest = Math.min(...d);
    const w = d.map(v => Math.exp(-(v - lowest) / 0.22));
    const total = w.reduce((a, v) => a + v, 0);
    const probs = {};
    CLASSES.forEach((type, i) => { probs[type] = w[i] / total; });
    const top = CLASSES.reduce((a, t) => probs[t] > probs[a] ? t : a);
    let match = null;
    for (const p of m.prototypes) {
      const dist = distance(vec, p.vec);
      if (!match || dist < match.distance) match = { id: p.id, name: p.name, declared: p.declared, distance: dist };
    }
    return { probs, top, pMax: probs[top], match };
  }

  // ---------- S4: open-set decision ----------
  function openSet(c, tau, delta) {
    const confident = c.pMax >= tau;
    const near = c.match.distance <= delta && c.match.declared === c.top;
    return { known: confident && near, confident, near };
  }

  // ---------- S5: bearing (GCC-PHAT) and position ----------
  function gccPhat(a, b) {
    const size = 65536;
    const ar = new Float64Array(size), ai = new Float64Array(size);
    const br = new Float64Array(size), bi = new Float64Array(size);
    ar.set(a); br.set(b);
    fft(ar, ai, false); fft(br, bi, false);
    // weight by estimated signal-to-noise so empty frequencies do not dominate
    const ma = meanSpectrum(a), floor = noiseFloor();
    const cr = new Float64Array(size), ci = new Float64Array(size);
    for (let k = 0; k < size; k++) {
      const re = br[k] * ar[k] + bi[k] * ai[k];
      const im = bi[k] * ar[k] - br[k] * ai[k];
      const mag = Math.hypot(re, im) + 1e-12;
      const bin = Math.min(511, Math.round(Math.min(k, size - k) * 1024 / size));
      const excess = Math.max(ma[bin] - floor[bin], 0);
      const weight = excess / (excess + floor[bin]);
      cr[k] = re / mag * weight; ci[k] = im / mag * weight;
    }
    fft(cr, ci, true);
    const maxLag = Math.ceil(SPACING / SOUND_SPEED * FS);
    const at = lag => cr[(lag + size) % size];
    let best = -maxLag;
    for (let lag = -maxLag; lag <= maxLag; lag++) if (at(lag) > at(best)) best = lag;
    const y0 = at(best - 1), y1 = at(best), y2 = at(best + 1);
    const shift = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2 || 1);
    const delay = (best + shift) / FS;
    const s = Math.max(-1, Math.min(1, delay * SOUND_SPEED / SPACING));
    return { delay, bearingDeg: Math.asin(s) * 180 / Math.PI };
  }

  // Map coordinates are in km, y pointing north. Both arrays face north.
  const NODES = [{ id: 'Node A', x: 2.0, y: 1.0 }, { id: 'Node B', x: 5.0, y: 1.0 }];
  const trueBearing = (node, p) => Math.atan2(p.x - node.x, p.y - node.y) * 180 / Math.PI;

  function intersect(bA, bB) {
    const [A, B] = NODES;
    const da = [Math.sin(bA * Math.PI / 180), Math.cos(bA * Math.PI / 180)];
    const db = [Math.sin(bB * Math.PI / 180), Math.cos(bB * Math.PI / 180)];
    const den = da[0] * db[1] - da[1] * db[0];
    if (Math.abs(den) < 1e-6) return null;
    const t = ((B.x - A.x) * db[1] - (B.y - A.y) * db[0]) / den;
    return { x: A.x + t * da[0], y: A.y + t * da[1] };
  }

  // ---------- S6 + S7: cross-check, priority, reasons (report, Table 4) ----------
  function score(c, set, ais) {
    const reasons = [];
    const name = CLASS_NAMES[c.top].toLowerCase();
    reasons.push(set.known
      ? ['SIG-KNOWN', `Signature matches ${c.match.id} (distance ${c.match.distance.toFixed(2)})`]
      : ['SIG-UNKNOWN', !set.confident
        ? `Class confidence ${(c.pMax * 100).toFixed(0)}% is below the threshold τ`
        : `No approved signature within δ (nearest ${c.match.id}, distance ${c.match.distance.toFixed(2)})`]);
    reasons.push(ais
      ? ['AIS-PRESENT', `AIS broadcast declares: ${CLASS_NAMES[ais.declared].toLowerCase()} (${ais.id})`]
      : ['AIS-ABSENT', 'No AIS report inside the space-time gate']);

    let priority, label, response;
    if (!ais && set.known) {
      priority = 'P2'; label = 'High';
      response = 'Check the licence and AIS-carriage obligation.';
    } else if (!ais) {
      if (c.top === 'small' && set.confident) {
        priority = 'ADV'; label = 'Advisory';
        response = 'Advisory only. Small-scale craft are never auto-escalated.';
        reasons.push(['SMALL-SCALE', 'Vessel-scale class is small craft']);
      } else {
        priority = 'P1'; label = 'Critical';
        response = 'Dark vessel. Verify evidence before deciding on a patrol.';
        reasons.push(['DARK-VESSEL', set.confident
          ? `Not approved and not broadcasting; sounds like a ${name}`
          : 'Not approved and not broadcasting; type uncertain']);
      }
    } else if (set.confident && c.top !== ais.declared) {
      priority = 'P2'; label = 'High';
      response = 'Investigate possible identity mismatch or AIS spoofing.';
      reasons.push(['TYPE-CONFLICT', `Sounds like a ${name} but declares ${CLASS_NAMES[ais.declared].toLowerCase()}`]);
    } else if (!set.known) {
      priority = 'P3'; label = 'Medium';
      response = 'Send to expert review and keep monitoring.';
    } else {
      priority = 'P4'; label = 'Low';
      response = 'Log only. Used for traffic statistics.';
    }
    return { priority, label, response, reasons };
  }

  // ---------- validation on synthetic held-out vessels ----------
  let testSet = null;
  function buildTestSet() {
    if (testSet) return testSet;
    const r = rng(2024);
    testSet = [];
    ['trawler', 'small', 'cargo', 'ferry', 'novel'].forEach((type, c) => {
      for (let i = 0; i < 30; i++) {
        const v = vary(type, r, type === 'novel' ? 0.15 : 0.28);
        const x = record(v, { seed: 20000 + c * 1000 + i * 5, snrDb: 1 + r() * 13 })[0];
        testSet.push({ truth: type, registered: false, c: classify(features(x).vec) });
      }
    });
    REGISTRY.forEach((entry, e) => {
      for (let i = 0; i < 15; i++) {
        const x = record(entry.vessel, { seed: 40000 + e * 1000 + i * 5, snrDb: 1 + r() * 13 })[0];
        testSet.push({ truth: entry.declared, registered: entry.id, c: classify(features(x).vec) });
      }
    });
    return testSet;
  }

  function evaluate(tau, delta) {
    const set = buildTestSet();
    const perClass = CLASSES.map(type => {
      let tp = 0, fp = 0, fn = 0, tn = 0;
      for (const s of set) {
        const said = s.c.pMax >= tau ? s.c.top : null;
        if (s.truth === type) { if (said === type) tp++; else fn++; }
        else if (said === type) fp++; else tn++;
      }
      return { type, fpr: fp / (fp + tn), fnr: fn / (tp + fn), n: tp + fn };
    });
    let accepted = 0, strangers = 0, rejected = 0, members = 0;
    for (const s of set) {
      const known = openSet(s.c, tau, delta).known;
      if (s.registered) { members++; if (!known || s.c.match.id !== s.registered) rejected++; }
      else { strangers++; if (known) accepted++; }
    }
    return { perClass, falseAccept: accepted / strangers, falseReject: rejected / members, strangers, members };
  }

  const api = {
    FS, N, SOUND_SPEED, SPACING, DETECT_DB, CLASSES, CLASS_NAMES, REGISTRY, NODES, BASE,
    rng, fft, record, spectrogram, detect, features, classify, openSet, gccPhat,
    trueBearing, intersect, score, train, evaluate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(this);
