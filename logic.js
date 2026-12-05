/* Training rules and data handling. No DOM code here, so it can be unit tested
   and carried over to a native app later. */
(function (root) {
  'use strict';

  const VERSION = 1;
  const HOLD_INCREMENT = 5; // seconds added to a timed hold each session
  const CATEGORIES = ['Pronation', 'Supination', 'Cupping', 'Rising', 'Back pressure',
    'Side pressure', 'Elbow flexion', 'Grip', 'Lower body', 'Other'];

  let counter = 0;
  const uid = () => 'i' + Date.now().toString(36) + (counter++).toString(36) +
    Math.random().toString(36).slice(2, 6);
  const round = (n) => Math.round(n * 100) / 100;
  const armsFor = (exercise) => (exercise.sides === 'both' ? ['B'] : ['L', 'R']);

  function dateKey(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /* ---------- progression ---------- */

  function lastResult(workouts, exerciseId, arm) {
    const sorted = [...workouts].sort((a, b) => b.startedAt - a.startedAt);
    for (const w of sorted) {
      for (const entry of w.entries) {
        if (entry.exerciseId !== exerciseId) continue;
        const done = entry.sets.filter((s) => s.arm === arm && s.done && !s.warm);
        if (done.length) return { workout: w, entry, done };
      }
    }
    return null;
  }

  const newSet = (arm, n, load, reps, warm) =>
    ({ arm, n, warm, planned: { load, reps }, load, reps, effort: null, pain: false, done: false });

  /* Warm-ups repeat the last warm-up load you used. They never affect progression or charts. */
  function warmSets(item, exerciseId, workouts, arm) {
    let previous = [];
    for (const w of [...workouts].sort((a, b) => b.startedAt - a.startedAt)) {
      previous = w.entries.filter((e) => e.exerciseId === exerciseId)
        .flatMap((e) => e.sets).filter((s) => s.arm === arm && s.warm && s.done);
      if (previous.length) break;
    }
    return Array.from({ length: item.warm || 0 }, (_, i) => {
      const src = previous[i] || previous[previous.length - 1];
      return newSet(arm, i + 1, src ? src.load : 0, item.warmReps, true);
    });
  }

  /* Double progression, worked out separately for each arm. */
  function planArm(item, exercise, workouts, arm) {
    const last = lastResult(workouts, exercise.id, arm);
    const build = (fn) => Array.from({ length: item.sets }, (_, i) => {
      const t = fn(i);
      return newSet(arm, i + 1, t.load, t.reps, false);
    });
    const fresh = (reason) => ({ reason, last, sets: build(() => ({ load: item.load, reps: item.min })) });

    if (!last) return fresh('first');
    // A load typed into the programme after the last session overrides history.
    if (item.loadSetAt && item.loadSetAt > last.workout.startedAt) return fresh('reset');

    const { done, entry } = last;
    const pain = done.some((s) => s.pain);
    const hitTop = done.length >= entry.rule.sets && done.every((s) =>
      s.reps >= item.max && (s.effort === null || s.effort <= item.effort));

    if (!pain && hitTop && item.step > 0) {
      const load = round(Math.max(...done.map((s) => s.load)) + item.step);
      return { reason: 'up', last, sets: build(() => ({ load, reps: item.min })) };
    }
    const inc = pain ? 0 : (exercise.measure === 'hold' ? HOLD_INCREMENT : 1);
    return {
      reason: pain ? 'pain' : 'build',
      last,
      sets: build((i) => {
        const src = done[i] || done[done.length - 1];
        return { load: src.load, reps: pain ? src.reps : Math.min(item.max, src.reps + inc) };
      }),
    };
  }

  function buildEntry(item, exercise, workouts) {
    const plans = armsFor(exercise).map((arm) => ({ arm, plan: planArm(item, exercise, workouts, arm) }));
    const reasons = {};
    plans.forEach(({ arm, plan }) => {
      reasons[arm] = {
        code: plan.reason,
        last: plan.last ? plan.last.done.map((s) => ({ load: s.load, reps: s.reps })) : [],
      };
    });
    return {
      id: uid(), exerciseId: exercise.id, name: exercise.name, measure: exercise.measure,
      notes: exercise.notes || '',
      rule: { sets: item.sets, min: item.min, max: item.max, step: item.step, effort: item.effort, rest: item.rest,
        warm: item.warm || 0, warmReps: item.warmReps || 10 },
      reasons,
      sets: plans.flatMap(({ arm, plan }) => [...warmSets(item, exercise.id, workouts, arm), ...plan.sets]),
    };
  }

  function nextDay(state) {
    const days = state.programme.days;
    if (!days.length) return null;
    const sorted = [...state.workouts].sort((a, b) => b.startedAt - a.startedAt);
    for (const w of sorted) {
      const i = days.findIndex((d) => d.id === w.dayId);
      if (i >= 0) return days[(i + 1) % days.length];
    }
    return days[0];
  }

  function startWorkout(state, dayId, now) {
    const day = state.programme.days.find((d) => d.id === dayId);
    if (!day) return null;
    const entries = day.items.map((item) => {
      const ex = state.exercises.find((e) => e.id === item.exerciseId);
      return ex ? buildEntry(item, ex, state.workouts) : null;
    }).filter(Boolean);
    return { id: uid(), dayId: day.id, dayName: day.name, startedAt: now, finishedAt: null, notes: '', entries };
  }

  /* Changing a load or rep count carries to the later, unfinished sets of that arm
     that still held the same value. */
  function adjustSet(entry, index, field, value) {
    const set = entry.sets[index];
    const old = set[field];
    const v = Math.max(0, field === 'reps' ? Math.round(value) : round(value));
    set[field] = v;
    if (!set.done) {
      entry.sets.forEach((s) => {
        if (s.arm === set.arm && s.warm === set.warm && s.n > set.n && !s.done && s[field] === old) s[field] = v;
      });
    }
  }

  /* ---------- progress ---------- */

  function series(workouts, exerciseId, metric) {
    const out = { L: [], R: [], B: [] };
    [...workouts].sort((a, b) => a.startedAt - b.startedAt).forEach((w) => {
      ['L', 'R', 'B'].forEach((arm) => {
        const sets = w.entries.filter((e) => e.exerciseId === exerciseId)
          .flatMap((e) => e.sets).filter((s) => s.arm === arm && s.done && !s.warm);
        if (!sets.length) return;
        let y;
        if (metric === 'load') y = Math.max(...sets.map((s) => s.load));
        else if (metric === 'reps') y = Math.max(...sets.map((s) => s.reps));
        else y = round(sets.reduce((sum, s) => sum + s.load * s.reps, 0));
        out[arm].push({ x: w.startedAt, y });
      });
    });
    return out;
  }

  /* Heaviest completed set per arm; more reps breaks a tie. */
  /* Epley estimate of the heaviest single: load × (1 + reps ÷ 30). Counts completed working sets of 1–12
     reps with a load above zero; a set of one rep is its own estimate. Highest estimate per arm. */
  const MAX_REPS_FOR_ESTIMATE = 12;
  function estimatedMax(workouts, exerciseId) {
    const best = {};
    workouts.forEach((w) => w.entries.forEach((e) => {
      if (e.exerciseId !== exerciseId || e.measure === 'hold') return;
      e.sets.forEach((s) => {
        if (!s.done || s.warm || !(s.load > 0) || !(s.reps >= 1) || s.reps > MAX_REPS_FOR_ESTIMATE) return;
        const est = Math.round((s.reps === 1 ? s.load : s.load * (1 + s.reps / 30)) * 10) / 10;
        const b = best[s.arm];
        if (!b || est > b.est || (est === b.est && w.startedAt > b.at)) best[s.arm] = { est, load: s.load, reps: s.reps, at: w.startedAt };
      });
    }));
    return best;
  }

  /* The schedule: up to 12 weeks of 7 days. Each slot is 'rest', 'table', 'day:<programme day id>' or 'custom:<id>'. */
  const SLOT_COUNT = 84;
  const SLOT = /^(?:rest|table|(?:day|custom):[A-Za-z0-9_-]{1,60})$/;
  const defaultSchedule = () => ({ weeks: 1, start: '', slots: Array(SLOT_COUNT).fill('rest'), custom: [] });
  const dayNumber = (key) => { const [y, m, d] = key.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
  const keyFromNumber = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const mondayOf = (key) => keyFromNumber(dayNumber(key) - ((dayNumber(key) + 3) % 7)); // 1970-01-01 was a Thursday
  /* What the schedule says for a given day, or null if it has no start date or the day is before it. */
  function scheduledFor(state, ms) {
    const s = state.schedule;
    if (!s || !s.start) return null;
    const diff = dayNumber(dateKey(ms)) - dayNumber(s.start);
    if (diff < 0) return null;
    const i = diff % (s.weeks * 7);
    return { slot: s.slots[i], week: Math.floor(i / 7), weekday: i % 7 };
  }

  function bestSets(workouts, exerciseId) {
    const best = {};
    workouts.forEach((w) => w.entries.forEach((e) => {
      if (e.exerciseId !== exerciseId) return;
      e.sets.forEach((s) => {
        if (!s.done || s.warm || s.reps <= 0) return;
        const b = best[s.arm];
        if (!b || s.load > b.load || (s.load === b.load && s.reps > b.reps)) {
          best[s.arm] = { load: s.load, reps: s.reps, at: w.startedAt };
        }
      });
    }));
    return best;
  }

  /* ---------- state, sample data, import ---------- */

  function sampleState() {
    const exercises = [];
    const item = (name, category, measure, notes, sets, min, max, load, step, rest) => {
      const ex = { id: uid(), name, nameJa: '', category, measure, sides: 'each', notes };
      exercises.push(ex);
      return { id: uid(), exerciseId: ex.id, sets, min, max, load, step, effort: 8, rest, warm: 0, warmReps: 10, loadSetAt: 0 };
    };
    const days = [
      { id: uid(), name: 'Day A: pronation and back pressure', items: [
        item('Strap pronation', 'Pronation', 'reps', 'Low pulley', 3, 8, 12, 5, 1.25, 90),
        item('Cupping wrist curl', 'Cupping', 'reps', 'Thick handle', 3, 8, 12, 10, 1.25, 90),
        item('Back pressure row', 'Back pressure', 'reps', 'Cable at table height', 3, 6, 10, 15, 1.25, 120),
      ] },
      { id: uid(), name: 'Day B: rising and side pressure', items: [
        item('Strap rising', 'Rising', 'reps', 'Low pulley, strap over the thumb knuckle', 3, 8, 12, 5, 1.25, 90),
        item('Side pressure hold', 'Side pressure', 'hold', 'Cable, elbow on pad', 3, 10, 30, 5, 1.25, 120),
        item('Hammer curl', 'Elbow flexion', 'reps', 'Dumbbell', 3, 6, 10, 10, 1.25, 120),
      ] },
    ];
    return { version: VERSION, sample: true, settings: { unit: 'kg', lastBackup: 0, lang: '' },
      exercises, programme: { days }, workouts: [], active: null, table: [], programmeAt: 0, deleted: {}, schedule: defaultSchedule() };
  }

  /* Rebuilds untrusted backup data field by field. Throws if it is not a backup. */
  function normalise(raw) {
    const fail = () => { throw new Error('This is not a backup from this app, or it is damaged.'); };
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const obj = (v) => (isObj(v) ? v : fail());
    const arr = (v) => (Array.isArray(v) ? v : fail());
    const str = (v) => (typeof v === 'string' ? v.slice(0, 2000) : '');
    const id = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,60}$/.test(v) ? v : fail());
    const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
    const int = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Math.round(num(v, d))));
    const effort = (v) => (typeof v === 'number' && v >= 1 && v <= 10 ? v : null);
    const arm = (v) => (['L', 'R', 'B'].includes(v) ? v : fail());
    const measure = (v) => (v === 'hold' ? 'hold' : 'reps');

    const r = obj(raw);
    if (r.version !== VERSION) fail();

    const rule = (x) => {
      const min = int(x.min, 1, 1, 999);
      return { sets: int(x.sets, 3, 1, 20), min, max: int(x.max, min, min, 999),
        step: num(x.step), effort: int(x.effort, 8, 1, 10), rest: int(x.rest, 90, 0, 900),
        warm: int(x.warm, 0, 0, 5), warmReps: int(x.warmReps, 10, 1, 999) };
    };
    const workout = (w) => {
      obj(w);
      return {
        id: id(w.id), dayId: id(w.dayId), dayName: str(w.dayName), startedAt: num(w.startedAt),
        finishedAt: w.finishedAt === null ? null : num(w.finishedAt), notes: str(w.notes),
        entries: arr(w.entries).map((e) => {
          obj(e);
          const reasons = {};
          Object.entries(isObj(e.reasons) ? e.reasons : {}).forEach(([k, v]) => {
            if (!['L', 'R', 'B'].includes(k) || !isObj(v)) return;
            reasons[k] = {
              code: ['first', 'reset', 'up', 'build', 'pain'].includes(v.code) ? v.code : 'first',
              last: (Array.isArray(v.last) ? v.last : []).filter(isObj)
                .map((s) => ({ load: num(s.load), reps: num(s.reps) })),
            };
          });
          return {
            id: id(e.id), exerciseId: id(e.exerciseId), name: str(e.name), measure: measure(e.measure),
            notes: str(e.notes), rule: rule(obj(e.rule)), reasons,
            sets: arr(e.sets).map((s) => {
              obj(s);
              const p = obj(s.planned);
              return { arm: arm(s.arm), n: int(s.n, 1, 1, 99), warm: s.warm === true, planned: { load: num(p.load), reps: num(p.reps) },
                load: num(s.load), reps: num(s.reps), effort: effort(s.effort),
                pain: s.pain === true, done: s.done === true };
            }),
          };
        }),
      };
    };

    const settings = obj(r.settings);

    const rs = r.schedule && typeof r.schedule === 'object' && !Array.isArray(r.schedule) ? r.schedule : {};
    const schedule = {
      weeks: Number.isInteger(rs.weeks) && rs.weeks >= 1 && rs.weeks <= 12 ? rs.weeks : 1,
      start: typeof rs.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rs.start) ? rs.start : '',
      slots: Array.from({ length: SLOT_COUNT }, (_, i) => (Array.isArray(rs.slots) && typeof rs.slots[i] === 'string' && SLOT.test(rs.slots[i]) ? rs.slots[i] : 'rest')),
      custom: (Array.isArray(rs.custom) ? rs.custom : []).slice(0, 20).map((c) => ({ id: id(obj(c).id), name: str(c.name).slice(0, 40) })).filter((c) => c.name),
    };
    const deleted = {};
    Object.entries(r.deleted && typeof r.deleted === 'object' && !Array.isArray(r.deleted) ? r.deleted : {}).slice(0, 5000).forEach(([k, v]) => {
      if (/^[A-Za-z0-9_-]{1,60}$/.test(k) && Number.isFinite(v)) deleted[k] = v;
    });
    const result = {
      version: VERSION,
      sample: r.sample === true,
      settings: { unit: settings.unit === 'lb' ? 'lb' : 'kg', lastBackup: num(settings.lastBackup),
        lang: ['en', 'ja'].includes(settings.lang) ? settings.lang : '' },
      exercises: arr(r.exercises).map((e) => {
        obj(e);
        return { id: id(e.id), name: str(e.name), nameJa: str(e.nameJa), category: CATEGORIES.includes(e.category) ? e.category : 'Other',
          measure: measure(e.measure), sides: e.sides === 'both' ? 'both' : 'each', notes: str(e.notes) };
      }),
      programmeAt: Number.isFinite(r.programmeAt) ? r.programmeAt : 0,
      schedule,
      deleted,
      programme: { days: arr(obj(r.programme).days).map((d) => {
        obj(d);
        return { id: id(d.id), name: str(d.name), items: arr(d.items).map((i) => {
          obj(i);
          return { id: id(i.id), exerciseId: id(i.exerciseId), ...rule(i), load: num(i.load), loadSetAt: num(i.loadSetAt) };
        }) };
      }) },
      workouts: arr(r.workouts).map(workout),
      active: r.active === null ? null : workout(r.active),
      table: arr(r.table).map((t) => {
        obj(t);
        return { id: id(t.id), date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : fail(),
          minutes: num(t.minutes), partner: str(t.partner), roundsL: num(t.roundsL), roundsR: num(t.roundsR),
          intensity: effort(t.intensity), notes: str(t.notes) };
      }),
    };
    upgrade(r, result);
    return result;
  }

  /* Data saved before warm-up sets existed: turn the warm-up notes into real warm-ups
     and label the imported lower-body exercises. Runs only on items with no warm field. */
  function upgrade(raw, state) {
    const note = /^Warm-up first: (\d+)×(\d+)(?: sec light)? \(don't log it\)\. /;
    raw.programme.days.forEach((d, di) => d.items.forEach((rawItem, ii) => {
      if ('warm' in rawItem) return;
      const item = state.programme.days[di].items[ii];
      const ex = state.exercises.find((e) => e.id === item.exerciseId);
      if (!ex) return;
      const found = ex.notes.match(note);
      if (found) {
        item.warm = Math.min(5, Number(found[1]));
        item.warmReps = Math.max(1, Number(found[2]));
        ex.notes = ex.notes.slice(found[0].length);
      }
      if (/^e5-[1-5]$/.test(ex.id) && ex.category === 'Other') {
        ex.category = 'Lower body';
        ex.notes = ex.notes.replace('Left and right mean legs here. ', '');
      }
    }));
  }

  /* True when a finished workout is newer than the last backup. */
  const needsBackup = (state) => state.workouts.some((w) => w.finishedAt > state.settings.lastBackup);

  const api = { needsBackup, newSet, VERSION, CATEGORIES, HOLD_INCREMENT, uid, round, armsFor, dateKey,
    lastResult, planArm, buildEntry, nextDay, startWorkout, adjustSet, series, bestSets, estimatedMax, MAX_REPS_FOR_ESTIMATE, defaultSchedule, scheduledFor, mondayOf, SLOT_COUNT, sampleState, normalise };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(this);
