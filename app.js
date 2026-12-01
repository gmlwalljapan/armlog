/* Screens, storage and events. Training rules live in logic.js. */
(function () {
  'use strict';
  const L = window.Logic;
  const KEY = 'armlog.v1';
  const PREVIEW = window.PREVIEW === true;
  const root = document.getElementById('app');
  const ARM = { L: 'Left arm', R: 'Right arm', B: 'Both arms' };
  const SHORT = { L: 'Left', R: 'Right', B: 'Both' };

  const esc = (v) => String(v).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- storage ---------- */
  let storageProblem = '';
  let state;
  function load() {
    let text = null;
    try { text = localStorage.getItem(KEY); } catch (e) {
      storageProblem = 'This browser is blocking storage, so nothing you enter will be kept.';
    }
    if (text) {
      try { return L.normalise(JSON.parse(text)); } catch (e) {
        try { localStorage.setItem(KEY + '.damaged', text); } catch (e2) { /* reported below */ }
        storageProblem = 'Saved data could not be read. A copy was set aside and the sample programme loaded.';
      }
    }
    return L.sampleState();
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {
      storageProblem = 'Could not save. Free some space, then export a backup from Settings.';
    }
  }

  /* ---------- view state ---------- */
  const view = { tab: 'today', exIndex: 0, dayId: null, progress: 'training', exId: null,
    metric: 'load', range: 'all' };
  let rest = null; // { until: timestamp }
  let charts = [];

  const unit = () => state.settings.unit;
  const exercise = (id) => state.exercises.find((e) => e.id === id);
  const day = (id) => state.programme.days.find((d) => d.id === id);
  const repWord = (measure) => (measure === 'hold' ? 'sec' : 'reps');
  const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const fmtDay = (key) => fmtDate(new Date(key + 'T12:00:00').getTime());
  const options = (list, selected) => list.map(([v, label]) =>
    `<option value="${esc(v)}"${String(v) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const parseNum = (text) => {
    const n = Number(String(text).trim().replace(',', '.'));
    return String(text).trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null;
  };

  function describeSets(sets, measure) {
    if (!sets.length) return '';
    const sameLoad = sets.every((s) => s.load === sets[0].load);
    return sameLoad
      ? `${sets[0].load} ${unit()} × ${sets.map((s) => s.reps).join(', ')} ${repWord(measure)}`
      : sets.map((s) => `${s.load} ${unit()} × ${s.reps}`).join(', ') + ` ${repWord(measure)}`;
  }

  /* ---------- Today ---------- */
  function todayScreen() {
    const next = L.nextDay(state);
    const chosen = day(view.dayId) || next;
    const last = [...state.workouts].sort((a, b) => b.startedAt - a.startedAt)[0];
    const key = L.dateKey(Date.now());
    const h = state.health[key] || {};
    const health = [['weight', `Body weight (${unit()})`], ['sleep', 'Sleep (hours)'],
      ['rhr', 'Resting heart rate'], ['hrv', 'HRV (ms)']];

    let plan = '<div class="card"><p>Your programme has no days yet.</p><button class="primary" data-act="tab" data-tab="programme">Build your programme</button></div>';
    if (chosen) {
      const preview = L.startWorkout(state, chosen.id, Date.now());
      plan = `<div class="card">
        <label>Training day<select id="daypick" data-change="day">${options(state.programme.days.map((d) =>
          [d.id, (next && d.id === next.id ? 'Next: ' : '') + d.name]), chosen.id)}</select></label>
        ${preview.entries.map((e) => `<div><h3>${esc(e.name)}</h3>${[...new Set(e.sets.map((s) => s.arm))].map((arm) =>
          `<p class="row muted"><span class="dot ${arm}"></span>${SHORT[arm]}: ${esc(describeSets(e.sets.filter((s) => s.arm === arm), e.measure))}</p>`).join('')}</div>`).join('')
          || '<p class="muted">No exercises in this day yet.</p>'}
        <button class="primary big wide" data-act="start" data-id="${chosen.id}"${preview.entries.length ? '' : ' disabled'}>Start workout</button>
      </div>`;
    }

    return `<h1>Today</h1>
      ${state.sample ? '<p class="notice">This is a sample programme with placeholder loads. Replace it with yours on the Programme tab, and set loads you can control.</p>' : ''}
      ${plan}
      <div class="card"><h2>Today’s health figures</h2>
        <div class="grid2">${health.map(([k, label]) => `<label>${label}<input id="h-${k}" inputmode="decimal" data-change="health" data-key="${k}" value="${h[k] ?? ''}" placeholder="–"></label>`).join('')}</div>
        <p class="muted">All optional. They save as you leave each box.</p></div>
      <button class="wide" data-act="table">Log table practice</button>
      ${last ? `<p class="muted">Last workout: ${esc(last.dayName)}, ${fmtDate(last.startedAt)}.</p>` : ''}`;
  }

  /* ---------- Active workout ---------- */
  function reasonText(entry, arm) {
    const r = entry.reasons[arm];
    if (!r) return '';
    const before = r.last.length ? `Last: ${describeSets(r.last, entry.measure)}. ` : '';
    const why = {
      first: 'First time, starting from your programme.',
      reset: 'Restarting from the load in your programme.',
      up: `Load up ${entry.rule.step} ${unit()}.`,
      build: entry.measure === 'hold' ? 'Same load, aim a little longer.' : 'Same load, aim for more reps.',
      pain: 'You flagged pain, so nothing goes up.',
    }[r.code];
    return before + why;
  }

  function setRow(set, i, entry) {
    const stepper = (field, label) => `<div class="stepper">
      <button data-act="step" data-i="${i}" data-field="${field}" data-dir="-1" aria-label="Less ${label}">−</button>
      <input id="s-${i}-${field}" inputmode="decimal" data-change="set" data-i="${i}" data-field="${field}" value="${set[field]}" aria-label="${SHORT[set.arm]} set ${set.n} ${label}">
      <button data-act="step" data-i="${i}" data-field="${field}" data-dir="1" aria-label="More ${label}">+</button></div>`;
    return `<div class="set${set.done ? ' done' : ''}">${stepper('load', 'load')}${stepper('reps', repWord(entry.measure))}
      <button class="check" data-act="done" data-i="${i}" aria-pressed="${set.done}" aria-label="${set.done ? 'Undo' : 'Confirm'} ${SHORT[set.arm]} set ${set.n}">${set.done ? '✓' : set.n}</button></div>
      ${set.done ? `<div class="extras"><select id="e-${i}" data-change="effort" data-i="${i}" aria-label="Effort for ${SHORT[set.arm]} set ${set.n}">
        ${options([['', 'Effort (optional)'], ...[5, 6, 7, 8, 9, 10].map((n) => [n, `Effort ${n} out of 10`])], set.effort ?? '')}</select>
        <button data-act="pain" data-i="${i}" aria-pressed="${set.pain}">${set.pain ? 'Pain flagged' : 'Flag pain'}</button></div>` : ''}`;
  }

  function workoutScreen() {
    const w = state.active;
    view.exIndex = Math.min(view.exIndex, w.entries.length - 1);
    const entry = w.entries[view.exIndex];
    const arms = [...new Set(entry.sets.map((s) => s.arm))];
    const lastOne = view.exIndex === w.entries.length - 1;
    return `<div><p class="muted">${esc(w.dayName)}, started ${new Date(w.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</p>
        <h1>${esc(entry.name)}</h1>
        <p class="muted">${entry.rule.sets} sets of ${entry.rule.min}–${entry.rule.max} ${repWord(entry.measure)}${entry.notes ? '. ' + esc(entry.notes) : ''}</p></div>
      <div class="pager" aria-label="Exercises">${w.entries.map((e, i) =>
        `<button data-act="goto" data-i="${i}" class="${e.sets.every((s) => s.done) ? 'complete' : ''}" aria-current="${i === view.exIndex ? 'step' : 'false'}" aria-label="${esc(e.name)}">${i + 1}</button>`).join('')}</div>
      ${arms.map((arm) => `<section class="card">
        <h2 class="row"><span class="dot ${arm}"></span>${ARM[arm]}</h2>
        <p class="muted">${esc(reasonText(entry, arm))}</p>
        ${entry.reasons[arm] && entry.reasons[arm].code === 'pain' ? `<button data-act="reduce" data-arm="${arm}">Reduce load by ${entry.rule.step || 1} ${unit()}</button>` : ''}
        <div class="colhead"><span>${unit()}</span><span>${repWord(entry.measure)}</span><span>done</span></div>
        ${entry.sets.map((s, i) => (s.arm === arm ? setRow(s, i, entry) : '')).join('')}
        <div class="row"><button class="quiet" data-act="addset" data-arm="${arm}">Add a set</button>
          <button class="quiet" data-act="dropset" data-arm="${arm}">Remove last open set</button></div>
      </section>`).join('')}
      <div class="row"><button class="grow" data-act="goto" data-i="${view.exIndex - 1}"${view.exIndex ? '' : ' disabled'}>Previous</button>
        <button class="grow${lastOne ? '' : ' primary'}" data-act="goto" data-i="${view.exIndex + 1}"${lastOne ? ' disabled' : ''}>Next exercise</button></div>
      <label>Workout notes<textarea id="wnotes" data-input="notes">${esc(w.notes)}</textarea></label>
      <button class="big wide${lastOne ? ' primary' : ''}" data-act="finish">Finish workout</button>
      <button class="quiet danger" data-act="discard">Discard workout</button>`;
  }

  /* ---------- Progress ---------- */
  const inRange = (ms) => view.range === 'all' || ms >= Date.now() - Number(view.range) * 864e5;
  const segmented = (name, list) => `<div class="segmented">${list.map(([v, label]) =>
    `<button data-act="seg" data-name="${name}" data-value="${v}" aria-pressed="${String(view[name]) === String(v)}">${label}</button>`).join('')}</div>`;

  /* Line chart. series: [{ key, name, points: [{ x, y }] }] */
  function chart(title, list, suffix) {
    const used = list.filter((s) => s.points.length);
    if (!used.length) return `<div class="card"><h3>${esc(title)}</h3><p class="muted">Nothing recorded in this period.</p></div>`;
    const all = used.flatMap((s) => s.points);
    const xs = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);
    let lo = Math.min(...all.map((p) => p.y));
    let hi = Math.max(...all.map((p) => p.y));
    if (lo === hi) { lo = Math.max(0, lo - 1); hi += 1; }
    const raw = (hi - lo) / 3;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw);
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const W = 340, H = 180, x0 = 44, x1 = 328, y0 = 10, y1 = 154;
    const X = (x) => (xs.length === 1 ? (x0 + x1) / 2 : x0 + ((x - xs[0]) / (xs[xs.length - 1] - xs[0])) * (x1 - x0));
    const Y = (y) => y1 - ((y - lo) / (hi - lo)) * (y1 - y0);
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(L.round(v));
    const mark = (key, p) => (key === 'R'
      ? `<rect x="${X(p.x) - 4}" y="${Y(p.y) - 4}" width="8" height="8" rx="1" fill="var(--right)" stroke="var(--surface)" stroke-width="1.5"/>`
      : `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4.5" fill="var(--${key === 'L' ? 'left' : 'both'})" stroke="var(--surface)" stroke-width="1.5"/>`);
    const color = { L: 'left', R: 'right', B: 'both' };
    const n = charts.push({ xs, used, suffix, X, W }) - 1;
    return `<div class="card"><h3>${esc(title)}</h3>
      ${used.length > 1 ? `<div class="legend">${used.map((s) => `<span><i class="dot ${s.key}"></i>${s.name}</span>`).join('')}</div>` : ''}
      <div class="chart" data-chart="${n}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
        ${ticks.map((v) => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${x0 - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
        <text x="${xs.length === 1 ? X(xs[0]) : x0}" y="${H - 8}" text-anchor="${xs.length === 1 ? 'middle' : 'start'}">${fmtDate(xs[0])}</text>
        ${xs.length > 1 && fmtDate(xs[0]) !== fmtDate(xs[xs.length - 1]) ? `<text x="${x1}" y="${H - 8}" text-anchor="end">${fmtDate(xs[xs.length - 1])}</text>` : ''}
        <line class="cross" x1="0" x2="0" y1="${y0}" y2="${y1}" stroke="var(--muted)" visibility="hidden"/>
        ${used.map((s) => `<polyline fill="none" stroke="var(--${color[s.key]})" stroke-width="2" stroke-linejoin="round" points="${s.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')}"/>${s.points.map((p) => mark(s.key, p)).join('')}`).join('')}
      </svg><div class="tip" hidden></div></div>
      <details><summary>Show as table</summary><div class="tablewrap"><table><tr><th>Date</th>${used.map((s) => `<th>${s.name}</th>`).join('')}</tr>
        ${[...xs].reverse().map((x) => `<tr><td>${fmtDate(x)}</td>${used.map((s) => {
          const p = s.points.find((q) => q.x === x);
          return `<td>${p ? p.y : '–'}</td>`;
        }).join('')}</tr>`).join('')}</table></div></details></div>`;
  }

  function showTip(event) {
    const box = event.target.closest && event.target.closest('.chart');
    document.querySelectorAll('.chart').forEach((c) => {
      if (c !== box) { c.querySelector('.tip').hidden = true; c.querySelector('.cross').setAttribute('visibility', 'hidden'); }
    });
    if (!box) return;
    const c = charts[Number(box.dataset.chart)];
    const rect = box.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * c.W;
    const x = c.xs.reduce((a, b) => (Math.abs(c.X(b) - px) < Math.abs(c.X(a) - px) ? b : a));
    const cross = box.querySelector('.cross');
    cross.setAttribute('x1', c.X(x)); cross.setAttribute('x2', c.X(x)); cross.setAttribute('visibility', 'visible');
    const tip = box.querySelector('.tip');
    tip.innerHTML = `<b>${fmtDate(x)}</b><br>` + c.used.map((s) => {
      const p = s.points.find((q) => q.x === x);
      return p ? `${s.name}: ${p.y} ${esc(c.suffix)}` : '';
    }).filter(Boolean).join('<br>');
    tip.hidden = false;
    const left = (c.X(x) / c.W) * rect.width;
    tip.style.left = Math.max(0, left > rect.width / 2 ? left - tip.offsetWidth - 8 : left + 8) + 'px';
  }

  function trainingProgress() {
    const trained = new Map();
    state.workouts.forEach((w) => w.entries.forEach((e) => {
      if (e.sets.some((s) => s.done)) trained.set(e.exerciseId, { name: (exercise(e.exerciseId) || e).name, measure: e.measure });
    }));
    if (!trained.size) return '<div class="card"><p>Finish your first workout and its charts appear here.</p></div>';
    if (!trained.has(view.exId)) view.exId = trained.keys().next().value;
    const { measure } = trained.get(view.exId);
    const metrics = [['load', 'Top load'], ['reps', measure === 'hold' ? 'Longest hold' : 'Most reps'], ['volume', 'Volume']];
    const suffix = { load: unit(), reps: repWord(measure), volume: `${unit()} × ${repWord(measure)}` }[view.metric];
    const data = L.series(state.workouts, view.exId, view.metric);
    const list = ['L', 'R', 'B'].map((k) => ({ key: k, name: SHORT[k], points: data[k].filter((p) => inRange(p.x)) }));
    const best = L.bestSets(state.workouts, view.exId);
    let gap = '';
    if (best.L && best.R) {
      const d = L.round(best.R.load - best.L.load);
      gap = d === 0 ? 'Both arms have the same best load.' : `${d > 0 ? 'Right' : 'Left'} best load is ${Math.abs(d)} ${unit()} ahead.`;
    }
    return `<label>Exercise<select id="exsel" data-change="exsel">${options([...trained].map(([id, v]) => [id, v.name]), view.exId)}</select></label>
      ${segmented('metric', metrics)}${segmented('range', [[28, '4 weeks'], [84, '12 weeks'], ['all', 'All']])}
      ${chart(`${metrics.find((m) => m[0] === view.metric)[1]} (${suffix})`, list, suffix)}
      <div class="card"><h3>Best sets, all time</h3><div class="tablewrap"><table><tr><th>Arm</th><th>Load</th><th>${repWord(measure)}</th><th>Date</th></tr>
        ${Object.entries(best).sort().map(([arm, b]) => `<tr><td><span class="dot ${arm}"></span> ${SHORT[arm]}</td><td>${b.load} ${unit()}</td><td>${b.reps}</td><td>${fmtDate(b.at)}</td></tr>`).join('')}</table></div>
        ${gap ? `<p class="muted">${gap}</p>` : ''}</div>`;
  }

  function healthProgress() {
    const dates = Object.keys(state.health).sort();
    const metrics = [['weight', 'Body weight', unit()], ['sleep', 'Sleep', 'hours'], ['rhr', 'Resting heart rate', 'bpm'], ['hrv', 'Heart rate variability', 'ms']];
    return segmented('range', [[28, '4 weeks'], [84, '12 weeks'], ['all', 'All']]) + metrics.map(([k, name, u]) => {
      const points = dates.filter((d) => state.health[d][k] !== undefined)
        .map((d) => ({ x: new Date(d + 'T12:00:00').getTime(), y: state.health[d][k] })).filter((p) => inRange(p.x));
      return chart(`${name} (${u})`, [{ key: 'B', name, points }], u);
    }).join('');
  }

  function history() {
    const items = [
      ...state.workouts.map((w) => ({ at: w.startedAt, html: `<div class="card"><h3>${esc(w.dayName)}</h3>
        <p class="muted">${fmtDate(w.startedAt)}, ${Math.max(1, Math.round((w.finishedAt - w.startedAt) / 60000))} min</p>
        <details><summary>Show sets</summary><div class="stack">${w.entries.map((e) => `<div><b>${esc(e.name)}</b>${['L', 'R', 'B'].map((arm) => {
          const done = e.sets.filter((s) => s.arm === arm && s.done);
          return done.length ? `<p class="muted">${SHORT[arm]}: ${esc(describeSets(done, e.measure))}${done.some((s) => s.pain) ? ' (pain flagged)' : ''}</p>` : '';
        }).join('')}</div>`).join('')}${w.notes ? `<p>${esc(w.notes)}</p>` : ''}
        <button class="danger" data-act="delworkout" data-id="${w.id}">Delete workout</button></div></details></div>` })),
      ...state.table.map((t) => ({ at: new Date(t.date + 'T12:00:00').getTime(), html: `<div class="card"><h3>Table practice${t.partner ? ' with ' + esc(t.partner) : ''}</h3>
        <p class="muted">${fmtDay(t.date)}, ${t.minutes} min. Rounds: left ${t.roundsL}, right ${t.roundsR}.${t.intensity ? ` Intensity ${t.intensity} out of 10.` : ''}</p>
        ${t.notes ? `<p>${esc(t.notes)}</p>` : ''}<button class="quiet danger" data-act="deltable" data-id="${t.id}">Delete session</button></div>` })),
    ].sort((a, b) => b.at - a.at);
    return items.length ? items.map((i) => i.html).join('') : '<div class="card"><p>Finished workouts and table sessions are listed here.</p></div>';
  }

  function progressScreen() {
    const body = { training: trainingProgress, health: healthProgress, history }[view.progress]();
    return `<h1>Progress</h1>${segmented('progress', [['training', 'Training'], ['health', 'Health'], ['history', 'History']])}${body}`;
  }

  /* ---------- Programme ---------- */
  function programmeScreen() {
    return `<h1>Programme</h1><p class="muted">Days rotate in this order.</p>
      ${state.programme.days.map((d, di) => `<div class="card">
        <div class="row between"><h2 class="grow">${esc(d.name)}</h2><button class="quiet" data-act="editday" data-id="${d.id}">Edit day</button></div>
        ${d.items.map((it) => {
          const ex = exercise(it.exerciseId);
          return ex ? `<button class="wide" style="text-align:left" data-act="edititem" data-day="${d.id}" data-id="${it.id}"><b>${esc(ex.name)}</b><br><span class="muted">${it.sets} × ${it.min}–${it.max} ${repWord(ex.measure)}, from ${it.load} ${unit()}</span></button>` : '';
        }).join('')}
        <button data-act="additem" data-day="${d.id}">Add exercise to day ${di + 1}</button></div>`).join('')}
      <button class="primary wide" data-act="addday">Add a training day</button>
      <div class="card"><h2>Exercise list</h2><p class="muted">Save a new handle, strap or pulley setup as its own exercise, so progress compares like with like.</p>
        ${state.exercises.map((e) => `<button style="text-align:left" data-act="editex" data-id="${e.id}"><b>${esc(e.name)}</b><br><span class="muted">${esc(e.category)}${e.notes ? ', ' + esc(e.notes) : ''}</span></button>`).join('')}
        <button data-act="newex">New exercise</button></div>
      ${state.sample ? '<button class="danger wide" data-act="clearsample">Remove the sample programme</button>' : ''}`;
  }

  /* ---------- Settings ---------- */
  function settingsScreen() {
    const locked = state.workouts.length > 0 || state.active;
    const when = state.settings.lastBackup ? fmtDate(state.settings.lastBackup) : 'never';
    return `<h1>Settings</h1>
      <div class="card"><label>Weight unit<select id="unit" data-change="unit"${locked ? ' disabled' : ''}>${options([['kg', 'Kilograms (kg)'], ['lb', 'Pounds (lb)']], unit())}</select></label>
        <p class="muted">${locked ? 'Locked because you have logged training. Numbers are not converted.' : 'Choose before your first workout. Changing it does not convert numbers.'}</p></div>
      <div class="card"><h2>Backup</h2><p class="muted">Your data lives only in this browser. Last backup: ${when}.</p>
        ${PREVIEW ? '' : '<button class="primary" data-act="export">Save backup file</button>'}
        <button data-act="copy">Copy backup as text</button></div>
      <div class="card"><h2>Restore</h2><p class="muted">Restoring replaces everything in the app.</p>
        <label>Backup file<input type="file" id="file" data-change="file" accept=".json,application/json"></label>
        <label>Or paste backup text<textarea id="paste"></textarea></label>
        <button data-act="restorepaste">Restore pasted backup</button></div>
      <button class="danger wide" data-act="reset">Erase all data</button>`;
  }

  /* ---------- render ---------- */
  function render(keepScroll = true) {
    const y = window.scrollY;
    const open = [...document.querySelectorAll('details')].map((d) => d.open);
    charts = [];
    const inWorkout = view.tab === 'today' && state.active;
    const screen = inWorkout ? workoutScreen
      : { today: todayScreen, progress: progressScreen, programme: programmeScreen, settings: settingsScreen }[view.tab];
    root.innerHTML = `<main class="stack">
      ${PREVIEW ? '<p class="notice">Preview for trying the screens. Keep real training in the installed app.</p>' : ''}
      ${storageProblem ? `<p class="notice" role="alert">${esc(storageProblem)}</p>` : ''}${screen()}</main>
      <nav>${[['today', state.active ? 'Workout' : 'Today'], ['progress', 'Progress'], ['programme', 'Programme'], ['settings', 'Settings']]
        .map(([t, label]) => `<button data-act="tab" data-tab="${t}" aria-current="${view.tab === t ? 'page' : 'false'}">${label}</button>`).join('')}</nav>
      <div class="rest" id="rest" hidden><span>Rest</span><strong id="restclock" role="timer"></strong><button data-act="restadd">+30 s</button><button data-act="restskip">Close</button></div>`;
    if (keepScroll) document.querySelectorAll('details').forEach((d, i) => { d.open = Boolean(open[i]); });
    window.scrollTo(0, keepScroll ? y : 0);
    tick();
  }

  function tick() {
    const box = document.getElementById('rest');
    if (!box) return;
    box.hidden = !(rest && state.active && view.tab === 'today');
    if (box.hidden) return;
    const left = Math.max(0, Math.ceil((rest.until - Date.now()) / 1000));
    document.getElementById('restclock').textContent = left
      ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Go';
  }

  /* ---------- sheets and confirmations ---------- */
  function closeSheet() { document.querySelectorAll('.overlay').forEach((o) => o.remove()); }
  function sheet(title, body, buttons) {
    closeSheet();
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<form class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" novalidate><h2>${esc(title)}</h2>${body}
      <p class="notice" data-error hidden></p>${buttons.map((b, i) => `<button type="${b.submit ? 'submit' : 'button'}" class="wide ${b.cls || ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}
      <button type="button" class="quiet" data-close>Cancel</button></form>`;
    const form = el.querySelector('form');
    const run = (b) => {
      const values = Object.fromEntries(new FormData(form));
      const error = b.run(values);
      if (error) { const p = form.querySelector('[data-error]'); p.textContent = error; p.hidden = false; p.scrollIntoView({ block: 'nearest' }); return; }
      if (el.isConnected) el.remove();
      render();
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); run(buttons.find((b) => b.submit)); });
    el.addEventListener('click', (e) => {
      if (e.target === el || e.target.closest('[data-close]')) { el.remove(); return; }
      const b = e.target.closest('[data-b]');
      if (b && b.type === 'button') run(buttons[Number(b.dataset.b)]);
    });
    document.body.appendChild(el);
  }
  const ask = (title, message, label, action) =>
    sheet(title, `<p>${esc(message)}</p>`, [{ label, cls: 'primary', run: () => { action(); } }]);
  const field = (name, label, value, extra = 'inputmode="decimal"') =>
    `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;

  function touchProgramme() { state.sample = false; save(); }

  function editExercise(ex, after) {
    const used = ex && (state.workouts.concat(state.active || []).some((w) => w.entries.some((e) => e.exerciseId === ex.id)));
    const e = ex || { name: '', category: 'Pronation', measure: 'reps', sides: 'each', notes: '' };
    const buttons = [{ label: 'Save exercise', cls: 'primary', submit: true, run: (v) => {
      if (!v.name.trim()) return 'Give the exercise a name.';
      const next = { id: ex ? ex.id : L.uid(), name: v.name.trim(), category: v.category,
        measure: v.measure || e.measure, sides: v.sides || e.sides, notes: v.notes.trim() };
      if (ex) Object.assign(ex, next); else state.exercises.push(next);
      touchProgramme();
      if (after) after(next);
    } }];
    if (ex) {
      buttons.push({ label: 'Duplicate as a new variation', run: () => {
        state.exercises.push({ ...ex, id: L.uid(), name: ex.name + ' (variation)' }); touchProgramme();
      } });
      buttons.push({ label: 'Delete exercise', cls: 'danger', run: () => {
        if (state.programme.days.some((d) => d.items.some((i) => i.exerciseId === ex.id))) return 'Remove it from your training days first.';
        state.exercises = state.exercises.filter((x) => x !== ex); touchProgramme();
      } });
    }
    sheet(ex ? 'Edit exercise' : 'New exercise', `${field('name', 'Name', e.name, 'maxlength="80"')}
      <label>Movement<select name="category">${options(L.CATEGORIES.map((c) => [c, c]), e.category)}</select></label>
      <label>Measured in<select name="measure"${used ? ' disabled' : ''}>${options([['reps', 'Repetitions'], ['hold', 'Timed hold (seconds)']], e.measure)}</select></label>
      <label>Arms<select name="sides"${used ? ' disabled' : ''}>${options([['each', 'Each arm separately'], ['both', 'Both arms together']], e.sides)}</select></label>
      ${used ? '<p class="muted">Measure and arms are fixed once an exercise has been logged. Duplicate it to change them.</p>' : ''}
      <label>Setup notes (handle, strap, pulley height)<textarea name="notes">${esc(e.notes)}</textarea></label>`, buttons);
  }

  function editItem(d, item, exId) {
    const it = item || { exerciseId: exId || (state.exercises[0] || {}).id, sets: 3, min: 8, max: 12, load: 0, step: unit() === 'kg' ? 1.25 : 2.5, effort: 8, rest: 90 };
    const buttons = [{ label: 'Save', cls: 'primary', submit: true, run: (v) => {
      const n = {};
      for (const k of ['sets', 'min', 'max', 'load', 'step', 'effort', 'rest']) {
        n[k] = parseNum(v[k]);
        if (n[k] === null) return 'Every box needs a number of zero or more.';
      }
      if (![n.sets, n.min, n.max, n.rest].every(Number.isInteger)) return 'Sets, range and rest must be whole numbers.';
      if (n.sets < 1 || n.sets > 20) return 'Use between 1 and 20 sets.';
      if (n.min < 1 || n.max < n.min || n.max > 999) return 'The top of the range must be at least the bottom, and both at least 1.';
      if (!Number.isInteger(n.effort) || n.effort < 1 || n.effort > 10) return 'Target effort is a whole number from 1 to 10.';
      if (n.rest > 900) return 'Rest can be up to 900 seconds.';
      const loadChanged = item && (item.load !== n.load || item.exerciseId !== v.exerciseId);
      const next = { id: item ? item.id : L.uid(), exerciseId: v.exerciseId, ...n, loadSetAt: loadChanged ? Date.now() : (item ? item.loadSetAt : 0) };
      if (item) Object.assign(item, next); else d.items.push(next);
      touchProgramme();
    } }];
    if (item) {
      const i = d.items.indexOf(item);
      if (i > 0) buttons.push({ label: 'Move earlier', run: () => { d.items.splice(i - 1, 0, d.items.splice(i, 1)[0]); touchProgramme(); } });
      if (i < d.items.length - 1) buttons.push({ label: 'Move later', run: () => { d.items.splice(i + 1, 0, d.items.splice(i, 1)[0]); touchProgramme(); } });
      buttons.push({ label: 'Remove from this day', cls: 'danger', run: () => { d.items.splice(i, 1); touchProgramme(); } });
    }
    sheet(item ? 'Edit targets' : 'Add exercise', `<label>Exercise<select name="exerciseId">${options(state.exercises.map((e) => [e.id, e.name]), it.exerciseId)}</select></label>
      <div class="grid2">${field('sets', 'Sets per arm', it.sets)}${field('load', `Starting load (${unit()})`, it.load)}
      ${field('min', 'Range bottom (reps or sec)', it.min)}${field('max', 'Range top (reps or sec)', it.max)}
      ${field('step', `Load step (${unit()})`, it.step)}${field('effort', 'Target effort (1–10)', it.effort)}
      ${field('rest', 'Rest (seconds)', it.rest)}</div>
      <p class="muted">If you change the starting load, the next workout restarts from it.</p>`, buttons);
  }

  function editDay(d) {
    const i = state.programme.days.indexOf(d);
    const days = state.programme.days;
    const buttons = [{ label: 'Save day', cls: 'primary', submit: true, run: (v) => {
      if (!v.name.trim()) return 'Give the day a name.';
      if (d) d.name = v.name.trim(); else days.push({ id: L.uid(), name: v.name.trim(), items: [] });
      touchProgramme();
    } }];
    if (d) {
      if (i > 0) buttons.push({ label: 'Move earlier in rotation', run: () => { days.splice(i - 1, 0, days.splice(i, 1)[0]); touchProgramme(); } });
      buttons.push({ label: 'Delete day', cls: 'danger', run: () => {
        ask('Delete this day?', 'Workouts already logged stay in your history.', 'Delete day', () => { days.splice(days.indexOf(d), 1); touchProgramme(); });
      } });
    }
    sheet(d ? 'Edit day' : 'New training day', field('name', 'Day name', d ? d.name : `Day ${days.length + 1}`, 'maxlength="80"'), buttons);
  }

  function tableSheet() {
    sheet('Table practice', `${field('date', 'Date', L.dateKey(Date.now()), 'type="date"')}
      ${field('partner', 'Partner (optional)', '', 'maxlength="80"')}
      <div class="grid2">${field('minutes', 'Minutes', '')}${field('intensity', 'Intensity (1–10, optional)', '')}
      ${field('roundsL', 'Left arm rounds', '0')}${field('roundsR', 'Right arm rounds', '0')}</div>
      <label>Notes<textarea name="notes"></textarea></label>`, [{ label: 'Save session', cls: 'primary', submit: true, run: (v) => {
      const minutes = parseNum(v.minutes), roundsL = parseNum(v.roundsL), roundsR = parseNum(v.roundsR);
      const intensity = v.intensity.trim() === '' ? null : parseNum(v.intensity);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return 'Choose a date.';
      if (!minutes) return 'Enter how many minutes you practised.';
      if (roundsL === null || roundsR === null) return 'Rounds need a number; use 0 for none.';
      if (v.intensity.trim() !== '' && !(intensity >= 1 && intensity <= 10)) return 'Intensity is from 1 to 10.';
      state.table.push({ id: L.uid(), date: v.date, minutes, partner: v.partner.trim(), roundsL, roundsR, intensity, notes: v.notes.trim() });
      save();
    } }]);
  }

  /* ---------- backup ---------- */
  async function exportFile() {
    const name = `arm-training-backup-${L.dateKey(Date.now())}.json`;
    const file = new File([JSON.stringify(state)], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
    } catch (e) { return; } // share sheet closed
    state.settings.lastBackup = Date.now(); save(); render();
  }
  async function copyBackup() {
    const text = JSON.stringify(state);
    try {
      await navigator.clipboard.writeText(text);
      state.settings.lastBackup = Date.now(); save(); render();
      sheet('Backup copied', '<p>Paste it into a note or an email to yourself.</p>', []);
    } catch (e) {
      sheet('Copy this backup', `<p>Select all of the text and copy it.</p><textarea readonly>${esc(text)}</textarea>`, []);
    }
  }
  function restore(text) {
    let next;
    try { next = L.normalise(JSON.parse(text)); } catch (e) {
      sheet('Could not restore', '<p>This is not a backup from this app, or it is damaged. Nothing was changed.</p>', []);
      return;
    }
    ask('Replace all data?', `The backup holds ${next.workouts.length} workouts. It will replace what is in the app now.`, 'Restore backup', () => {
      state = next; rest = null; view.dayId = null; storageProblem = ''; save();
    });
  }

  /* ---------- actions ---------- */
  const entry = () => state.active.entries[view.exIndex];
  function finish() {
    const w = state.active;
    const sets = w.entries.flatMap((e) => e.sets);
    const open = sets.filter((s) => !s.done).length;
    if (open === sets.length) return sheet('Nothing logged yet', '<p>Confirm at least one set, or discard the workout.</p>', []);
    const done = () => {
      w.finishedAt = Date.now(); state.workouts.push(w); state.active = null; rest = null; view.dayId = null; save();
      view.tab = 'progress'; view.progress = 'history';
    };
    if (open) return ask('Finish with open sets?', `${open} sets are not confirmed and will not count.`, 'Finish workout', done);
    done(); render(false);
  }

  const actions = {
    tab: (d) => { view.tab = d.tab; render(false); },
    start: (d) => { state.active = L.startWorkout(state, d.id, Date.now()); view.exIndex = 0; rest = null; save(); render(false); },
    goto: (d) => { view.exIndex = Math.max(0, Number(d.i)); render(false); },
    step: (d) => {
      const e = entry(), s = e.sets[d.i];
      const size = d.field === 'load' ? (e.rule.step || 1) : (e.measure === 'hold' ? L.HOLD_INCREMENT : 1);
      L.adjustSet(e, Number(d.i), d.field, s[d.field] + size * Number(d.dir)); save(); render();
    },
    done: (d) => {
      const s = entry().sets[d.i];
      s.done = !s.done;
      if (s.done) rest = entry().rule.rest ? { until: Date.now() + entry().rule.rest * 1000 } : null;
      else { s.effort = null; s.pain = false; rest = null; }
      save(); render();
    },
    pain: (d) => { const s = entry().sets[d.i]; s.pain = !s.pain; save(); render(); },
    reduce: (d) => {
      const e = entry();
      e.sets.forEach((s) => { if (s.arm === d.arm && !s.done) s.load = Math.max(0, L.round(s.load - (e.rule.step || 1))); });
      save(); render();
    },
    addset: (d) => {
      const e = entry(), mine = e.sets.filter((s) => s.arm === d.arm);
      if (mine.length >= 20) return;
      const from = mine[mine.length - 1] || { load: 0, reps: e.rule.min, n: 0 };
      const set = { arm: d.arm, n: from.n + 1, planned: { load: from.load, reps: from.reps }, load: from.load, reps: from.reps, effort: null, pain: false, done: false };
      const at = mine.length ? e.sets.indexOf(from) + 1 : e.sets.length;
      e.sets.splice(at, 0, set); save(); render();
    },
    dropset: (d) => {
      const e = entry(), mine = e.sets.filter((s) => s.arm === d.arm);
      const last = mine[mine.length - 1];
      if (mine.length > 1 && !last.done) { e.sets.splice(e.sets.indexOf(last), 1); save(); render(); }
    },
    finish,
    discard: () => ask('Discard this workout?', 'The sets you logged in it will be lost.', 'Discard workout', () => { state.active = null; rest = null; save(); }),
    restadd: () => { rest.until = Math.max(Date.now(), rest.until) + 30000; tick(); },
    restskip: () => { rest = null; tick(); },
    seg: (d) => { view[d.name] = d.value; render(); },
    table: tableSheet,
    delworkout: (d) => ask('Delete this workout?', 'It will be removed from history and charts.', 'Delete workout', () => { state.workouts = state.workouts.filter((w) => w.id !== d.id); save(); }),
    deltable: (d) => ask('Delete this session?', 'This cannot be undone.', 'Delete session', () => { state.table = state.table.filter((t) => t.id !== d.id); save(); }),
    addday: () => editDay(null),
    editday: (d) => editDay(day(d.id)),
    additem: (d) => (state.exercises.length ? editItem(day(d.day)) : editExercise(null)),
    edititem: (d) => editItem(day(d.day), day(d.day).items.find((i) => i.id === d.id)),
    newex: () => editExercise(null),
    editex: (d) => editExercise(exercise(d.id)),
    clearsample: () => ask('Remove the sample?', 'The sample days and any sample exercise you have not logged are removed.', 'Remove sample', () => {
      const logged = new Set(state.workouts.concat(state.active || []).flatMap((w) => w.entries.map((e) => e.exerciseId)));
      state.programme.days = []; state.exercises = state.exercises.filter((e) => logged.has(e.id)); touchProgramme();
    }),
    export: exportFile,
    copy: copyBackup,
    restorepaste: () => restore(document.getElementById('paste').value),
    reset: () => ask('Erase all data?', 'Your programme, history and health figures will be deleted. Save a backup first if you want them.', 'Erase everything', () => { state = L.sampleState(); rest = null; view.dayId = null; save(); }),
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) actions[b.dataset.act](b.dataset);
  });

  /* Typed values update in place. Redrawing here would swallow the tap that ended the edit. */
  root.addEventListener('change', (e) => {
    const t = e.target, d = t.dataset;
    switch (d.change) {
      case 'set': {
        const n = parseNum(t.value);
        if (n !== null) L.adjustSet(entry(), Number(d.i), d.field, n);
        save();
        entry().sets.forEach((s, i) => {
          const input = document.getElementById(`s-${i}-${d.field}`);
          if (input) input.value = s[d.field];
        });
        break;
      }
      case 'effort': entry().sets[d.i].effort = t.value ? Number(t.value) : null; save(); break;
      case 'health': {
        const key = L.dateKey(Date.now());
        const values = { ...(state.health[key] || {}) };
        const n = parseNum(t.value);
        if (n === null) delete values[d.key]; else values[d.key] = n;
        if (Object.keys(values).length) state.health[key] = values; else delete state.health[key];
        t.value = n === null ? '' : n;
        save(); break;
      }
      case 'day': view.dayId = t.value; render(); break;
      case 'exsel': view.exId = t.value; render(); break;
      case 'unit': state.settings.unit = t.value; save(); render(); break;
      case 'file': if (t.files[0]) t.files[0].text().then(restore); t.value = ''; break;
    }
  });
  root.addEventListener('input', (e) => {
    if (e.target.dataset.input === 'notes') { state.active.notes = e.target.value; save(); }
  });
  root.addEventListener('pointermove', showTip);
  root.addEventListener('pointerdown', showTip);

  state = load();
  render(false);
  setInterval(tick, 500);
  if (!PREVIEW && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* still works online */ });
  }
  if (!PREVIEW && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
