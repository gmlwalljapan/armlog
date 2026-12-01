/* Training rules and data handling. No DOM code here, so it can be unit tested
   and carried over to a native app later. */
(function (root) {
  'use strict';

  const VERSION = 1;
  const HOLD_INCREMENT = 5; // seconds added to a timed hold each session
  const CATEGORIES = ['Pronation', 'Supination', 'Cupping', 'Rising', 'Back pressure',
    'Side pressure', 'Elbow flexion', 'Grip', 'Other'];
  const HEALTH_KEYS = ['weight', 'sleep', 'rhr', 'hrv'];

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
        const done = entry.sets.filter((s) => s.arm === arm && s.done);
        if (done.length) return { workout: w, entry, done };
      }
    }
    return null;
  }

  /* Double progression, worked out separately for each arm. */
  function planArm(item, exercise, workouts, arm) {
    const last = lastResult(workouts, exercise.id, arm);
    const build = (fn) => Array.from({ length: item.sets }, (_, i) => {
      const t = fn(i);
      return { arm, n: i + 1, planned: { load: t.load, reps: t.reps },
        load: t.load, reps: t.reps, effort: null, pain: false, done: false };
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
      rule: { sets: item.sets, min: item.min, max: item.max, step: item.step, effort: item.effort, rest: item.rest },
      reasons,
      sets: plans.flatMap(({ plan }) => plan.sets),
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
        if (s.arm === set.arm && s.n > set.n && !s.done && s[field] === old) s[field] = v;
      });
    }
  }

  /* ---------- progress ---------- */

  function series(workouts, exerciseId, metric) {
    const out = { L: [], R: [], B: [] };
    [...workouts].sort((a, b) => a.startedAt - b.startedAt).forEach((w) => {
      ['L', 'R', 'B'].forEach((arm) => {
        const sets = w.entries.filter((e) => e.exerciseId === exerciseId)
          .flatMap((e) => e.sets).filter((s) => s.arm === arm && s.done);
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
  function bestSets(workouts, exerciseId) {
    const best = {};
    workouts.forEach((w) => w.entries.forEach((e) => {
      if (e.exerciseId !== exerciseId) return;
      e.sets.forEach((s) => {
        if (!s.done || s.reps <= 0) return;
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
      const ex = { id: uid(), name, category, measure, sides: 'each', notes };
      exercises.push(ex);
      return { id: uid(), exerciseId: ex.id, sets, min, max, load, step, effort: 8, rest, loadSetAt: 0 };
    };
    const days = [
      { id: uid(), name: 'Day A: pronation and back pressure', items: [
        item('Strap pronation', 'Pronation', 'reps', 'Low pulley', 3, 8, 12, 5, 1.25, 90),
        item('Cupping wrist curl', 'Cupping', 'reps', 'Thick handle', 3, 8, 12, 10, 1.25, 90),
        item('Back pressure row', 'Back pressure', 'reps', 'Cable at table height', 3, 6, 10, 15, 2.5, 120),
      ] },
      { id: uid(), name: 'Day B: rising and side pressure', items: [
        item('Strap rising', 'Rising', 'reps', 'Low pulley, strap over the thumb knuckle', 3, 8, 12, 5, 1.25, 90),
        item('Side pressure hold', 'Side pressure', 'hold', 'Cable, elbow on pad', 3, 10, 30, 5, 2.5, 120),
        item('Hammer curl', 'Elbow flexion', 'reps', 'Dumbbell', 3, 6, 10, 10, 1.25, 120),
      ] },
    ];
    return { version: VERSION, sample: true, settings: { unit: 'kg', lastBackup: 0 },
      exercises, programme: { days }, workouts: [], active: null, table: [], health: {} };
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
        step: num(x.step), effort: int(x.effort, 8, 1, 10), rest: int(x.rest, 90, 0, 900) };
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
              return { arm: arm(s.arm), n: int(s.n, 1, 1, 99), planned: { load: num(p.load), reps: num(p.reps) },
                load: num(s.load), reps: num(s.reps), effort: effort(s.effort),
                pain: s.pain === true, done: s.done === true };
            }),
          };
        }),
      };
    };

    const health = {};
    Object.entries(obj(r.health)).forEach(([date, v]) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isObj(v)) return;
      const day = {};
      HEALTH_KEYS.forEach((k) => { if (typeof v[k] === 'number' && v[k] >= 0) day[k] = v[k]; });
      health[date] = day;
    });
    const settings = obj(r.settings);

    return {
      version: VERSION,
      sample: r.sample === true,
      settings: { unit: settings.unit === 'lb' ? 'lb' : 'kg', lastBackup: num(settings.lastBackup) },
      exercises: arr(r.exercises).map((e) => {
        obj(e);
        return { id: id(e.id), name: str(e.name), category: CATEGORIES.includes(e.category) ? e.category : 'Other',
          measure: measure(e.measure), sides: e.sides === 'both' ? 'both' : 'each', notes: str(e.notes) };
      }),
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
      health,
    };
  }

  const api = { VERSION, CATEGORIES, HEALTH_KEYS, HOLD_INCREMENT, uid, round, armsFor, dateKey,
    lastResult, planArm, buildEntry, nextDay, startWorkout, adjustSet, series, bestSets, sampleState, normalise };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(this);
