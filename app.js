(function () {
  'use strict';
  const E = window.Engine, S = window.Scenarios;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const pct = v => (v * 100).toFixed(0) + '%';
  const RANK = { P1: 0, P2: 1, P3: 2, ADV: 3, P4: 4 };

  const settings = Object.assign({}, S.DEFAULTS);
  const alerts = [], log = [];
  let current = null, selected = null, audioCtx = null, nextId = 1;

  // ---------- audit log (hash chain) ----------
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  }
  const body = e => [e.n, e.time, e.actor, e.event, e.prev].join('|');
  function record(actor, event) {
    const e = { n: log.length + 1, time: new Date().toLocaleTimeString(), actor, event,
      prev: log.length ? log[log.length - 1].hash : '00000000' };
    e.hash = hash(body(e));
    log.push(e);
    renderAudit();
  }
  $('verify').onclick = () => {
    const ok = log.every((e, i) => e.hash === hash(body(e)) && e.prev === (i ? log[i - 1].hash : '00000000'));
    $('verifyOut').innerHTML = ok ? '<span class="ok">Chain intact</span>' : '<span class="bad">History was altered</span>';
  };

  // ---------- running a sample ----------
  function runScenario(sc) {
    document.querySelectorAll('#scenarios button').forEach(b => b.classList.toggle('active', b.dataset.key === sc.key));
    const result = S.run(sc, settings);
    current = result;
    $('story').textContent = sc.story;
    renderSteps(result);
    drawMap(result);
    drawSpectrogram(result.audio);
    $('play').disabled = false;
    if (!result.verdict) return;
    const alert = {
      id: 'A-' + String(nextId++).padStart(3, '0'), result,
      thresholds: { tau: settings.tau, delta: settings.delta },
      status: result.verdict.priority === 'P4' ? 'Logged only' : 'Awaiting review',
      reviewed: false, decision: null, outcome: null, appeal: null, label: null
    };
    alerts.push(alert);
    record('System', `${alert.id} raised as ${result.verdict.priority} (${result.verdict.reasons.map(r => r[0]).join(', ')}); τ=${settings.tau}, δ=${settings.delta}`);
    selected = alert;
    renderQueue();
    renderDetail();
  }

  function renderSteps(r) {
    const steps = [['S1', 'Pre-process', '3 s window, spectra against the noise floor']];
    steps.push(['S2', 'Detect', `Strongest band is ${r.detection.snrDb.toFixed(1)} dB above noise (needs ${E.DETECT_DB} dB). ` +
      (r.detection.detected ? '<b>Vessel-like event.</b>' : '<b>Nothing detected: window discarded, nothing sent to shore.</b>')]);
    if (r.verdict) {
      const bars = E.CLASSES.map(c => `<div class="bar"><span>${E.CLASS_NAMES[c]}</span><span><i style="width:${pct(r.cls.probs[c])}"></i></span><span>${pct(r.cls.probs[c])}</span></div>`).join('');
      steps.push(['S3', 'Classify', `Propeller pulse rate ${r.features.bladeHz.toFixed(1)} Hz${bars}`]);
      steps.push(['S4', 'Open-set test', `Confidence ${pct(r.cls.pMax)} (τ ${pct(settings.tau)}), distance ${r.cls.match.distance.toFixed(2)} to ${esc(r.cls.match.id)} (δ ${settings.delta}) → <b>${r.set.known ? 'KNOWN' : 'UNKNOWN: needs review'}</b>`]);
      steps.push(['S5', 'Localise', `Bearings ${r.bearings.map((b, i) => E.NODES[i].id + ' ' + b.toFixed(1) + '°').join(', ')} → ` +
        (r.position ? `position (${r.position.x.toFixed(2)}, ${r.position.y.toFixed(2)}) km` : 'no fix')]);
      steps.push(['S6', 'Cross-check', `AIS: <b>${r.scenario.ais ? 'present' : 'absent'}</b> · Registry: <b>${r.set.known ? 'matched' : 'not matched'}</b>`]);
      steps.push(['S7', 'Score and explain', `<span class="tag ${r.verdict.priority}">${r.verdict.priority}</span> ${esc(r.verdict.response)}`]);
    }
    $('steps').innerHTML = steps.map((s, i) => `<li style="animation-delay:${i * 0.18}s"><b>${s[0]}</b><b>${s[1]}</b><div>${s[2]}</div></li>`).join('');
  }

  // ---------- map ----------
  const px = x => x * 100, py = y => 430 - y * 100;
  function drawMap(r) {
    let out = `<rect x="40" y="20" width="620" height="310" fill="#c4e4d8" stroke="#1b7f8e" stroke-width="2" stroke-dasharray="8 5"/>
      <text x="52" y="40" font-size="13" fill="#14304f" font-weight="700">Demo Marine Protected Area (no fishing)</text>
      <text x="350" y="400" font-size="13" fill="#5d6b7a" text-anchor="middle">open sea · entry corridor</text>`;
    for (const n of E.NODES) {
      out += `<circle cx="${px(n.x)}" cy="${py(n.y)}" r="8" fill="#14304f"/>
        <text x="${px(n.x)}" y="${py(n.y) + 24}" font-size="12" text-anchor="middle">${n.id}</text>`;
    }
    if (r && r.verdict && r.position) {
      const p = r.position;
      for (const n of E.NODES) out += `<line x1="${px(n.x)}" y1="${py(n.y)}" x2="${px(p.x)}" y2="${py(p.y)}" stroke="#14304f" stroke-dasharray="4 4"/>`;
      // uncertainty: how far the fix moves if each bearing is off by 1 degree
      let radius = 0;
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const q = E.intersect(r.bearings[0] + a, r.bearings[1] + b);
        if (q) radius = Math.max(radius, Math.hypot(q.x - p.x, q.y - p.y));
      }
      const colour = `var(--${r.verdict.priority.toLowerCase()})`;
      out += `<circle cx="${px(p.x)}" cy="${py(p.y)}" r="${radius * 100}" fill="${colour}" opacity="0.2"/>
        <circle cx="${px(p.x)}" cy="${py(p.y)}" r="7" fill="${colour}" stroke="#fff" stroke-width="2"/>
        <text x="${px(p.x) + 12}" y="${py(p.y) - 8}" font-size="13" font-weight="700">${r.verdict.priority} ± ${(radius * 1000).toFixed(0)} m</text>`;
    }
    $('map').innerHTML = out;
  }

  // ---------- spectrogram and audio ----------
  function drawSpectrogram(audio) {
    const canvas = $('spectrogram'), g = canvas.getContext('2d');
    const frames = E.spectrogram(audio, 512, 128);
    const img = g.createImageData(frames.length, 256);
    let max = -Infinity;
    const db = frames.map(f => Array.from(f, v => { const d = 10 * Math.log10(v + 1e-9); if (d > max) max = d; return d; }));
    for (let x = 0; x < frames.length; x++) for (let k = 0; k < 256; k++) {
      const v = Math.max(0, Math.min(1, (db[x][k] - max + 50) / 50));
      const i = ((255 - k) * frames.length + x) * 4;
      img.data[i] = 255 * Math.pow(v, 1.6);
      img.data[i + 1] = 255 * Math.pow(v, 0.9);
      img.data[i + 2] = 60 + 150 * v * (1 - v) * 2;
      img.data[i + 3] = 255;
    }
    const buffer = document.createElement('canvas');
    buffer.width = frames.length; buffer.height = 256;
    buffer.getContext('2d').putImageData(img, 0, 0);
    g.drawImage(buffer, 0, 0, canvas.width, canvas.height);
  }

  function play(audio) {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume();
    const buffer = audioCtx.createBuffer(1, audio.length, E.FS);
    let peak = 0;
    for (const v of audio) peak = Math.max(peak, Math.abs(v));
    buffer.getChannelData(0).set(Float32Array.from(audio, v => 0.8 * v / peak));
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(audioCtx.destination);
    source.start();
  }
  $('play').onclick = () => current && play(current.audio);

  // ---------- queue and decisions ----------
  function renderQueue() {
    const sorted = alerts.slice().sort((a, b) => RANK[a.result.verdict.priority] - RANK[b.result.verdict.priority]);
    $('queue').innerHTML = sorted.map(a => `<button class="alert ${a === selected ? 'active' : ''}" data-id="${a.id}">
      <span class="tag ${a.result.verdict.priority}">${a.result.verdict.priority}</span>
      <span>${a.id} · ${esc(a.result.scenario.title)}</span><span>${esc(a.status)}</span></button>`).join('') || '<p class="hint">No alerts yet.</p>';
  }
  $('queue').onclick = e => {
    const button = e.target.closest('[data-id]');
    if (!button) return;
    selected = alerts.find(a => a.id === button.dataset.id);
    current = selected.result;
    $('story').textContent = current.scenario.story;
    drawMap(current);
    drawSpectrogram(current.audio);
    // steps are redrawn with the thresholds that applied when the alert was raised
    const live = Object.assign({}, settings);
    Object.assign(settings, selected.thresholds);
    renderSteps(current);
    Object.assign(settings, live);
    renderQueue();
    renderDetail();
  };

  function renderDetail() {
    const a = selected;
    if (!a) return;
    const r = a.result, v = r.verdict;
    let html = `<p><span class="tag ${v.priority}">${v.priority}</span> <b>${v.label}</b> · ${a.id} · detected ${r.scenario.time}</p>
      <p>${esc(v.response)}</p>
      <b>Why this priority</b><ul class="reasons">${v.reasons.map(x => `<li><code>${x[0]}</code> ${esc(x[1])}</li>`).join('')}</ul>
      <p class="hint">Acoustic evidence supports a patrol check. It is not proof of an offence.</p>`;

    if (v.priority === 'P4') {
      html += '<p><b>No action needed.</b> Kept for traffic statistics.</p>';
    } else if (!a.decision || a.decision.action === 'Monitor') {
      if (a.decision) html += `<p><b>Currently monitoring.</b> ${esc(a.decision.reason)}</p>`;
      html += `<label><input type="checkbox" id="reviewed" ${a.reviewed ? 'checked' : ''}> I listened to the clip and checked the spectrogram and AIS status</label>
        <label>Reason for the decision<textarea id="reason" rows="2" placeholder="Required"></textarea></label>
        <div class="actions"><button data-act="Dismiss">Dismiss</button><button data-act="Monitor">Monitor</button>
        <button class="primary" data-act="Dispatch patrol">Dispatch patrol</button></div>
        <p class="hint" id="gate">Buttons unlock once the evidence is reviewed and a reason is written.</p>`;
    } else {
      html += `<p><b>Decision: ${a.decision.action}.</b> ${esc(a.decision.reason)}</p>`;
    }

    if (!r.set.known && v.priority !== 'P4') {
      html += `<div class="box"><b>Expert review</b> (unknown signature)` + (a.label
        ? `<p>Labelled: <b>${esc(a.label)}</b>. Queued for retraining, which needs governance approval before release.</p>`
        : `<select id="label">${E.CLASSES.concat('novel').map(c => `<option>${E.CLASS_NAMES[c]}</option>`).join('')}<option>Cannot tell</option></select>
           <button data-act="label">Save expert label</button>`) + '</div>';
    }
    if (a.decision && a.decision.action === 'Dispatch patrol') {
      html += '<div class="box"><b>Patrol report</b>' + (a.outcome
        ? `<p>${esc(a.outcome)}</p>`
        : `<div class="actions"><button data-act="Violation observed">Violation observed</button><button data-act="No violation found">No violation found (false alarm)</button></div>`) + '</div>';
      html += '<div class="box"><b>Vessel owner’s appeal</b>' + (a.appeal
        ? `<p>${esc(a.appeal.text)}<br><b>${a.appeal.ruling || 'Waiting for a ruling (see Audit & appeals)'}</b></p>`
        : `<textarea id="appealText" rows="2" placeholder="Why the owner contests this alert"></textarea><button data-act="appeal">File appeal</button>`) + '</div>';
    }
    $('detail').innerHTML = html;
    updateGate();
  }

  function updateGate() {
    const box = $('reviewed');
    if (!box) return;
    const ready = box.checked && $('reason').value.trim().length > 0;
    document.querySelectorAll('#detail [data-act="Dismiss"], #detail [data-act="Monitor"], #detail [data-act="Dispatch patrol"]')
      .forEach(b => { b.disabled = !ready; });
    $('gate').hidden = ready;
  }
  $('detail').oninput = () => {
    if ($('reviewed')) selected.reviewed = $('reviewed').checked;
    updateGate();
  };
  $('detail').onclick = e => {
    const button = e.target.closest('[data-act]');
    if (!button || button.disabled) return;
    const act = button.dataset.act, a = selected;
    if (act === 'Dismiss' || act === 'Monitor' || act === 'Dispatch patrol') {
      a.decision = { action: act, reason: $('reason').value.trim() };
      a.status = { Dismiss: 'Dismissed', Monitor: 'Monitoring', 'Dispatch patrol': 'Patrol sent' }[act];
      record('Operator', `${a.id}: ${act}. Reason: ${a.decision.reason}`);
    } else if (act === 'label') {
      a.label = $('label').value;
      record('Acoustic expert', `${a.id}: labelled "${a.label}"`);
    } else if (act === 'appeal') {
      const text = $('appealText').value.trim();
      if (!text) { $('appealText').focus(); return; }
      a.appeal = { text, ruling: null };
      record('Vessel owner', `${a.id}: appeal filed. ${text}`);
    } else {
      a.outcome = act;
      a.status = act;
      record('Patrol', `${a.id}: ${act}`);
    }
    renderQueue();
    renderDetail();
  };

  function renderAudit() {
    const appealed = alerts.filter(a => a.appeal);
    $('appeals').innerHTML = appealed.length ? '<table><tr><th>Alert</th><th>Appeal</th><th>Evidence kept</th><th>Ruling</th></tr>' + appealed.map(a => `<tr>
      <td>${a.id}</td><td>${esc(a.appeal.text)}</td>
      <td>${a.result.verdict.reasons.map(r => `<code>${r[0]}</code>`).join(' ')}<br>Operator: ${esc(a.decision.reason)}</td>
      <td>${a.appeal.ruling || `<button data-rule="Appeal upheld" data-id="${a.id}">Uphold</button> <button data-rule="Appeal rejected" data-id="${a.id}">Reject</button>`}</td></tr>`).join('') + '</table>'
      : '<p class="hint">No appeals. Dispatch a patrol, then file an appeal from the alert.</p>';
    $('log').innerHTML = '<tr><th>#</th><th>Time</th><th>Who</th><th>What happened</th><th>Fingerprint</th></tr>' +
      log.map(e => `<tr><td>${e.n}</td><td>${e.time}</td><td>${e.actor}</td><td>${esc(e.event)}</td><td><code>${e.hash}</code></td></tr>`).join('');
    $('verifyOut').textContent = '';
  }
  $('appeals').onclick = e => {
    const button = e.target.closest('[data-rule]');
    if (!button) return;
    const a = alerts.find(x => x.id === button.dataset.id);
    a.appeal.ruling = button.dataset.rule;
    record('Appeals body', `${a.id}: ${a.appeal.ruling}`);
    renderDetail();
  };

  // ---------- reliability report ----------
  function renderReport() {
    const v = E.evaluate(settings.tau, settings.delta);
    const sweep = [0.4, 0.5, 0.62, 0.8, 1.0, 1.4];
    $('metrics').innerHTML = `<table><tr><th>Vessel class</th><th>False-positive rate</th><th>False-negative rate</th><th>Samples</th></tr>
      ${v.perClass.map(c => `<tr><td>${E.CLASS_NAMES[c.type]}</td><td>${pct(c.fpr)}</td><td>${pct(c.fnr)}</td><td>${c.n}</td></tr>`).join('')}</table>
      <h2 style="margin-top:18px">The δ trade-off</h2>
      <p><b>False acceptance</b> lets an unapproved vessel pass as approved (illegal fishing is missed). <b>False rejection</b> treats a licensed vessel as unknown (an honest fisher is suspected).</p>
      <table><tr><th>δ</th><th>False acceptance (${v.strangers} unapproved)</th><th>False rejection (${v.members} licensed)</th></tr>
      <tr class="ok"><td>${settings.delta} (current)</td><td>${pct(v.falseAccept)}</td><td>${pct(v.falseReject)}</td></tr>
      ${sweep.map(d => { const w = E.evaluate(settings.tau, d); return `<tr><td>${d}</td><td>${pct(w.falseAccept)}</td><td>${pct(w.falseReject)}</td></tr>`; }).join('')}</table>`;
    const count = f => alerts.filter(f).length;
    $('session').innerHTML = `<table>
      <tr><td>Alerts raised</td><td>${alerts.length}</td></tr>
      ${Object.keys(RANK).map(p => `<tr><td><span class="tag ${p}">${p}</span></td><td>${count(a => a.result.verdict.priority === p)}</td></tr>`).join('')}
      <tr><td>Patrols sent</td><td>${count(a => a.decision && a.decision.action === 'Dispatch patrol')}</td></tr>
      <tr><td>False alarms reported by patrols</td><td>${count(a => a.outcome === 'No violation found')}</td></tr>
      <tr><td>Appeals filed / upheld</td><td>${count(a => a.appeal)} / ${count(a => a.appeal && a.appeal.ruling === 'Appeal upheld')}</td></tr></table>`;
  }

  // ---------- setup ----------
  $('tabs').onclick = e => {
    const tab = e.target.dataset.tab;
    if (!tab) return;
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab').forEach(m => m.classList.toggle('active', m.id === tab));
    if (tab === 'report') setTimeout(renderReport, 30);
  };
  for (const [id, key, unit] of [['snr', 'snrDb', ' dB'], ['tau', 'tau', ''], ['delta', 'delta', '']]) {
    const input = $(id), out = $(id + 'Out');
    input.value = settings[key];
    out.textContent = settings[key] + unit;
    input.oninput = () => { settings[key] = Number(input.value); out.textContent = settings[key] + unit; };
    input.onchange = () => record('Demo user', `Sandbox setting ${key} changed to ${settings[key]}`);
  }
  drawMap(null);
  renderAudit();
  $('scenarios').innerHTML = '<p class="hint">Preparing the model…</p>';
  setTimeout(() => {
    E.train();
    $('scenarios').innerHTML = S.SCENARIOS.map(s => `<button data-key="${s.key}">${esc(s.title)}</button>`).join('');
    $('scenarios').onclick = e => {
      const key = e.target.dataset.key;
      if (key) runScenario(S.SCENARIOS.find(s => s.key === key));
    };
  }, 50);
})();
