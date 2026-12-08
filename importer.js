/* Reads a programme copied from a spreadsheet (tab separated) or saved as CSV.
   Columns: Day, Exercise, Sets, Notes, Arms, Load, Rest, Movement, Japanese name.
   Only the first three are required. No DOM code. */
(function (root) {
  'use strict';
  const L = typeof module !== 'undefined' && module.exports ? require('./logic.js') : root.Logic;

  function rows(text) {
    const delimiter = text.includes('\t') ? '\t' : ',';
    const out = [];
    let row = [], cell = '', quoted = false, line = 1, start = 1;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\n') line++;
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === delimiter) { row.push(cell); cell = ''; } else if (c === '\n') {
        out.push({ line: start, cells: [...row, cell] }); row = []; cell = ''; start = line;
      } else if (c !== '\r') cell += c;
    }
    out.push({ line: start, cells: [...row, cell] });
    return out.map((r) => ({ line: r.line, cells: r.cells.map((v) => v.trim()) })).filter((r) => r.cells.some(Boolean));
  }

  /* "1×10 warm-up; 3×6–8 working" -> counts and ranges, or null if unclear. */
  function parseSets(text) {
    const parts = String(text).normalize('NFKC').toLowerCase().split(/[;、+\n]|,(?=\s*\d)/).map((p) => p.trim()).filter(Boolean);
    let warm = null, work = null, each = false, leg = false;
    for (let part of parts) {
      const isWarm = /warm[\s-]*up|ウォーム[・\s]*アップ|アップ/.test(part);
      if (/(each|per)\s*(leg|arm|side)|片[側脚腕足]|左右/.test(part)) each = true;
      if (/(each|per)\s*leg|片[脚足]/.test(part)) leg = true;
      part = part.replace(/warm[\s-]*up|ウォーム[・\s]*アップ|アップ|light|軽め|working|work|本番|メイン|(each|per)\s*(leg|arm|side)|片[側脚腕足](ずつ)?|左右(各)?|セット|sets?(?![a-z])/g, '')
        .replace(/[\s():・]/g, '');
      const m = part.match(/^(\d+)[x×*](\d+)(seconds?|secs?|s|秒|reps?|回)?(?:[-–—~〜](\d+))?(seconds?|secs?|s|秒|reps?|回)?$/);
      if (!m) return null;
      const unit = m[5] || m[3] || '';
      const set = { sets: Number(m[1]), min: Number(m[2]), max: Number(m[4] || m[2]), hold: /^(s|秒)/.test(unit) };
      if (set.min < 1 || set.max < set.min || set.max > 999 || set.sets < 1) return null;
      if (isWarm) { if (warm || set.sets > 5) return null; warm = set; } else { if (work || set.sets > 20) return null; work = set; }
    }
    if (!work) return null;
    return { sets: work.sets, min: work.min, max: work.max, warm: warm ? warm.sets : 0,
      warmReps: warm ? warm.min : 10, measure: work.hold ? 'hold' : 'reps', each, leg };
  }

  const CATEGORY_JA = { 'プロネーション': 'Pronation', '回内': 'Pronation', 'スピネーション': 'Supination', '回外': 'Supination',
    'カッピング': 'Cupping', 'ライジング': 'Rising', 'バックプレッシャー': 'Back pressure', 'サイドプレッシャー': 'Side pressure',
    '肘の屈曲': 'Elbow flexion', 'グリップ': 'Grip', '下半身': 'Lower body', 'その他': 'Other' };

  function parse(text) {
    const errors = [];
    const days = [];
    const list = rows(String(text).replace(/^﻿/, ''));
    // A first row that names the Sets column, with no numbers in it, is a header.
    const third = list.length ? (list[0].cells[2] || '').normalize('NFKC') : '';
    if (/set|セット/i.test(third) && !/\d/.test(third)) list.shift();
    if (!list.length) errors.push({ line: 0, key: 'There are no exercise rows to import.' });
    if (list.length > 500) return { days, errors: [{ line: 0, key: 'Use 500 rows or fewer.' }] };
    let current = '';
    list.forEach(({ line, cells }) => {
      const [dayCell = '', name = '', setText = '', notes = '', arms = '', load = '', rest = '', movement = '', nameJa = ''] = cells;
      const fail = (key) => errors.push({ line, key });
      if (cells.length < 3) return fail('Needs at least Day, Exercise and Sets in separate columns.');
      current = dayCell || current;
      if (!current) return fail('The first row needs a day name.');
      if (!name) return fail('The exercise name is missing.');
      const sets = parseSets(setText);
      if (!sets) return fail('The sets are not in a format I can read. Example: 1×10 warm-up; 3×5 working');
      let sides = '';
      if (arms) {
        const a = arms.normalize('NFKC').toLowerCase();
        if (/^(both|両方|両腕|両手|両脚)$/.test(a)) sides = 'both';
        else if (/^(each|left\/right|左右|片側|別々)$/.test(a)) sides = 'each';
        else return fail('Arms must be “each” or “both”.');
      } else if (sets.each) sides = 'each';
      const number = (v) => Number(v.normalize('NFKC').replace(',', '.').replace(/\s*(kg|lb|sec|s|秒)$/i, ''));
      if (load && !(number(load) >= 0)) return fail('Load must be a number.');
      if (rest && !(Number.isInteger(number(rest)) && number(rest) >= 0 && number(rest) <= 900)) return fail('Rest must be whole seconds from 0 to 900.');
      let category = '';
      if (movement) {
        category = L.CATEGORIES.find((c) => c.toLowerCase() === movement.toLowerCase()) || CATEGORY_JA[movement] || '';
        if (!category) return fail('The movement name is not recognised. Leave it blank if unsure.');
      } else if (sets.leg) category = 'Lower body';
      let day = days.find((d) => d.name === current.slice(0, 80));
      if (!day) { day = { name: current.slice(0, 80), items: [] }; days.push(day); }
      day.items.push({ name: name.slice(0, 80), nameJa: nameJa.slice(0, 80), notes: notes.slice(0, 2000), sides, category,
        measure: sets.measure, sets: sets.sets, min: sets.min, max: sets.max, warm: sets.warm, warmReps: sets.warmReps,
        load: load ? number(load) : null, rest: rest ? number(rest) : 120 });
    });
    if (days.length > 30) errors.push({ line: 0, key: 'Use 30 training days or fewer.' });
    return { days, errors };
  }

  /* Replaces the training days. History is kept, and an exercise with the same name keeps its history. */
  function apply(state, parsed, now) {
    const logged = new Set(state.workouts.concat(state.active || []).flatMap((w) => w.entries.map((e) => e.exerciseId)));
    const inUse = new Set(logged);
    let exercises = state.sample ? state.exercises.filter((e) => logged.has(e.id)) : [...state.exercises];
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const days = parsed.days.map((d) => ({ id: L.uid(), name: d.name, items: d.items.map((row) => {
      const fits = (e) => e.measure === row.measure && (!row.sides || e.sides === row.sides);
      let name = row.name, ex = null;
      for (let n = 2; ; n++) {
        ex = exercises.find((e) => same(e.name, name));
        if (!ex || fits(ex)) break;
        if (!inUse.has(ex.id)) { ex.measure = row.measure; ex.sides = row.sides || ex.sides; break; }
        name = `${row.name} (${n})`;
      }
      if (!ex) {
        ex = { id: L.uid(), name, nameJa: '', category: 'Other', measure: row.measure, sides: row.sides || 'each', notes: '', kind: 'standard', wup: false, oneRm: 0 };
        exercises.push(ex);
      }
      inUse.add(ex.id);
      ['notes', 'category', 'nameJa'].forEach((k) => { if (row[k]) ex[k] = row[k]; });
      return { id: L.uid(), exerciseId: ex.id, sets: row.sets, min: row.min, max: row.max, warm: row.warm, warmReps: row.warmReps,
        load: row.load === null ? 0 : L.round(row.load), step: 0, effort: 8, rest: row.rest, loadSetAt: row.load === null ? 0 : now };
    }) }));
    state.exercises = exercises;
    state.programme.days = days;
    state.sample = false;
  }

  const api = { rows, parseSets, parse, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Importer = api;
})(this);
