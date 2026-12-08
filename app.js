/* Screens, storage and events. Training rules live in logic.js. */
(function () {
  'use strict';
  const L = window.Logic;
  const KEY = 'armlog.v1';
  const PREVIEW = window.PREVIEW === true;
  const root = document.getElementById('app');
  const SHORT = { L: 'Left', R: 'Right', B: 'Both' };
  const I = window.I18n;
  const deviceLang = String(navigator.language).toLowerCase().startsWith('ja') ? 'ja' : 'en';
  const lang = () => (state && state.settings.lang) || deviceLang;
  const t = (key, vars) => I.t(lang(), key, vars);
  const tx = (text) => I.content(lang(), text); // built-in programme names
  const exName = (ex) => (lang() === 'ja' && ex.nameJa) || tx(ex.name);
  const entryName = (e) => exName(exercise(e.exerciseId) || e);
  const short = (arm) => t(SHORT[arm]);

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
  function save(localOnly) {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {
      storageProblem = 'Could not save. Free some space, then export a backup from Settings.';
    }
    if (!localOnly) scheduleSync();
  }

  /* ---------- view state ---------- */
  const view = { tab: 'today', exIndex: 0, dayId: null, progress: 'training', ptab: 'sets', exId: null,
    metric: 'load', range: 'all' };
  let rest = null; // { until: timestamp }
  let charts = [];

  const unit = () => state.settings.unit;
  const exercise = (id) => state.exercises.find((e) => e.id === id);
  const byName = (list) => [...list].sort((a, b) => exName(a).localeCompare(exName(b), locale(), { sensitivity: 'base', numeric: true }));
  const day = (id) => state.programme.days.find((d) => d.id === id);
  const limbName = (exerciseId, arm) => {
    const limb = (exercise(exerciseId) || {}).category === 'Lower body' ? 'leg' : 'arm';
    return t({ L: `Left ${limb}`, R: `Right ${limb}`, B: `Both ${limb}s` }[arm]);
  };
  const working = (sets) => sets.filter((s) => !s.warm);
  const setName = (s) => t(s.warm ? '{arm} warm-up {n}' : '{arm} set {n}', { arm: short(s.arm), n: s.n });
  const repKey = (measure) => (measure === 'hold' ? 'sec' : 'reps');
  const repWord = (measure) => t(repKey(measure));
  const unitWord = () => t(unit());
  const loadStep = () => L.loadIncrement(unit()); // smallest plate pair: 2 × 0.625 kg or 2 × 1.25 lb

  const range = (r) => (r.min === r.max ? String(r.min) : `${r.min}–${r.max}`);
  const locale = () => (lang() === 'ja' ? 'ja-JP' : 'en-GB');
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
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
      ? `${sets[0].load} ${unitWord()} × ${sets.map((s) => s.reps).join(', ')} ${repWord(measure)}`
      : sets.map((s) => `${s.load} ${unitWord()} × ${s.reps}`).join(', ') + ` ${repWord(measure)}`;
  }

  /* ---------- Today ---------- */
  function todayScreen() {
    const next = L.nextDay(state);
    const planned = L.scheduledFor(state, Date.now());
    const plannedDay = planned && planned.slot.startsWith('day:') ? day(planned.slot.slice(4)) : null;
    const chosen = day(view.dayId) || plannedDay || next;
    const last = [...state.workouts].sort((a, b) => b.startedAt - a.startedAt)[0];

    let plan = `<div class="card"><p>${t('Your programme has no days yet.')}</p><button class="primary" data-act="tab" data-tab="programme">${t('Build your programme')}</button></div>`;
    if (chosen) {
      const preview = L.startWorkout(state, chosen.id, Date.now());
      plan = `<div class="card">
        <label>${t('Training day')}<select id="daypick" data-change="day">${options(state.programme.days.map((d) =>
          [d.id, next && d.id === next.id ? t('Next: {day}', { day: tx(d.name) }) : tx(d.name)]), chosen.id)}</select></label>
        ${preview.entries.map((e) => `<div><h3>${esc(entryName(e))}</h3>${[...new Set(e.sets.map((s) => s.arm))].map((arm) =>
          `<p class="row muted"><span class="dot ${arm}"></span>${short(arm)}: ${esc(describeSets(working(e.sets).filter((s) => s.arm === arm), e.measure))}${e.rule.warm ? t(', after {n} warm-up', { n: e.rule.warm }) : ''}</p>`).join('')}</div>`).join('')
          || `<p class="muted">${t('No exercises in this day yet.')}</p>`}
        <button class="primary big wide" data-act="start" data-id="${chosen.id}"${preview.entries.length ? '' : ' disabled'}>${t('Start workout')}</button>
      </div>`;
    }

    return `<div class="row between"><h1>${t('Today')}</h1><button data-act="lang" lang="${lang() === 'ja' ? 'en' : 'ja'}">${lang() === 'ja' ? 'English' : '日本語'}</button></div>
      ${backupBanner()}
      ${state.sample ? `<p class="notice">${t('This is a sample programme with placeholder loads. Replace it with yours on the Programme tab, and set loads you can control.')}</p>` : ''}
      ${wavePrompt()}
      ${planned ? `<p class="notice">${t('Today in your schedule: {activity}', { activity: esc(slotLabel(planned.slot)) })}</p>` : ''}
      ${plan}
      <button class="wide" data-act="table">${t('Log table practice')}</button>
      ${last ? `<p class="muted">${t('Last workout: {day}, {date}.', { day: esc(tx(last.dayName)), date: fmtDate(last.startedAt) })}</p>` : ''}`;
  }

  /* ---------- Active workout ---------- */
  function reasonText(entry, arm) {
    const r = entry.reasons[arm];
    if (!r) return '';
    const before = r.last.length ? t('Last: {sets}.', { sets: describeSets(r.last, entry.measure) }) + ' ' : '';
    const why = {
      first: t('First time, starting from your programme.'),
      reset: t('Restarting from the load in your programme.'),
      up: t('Load up {step} {unit}.', { step: entry.rule.step, unit: unitWord() }),
      build: entry.measure === 'hold' ? t('Same load, aim a little longer.') : t('Same load, aim for more reps.'),
      pain: t('You flagged pain, so nothing goes up.'),
      wave: r.wave ? t('Wave step {step} of {total}: {reps} reps at {pct}% of your {oneRm} {unit} estimate.',
        { step: r.wave.step, total: r.wave.total, reps: entry.rule.min, pct: r.wave.pct, oneRm: r.wave.oneRm, unit: unitWord() }) : '',
    }[r.code];
    return before + why;
  }

  function setRow(set, i, entry) {
    const stepper = (field, label) => `<div class="stepper">
      <button data-act="step" data-i="${i}" data-field="${field}" data-dir="-1" aria-label="${t(`Less ${label}`)}">−</button>
      <input id="s-${i}-${field}" inputmode="decimal" data-change="set" data-i="${i}" data-field="${field}" value="${set[field]}" aria-label="${setName(set)} ${t(label)}">
      <button data-act="step" data-i="${i}" data-field="${field}" data-dir="1" aria-label="${t(`More ${label}`)}">+</button></div>`;
    return `<div class="set${set.done ? ' done' : ''}${set.warm ? ' warm' : ''}">${stepper('load', 'load')}${stepper('reps', repKey(entry.measure))}
      <button class="check" data-act="done" data-i="${i}" aria-pressed="${set.done}" aria-label="${t(set.done ? 'Undo {set}' : 'Confirm {set}', { set: setName(set) })}">${set.done ? '✓' : (set.warm ? 'W' : set.n)}</button></div>
      ${set.done && !set.warm ? `<div class="extras"><select id="e-${i}" data-change="effort" data-i="${i}" aria-label="${t('Effort for {set}', { set: setName(set) })}">
        ${options([['', t('Effort (optional)')], ...[5, 6, 7, 8, 9, 10].map((n) => [n, t('Effort {n} out of 10', { n })])], set.effort ?? '')}</select>
        <button data-act="pain" data-i="${i}" aria-pressed="${set.pain}">${set.pain ? t('Pain flagged') : t('Flag pain')}</button></div>` : ''}`;
  }

  function workoutScreen() {
    const w = state.active;
    view.exIndex = Math.min(view.exIndex, w.entries.length - 1);
    const entry = w.entries[view.exIndex];
    const arms = [...new Set(entry.sets.map((s) => s.arm))];
    const lastOne = view.exIndex === w.entries.length - 1;
    return `<div><p class="muted">${t('{day}, started {time}', { day: esc(tx(w.dayName)), time: new Date(w.startedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) })}</p>
        <h1>${esc(entryName(entry))}</h1>
        <p class="muted">${t('{sets} sets of {range} {unit}', { sets: entry.rule.sets, range: range(entry.rule), unit: repWord(entry.measure) })}</p>
        ${entry.notes ? `<p class="muted">${esc(tx(entry.notes))}</p>` : ''}</div>
      <div class="pager" aria-label="${t('Exercises')}">${w.entries.map((e, i) =>
        `<button data-act="goto" data-i="${i}" class="${working(e.sets).every((s) => s.done) ? 'complete' : ''}" aria-current="${i === view.exIndex ? 'step' : 'false'}" aria-label="${esc(entryName(e))}">${i + 1}</button>`).join('')}</div>
      ${arms.map((arm) => `<section class="card">
        <h2 class="row"><span class="dot ${arm}"></span>${limbName(entry.exerciseId, arm)}</h2>
        <p class="muted">${esc(reasonText(entry, arm))}</p>
        ${entry.reasons[arm] && entry.reasons[arm].code === 'pain' ? `<button data-act="reduce" data-arm="${arm}">${t('Reduce load by {step} {unit}', { step: loadStep(), unit: unitWord() })}</button>` : ''}
        <div class="colhead"><span>${unitWord()}</span><span>${repWord(entry.measure)}</span><span>${t('done')}</span></div>
        ${entry.sets.some((s) => s.arm === arm && s.warm) ? `<p class="muted">${t('Warm-up (W)')}</p>${entry.sets.map((s, i) => (s.arm === arm && s.warm ? setRow(s, i, entry) : '')).join('')}<p class="muted">${t('Working sets')}</p>` : ''}
        ${entry.sets.map((s, i) => (s.arm === arm && !s.warm ? setRow(s, i, entry) : '')).join('')}
        <div class="row"><button class="quiet" data-act="addset" data-arm="${arm}">${t('Add a set')}</button>
          <button class="quiet" data-act="dropset" data-arm="${arm}">${t('Remove last open set')}</button></div>
      </section>`).join('')}
      <div class="row"><button class="grow" data-act="goto" data-i="${view.exIndex - 1}"${view.exIndex ? '' : ' disabled'}>${t('Previous')}</button>
        <button class="grow${lastOne ? '' : ' primary'}" data-act="goto" data-i="${view.exIndex + 1}"${lastOne ? ' disabled' : ''}>${t('Next exercise')}</button></div>
      <label>${t('Workout notes')}<textarea id="wnotes" data-input="notes">${esc(w.notes)}</textarea></label>
      <button class="big wide${lastOne ? ' primary' : ''}" data-act="finish">${t('Finish workout')}</button>
      <button class="quiet danger" data-act="discard">${t('Discard workout')}</button>`;
  }

  /* ---------- Progress ---------- */
  const inRange = (ms) => view.range === 'all' || ms >= Date.now() - Number(view.range) * 864e5;
  const segmented = (name, list) => `<div class="segmented">${list.map(([v, label]) =>
    `<button data-act="seg" data-name="${name}" data-value="${v}" aria-pressed="${String(view[name]) === String(v)}">${label}</button>`).join('')}</div>`;

  const ranges = () => [[28, t('4 weeks')], [84, t('12 weeks')], ['all', t('All')]];

  /* Line chart. series: [{ key, name, points: [{ x, y }] }] */
  function chart(title, list, suffix) {
    const used = list.filter((s) => s.points.length);
    if (!used.length) return `<div class="card"><h3>${esc(title)}</h3><p class="muted">${t('Nothing recorded in this period.')}</p></div>`;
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
      <details><summary>${t('Show as table')}</summary><div class="tablewrap"><table><tr><th>${t('Date')}</th>${used.map((s) => `<th>${s.name}</th>`).join('')}</tr>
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
      if (working(e.sets).some((s) => s.done)) trained.set(e.exerciseId, { name: entryName(e), measure: e.measure });
    }));
    if (!trained.size) return `<div class="card"><p>${t('Finish your first workout and its charts appear here.')}</p></div>`;
    if (!trained.has(view.exId)) view.exId = trained.keys().next().value;
    const { measure } = trained.get(view.exId);
    const metrics = [['load', t('Top load')], ['reps', measure === 'hold' ? t('Longest hold') : t('Most reps')], ['volume', t('Volume')]];
    const suffix = { load: unitWord(), reps: repWord(measure), volume: `${unitWord()} × ${repWord(measure)}` }[view.metric];
    const data = L.series(state.workouts, view.exId, view.metric);
    const list = ['L', 'R', 'B'].map((k) => ({ key: k, name: short(k), points: data[k].filter((p) => inRange(p.x)) }));
    const best = L.bestSets(state.workouts, view.exId);
    let gap = '';
    if (best.L && best.R) {
      const d = L.round(best.R.load - best.L.load);
      const vars = { d: Math.abs(d), unit: unitWord() };
      gap = d === 0 ? t('Both arms have the same best load.') : (d > 0 ? t('Right best load is {d} {unit} ahead.', vars) : t('Left best load is {d} {unit} ahead.', vars));
    }
    return `<label>${t('Exercise')}<select id="exsel" data-change="exsel">${options([...trained].sort((a, b) => a[1].name.localeCompare(b[1].name, locale(), { sensitivity: 'base', numeric: true })).map(([id, v]) => [id, v.name]), view.exId)}</select></label>
      ${segmented('metric', metrics)}${segmented('range', ranges())}
      ${chart(`${metrics.find((m) => m[0] === view.metric)[1]} (${suffix})`, list, suffix)}
      <div class="card"><h3>${t('Best sets, all time')}</h3><div class="tablewrap"><table><tr><th>${t('Arm')}</th><th>${t('Load')}</th><th>${repWord(measure)}</th><th>${t('Date')}</th></tr>
        ${Object.entries(best).sort().map(([arm, b]) => `<tr><td><span class="dot ${arm}"></span> ${short(arm)}</td><td>${b.load} ${unitWord()}</td><td>${b.reps}</td><td>${fmtDate(b.at)}</td></tr>`).join('')}</table></div>
        ${gap ? `<p class="muted">${gap}</p>` : ''}</div>
      ${oneRepMax(measure)}`;
  }

  function oneRepMax(measure) {
    const est = measure === 'hold' ? {} : L.estimatedMax(state.workouts, view.exId);
    if (!Object.keys(est).length) return '';
    return `<div class="card"><h3>${t('Estimated one rep max')}</h3><div class="tablewrap"><table><tr><th>${t('Arm')}</th><th>${t('Estimate')}</th><th>${t('Based on')}</th><th>${t('Date')}</th></tr>
      ${Object.entries(est).sort().map(([arm, b]) => `<tr><td><span class="dot ${arm}"></span> ${short(arm)}</td><td><b>${b.est} ${unitWord()}</b></td><td>${b.load} ${unitWord()} × ${b.reps}</td><td>${fmtDate(b.at)}</td></tr>`).join('')}</table></div>
      <p class="muted">${t('A guide, not a test. Calculated from your best completed set of 1–12 reps: load × (1 + reps ÷ 30).')}</p></div>`;
  }

  function history() {
    const items = [
      ...state.workouts.map((w) => ({ at: w.startedAt, html: `<div class="card"><h3>${esc(tx(w.dayName))}</h3>
        <p class="muted">${t('{date}, {min} min', { date: fmtDate(w.startedAt), min: Math.max(1, Math.round((w.finishedAt - w.startedAt) / 60000)) })}</p>
        <details><summary>${t('Show sets')}</summary><div class="stack">${w.entries.map((e) => `<div><b>${esc(entryName(e))}</b>${['L', 'R', 'B'].map((arm) => {
          const done = working(e.sets).filter((s) => s.arm === arm && s.done);
          return done.length ? `<p class="muted">${short(arm)}: ${esc(describeSets(done, e.measure))}${done.some((s) => s.pain) ? t(' (pain flagged)') : ''}</p>` : '';
        }).join('')}</div>`).join('')}${w.notes ? `<p>${esc(w.notes)}</p>` : ''}
        <button class="danger" data-act="delworkout" data-id="${w.id}">${t('Delete workout')}</button></div></details></div>` })),
      ...state.table.map((s) => ({ at: new Date(s.date + 'T12:00:00').getTime(), html: `<div class="card"><h3>${s.partner ? t('Table practice with {partner}', { partner: esc(s.partner) }) : t('Table practice')}</h3>
        <p class="muted">${t('{date}, {min} min. Rounds: left {l}, right {r}.', { date: fmtDay(s.date), min: s.minutes, l: s.roundsL, r: s.roundsR })}${s.intensity ? t(' Intensity {n} out of 10.', { n: s.intensity }) : ''}</p>
        ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}<button class="quiet danger" data-act="deltable" data-id="${s.id}">${t('Delete session')}</button></div>` })),
    ].sort((a, b) => b.at - a.at);
    return items.length ? items.map((i) => i.html).join('') : `<div class="card"><p>${t('Finished workouts and table sessions are listed here.')}</p></div>`;
  }

  function progressScreen() {
    const body = { training: trainingProgress, history }[view.progress] ? { training: trainingProgress, history }[view.progress]() : trainingProgress();
    return `<h1>${t('Progress')}</h1>${segmented('progress', [['training', t('Training')], ['history', t('History')]])}${body}`;
  }

  /* ---------- Programme ---------- */
  function programmeScreen() {
    const body = { exercises: exercisesScreen, schedule: scheduleScreen }[view.ptab] || setsScreen;
    return `<h1>${t('Programme')}</h1>${segmented('ptab', [['exercises', t('Exercises')], ['sets', t('Sets')], ['schedule', t('Schedule')]])}${body()}`;
  }
  /* Step 1 of building a programme: define the exercises. Step 2 (Sets) puts them in days; step 3 (Schedule) puts days on the calendar. */
  function exercisesScreen() {
    return `<p class="muted">${t('Create your exercises here, then add them to a day on the Sets tab.')}</p>
      <button class="primary wide" data-act="newex">${t('New exercise')}</button>
      <div class="card"><h2>${t('Exercise list')}</h2><p class="muted">${t('Save a new handle, strap or pulley setup as its own exercise, so progress compares like with like.')}</p>
        ${state.exercises.length ? byName(state.exercises).map((e) => `<button style="text-align:left" data-act="editex" data-id="${e.id}"><b>${esc(exName(e))}</b><br><span class="muted">${esc(t(e.category))}${e.kind === 'compound' ? ' · ' + t('Compound') : ''}${e.notes ? ' · ' + esc(tx(e.notes)) : ''}</span></button>`).join('')
          : `<p class="muted">${t('No exercises yet.')}</p>`}</div>`;
  }

  /* ---------- Schedule ---------- */
  function slotLabel(slot) {
    if (slot === 'table') return t('Table day');
    if (slot.startsWith('day:')) { const d = day(slot.slice(4)); return d ? tx(d.name) : t('Rest day'); }
    if (slot.startsWith('custom:')) { const c = state.schedule.custom.find((x) => x.id === slot.slice(7)); return c ? c.name : t('Rest day'); }
    return t('Rest day');
  }
  const slotValid = (slot) => slot === 'rest' || slot === 'table'
    || (slot.startsWith('day:') && !!day(slot.slice(4))) || (slot.startsWith('custom:') && state.schedule.custom.some((c) => c.id === slot.slice(7)));
  function touchSchedule() {
    if (!state.schedule.start) state.schedule.start = L.mondayOf(L.dateKey(Date.now()));
    state.programmeAt = Date.now();
    save();
  }
  function scheduleScreen() {
    const s = state.schedule;
    const [y, m, d0] = (s.start || L.mondayOf(L.dateKey(Date.now()))).split('-').map(Number);
    const planned = L.scheduledFor(state, Date.now());
    const weekday = (i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'short' }); // 1 Jan 2024 was a Monday
    const choices = (current) => `<optgroup label="${t('Training days')}">${state.programme.days.map((d) =>
      `<option value="day:${d.id}"${current === 'day:' + d.id ? ' selected' : ''}>${esc(tx(d.name))}</option>`).join('')}</optgroup>
      <optgroup label="${t('Other')}"><option value="rest"${current === 'rest' ? ' selected' : ''}>${t('Rest day')}</option>
      <option value="table"${current === 'table' ? ' selected' : ''}>${t('Table day')}</option>
      ${s.custom.map((c) => `<option value="custom:${c.id}"${current === 'custom:' + c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`;
    const weeks = Array.from({ length: s.weeks }, (_, w) => `<div class="card"><h2>${t('Week {n}', { n: w + 1 })}</h2>
      ${Array.from({ length: 7 }, (_, i) => {
        const idx = w * 7 + i;
        const slot = slotValid(s.slots[idx]) ? s.slots[idx] : 'rest';
        const today = planned && planned.week === w && planned.weekday === i;
        return `<div class="sched-row${today ? ' today' : ''}"><span${today ? ' aria-current="date"' : ''}><b>${weekday(i)}</b><br><span class="muted">${fmtDate(new Date(y, m - 1, d0 + idx).getTime())}${today ? ' · ' + t('Today') : ''}</span></span>
          <select data-change="slot" data-i="${idx}" aria-label="${weekday(i)}, ${t('Week {n}', { n: w + 1 })}">${choices(slot)}</select></div>`;
      }).join('')}</div>`).join('');
    return `<p class="muted">${t('Choose the activity for each day. Training days come from your programme. After the last week the schedule starts again from week 1.')}</p>
      <div class="card"><label>${t('Weeks in schedule')}<select data-change="weeks">${options(Array.from({ length: 12 }, (_, i) => [i + 1, String(i + 1)]), s.weeks)}</select></label>
        <label>${t('Week 1 starts (Monday)')}<input type="date" data-change="schedstart" value="${s.start || L.mondayOf(L.dateKey(Date.now()))}"></label></div>
      ${weeks}
      <div class="card"><h2>${t('Custom activities')}</h2>
        ${s.custom.length ? s.custom.map((c) => `<button style="text-align:left" data-act="editactivity" data-id="${c.id}">${esc(c.name)}</button>`).join('')
          : `<p class="muted">${t('Add things like Mobility, Cardio or Table with a partner.')}</p>`}
        <button data-act="addactivity">${t('Add a custom activity')}</button></div>
      ${waveCard()}`;
  }

  function wavePrompt() {
    if (state.active || view.waveSnooze === L.dateKey(Date.now())) return '';
    const info = L.cycleInfo(state, Date.now());
    if (!info || !info.due) return '';
    const lifts = byName(state.exercises.filter(L.usesWave));
    const next = state.wave.steps[info.nextStep];
    const changes = L.oneRmChanges(state, Date.now());
    return `<div class="notice stack"><p><b>${t('Schedule cycle finished')}</b></p>
      <p>${t('Move the wave to step {n} of {total}?', { n: info.nextStep + 1, total: state.wave.steps.length })}</p>
      ${lifts.map((ex) => {
        const c = changes[ex.id];
        const load = L.waveLoad(state, { ...ex, oneRm: c.to }, info.nextStep);
        return `<p class="muted"><b>${esc(exName(ex))}</b>: ${t('{reps} reps × {load} {unit}', { reps: next.reps, load, unit: unitWord() })}${c.to > c.from ? `<br>${t('One rep max {from} → {to} {unit}', { from: c.from, to: c.to, unit: unitWord() })}` : ''}</p>`;
      }).join('')}
      <button class="primary" data-act="waveadvance">${t('Start step {n}', { n: info.nextStep + 1 })}</button>
      <button data-act="wavesnooze">${t('Not yet')}</button></div>`;
  }
  function touchWave() { state.programmeAt = Date.now(); save(); }
  function waveCard() {
    const w = state.wave;
    const pctText = (i) => String(L.wavePct(w, i));
    const waveLifts = byName(state.exercises.filter(L.usesWave));
    const cycle = L.cycleInfo(state, Date.now());
    const changes = L.oneRmChanges(state, Date.now());
    return `<div class="card"><h2>${t('Undulating wave')}</h2>
      <p class="muted">${t('Compound lifts that use the wave take their reps and load from the current step. The load is a percentage of the lift’s one rep max, worked out from the reps and how many you want left in reserve.')}</p>
      <p><b>${t('Current step: {n} of {total}', { n: w.step + 1, total: w.steps.length })}</b></p>
      ${cycle ? `<p class="muted">${t('This step lasts one full schedule cycle. It started {start}. You will be asked to move on when you finish the cycle or after {end}.', { start: fmtDay(cycle.sinceKey), end: fmtDay(cycle.endKey) })}</p>` : ''}
      <div class="grid2"><button data-act="waveprev">${t('Previous step')}</button><button class="primary" data-act="wavenext">${t('Next step')}</button></div>
      <div class="wave-row wave-head"><span></span><span>${t('Reps')}</span><span>${t('% of 1RM')}</span></div>
      ${w.steps.map((s, i) => `<div class="wave-row${i === w.step ? ' current' : ''}"><span>${t('Step {n}', { n: i + 1 })}</span>
        <input inputmode="numeric" data-change="wavereps" data-i="${i}" value="${s.reps}" aria-label="${t('Step {n}', { n: i + 1 })}, ${t('Reps')}">
        <input inputmode="decimal" data-change="wavepct" data-i="${i}" value="${s.pct === null ? '' : s.pct}" placeholder="${pctText(i)}" aria-label="${t('Step {n}', { n: i + 1 })}, ${t('% of 1RM')}"></div>`).join('')}
      <p class="muted">${t('Leave the percentage blank to work it out from the reps and the reps in reserve.')}</p>
      <label>${t('Reps in reserve')}<input inputmode="numeric" data-change="waverir" value="${w.rir}"></label>
      <label>${t('Raise one rep max automatically')}<select data-change="waveauto">${options([['on', t('On')], ['off', t('Off')]], w.auto ? 'on' : 'off')}</select></label>
      <p class="muted">${t('When you move to the next step, a lift’s one rep max can rise to your best estimate from the last 4 weeks (sets of 8 reps or fewer, at most 5% at a time). It never goes down by itself. Edit the exercise to lower it.')}</p>
      <div class="grid2"><button data-act="waveadd"${w.steps.length >= 8 ? ' disabled' : ''}>${t('Add a step')}</button>
        <button data-act="waveremove"${w.steps.length <= 1 ? ' disabled' : ''}>${t('Remove last step')}</button></div>
      <button class="quiet" data-act="wavereset">${t('Reset to default wave')}</button>
      <h3>${t('Planned loads')}</h3>
      ${waveLifts.length ? waveLifts.map((ex) => `<div><b>${esc(exName(ex))}</b> <span class="muted">(${ex.oneRm} ${unitWord()}${changes[ex.id] && changes[ex.id].tracked ? ' · ' + t('tracked {value} {unit}', { value: changes[ex.id].tracked, unit: unitWord() }) : ''})</span>
        ${w.steps.map((s, i) => `<p class="${i === w.step ? '' : 'muted'}">${i === w.step ? '▸ ' : ''}${t('Step {n}', { n: i + 1 })}: ${t('{reps} reps × {load} {unit}', { reps: s.reps, load: L.waveLoad(state, ex, i), unit: unitWord() })}</p>`).join('')}</div>`).join('')
        : `<p class="muted">${t('No exercise uses the wave yet. In the exercise list, set an exercise to Compound and turn the wave on.')}</p>`}</div>`;
  }
  function editActivity(c) {
    const s = state.schedule;
    const buttons = [{ label: t('Save activity'), cls: 'primary', submit: true, run: (v) => {
      if (!v.name.trim()) return t('Give the activity a name.');
      if (c) c.name = v.name.trim().slice(0, 40);
      else if (s.custom.length >= 20) return t('Use 20 custom activities or fewer.');
      else s.custom.push({ id: L.uid(), name: v.name.trim().slice(0, 40) });
      touchSchedule();
    } }];
    if (c) buttons.push({ label: t('Delete activity'), cls: 'danger', run: () => {
      ask(t('Delete this activity?'), t('Days using it change to Rest day.'), t('Delete activity'), () => {
        s.slots = s.slots.map((x) => (x === 'custom:' + c.id ? 'rest' : x));
        s.custom = s.custom.filter((x) => x !== c);
        touchSchedule();
      });
    } });
    sheet(c ? t('Edit activity') : t('New activity'), field('name', t('Activity name'), c ? c.name : '', 'maxlength="40"'), buttons);
  }

  function setsScreen() {
    return `<p class="muted">${t('Days rotate in this order.')}</p>
      ${state.programme.days.map((d, di) => `<div class="card">
        <div class="row between"><h2 class="grow">${esc(tx(d.name))}</h2><button class="quiet" data-act="editday" data-id="${d.id}">${t('Edit day')}</button></div>
        ${d.items.map((it) => {
          const ex = exercise(it.exerciseId);
          return ex ? `<button class="wide" style="text-align:left" data-act="edititem" data-day="${d.id}" data-id="${it.id}"><b>${esc(exName(ex))}</b><br><span class="muted">${it.warm ? t('{n} warm-up, then ', { n: it.warm }) : ''}${L.usesWave(ex) ? t('{sets} sets · undulating wave', { sets: it.sets }) : t('{sets} × {range} {unit}, from {load} {weight}', { sets: it.sets, range: range(it), unit: repWord(ex.measure), load: it.load, weight: unitWord() })}</span></button>` : '';
        }).join('')}
        <button data-act="additem" data-day="${d.id}">${t('Add exercise to day {n}', { n: di + 1 })}</button></div>`).join('')}
      <button class="primary wide" data-act="addday">${t('Add a training day')}</button>
      <button class="wide" data-act="import">${t('Import a programme')}</button>
      ${state.sample ? `<button class="danger wide" data-act="clearsample">${t('Remove the sample programme')}</button>` : ''}`;
  }

  /* ---------- Settings ---------- */
  function settingsScreen() {
    const locked = state.workouts.length > 0 || state.active;
    const when = state.settings.lastBackup ? fmtDate(state.settings.lastBackup) : t('never');
    return `<h1>${t('Settings')}</h1>
      <div class="card"><label>${lang() === 'ja' ? '言語 / Language' : 'Language / 言語'}<select id="lang" data-change="lang">${options([['en', 'English'], ['ja', '日本語']], lang())}</select></label></div>
      <div class="card"><label>${t('Weight unit')}<select id="unit" data-change="unit"${locked ? ' disabled' : ''}>${options([['kg', t('Kilograms (kg)')], ['lb', t('Pounds (lb)')]], unit())}</select></label>
        <p class="muted">${locked ? t('Locked because you have logged training. Numbers are not converted.') : t('Choose before your first workout. Changing it does not convert numbers.')}</p></div>
      ${cloudCard()}
      <div class="card"><h2>${t('Backup')}</h2><p class="muted">${cloud.session ? t('Your data is kept on this device and copied to your account. Last sync: {when}. A backup file is an optional extra copy.', { when: cloud.syncedAt ? new Date(cloud.syncedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : t('never') }) : t('Your data lives only in this browser. Last backup: {when}.', { when })}</p>
        ${PREVIEW ? '' : `<button class="primary" data-act="export">${t('Save backup file')}</button>`}
        <button data-act="copy">${t('Copy backup as text')}</button></div>
      <div class="card"><h2>${t('Restore')}</h2><p class="muted">${t('Restoring replaces everything in the app.')}</p>
        <label>${t('Backup file')}<input type="file" id="file" data-change="file" accept=".json,application/json"></label>
        <label>${t('Or paste backup text')}<textarea id="paste"></textarea></label>
        <button data-act="restorepaste">${t('Restore pasted backup')}</button></div>
      <button class="danger wide" data-act="reset">${t('Erase all data')}</button>`;
  }

  /* ---------- render ---------- */
  function render(keepScroll = true) {
    const y = window.scrollY;
    const open = [...document.querySelectorAll('details')].map((d) => d.open);
    charts = [];
    document.documentElement.lang = lang();
    const inWorkout = view.tab === 'today' && state.active;
    const screen = inWorkout ? workoutScreen
      : { today: todayScreen, progress: progressScreen, programme: programmeScreen, settings: settingsScreen }[view.tab];
    root.innerHTML = `<main class="stack">
      ${PREVIEW ? `<p class="notice">${t('Preview for trying the screens. Keep real training in the installed app.')}</p>` : ''}
      ${storageProblem ? `<p class="notice" role="alert">${esc(t(storageProblem))}</p>` : ''}${screen()}</main>
      <nav>${[['today', state.active ? t('Workout') : t('Today')], ['progress', t('Progress')], ['programme', t('Programme')], ['settings', t('Settings')]]
        .map(([t, label]) => `<button data-act="tab" data-tab="${t}" aria-current="${view.tab === t ? 'page' : 'false'}">${label}</button>`).join('')}</nav>
      <div class="rest" id="rest" hidden><span>${t('Rest')}</span><strong id="restclock" role="timer"></strong><button data-act="restadd">${t('+30 s')}</button><button data-act="restskip">${t('Close')}</button></div>`;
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
      ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : t('Go');
  }

  /* ---------- sheets and confirmations ---------- */
  function closeSheet() { document.querySelectorAll('.overlay').forEach((o) => o.remove()); }
  function sheet(title, body, buttons) {
    closeSheet();
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<form class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" novalidate><h2>${esc(title)}</h2>${body}
      <p class="notice" data-error hidden></p>${buttons.map((b, i) => `<button type="${b.submit ? 'submit' : 'button'}" class="wide ${b.cls || ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}
      <button type="button" class="quiet" data-close>${t('Cancel')}</button></form>`;
    const form = el.querySelector('form');
    const run = (b) => {
      const values = Object.fromEntries(new FormData(form));
      const error = b.run(values);
      if (error === true) return; // stay on this sheet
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
    return el;
  }
  const ask = (title, message, label, action) =>
    sheet(title, `<p>${esc(message)}</p>`, [{ label, cls: 'primary', run: () => { action(); } }]);
  const field = (name, label, value, extra = 'inputmode="decimal"') =>
    `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;

  function touchProgramme() { state.sample = false; state.programmeAt = Date.now(); save(); }

  function editExercise(ex, after) {
    const used = ex && (state.workouts.concat(state.active || []).some((w) => w.entries.some((e) => e.exerciseId === ex.id)));
    const e = ex || { name: '', nameJa: '', category: 'Pronation', measure: 'reps', sides: 'each', notes: '', kind: 'standard', wup: false, oneRm: 0 };
    const tracked = ex ? L.estimatedMax(state.workouts, ex.id) : {};
    const trackedBest = Math.max(0, ...Object.values(tracked).map((b) => b.est));
    const buttons = [{ label: t('Save exercise'), cls: 'primary', submit: true, run: (v) => {
      if (!v.name.trim()) return t('Give the exercise a name.');
      const kind = v.kind === 'compound' ? 'compound' : 'standard';
      const wup = kind === 'compound' && v.wup === 'on';
      const oneRm = parseNum(v.oneRm || '') || 0;
      if (wup && (v.measure || e.measure) === 'hold') return t('The wave works with repetition exercises only.');
      if (wup && !(oneRm > 0 && oneRm <= 1000)) return t('Enter a starting one rep max to use the wave.');
      const next = { id: ex ? ex.id : L.uid(), name: v.name.trim(), nameJa: v.nameJa.trim(), category: v.category,
        measure: v.measure || e.measure, sides: v.sides || e.sides, notes: v.notes.trim(), kind, wup, oneRm: wup || oneRm ? L.round(oneRm) : 0 };
      if (ex) Object.assign(ex, next); else state.exercises.push(next);
      touchProgramme();
      if (after) after(next);
    } }];
    if (ex) {
      buttons.push({ label: t('Duplicate as a new variation'), run: () => {
        state.exercises.push({ ...ex, id: L.uid(), name: t('{name} (variation)', { name: exName(ex) }), nameJa: '' }); touchProgramme();
      } });
      buttons.push({ label: t('Delete exercise'), cls: 'danger', run: () => {
        if (state.programme.days.some((d) => d.items.some((i) => i.exerciseId === ex.id))) return t('Remove it from your training days first.');
        state.exercises = state.exercises.filter((x) => x !== ex); touchProgramme();
      } });
    }
    const el = sheet(ex ? t('Edit exercise') : t('New exercise'), `${field('name', t('Name'), e.name, 'maxlength="80"')}
      ${field('nameJa', t('Japanese name (optional)'), e.nameJa, 'maxlength="80"')}
      <label>${t('Movement')}<select name="category">${options(L.CATEGORIES.map((c) => [c, t(c)]), e.category)}</select></label>
      <label>${t('Measured in')}<select name="measure"${used ? ' disabled' : ''}>${options([['reps', t('Repetitions')], ['hold', t('Timed hold (seconds)')]], e.measure)}</select></label>
      <label>${t('Arms')}<select name="sides"${used ? ' disabled' : ''}>${options([['each', t('Each arm separately')], ['both', t('Both arms together')]], e.sides)}</select></label>
      ${used ? `<p class="muted">${t('Measure and arms are fixed once an exercise has been logged. Duplicate it to change them.')}</p>` : ''}
      <label>${t('Type')}<select name="kind">${options([['standard', t('Standard')], ['compound', t('Compound')]], e.kind || 'standard')}</select></label>
      <div class="stack" id="compound-fields"${e.kind === 'compound' ? '' : ' hidden'}>
        <label>${t('Undulating wave')}<select name="wup">${options([['off', t('Off')], ['on', t('On')]], e.wup ? 'on' : 'off')}</select></label>
        <div class="stack" id="onerm-field"${e.wup ? '' : ' hidden'}>
          ${field('oneRm', t('Starting estimated one rep max ({unit})', { unit: unitWord() }), e.oneRm || '')}
          ${trackedBest ? `<p class="muted">${t('Your best tracked estimate so far: {value} {unit}.', { value: trackedBest, unit: unitWord() })}</p>` : ''}</div>
      </div>
      <label>${t('Setup notes (handle, strap, pulley height)')}<textarea name="notes">${esc(e.notes)}</textarea></label>`, buttons);
    const form = el.querySelector('form') || el;
    const showWave = () => {
      form.querySelector('#compound-fields').hidden = form.querySelector('[name=kind]').value !== 'compound';
      form.querySelector('#onerm-field').hidden = form.querySelector('[name=wup]').value !== 'on';
    };
    form.querySelector('[name=kind]').addEventListener('change', showWave);
    form.querySelector('[name=wup]').addEventListener('change', showWave);
  }

  function editItem(d, item, exId) {
    const it = item || { exerciseId: exId || (state.exercises[0] || {}).id, sets: 3, min: 8, max: 12, load: 0, step: unit() === 'kg' ? 1.25 : 2.5, effort: 8, rest: 90, warm: 1, warmReps: 10 };
    const buttons = [{ label: t('Save'), cls: 'primary', submit: true, run: (v) => {
      const n = {};
      for (const k of ['sets', 'min', 'max', 'load', 'step', 'effort', 'rest', 'warm', 'warmReps']) {
        n[k] = parseNum(v[k]);
        if (n[k] === null) return t('Every box needs a number of zero or more.');
      }
      if (![n.sets, n.min, n.max, n.rest].every(Number.isInteger)) return t('Sets, range and rest must be whole numbers.');
      if (n.sets < 1 || n.sets > 20) return t('Use between 1 and 20 sets.');
      if (n.min < 1 || n.max < n.min || n.max > 999) return t('The top of the range must be at least the bottom, and both at least 1.');
      if (!Number.isInteger(n.effort) || n.effort < 1 || n.effort > 10) return t('Target effort is a whole number from 1 to 10.');
      if (!Number.isInteger(n.warm) || n.warm > 5) return t('Use 0 to 5 warm-up sets.');
      if (!Number.isInteger(n.warmReps) || n.warmReps < 1 || n.warmReps > 999) return t('Warm-up reps must be a whole number of at least 1.');
      if (n.rest > 900) return t('Rest can be up to 900 seconds.');
      const loadChanged = item && (item.load !== n.load || item.exerciseId !== v.exerciseId);
      const next = { id: item ? item.id : L.uid(), exerciseId: v.exerciseId, ...n, loadSetAt: loadChanged ? Date.now() : (item ? item.loadSetAt : 0) };
      if (item) Object.assign(item, next); else d.items.push(next);
      touchProgramme();
    } }];
    if (item) {
      const i = d.items.indexOf(item);
      if (i > 0) buttons.push({ label: t('Move earlier'), run: () => { d.items.splice(i - 1, 0, d.items.splice(i, 1)[0]); touchProgramme(); } });
      if (i < d.items.length - 1) buttons.push({ label: t('Move later'), run: () => { d.items.splice(i + 1, 0, d.items.splice(i, 1)[0]); touchProgramme(); } });
      buttons.push({ label: t('Remove from this day'), cls: 'danger', run: () => { d.items.splice(i, 1); touchProgramme(); } });
    }
    sheet(item ? t('Edit targets') : t('Add exercise'), `<label>${t('Exercise')}<select name="exerciseId">${options(byName(state.exercises).map((e) => [e.id, exName(e)]), it.exerciseId)}</select></label>
      <div class="grid2">${field('sets', t('Sets per arm'), it.sets)}${field('load', t('Starting load ({unit})', { unit: unitWord() }), it.load)}
      ${field('min', t('Range bottom (reps or sec)'), it.min)}${field('max', t('Range top (reps or sec)'), it.max)}
      ${field('step', t('Load step ({unit})', { unit: unitWord() }), it.step)}${field('effort', t('Target effort (1–10)'), it.effort)}
      ${field('rest', t('Rest (seconds)'), it.rest)}${field('warm', t('Warm-up sets'), it.warm)}
      ${field('warmReps', t('Warm-up reps or sec'), it.warmReps)}</div>
      <p class="muted">${t('If you change the starting load, the next workout restarts from it.')}</p>`, buttons);
  }

  function editDay(d) {
    const i = state.programme.days.indexOf(d);
    const days = state.programme.days;
    const buttons = [{ label: t('Save day'), cls: 'primary', submit: true, run: (v) => {
      if (!v.name.trim()) return t('Give the day a name.');
      if (d) d.name = v.name.trim(); else days.push({ id: L.uid(), name: v.name.trim(), items: [] });
      touchProgramme();
    } }];
    if (d) {
      if (i > 0) buttons.push({ label: t('Move earlier in rotation'), run: () => { days.splice(i - 1, 0, days.splice(i, 1)[0]); touchProgramme(); } });
      buttons.push({ label: t('Delete day'), cls: 'danger', run: () => {
        ask(t('Delete this day?'), t('Workouts already logged stay in your history.'), t('Delete day'), () => { days.splice(days.indexOf(d), 1); touchProgramme(); });
      } });
    }
    sheet(d ? t('Edit day') : t('New training day'), field('name', t('Day name'), d ? d.name : t('Day {n}', { n: days.length + 1 }), 'maxlength="80"'), buttons);
  }

  function tableSheet() {
    sheet(t('Table practice'), `${field('date', t('Date'), L.dateKey(Date.now()), 'type="date"')}
      ${field('partner', t('Partner (optional)'), '', 'maxlength="80"')}
      <div class="grid2">${field('minutes', t('Minutes'), '')}${field('intensity', t('Intensity (1–10, optional)'), '')}
      ${field('roundsL', t('Left arm rounds'), '0')}${field('roundsR', t('Right arm rounds'), '0')}</div>
      <label>${t('Notes')}<textarea name="notes"></textarea></label>`, [{ label: t('Save session'), cls: 'primary', submit: true, run: (v) => {
      const minutes = parseNum(v.minutes), roundsL = parseNum(v.roundsL), roundsR = parseNum(v.roundsR);
      const intensity = v.intensity.trim() === '' ? null : parseNum(v.intensity);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return t('Choose a date.');
      if (!minutes) return t('Enter how many minutes you practised.');
      if (roundsL === null || roundsR === null) return t('Rounds need a number; use 0 for none.');
      if (v.intensity.trim() !== '' && !(intensity >= 1 && intensity <= 10)) return t('Intensity is from 1 to 10.');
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
    } catch (e) {
      if (e.name !== 'AbortError') sheet(t('Backup not saved'), `<p>${t('The file could not be shared. Use “Copy backup as text” in Settings instead.')}</p>`, []);
      return;
    }
    state.settings.lastBackup = Date.now(); save(); render();
  }
  async function copyBackup() {
    const text = JSON.stringify(state);
    try {
      await navigator.clipboard.writeText(text);
      state.settings.lastBackup = Date.now(); save(); render();
      sheet(t('Backup copied'), `<p>${t('Paste it into a note or an email to yourself.')}</p>`, []);
    } catch (e) {
      sheet(t('Copy this backup'), `<p>${t('Select all of the text and copy it.')}</p><textarea readonly>${esc(text)}</textarea>`, []);
    }
  }
  function restore(text) {
    let next;
    try { next = L.normalise(JSON.parse(text)); } catch (e) {
      sheet(t('Could not restore'), `<p>${t('This is not a backup from this app, or it is damaged. Nothing was changed.')}</p>`, []);
      return;
    }
    ask(t('Replace all data?'), t('The backup holds {n} workouts. It will replace what is in the app now.', { n: next.workouts.length }), t('Restore backup'), () => {
      next.settings.lang = next.settings.lang || state.settings.lang;
      state = next; rest = null; view.dayId = null; storageProblem = ''; save();
    });
  }

  /* ---------- actions ---------- */
  const entry = () => state.active.entries[view.exIndex];
  /* Signed in: the account copy is the backup, so only a failed sync is worth a warning.
     Signed out: remind about the backup file as before. */
  function backupBanner() {
    if (cloud.session && !PREVIEW) {
      return cloud.message ? `<div class="notice stack" role="alert"><p>${t('Your latest training is not synced to your account yet.')} ${esc(t(cloud.message))}</p>
        <button class="primary" data-act="syncnow">${t('Sync now')}</button></div>` : '';
    }
    return L.needsBackup(state) ? `<div class="notice stack"><p>${t('You have training that isn’t backed up.')}</p><button class="primary" data-act="${PREVIEW ? 'copy' : 'export'}">${t('Back up now')}</button></div>` : '';
  }
  function offerBackup() {
    if (cloud.session && !PREVIEW) { sync(); return; } // already being copied to the account

    sheet(t('Workout saved'), `<p>${t('Back it up now so a lost phone or deleted app doesn’t take your log with it. Choose Save to Files, then iCloud Drive.')}</p>`,
      [{ label: t('Back up now'), cls: 'primary', run: () => { (PREVIEW ? copyBackup : exportFile)(); } }]);
    document.querySelector('.overlay [data-close]').textContent = t('Not now');
  }
  function finish() {
    const w = state.active;
    const sets = working(w.entries.flatMap((e) => e.sets));
    const open = sets.filter((s) => !s.done).length;
    if (open === sets.length) return sheet(t('Nothing logged yet'), `<p>${t('Confirm at least one set, or discard the workout.')}</p>`, []);
    const done = () => {
      w.finishedAt = Date.now(); state.workouts.push(w); state.active = null; rest = null; view.dayId = null; save();
      view.tab = 'progress'; view.progress = 'history';
      render(false);
      offerBackup();
    };
    if (open) return ask(t('Finish with open sets?'), t('{n} working sets are not confirmed and will not count.', { n: open }), t('Finish workout'), done);
    done();
  }

  /* ---------- sync across devices (Supabase) ---------- */
  const CLOUD = { url: 'https://xcphjhhymzshhpyzeumc.supabase.co', key: 'sb_publishable_ibruSOdXh47OUNA6SNmv6A_fiM2ozmw' };
  const SESSION = 'armlog.session'; // kept apart from the data so a backup never contains a sign-in
  const readSession = () => {
    try { const s = JSON.parse(localStorage.getItem(SESSION)); return s && s.access && s.refresh && s.uid ? s : null; } catch (e) { return null; }
  };
  const cloud = { session: readSession(), busy: false, again: false, message: '', email: '', syncedAt: 0, lastPushed: '', timer: 0 };
  function writeSession(s) {
    cloud.session = s;
    try { if (s) localStorage.setItem(SESSION, JSON.stringify(s)); else localStorage.removeItem(SESSION); } catch (e) { /* stays signed in for this visit only */ }
    cloud.lastPushed = '';
  }
  async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(CLOUD.url + path, { method, signal: ctl.signal, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { apikey: CLOUD.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
      if (!res.ok) {
        const err = new Error((json && (json.msg || json.error_description || json.message)) || `Error ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return json;
    } catch (e) {
      if (e.status) throw e;
      throw Object.assign(new Error('No connection.'), { offline: true });
    } finally { clearTimeout(timer); }
  }
  function adopt(res) {
    writeSession({ access: res.access_token, refresh: res.refresh_token, uid: res.user.id, email: res.user.email,
      expires: Date.now() + (res.expires_in || 3600) * 1000 });
  }
  async function accessToken() {
    if (cloud.session.expires - Date.now() < 60000) {
      try { adopt(await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: cloud.session.refresh } })); } catch (e) {
        if (e.status >= 400 && e.status < 500) writeSession(null); // sign-in expired; data stays on this device
        throw e;
      }
    }
    return cloud.session.access;
  }
  function refreshView() {
    const busy = document.querySelector('.overlay') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (!busy) render();
  }
  function scheduleSync() {
    if (!cloud.session || PREVIEW) return;
    clearTimeout(cloud.timer);
    cloud.timer = setTimeout(() => { if (window.Sync.fingerprint(state) !== cloud.lastPushed) sync(); }, 4000);
  }
  async function sync() {
    if (!cloud.session || PREVIEW) return;
    if (cloud.busy) { cloud.again = true; return; }
    cloud.busy = true; cloud.message = '';
    refreshView();
    try {
      const token = await accessToken();
      const rows = await api('/rest/v1/backups?select=data', { token });
      if (document.querySelector('.overlay')) { scheduleSync(); return; } // never swap data under an open form
      const remote = rows && rows[0] ? window.Sync.parse(rows[0].data) : null;
      if (remote) state = window.Sync.merge(state, remote);
      const print = window.Sync.fingerprint(state);
      const body = JSON.stringify(window.Sync.payload(state));
      if (print !== (remote ? window.Sync.fingerprint(remote) : '') && print !== cloud.lastPushed) {
        await api('/rest/v1/backups?on_conflict=user_id', { method: 'POST', token, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: { user_id: cloud.session.uid, data: JSON.parse(body) } });
      }
      cloud.lastPushed = print;
      cloud.syncedAt = Date.now();
      state.settings.lastBackup = cloud.syncedAt;
      save(true);
    } catch (e) {
      cloud.message = e.offline ? 'No connection.' : e.message;
    } finally {
      cloud.busy = false;
      if (cloud.again) { cloud.again = false; scheduleSync(); }
      refreshView();
    }
  }
  async function signIn(create) {
    const email = document.getElementById('cloud-email').value.trim();
    const password = document.getElementById('cloud-pass').value;
    cloud.email = email;
    if (!email.includes('@') || password.length < 8) { cloud.message = 'Enter your email and a password of at least 8 characters.'; return render(); }
    cloud.busy = true; cloud.message = ''; render();
    try {
      const res = create
        ? await api('/auth/v1/signup' + (location.protocol.startsWith('http') ? '?redirect_to=' + encodeURIComponent(location.href.split(/[?#]/)[0]) : ''), { method: 'POST', body: { email, password } })
        : await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
      cloud.busy = false;
      if (!res.access_token) { cloud.message = 'Check your email to confirm your address, then sign in.'; return render(); }
      adopt(res);
      await sync();
    } catch (e) {
      cloud.busy = false;
      cloud.message = e.offline ? 'No connection.' : e.message;
      render();
    }
  }
  function cloudCard() {
    if (PREVIEW) return '';
    const note = cloud.message ? `<p class="notice" role="alert">${esc(t(cloud.message))}</p>` : '';
    if (cloud.session) {
      const time = new Date(cloud.syncedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
      const status = cloud.busy ? t('Syncing…') : cloud.syncedAt ? t('Last synced {time}.', { time }) : t('Not synced yet.');
      return `<div class="card"><h2>${t('Sync across devices')}</h2><p>${t('Signed in as {email}.', { email: esc(cloud.session.email) })}</p>
        <p class="muted" role="status">${status}</p>${note}
        <button class="primary" data-act="syncnow"${cloud.busy ? ' disabled' : ''}>${t('Sync now')}</button>
        <button data-act="signout">${t('Sign out')}</button></div>`;
    }
    return `<div class="card"><h2>${t('Sync across devices')}</h2>
      <p class="muted">${t('Sign in on each device to keep the same training data on all of them. It stays on this device too, so the app still works offline.')}</p>${note}
      <label>${t('Email')}<input id="cloud-email" type="email" autocomplete="email" autocapitalize="none" value="${esc(cloud.email)}"></label>
      <label>${t('Password (8 or more characters)')}<input id="cloud-pass" type="password" autocomplete="current-password"></label>
      <button class="primary" data-act="signin"${cloud.busy ? ' disabled' : ''}>${t('Sign in')}</button>
      <button data-act="signup"${cloud.busy ? ' disabled' : ''}>${t('Create account')}</button></div>`;
  }

  /* ---------- programme import ---------- */
  const template = () => (lang() === 'ja'
    ? [['日', '種目', 'セット', 'メモ', '左右', '重量', '休憩秒'], ['A日', 'ラットプルダウン', '1×10 アップ; 2×8 本番', '', '両方', '', '120'], ['A日', 'プロネーション', '1×10 アップ; 3×6 本番', 'ベルト', '左右', '', '120']]
    : [['Day', 'Exercise', 'Sets', 'Notes', 'Arms', 'Load', 'Rest'], ['Day A', 'Lat Pulldown', '1×10 warm-up; 2×8 working', '', 'both', '', '120'], ['Day A', 'Pronation', '1×10 warm-up; 3×6 working', 'Belt', 'each', '', '120']]
  ).map((r) => r.join('\t')).join('\n');

  function importSheet(text = '') {
    const el = sheet(t('Import a programme'), `<p class="muted">${t('Copy rows from a spreadsheet and paste them here. Columns in order: Day, Exercise, Sets, then optionally Notes, Arms (each or both), Load, Rest seconds, Movement, Japanese name.')}</p>
      <p class="muted">${t('Sets example: 1×10 warm-up; 3×5 working')}</p>
      <label>${t('Paste your programme')}<textarea name="text" id="importtext" rows="7" wrap="off">${esc(text)}</textarea></label>
      <label>${t('Or choose a CSV file')}<input type="file" id="importfile" accept=".csv,.tsv,.txt,text/csv,text/plain"></label>
      <p class="muted" id="copied" role="status"></p>`, [
      { label: t('Preview import'), cls: 'primary', submit: true, run: (v) => { previewImport(v.text); } },
      { label: t('Copy a template'), run: () => {
        navigator.clipboard.writeText(template()).then(() => { const p = document.getElementById('copied'); if (p) p.textContent = t('Template copied. Paste it into a spreadsheet.'); })
          .catch(() => sheet(t('Copy this template'), `<textarea readonly rows="5" wrap="off">${esc(template())}</textarea>`, []));
        return true;
      } },
    ]);
    el.querySelector('#importfile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const bytes = await file.arrayBuffer();
      let content;
      // Japanese Excel often saves CSV as Shift-JIS rather than UTF-8.
      try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (err) { content = new TextDecoder('shift_jis').decode(bytes); }
      el.querySelector('#importtext').value = content;
    });
  }

  function previewImport(text) {
    const parsed = window.Importer.parse(text);
    if (parsed.errors.length) {
      sheet(t('Fix these rows'), `<ul>${parsed.errors.slice(0, 20).map((e) => `<li>${e.line ? t('Row {n}: {problem}', { n: e.line, problem: t(e.key) }) : t(e.key)}</li>`).join('')}</ul><p>${t('Nothing was changed.')}</p>`,
        [{ label: t('Back to editing'), run: () => { importSheet(text); } }]);
      return;
    }
    const draft = JSON.parse(JSON.stringify(state));
    window.Importer.apply(draft, parsed, Date.now());
    const find = (id) => draft.exercises.find((e) => e.id === id);
    const count = draft.programme.days.reduce((n, d) => n + d.items.length, 0);
    sheet(t('Check your programme'), `<p>${t('Training days: {days}. Exercises: {n}. This replaces your training days. Your history is kept.', { days: draft.programme.days.length, n: count })}</p>
      ${draft.programme.days.map((d) => `<div class="card"><h3>${esc(tx(d.name))}</h3>${d.items.map((it) => {
        const ex = find(it.exerciseId);
        return `<p><b>${esc(exName(ex))}</b><br><span class="muted">${it.warm ? t('{n} warm-up, then ', { n: it.warm }) : ''}${t('{sets} × {range} {unit}, from {load} {weight}', { sets: it.sets, range: range(it), unit: repWord(ex.measure), load: it.load, weight: unitWord() })} · ${ex.sides === 'each' ? t('left and right') : t('logged once')}</span></p>`;
      }).join('')}</div>`).join('')}`, [
      { label: t('Replace my programme'), cls: 'primary', run: () => { window.Importer.apply(state, parsed, Date.now()); state.programmeAt = Date.now(); view.dayId = null; save(); } },
      { label: t('Back to editing'), run: () => { importSheet(text); return null; } },
    ]);
  }

  const actions = {
    import: () => importSheet(),
    addactivity: () => editActivity(),
    waveadvance: () => { const info = L.cycleInfo(state, Date.now()); if (info && info.due) { L.advanceWave(state, info, Date.now()); touchWave(); } render(); },
    wavesnooze: () => { view.waveSnooze = L.dateKey(Date.now()); render(); },
    wavenext: () => { state.wave.step = (state.wave.step + 1) % state.wave.steps.length; touchWave(); render(); },
    waveprev: () => { state.wave.step = (state.wave.step + state.wave.steps.length - 1) % state.wave.steps.length; touchWave(); render(); },
    waveadd: () => { if (state.wave.steps.length < 8) { const last = state.wave.steps[state.wave.steps.length - 1]; state.wave.steps.push({ reps: Math.max(1, last.reps - 1), pct: null }); touchWave(); render(); } },
    waveremove: () => { const w = state.wave; if (w.steps.length > 1) { w.steps.pop(); w.step = Math.min(w.step, w.steps.length - 1); touchWave(); render(); } },
    wavereset: () => ask(t('Reset the wave?'), t('Steps, percentages and reps in reserve go back to the defaults.'), t('Reset to default wave'), () => { state.wave = L.defaultWave(); touchWave(); }),
    editactivity: (d) => editActivity(state.schedule.custom.find((c) => c.id === d.id)),
    signin: () => signIn(false),
    signup: () => signIn(true),
    syncnow: sync,
    signout: () => { writeSession(null); cloud.message = ''; cloud.syncedAt = 0; render(); },
    lang: () => { state.settings.lang = lang() === 'ja' ? 'en' : 'ja'; save(); render(); },
    tab: (d) => { view.tab = d.tab; render(false); },
    start: (d) => { state.active = L.startWorkout(state, d.id, Date.now()); view.exIndex = 0; rest = null; save(); render(false); },
    goto: (d) => { view.exIndex = Math.max(0, Number(d.i)); render(false); },
    step: (d) => {
      const e = entry(), s = e.sets[d.i];
      const size = d.field === 'load' ? loadStep() : (e.measure === 'hold' ? L.HOLD_INCREMENT : 1);
      L.adjustSet(e, Number(d.i), d.field, s[d.field] + size * Number(d.dir)); save(); render();
    },
    done: (d) => {
      const s = entry().sets[d.i];
      s.done = !s.done;
      const seconds = s.warm ? Math.min(60, entry().rule.rest) : entry().rule.rest;
      if (s.done) rest = seconds ? { until: Date.now() + seconds * 1000 } : null;
      else { s.effort = null; s.pain = false; rest = null; }
      save(); render();
    },
    pain: (d) => { const s = entry().sets[d.i]; s.pain = !s.pain; save(); render(); },
    reduce: (d) => {
      const e = entry();
      e.sets.forEach((s) => { if (s.arm === d.arm && !s.done && !s.warm) s.load = Math.max(0, L.round(s.load - loadStep())); });
      save(); render();
    },
    addset: (d) => {
      const e = entry(), mine = working(e.sets).filter((s) => s.arm === d.arm);
      if (mine.length >= 20) return;
      const from = mine[mine.length - 1] || { load: 0, reps: e.rule.min, n: 0 };
      const set = L.newSet(d.arm, from.n + 1, from.load, from.reps, false);
      const at = mine.length ? e.sets.indexOf(from) + 1 : e.sets.length;
      e.sets.splice(at, 0, set); save(); render();
    },
    dropset: (d) => {
      const e = entry(), mine = working(e.sets).filter((s) => s.arm === d.arm);
      const last = mine[mine.length - 1];
      if (mine.length > 1 && !last.done) { e.sets.splice(e.sets.indexOf(last), 1); save(); render(); }
    },
    finish,
    discard: () => ask(t('Discard this workout?'), t('The sets you logged in it will be lost.'), t('Discard workout'), () => { state.active = null; rest = null; save(); }),
    restadd: () => { rest.until = Math.max(Date.now(), rest.until) + 30000; tick(); },
    restskip: () => { rest = null; tick(); },
    seg: (d) => { view[d.name] = d.value; render(); },
    table: tableSheet,
    delworkout: (d) => ask(t('Delete this workout?'), t('It will be removed from history and charts.'), t('Delete workout'), () => { state.workouts = state.workouts.filter((w) => w.id !== d.id); state.deleted[d.id] = Date.now(); save(); }),
    deltable: (d) => ask(t('Delete this session?'), t('This cannot be undone.'), t('Delete session'), () => { state.table = state.table.filter((s) => s.id !== d.id); state.deleted[d.id] = Date.now(); save(); }),
    addday: () => editDay(null),
    editday: (d) => editDay(day(d.id)),
    additem: (d) => (state.exercises.length ? editItem(day(d.day)) : editExercise(null)),
    edititem: (d) => editItem(day(d.day), day(d.day).items.find((i) => i.id === d.id)),
    newex: () => editExercise(null),
    editex: (d) => editExercise(exercise(d.id)),
    clearsample: () => ask(t('Remove the sample?'), t('The sample days and any sample exercise you have not logged are removed.'), t('Remove sample'), () => {
      const logged = new Set(state.workouts.concat(state.active || []).flatMap((w) => w.entries.map((e) => e.exerciseId)));
      state.programme.days = []; state.exercises = state.exercises.filter((e) => logged.has(e.id)); touchProgramme();
    }),
    export: exportFile,
    copy: copyBackup,
    restorepaste: () => restore(document.getElementById('paste').value),
    reset: () => ask(t('Erase all data?'), t('Your programme, history and table sessions will be deleted. Save a backup first if you want them.'), t('Erase everything'), () => { const keep = state.settings.lang; state = L.sampleState(); state.settings.lang = keep; writeSession(null); rest = null; view.dayId = null; save(); }),
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) actions[b.dataset.act](b.dataset);
  });

  /* Typed values update in place. Redrawing here would swallow the tap that ended the edit. */
  root.addEventListener('change', (e) => {
    const el = e.target, d = el.dataset;
    switch (d.change) {
      case 'set': {
        const n = parseNum(el.value);
        if (n !== null) L.adjustSet(entry(), Number(d.i), d.field, n);
        save();
        entry().sets.forEach((s, i) => {
          const input = document.getElementById(`s-${i}-${d.field}`);
          if (input) input.value = s[d.field];
        });
        break;
      }
      case 'effort': entry().sets[d.i].effort = el.value ? Number(el.value) : null; save(); break;
      case 'slot': if (slotValid(el.value)) { state.schedule.slots[Number(d.i)] = el.value; touchSchedule(); } break;
      case 'wavereps': { const n = parseNum(el.value); if (Number.isInteger(n) && n >= 1 && n <= 12) { state.wave.steps[Number(d.i)].reps = n; touchWave(); } render(); break; }
      case 'wavepct': { const n = parseNum(el.value); state.wave.steps[Number(d.i)].pct = n !== null && n >= 30 && n <= 100 ? Math.round(n * 10) / 10 : null; touchWave(); render(); break; }
      case 'waveauto': state.wave.auto = el.value === 'on'; touchWave(); render(); break;
      case 'waverir': { const n = parseNum(el.value); if (Number.isInteger(n) && n >= 0 && n <= 5) { state.wave.rir = n; touchWave(); } render(); break; }
      case 'weeks': state.schedule.weeks = Number(el.value); touchSchedule(); render(); break;
      case 'schedstart': if (/^\d{4}-\d{2}-\d{2}$/.test(el.value)) { state.schedule.start = L.mondayOf(el.value); touchSchedule(); } render(); break;
      case 'day': view.dayId = el.value; render(); break;
      case 'exsel': view.exId = el.value; render(); break;
      case 'lang': state.settings.lang = el.value; save(); render(); break;
      case 'unit': state.settings.unit = el.value; save(); render(); break;
      case 'file': if (el.files[0]) el.files[0].text().then(restore); el.value = ''; break;
    }
  });
  root.addEventListener('input', (e) => {
    if (e.target.dataset.input === 'notes') { state.active.notes = e.target.value; save(); }
  });
  root.addEventListener('pointermove', showTip);
  root.addEventListener('pointerdown', showTip);

  state = load();
  render(false);
  sync();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  window.addEventListener('online', sync);
  setInterval(tick, 500);
  if (!PREVIEW && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* still works online */ });
  }
  if (!PREVIEW && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
