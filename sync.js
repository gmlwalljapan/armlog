/* Combines this device's data with the copy in the cloud. Pure functions, no network. */
(function (root) {
  'use strict';
  const L = typeof module !== 'undefined' && module.exports ? require('./logic.js') : root.Logic;

  /* What is shared between devices. The unfinished workout and the settings stay on each device. */
  function payload(s) {
    return { version: s.version, sample: s.sample, exercises: s.exercises, programme: s.programme, programmeAt: s.programmeAt,
      workouts: s.workouts, table: s.table, health: s.health, deleted: s.deleted };
  }
  const parse = (data) => L.normalise({ ...data, settings: {}, active: null });

  function merge(local, remote) {
    const deleted = { ...remote.deleted };
    Object.entries(local.deleted).forEach(([id, at]) => { deleted[id] = Math.max(at, deleted[id] || 0); });
    const union = (mine, theirs) => {
      const all = new Map();
      [...theirs, ...mine].forEach((x) => { if (!Object.hasOwn(deleted, x.id)) all.set(x.id, x); });
      return [...all.values()];
    };
    const workouts = union(local.workouts, remote.workouts).sort((a, b) => a.startedAt - b.startedAt);
    const table = union(local.table, remote.table).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const health = {};
    new Set([...Object.keys(remote.health), ...Object.keys(local.health)]).forEach((d) => {
      health[d] = { ...remote.health[d], ...local.health[d] };
    });
    // The newer programme wins. A real programme always beats the untouched sample.
    let useRemote;
    if (local.sample !== remote.sample) useRemote = local.sample;
    else useRemote = remote.programmeAt > local.programmeAt;
    const [win, lose] = useRemote ? [remote, local] : [local, remote];
    const exercises = [...win.exercises];
    const used = new Set(workouts.flatMap((w) => w.entries.map((e) => e.exerciseId)));
    lose.exercises.forEach((e) => { if (used.has(e.id) && !exercises.some((x) => x.id === e.id)) exercises.push(e); });
    return { version: local.version, sample: win.sample, settings: local.settings, exercises, programme: win.programme,
      programmeAt: Math.max(local.programmeAt, remote.programmeAt), workouts, active: local.active, table, health, deleted };
  }

  /* A text form that is the same however the keys happen to be ordered. */
  const fingerprint = (s) => JSON.stringify(payload(parse(payload(s))));

  const api = { payload, parse, merge, fingerprint };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sync = api;
})(this);
