/* ASIET CSE Timetable Generator - core engine (data model, generator, validator, workload).
   Plain script: works in the browser (window.TTCore) and in Node (module.exports). */
(function (root) {
  'use strict';

  const KINDS = { L: 'Theory', T: 'Tutorial', P: 'Lab / Practical', PJ: 'Project', R: 'Remedial', O: 'Others' };
  const KIND_ORDER = ['L', 'T', 'P', 'PJ', 'R', 'O'];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------- random ----------
  function rng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- time helpers ----------
  function toMin(hhmm) {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(hhmm).trim());
    if (!m) return null;
    let h = +m[1]; const mi = +m[2];
    if (h < 8) h += 12; // 01:30 means 13:30 in a college day
    return h * 60 + mi;
  }
  function range(str) {
    const parts = String(str || '').split('-');
    if (parts.length !== 2) return null;
    const a = toMin(parts[0]), b = toMin(parts[1]);
    if (a == null || b == null) return null;
    return [a, b];
  }

  // ---------- context ----------
  function ctx(data) {
    const S = data.settings;
    const D = S.days.length, P = S.periods;
    const classById = {}; data.classes.forEach(c => { classById[c.id] = c; });
    const staffByCode = {}; data.staff.forEach(s => { staffByCode[s.code] = s; });
    const roomById = {}; data.rooms.forEach(r => { roomById[r.id] = r; });
    const reqById = {}; data.reqs.forEach(r => { reqById[r.id] = r; });
    const courseByCode = {}; (data.courses || []).forEach(c => { courseByCode[c.code] = c; });
    // time intervals per profile/day/period
    const times = {};
    Object.keys(data.profiles).forEach(pid => {
      const pr = data.profiles[pid];
      times[pid] = [];
      for (let d = 0; d < D; d++) {
        const isFri = /^fri/i.test(S.days[d]);
        const arr = (isFri && pr.fri && pr.fri.length) ? pr.fri : pr.times;
        times[pid][d] = [];
        for (let p = 0; p < P; p++) {
          const r = range(arr[p]);
          times[pid][d][p] = r || [p * 60 + 480, p * 60 + 530];
        }
      }
    });
    // pools: sem -> name -> Set(slot) (BTECH only)
    const pools = {};
    Object.keys(data.pools || {}).forEach(sem => {
      pools[sem] = {};
      Object.keys(data.pools[sem]).forEach(name => {
        pools[sem][name] = new Set(data.pools[sem][name].map(([d, p]) => d * P + p));
      });
    });
    function classPoolSlots(cid) {
      const c = classById[cid];
      if (!c || c.program !== 'BTECH') return new Set();
      const sp = pools[String(c.sem)];
      const out = new Set();
      if (sp) Object.values(sp).forEach(set => set.forEach(x => out.add(x)));
      return out;
    }
    const reservedByClass = {};
    data.classes.forEach(c => { reservedByClass[c.id] = classPoolSlots(c.id); });
    function reqProfile(r) {
      for (const cid of r.classes) { const c = classById[cid]; if (c && data.profiles[c.profile]) return c.profile; }
      if (data.profiles.HIGHER) return 'HIGHER';
      return Object.keys(data.profiles)[0];
    }
    function reqPoolSlots(r) {
      if (!r.pool) return null;
      const sems = (r.poolSems && r.poolSems.length) ? r.poolSems.map(String)
        : [...new Set(r.classes.map(cid => classById[cid] && String(classById[cid].sem)))].filter(Boolean);
      let set = null;
      sems.forEach(sem => {
        const s = pools[sem] && pools[sem][r.pool];
        if (!s) return;
        if (!set) set = new Set(s); else s.forEach(x => set.add(x));
      });
      return set || new Set();
    }
    const reqInfo = {};
    data.reqs.forEach(r => {
      reqInfo[r.id] = { profile: reqProfile(r), pool: reqPoolSlots(r) };
    });
    // the one-lab-a-day rule only holds for classes whose lab sessions fit in the week
    const labUnits = {};
    data.reqs.forEach(r => { if (r.kind !== 'P' || r.pool) return; const u = Math.ceil(r.hours / Math.max(1, r.block || 1)); r.classes.forEach(c => { labUnits[c] = (labUnits[c] || 0) + u; }); });
    const labTight = new Set(Object.keys(labUnits).filter(c => labUnits[c] <= D * Math.max(1, S.labPerDay || 1)));
    return { data, S, D, P, classById, staffByCode, roomById, reqById, courseByCode, times, pools, reservedByClass, reqInfo, labUnits, labTight };
  }

  function interval(C, prof, d, p, len) {
    const t = C.times[prof] || C.times[Object.keys(C.times)[0]];
    return [t[d][p][0], t[d][p + len - 1][1]];
  }

  // placement rooms: explicit rooms, else home rooms of classes
  function placementRooms(C, r, pl) {
    if (pl.rooms && pl.rooms.length) return pl.rooms;
    if (r.rooms && (r.rooms.fixed.length || r.rooms.any > 0)) return []; // not chosen yet
    return r.classes.map(cid => C.classById[cid] && C.classById[cid].room).filter(Boolean);
  }

  // ---------- occupancy ----------
  function Occ(D) { this.D = D; this.m = new Map(); }
  Occ.prototype.add = function (key, d, s, e, id, len) {
    let a = this.m.get(key); if (!a) { a = []; for (let i = 0; i < this.D; i++) a.push([]); this.m.set(key, a); }
    a[d].push({ s, e, id, len: len || 1 });
  };
  Occ.prototype.remove = function (key, d, id) {
    const a = this.m.get(key); if (!a) return;
    a[d] = a[d].filter(x => x.id !== id);
  };
  Occ.prototype.hits = function (key, d, s, e, out) {
    const a = this.m.get(key); if (!a) return;
    for (const x of a[d]) if (x.s < e && s < x.e) out.add(x.id);
  };

  // A state holding placements plus occupancy, used by generator, editor and validator
  function State(C, placements) {
    this.C = C; this.occ = new Occ(C.D); this.pl = new Map(); this.nextId = 1;
    this.byDay = []; for (let i = 0; i < C.D; i++) this.byDay.push(new Set());
    (placements || []).forEach(p => this.add(p));
  }
  State.prototype.keys = function (pl) {
    const C = this.C, r = C.reqById[pl.req];
    const keys = [];
    r.classes.forEach(c => keys.push('c:' + c));
    plStaff(r, pl).forEach(s => { const st = C.staffByCode[s]; if (!(st && st.noClash)) keys.push('s:' + s); });
    placementRooms(C, r, pl).forEach(rm => keys.push('r:' + rm));
    return keys;
  };
  State.prototype.add = function (p) {
    const C = this.C, r = C.reqById[p.req];
    if (!r) return null;
    const pl = Object.assign({}, p); pl.id = this.nextId++;
    const iv = interval(C, C.reqInfo[r.id].profile, pl.d, pl.p, pl.len);
    pl._iv = iv;
    this.keys(pl).forEach(k => this.occ.add(k, pl.d, iv[0], iv[1], pl.id, pl.len));
    this.pl.set(pl.id, pl);
    this.byDay[pl.d].add(pl.id);
    return pl;
  };
  State.prototype.remove = function (id) {
    const pl = this.pl.get(id); if (!pl) return;
    this.keys(pl).forEach(k => this.occ.remove(k, pl.d, id));
    this.pl.delete(id);
    this.byDay[pl.d].delete(id);
  };
  State.prototype.list = function () {
    return [...this.pl.values()].map(p => {
      const o = { req: p.req, d: p.d, p: p.p, len: p.len };
      if (p.rooms && p.rooms.length) o.rooms = p.rooms.slice();
      if (p.staff && p.staff.length) o.staff = p.staff.slice();
      if (p.roomsUnknown && !(p.rooms && p.rooms.length > 1)) o.roomsUnknown = true;
      if (p.locked) o.locked = true;
      return o;
    });
  };

  // ---------- static position checks ----------
  function crossesLunch(S, p, len) { const la = S.lunchAfter; return p < la && p + len - 1 >= la; }
  function crossesBreak(S, p, len) { const ba = S.breakAfter; return p < ba && p + len - 1 >= ba; }
  function staticOk(C, r, d, p, len) {
    const S = C.S;
    if (p < 0 || d < 0 || d >= C.D || p + len > C.P) return false;
    if (crossesLunch(S, p, len)) return false;
    if (len === 2 && crossesBreak(S, p, len)) return false;
    const pool = C.reqInfo[r.id].pool;
    for (let k = 0; k < len; k++) {
      const slot = d * C.P + p + k;
      if (pool) { if (!pool.has(slot)) return false; }
      else { for (const cid of r.classes) { const res = C.reservedByClass[cid]; if (res && res.has(slot)) return false; } }
      if (r.avoid && r.avoid.some(([ad, ap]) => ad === d && ap === p + k)) return false;
    }
    for (const sc of r.staff) {
      const st = C.staffByCode[sc];
      if (st && st.unavail) for (let k = 0; k < len; k++) if (st.unavail.some(([ad, ap]) => ad === d && ap === p + k)) return false;
    }
    return true;
  }

  function plStaff(r, pl) { return (pl && pl.staff && pl.staff.length) ? pl.staff : r.staff; }
  function courseKey(r) { if (r._ck == null) Object.defineProperty(r, '_ck', { value: (r.course || r.label) + '|' + r.classes.join(','), enumerable: false, writable: true }); return r._ck; }

  // conflicts of putting unit (req r, d, p, len) into state; returns {ids:Set, rooms:[...]|null}
  function conflicts(st, r, d, p, len, ignoreId, opts) {
    const C = st.C; const ids = new Set();
    const iv = interval(C, C.reqInfo[r.id].profile, d, p, len);
    r.classes.forEach(c => st.occ.hits('c:' + c, d, iv[0], iv[1], ids));
    ((opts && opts.staff && opts.staff.length) ? opts.staff : r.staff).forEach(s => { const so = C.staffByCode[s]; if (!(so && so.noClash)) st.occ.hits('s:' + s, d, iv[0], iv[1], ids); });
    // rooms
    let rooms = [];
    const spec = r.rooms;
    if (spec && (spec.fixed.length || spec.any > 0)) {
      spec.fixed.forEach(rm => { st.occ.hits('r:' + rm, d, iv[0], iv[1], ids); rooms.push(rm); });
      if (spec.any > 0) {
        const pref = spec.pref || [];
        const poolL = (spec.pool && spec.pool.length) ? spec.pool : (C.S.labPool || []);
        const cand = [...new Set(pref.concat(poolL))].filter(x => !spec.fixed.includes(x) && C.roomById[x]);
        const scored = cand.map((rm, i) => { const h = new Set(); st.occ.hits('r:' + rm, d, iv[0], iv[1], h); if (ignoreId != null) h.delete(ignoreId); return { rm, h, i, pref: pref.includes(rm) ? 0 : 1 }; });
        scored.sort((a, b) => a.h.size - b.h.size || a.pref - b.pref || a.i - b.i);
        const pick = scored.slice(0, spec.any);
        if (pick.length < spec.any) ids.add(-1); // impossible: not enough labs
        pick.forEach(x => { x.h.forEach(id => ids.add(id)); rooms.push(x.rm); });
      }
    } else {
      r.classes.forEach(cid => { const c = C.classById[cid]; if (c && c.room) st.occ.hits('r:' + c.room, d, iv[0], iv[1], ids); });
      rooms = null;
    }
    // daily rules
    if (!opts || !opts.ignoreDaily) {
      const S = C.S; const ck = courseKey(r);
      st.byDay[d].forEach(pid => {
        const pl = st.pl.get(pid);
        if (pl.id === ignoreId) return;
        const r2 = C.reqById[pl.req];
        if (r.kind === 'L' && r2.kind === 'L' && !r.pool && courseKey(r2) === ck) {
          const hrs = r.hours; const per = S.theoryPerDay || 1;
          if (hrs <= C.D * per) ids.add(pl.id);
        }
        if (r.kind === 'P' && r2.kind === 'P' && (S.labPerDay || 1) <= 1 && r.classes.some(c => r2.classes.includes(c) && C.labTight.has(c))) ids.add(pl.id);
      });
      // same req twice a day when it has >= days units
    }
    if (ignoreId != null) ids.delete(ignoreId);
    return { ids, rooms };
  }

  // soft score
  function score(st, r, d, p, len, rooms, rnd) {
    const C = st.C, S = C.S; let sc = 0;
    const ck = courseKey(r);
    st.byDay[d].forEach(pid => {
      const pl = st.pl.get(pid);
      const r2 = C.reqById[pl.req];
      if (!r.pool && (courseKey(r2) === ck || (r2.course === r.course && r2.classes.some(c => r.classes.includes(c))))) sc += 6;
    });
    if (r.kind === 'L' && p >= 5) sc += 1.2;
    if (r.kind === 'L' && p === 0) sc -= 0.3;
    if (r.kind === 'P' && len >= 3 && p === 4) sc -= 0.4;
    // staff day load and consecutive
    const iv = interval(C, C.reqInfo[r.id].profile, d, p, len);
    for (const s of r.staff) {
      const a = st.occ.m.get('s:' + s); const day = a ? a[d] : [];
      const load = day.reduce((t, x) => t + x.len, 0) + len;
      if (load > (S.maxStaffPerDay || 6)) sc += 12 * (load - (S.maxStaffPerDay || 6));
      // consecutive: count periods touching
      const busy = new Array(C.P).fill(false);
      const prof = C.reqInfo[r.id].profile;
      for (let q = 0; q < C.P; q++) { const t = C.times[prof][d][q]; if (day.some(x => x.s < t[1] && t[0] < x.e)) busy[q] = true; }
      for (let k = 0; k < len; k++) busy[p + k] = true;
      let run = 0, mx = 0; for (const b of busy) { run = b ? run + 1 : 0; mx = Math.max(mx, run); }
      if (mx > (S.maxStaffConsecutive || 4)) sc += 3;
    }
    if (rooms && r.rooms && r.rooms.pref && r.rooms.pref.length) rooms.forEach(rm => { if (!r.rooms.pref.includes(rm) && !r.rooms.fixed.includes(rm)) sc += 0.8; });
    return sc + (rnd ? rnd() * 1.5 : 0);
  }

  // units still needed per req given placements
  function unitsFor(r, placedHours) {
    let rem = r.hours - placedHours; const out = [];
    const b = Math.max(1, r.block | 0);
    while (rem >= b) { out.push(b); rem -= b; }
    if (rem > 0) out.push(rem);
    return out;
  }

  // ---------- generator ----------
  function generate(data, opts) {
    opts = opts || {};
    const C = ctx(data);
    const seed = opts.seed != null ? opts.seed : (Date.now() & 0xffffff);
    const rnd = rng(seed);
    const maxSteps = opts.maxSteps || 8000;
    const start = (opts.start || []).filter(p => C.reqById[p.req]);
    const st = new State(C, []);
    // locked first: from start (locked ones) and fixed reqs
    const keepAll = !!opts.repair;
    const fixedReqs = new Set(data.reqs.filter(r => r.fixed).map(r => r.id));
    start.forEach(p => {
      if (p.locked || fixedReqs.has(p.req)) { st.add(Object.assign({}, p, { locked: true })); }
    });
    data.reqs.forEach(r => {
      if (r.fixed && !start.some(p => p.req === r.id)) (r.cur || []).forEach(c => st.add({ req: r.id, d: c.d, p: c.p, len: c.len, rooms: c.rooms, locked: true }));
    });
    // in repair mode add the rest of start placements if they do not clash
    if (keepAll) {
      start.filter(p => !(p.locked || fixedReqs.has(p.req))).forEach(p => {
        const r = C.reqById[p.req];
        if (!staticOk(C, r, p.d, p.p, p.len)) return;
        const placed = [...st.pl.values()].filter(x => x.req === r.id).reduce((t, x) => t + x.len, 0);
        if (placed + p.len > r.hours) return;
        const cf = conflicts(st, r, p.d, p.p, p.len, null, { ignoreDaily: true, staff: p.staff });
        if (cf.ids.size !== 0) return;
        let rooms = cf.rooms || undefined;
        if (p.rooms && p.rooms.length && cf.rooms) {
          const iv = interval(C, C.reqInfo[r.id].profile, p.d, p.p, p.len); const h = new Set();
          p.rooms.forEach(rm => st.occ.hits('r:' + rm, p.d, iv[0], iv[1], h));
          if (h.size === 0 && p.rooms.length >= cf.rooms.length) rooms = p.rooms.slice();
        }
        st.add({ req: p.req, d: p.d, p: p.p, len: p.len, rooms, staff: p.staff });
      });
    }
    // queue of units
    const queue = [];
    data.reqs.forEach(r => {
      const placed = [...st.pl.values()].filter(x => x.req === r.id).reduce((t, x) => t + x.len, 0);
      unitsFor(r, placed).forEach(len => queue.push({ req: r.id, len }));
    });
    const diff = u => { const r = C.reqById[u.req]; return u.len * 3 + r.classes.length * 2 + r.staff.length * 1.5 + (r.rooms && r.rooms.any ? 2 : 0) + (C.reqInfo[r.id].pool ? 4 : 0) + rnd(); };
    queue.forEach(u => { u.w = diff(u); });
    queue.sort((a, b) => b.w - a.w);
    const tabu = new Map(); // placement signature -> step
    let steps = 0, evictions = 0, minQ = Infinity;
    const dailyOpt = keepAll ? { ignoreDaily: true } : null;
    function feasible(u) {
      const r = C.reqById[u.req]; const out = [];
      for (let d = 0; d < C.D; d++) for (let p = 0; p + u.len <= C.P; p++) {
        if (!staticOk(C, r, d, p, u.len)) continue;
        const cf = conflicts(st, r, d, p, u.len, null, dailyOpt);
        if (cf.ids.size === 0) out.push({ d, p, rooms: cf.rooms });
      }
      return out;
    }
    while (queue.length && steps < maxSteps) {
      steps++;
      if (queue.length < minQ) minQ = queue.length;
      if (queue.length > minQ + (opts.runaway || 160)) break; // diverging: let the caller restart
      // MRV: choose unit with fewest feasible positions (sample when large)
      let best = -1, bestF = null, bestN = Infinity;
      const idxs = [];
      if (queue.length <= 16) for (let i = 0; i < queue.length; i++) idxs.push(i);
      else { const set = new Set(); for (let i = 0; i < 8; i++) set.add(i); while (set.size < 16) set.add((rnd() * queue.length) | 0); idxs.push(...set); }
      for (const i of idxs) {
        const u = queue[i]; const f = feasible(u);
        const r = C.reqById[u.req];
        const weight = f.length - u.len * 0.5 - (r.classes.length + r.staff.length) * 0.05;
        if (weight < bestN) { bestN = weight; best = i; bestF = f; }
        if (f.length === 0) break;
      }
      const u = queue[best]; const r = C.reqById[u.req];
      if (bestF.length > 0) {
        let pick = null, ps = Infinity;
        for (const f of bestF) { const s = score(st, r, f.d, f.p, u.len, f.rooms, rnd); if (s < ps) { ps = s; pick = f; } }
        st.add({ req: u.req, d: pick.d, p: pick.p, len: u.len, rooms: pick.rooms || undefined });
        queue.splice(best, 1);
        continue;
      }
      // repair: choose position with least (unlocked) conflicts
      let cand = [];
      for (let d = 0; d < C.D; d++) for (let p = 0; p + u.len <= C.P; p++) {
        if (!staticOk(C, r, d, p, u.len)) continue;
        const cf = conflicts(st, r, d, p, u.len, null, dailyOpt);
        if (cf.ids.has(-1)) continue;
        let bad = false, cost = 0;
        cf.ids.forEach(id => {
          const pl = st.pl.get(id); if (!pl || pl.locked) { bad = true; return; }
          const r2 = C.reqById[pl.req];
          cost += 1 + pl.len * 0.6 + (r2.classes.length + r2.staff.length) * 0.15;
          const sig = pl.req + '@' + pl.d + ',' + pl.p;
          const t = tabu.get(sig); if (t != null && steps - t < 40) cost += 6;
        });
        if (bad) continue;
        cand.push({ d, p, ids: cf.ids, rooms: cf.rooms, cost: cost + rnd() * 2.5 });
      }
      if (!cand.length) { queue.splice(best, 1); queue.push(u); u.fail = (u.fail || 0) + 1; if (u.fail > 50) { if (opts.debug) console.log("stuck", u.req, u.len, C.reqById[u.req].label); break; } continue; }
      cand.sort((a, b) => a.cost - b.cost);
      const c = cand[0];
      queue.splice(best, 1);
      c.ids.forEach(id => {
        const pl = st.pl.get(id); st.remove(id); evictions++;
        tabu.set(u.req + '@' + c.d + ',' + c.p, steps);
        queue.unshift({ req: pl.req, len: pl.len });
      });
      // recompute rooms after eviction
      const cf2 = conflicts(st, r, c.d, c.p, u.len, null, dailyOpt);
      st.add({ req: u.req, d: c.d, p: c.p, len: u.len, rooms: cf2.rooms || undefined });
      tabu.set(u.req + '@' + c.d + ',' + c.p, steps);
    }
    let polished = 0;
    if (!queue.length && opts.polish !== false) polished = polish(C, st, rnd, opts.polishIters || 6000);
    return { placements: st.list(), unplaced: queue.map(u => ({ req: u.req, len: u.len })), steps, evictions, seed, polished };
  }

  // local improvement: swap equal-length units of the same class set, or move units into free slots
  function polish(C, st, rnd, iters) {
    let improved = 0;
    const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
    for (let it = 0; it < iters; it++) {
      const all = [...st.pl.values()].filter(p => !p.locked);
      if (all.length < 2) break;
      const A = all[(rnd() * all.length) | 0]; const rA = C.reqById[A.req];
      const others = all.filter(p => p.id !== A.id && p.len === A.len && sameSet(C.reqById[p.req].classes, rA.classes) && !(p.d === A.d && p.p === A.p));
      const tryMove = rA.classes.length === 0 || rA.classes.every(c => C.classById[c] && C.classById[c].filler);
      let B = null;
      if (others.length && (!tryMove || rnd() < 0.5)) B = others[(rnd() * others.length) | 0];
      const a0 = { req: A.req, d: A.d, p: A.p, len: A.len, rooms: A.rooms, staff: A.staff };
      const b0 = B ? { req: B.req, d: B.d, p: B.p, len: B.len, rooms: B.rooms, staff: B.staff } : null;
      st.remove(A.id); if (B) st.remove(B.id);
      const rB = B ? C.reqById[B.req] : null;
      const oldS = score(st, rA, a0.d, a0.p, a0.len, a0.rooms, null) + (B ? score(st, rB, b0.d, b0.p, b0.len, b0.rooms, null) : 0);
      let ok = false, nA = null, nB = null;
      if (B) {
        if (staticOk(C, rA, b0.d, b0.p, a0.len) && staticOk(C, rB, a0.d, a0.p, b0.len)) {
          const c1 = conflicts(st, rA, b0.d, b0.p, a0.len, null, { staff: a0.staff });
          if (c1.ids.size === 0) {
            nA = st.add({ req: a0.req, d: b0.d, p: b0.p, len: a0.len, rooms: c1.rooms || a0.rooms, staff: a0.staff });
            const c2 = conflicts(st, rB, a0.d, a0.p, b0.len, null, { staff: b0.staff });
            if (c2.ids.size === 0) {
              st.remove(nA.id);
              const newS = score(st, rA, b0.d, b0.p, a0.len, c1.rooms, null) + score(st, rB, a0.d, a0.p, b0.len, c2.rooms, null);
              if (newS < oldS - 0.05) {
                st.add({ req: a0.req, d: b0.d, p: b0.p, len: a0.len, rooms: c1.rooms || a0.rooms, staff: a0.staff });
                st.add({ req: b0.req, d: a0.d, p: a0.p, len: b0.len, rooms: c2.rooms || b0.rooms, staff: b0.staff });
                ok = true;
              }
            } else st.remove(nA.id);
          }
        }
      } else if (tryMove) {
        const d = (rnd() * C.D) | 0, p = (rnd() * (C.P - a0.len + 1)) | 0;
        if (staticOk(C, rA, d, p, a0.len)) {
          const c1 = conflicts(st, rA, d, p, a0.len, null, { staff: a0.staff });
          if (c1.ids.size === 0 && score(st, rA, d, p, a0.len, c1.rooms, null) < oldS - 0.05) {
            st.add({ req: a0.req, d, p, len: a0.len, rooms: c1.rooms || a0.rooms, staff: a0.staff }); ok = true;
          }
        }
      }
      if (ok) improved++;
      else { st.add(a0); if (b0) st.add(b0); }
    }
    return improved;
  }

  function generateBest(data, opts) {
    opts = opts || {};
    const tries = opts.tries || 12; let best = null;
    const base = opts.seed != null ? opts.seed : (Date.now() & 0xffffff);
    for (let i = 0; i < tries; i++) {
      const res = generate(data, Object.assign({}, opts, { seed: base + i * 7919 }));
      const v = validate(data, res.placements);
      res.report = v;
      const bad = v.hard.length + res.unplaced.length * 3;
      res.badness = bad + v.soft.length * 0.01;
      if (!best || res.badness < best.badness) best = res;
      if (bad === 0 && v.soft.length <= (opts.softTarget || 0)) break;
      if (opts.onProgress) opts.onProgress(i + 1, tries, best);
    }
    return best;
  }

  // ---------- validator ----------
  function validate(data, placements) {
    const C = ctx(data); const hard = [], soft = [];
    const st = new State(C, []);
    const plist = [];
    placements.forEach((p, i) => { if (!C.reqById[p.req]) { hard.push({ type: 'DATA', msg: 'Placement refers to missing requirement ' + p.req }); return; } const x = st.add(p); x._idx = i; plist.push(x); });
    const dayN = C.S.days;
    const slotName = (d, p, len) => dayN[d].slice(0, 3) + ' P' + (p + 1) + (len > 1 ? '-' + (p + len) : '');
    // clashes per key
    const seen = new Set();
    st.occ.m.forEach((arr, key) => {
      arr.forEach((day, d) => {
        for (let i = 0; i < day.length; i++) for (let j = i + 1; j < day.length; j++) {
          const a = day[i], b = day[j];
          if (a.s < b.e && b.s < a.e && a.id !== b.id) {
            const sig = key + '|' + Math.min(a.id, b.id) + '|' + Math.max(a.id, b.id);
            if (seen.has(sig)) continue; seen.add(sig);
            const pa = st.pl.get(a.id), pb = st.pl.get(b.id);
            const ra = C.reqById[pa.req], rb = C.reqById[pb.req];
            const kind = key[0] === 'c' ? 'CLASS' : key[0] === 's' ? 'STAFF' : 'ROOM';
            const who = key.slice(2);
            const nm = kind === 'STAFF' ? (C.staffByCode[who] ? C.staffByCode[who].name + ' (' + who + ')' : who) : kind === 'CLASS' ? (C.classById[who] ? C.classById[who].name : who) : who;
            const samePeriod = pa.p === pb.p || (pa.p < pb.p + pb.len && pb.p < pa.p + pa.len);
            hard.push({ type: kind, who, d, msg: `${kind === 'STAFF' ? 'Staff' : kind === 'CLASS' ? 'Class' : 'Room'} clash: ${nm} on ${dayN[d]} - ${describe(C, ra)} (${slotName(pa.d, pa.p, pa.len)}) and ${describe(C, rb)} (${slotName(pb.d, pb.p, pb.len)})${samePeriod ? '' : ' [clock times overlap]'}`, ids: [pa.req, pb.req], pls: [pa._idx, pb._idx] });
          }
        }
      });
    });
    // hours and static rules
    const placedH = {};
    plist.forEach(pl => {
      const r = C.reqById[pl.req];
      placedH[r.id] = (placedH[r.id] || 0) + pl.len;
      if (pl.p + pl.len > C.P || pl.p < 0) hard.push({ type: 'RULE', msg: `${describe(C, r)} placed outside the day (${slotName(pl.d, pl.p, pl.len)})` });
      else if (crossesLunch(C.S, pl.p, pl.len)) hard.push({ type: 'RULE', msg: `${describe(C, r)} runs across the lunch break (${slotName(pl.d, pl.p, pl.len)})` });
      const pool = C.reqInfo[r.id].pool;
      for (let k = 0; k < pl.len; k++) {
        const slot = pl.d * C.P + pl.p + k;
        if (pool && !pool.has(slot)) { hard.push({ type: 'RULE', msg: `${describe(C, r)} must be in the M/H/R slots but is at ${slotName(pl.d, pl.p + k, 1)}` }); break; }
        if (!pool && r.classes.some(c => C.reservedByClass[c].has(slot))) { hard.push({ type: 'RULE', msg: `${describe(C, r)} uses a reserved M/H/R slot (${slotName(pl.d, pl.p + k, 1)})` }); break; }
      }
      if (r.rooms && (r.rooms.any > 0 || r.rooms.fixed.length)) {
        const need = r.rooms.fixed.length + r.rooms.any;
        if ((!pl.rooms || pl.rooms.length < need) && !pl.roomsUnknown) soft.push({ type: 'ROOMS', msg: `${describe(C, r)} at ${slotName(pl.d, pl.p, pl.len)} has no lab room assigned` });
      }
    });
    data.reqs.forEach(r => {
      const h = placedH[r.id] || 0;
      if (h < r.hours) hard.push({ type: 'HOURS', msg: `${describe(C, r)}: ${h} of ${r.hours} hours scheduled`, ids: [r.id] });
      if (h > r.hours) hard.push({ type: 'HOURS', msg: `${describe(C, r)}: ${h} hours scheduled, only ${r.hours} needed`, ids: [r.id] });
    });
    // soft: same theory twice a day, staff load per day
    const byDayCourse = {};
    plist.forEach(pl => {
      const r = C.reqById[pl.req]; if (r.kind !== 'L' || r.pool) return;
      const k = courseKey(r) + '|' + pl.d; byDayCourse[k] = (byDayCourse[k] || 0) + pl.len;
    });
    Object.keys(byDayCourse).forEach(k => {
      if (byDayCourse[k] > 1) {
        const [course, cls, d] = k.split('|');
        const r = data.reqs.find(x => x.course === course && x.classes.join(',') === cls && x.kind === 'L');
        if (r && r.hours <= C.D) soft.push({ type: 'SPREAD', msg: `${describe(C, r)} has ${byDayCourse[k]} theory hours on ${dayN[+d]}` });
      }
    });
    const load = staffLoadFromPlacements(C, st);
    Object.keys(load).forEach(code => {
      const s = C.staffByCode[code]; if (!s || s.external) return;
      for (let d = 0; d < C.D; d++) if (load[code].day[d] > (C.S.maxStaffPerDay || 6)) soft.push({ type: 'DAYLOAD', msg: `${s.name} (${code}) has ${load[code].day[d]} hours on ${dayN[d]}` });
      const mx = s.maxLoad || C.S.defaultMaxLoad;
      if (mx && load[code].total > mx) soft.push({ type: 'OVERLOAD', msg: `${s.name} (${code}) has ${load[code].total} hours a week, above the limit of ${mx}` });
    });
    return { hard, soft, counts: count(hard), placed: plist.length };
  }
  function count(list) { const c = { CLASS: 0, STAFF: 0, ROOM: 0, HOURS: 0, RULE: 0, DATA: 0 }; list.forEach(x => { c[x.type] = (c[x.type] || 0) + 1; }); return c; }

  function describe(C, r) {
    const cls = r.classes.map(c => C.classById[c] ? C.classById[c].name : c).join(' + ') || 'staff only';
    return `${r.label} [${cls}]`;
  }

  function staffLoadFromPlacements(C, st) {
    const out = {};
    st.pl.forEach(pl => {
      const r = C.reqById[pl.req];
      plStaff(r, pl).forEach(s => {
        const o = out[s] || (out[s] = { total: 0, day: new Array(C.D).fill(0), kinds: {} });
        o.total += pl.len; o.day[pl.d] += pl.len; o.kinds[r.kind] = (o.kinds[r.kind] || 0) + pl.len;
      });
    });
    return out;
  }

  // ---------- workload ----------
  function workload(data, placements) {
    const C = ctx(data);
    const st = new State(C, placements || []);
    const sched = staffLoadFromPlacements(C, st);
    const rows = data.staff.map(s => {
      const plan = { total: 0 }; KIND_ORDER.forEach(k => { plan[k] = 0; });
      const items = [];
      data.reqs.forEach(r => {
        if (!r.staff.includes(s.code)) return;
        plan[r.kind] = (plan[r.kind] || 0) + r.hours; plan.total += r.hours;
        items.push({ req: r.id, label: r.label, course: r.course, kind: r.kind, classes: r.classes.map(c => C.classById[c] ? C.classById[c].name : c).join(', ') || (r.pool ? 'M/H/R slot' : ''), hours: r.hours });
      });
      const sc = sched[s.code] || { total: 0, day: new Array(C.D).fill(0), kinds: {} };
      const max = s.external ? 0 : (s.maxLoad || data.settings.defaultMaxLoad || 0);
      return { code: s.code, name: s.name, dept: s.dept, external: !!s.external, plan, scheduled: sc.total, day: sc.day, max,
        status: s.external ? '' : (max && plan.total > max ? 'Over' : (sc.total < plan.total ? 'Unscheduled' : 'OK')),
        alloc: (data.allocTotals || {})[s.code], items };
    });
    return rows;
  }

  // ---------- views ----------
  function classGrid(data, placements, classId) {
    const C = ctx(data); const D = C.D, P = C.P;
    const grid = []; for (let d = 0; d < D; d++) { grid.push(new Array(P).fill(null)); }
    placements.forEach((pl, idx) => {
      const r = C.reqById[pl.req]; if (!r || !r.classes.includes(classId)) return;
      for (let k = 0; k < pl.len; k++) {
        const cell = grid[pl.d][pl.p + k];
        const item = { idx, pl, r, start: k === 0, len: pl.len };
        if (cell) cell.push(item); else grid[pl.d][pl.p + k] = [item];
      }
    });
    return grid;
  }
  function staffGrid(data, placements, code) {
    const C = ctx(data); const D = C.D, P = C.P;
    const grid = []; for (let d = 0; d < D; d++) grid.push(new Array(P).fill(null));
    placements.forEach((pl, idx) => {
      const r = C.reqById[pl.req]; if (!r || !plStaff(r, pl).includes(code)) return;
      for (let k = 0; k < pl.len; k++) {
        const item = { idx, pl, r, start: k === 0, len: pl.len };
        const cell = grid[pl.d][pl.p + k]; if (cell) cell.push(item); else grid[pl.d][pl.p + k] = [item];
      }
    });
    return grid;
  }
  function roomGrid(data, placements, roomId) {
    const C = ctx(data); const grid = []; for (let d = 0; d < C.D; d++) grid.push(new Array(C.P).fill(null));
    placements.forEach((pl, idx) => {
      const r = C.reqById[pl.req]; if (!r) return;
      if (!(placementRooms(C, r, pl) || []).includes(roomId)) return;
      for (let k = 0; k < pl.len; k++) { const it = { idx, pl, r, start: k === 0, len: pl.len }; const c = grid[pl.d][pl.p + k]; if (c) c.push(it); else grid[pl.d][pl.p + k] = [it]; }
    });
    return grid;
  }
  function classLabel(data, r) {
    const C = ctx(data);
    return r.classes.map(c => C.classById[c] ? C.classById[c].name : c).join(', ');
  }
  function shortClassList(data, ids) {
    // "S8 CSE A, S8 CSE B" -> "S8 CSE A & B"
    const cls = ids.map(id => data.classes.find(c => c.id === id)).filter(Boolean);
    if (!cls.length) return '';
    const groups = {};
    cls.forEach(c => { const base = c.name.replace(/\s+[A-Z]$/, ''); (groups[base] = groups[base] || []).push(c.div || ''); });
    return Object.keys(groups).map(b => groups[b].filter(Boolean).length ? b + ' ' + groups[b].join(' & ') : b).join(', ');
  }

  // check feasibility of a manual move: returns list of human readable problems
  function checkMove(data, placements, idx, d, p) {
    const C = ctx(data);
    const pl = placements[idx]; const r = C.reqById[pl.req];
    const others = placements.filter((_, i) => i !== idx);
    const st = new State(C, others);
    const probs = [];
    if (p + pl.len > C.P) { probs.push('does not fit in the day'); return { ok: false, probs }; }
    if (crossesLunch(C.S, p, pl.len)) probs.push('runs across lunch');
    if (!staticOk(C, r, d, p, pl.len) && !crossesLunch(C.S, p, pl.len)) probs.push(C.reqInfo[r.id].pool ? 'must stay in M/H/R slots' : 'uses a reserved or blocked slot');
    const cf = conflicts(st, r, d, p, pl.len, null, { staff: pl.staff });
    cf.ids.forEach(id => {
      if (id === -1) { probs.push('no free lab'); return; }
      const o = st.pl.get(id); const r2 = C.reqById[o.req];
      probs.push('clashes with ' + describe(C, r2));
    });
    return { ok: probs.length === 0, probs, rooms: cf.rooms };
  }

  function placedHours(placements, reqId) { return placements.filter(p => p.req === reqId).reduce((t, p) => t + p.len, 0); }
  function unplacedUnits(data, placements) {
    const out = [];
    data.reqs.forEach(r => { unitsFor(r, placedHours(placements, r.id)).forEach(len => out.push({ req: r.id, len })); });
    return out;
  }

  // ---------- current timetable from seed ----------
  function currentPlacements(data) {
    const out = [];
    data.reqs.forEach(r => (r.cur || []).forEach(c => {
      const o = { req: r.id, d: c.d, p: c.p, len: c.len };
      if (c.staff) o.staff = c.staff.slice();
      if (c.rooms) o.rooms = c.rooms.slice();
      else if (r.curNoRooms && r.rooms) { if (r.rooms.fixed.length) o.rooms = r.rooms.fixed.slice(); o.roomsUnknown = true; }
      else if (r.rooms && (r.rooms.fixed.length || r.rooms.any)) o.rooms = r.rooms.fixed.concat((r.rooms.pref || []).slice(0, r.rooms.any));
      if (r.fixed) o.locked = true;
      out.push(o);
    }));
    return out;
  }

  // ---------- data integrity ----------
  function checkData(data) {
    const C = ctx(data); const errs = [];
    const codes = new Set();
    data.staff.forEach(s => { if (!s.code) errs.push('A staff member has no code'); if (codes.has(s.code)) errs.push('Duplicate staff code ' + s.code); codes.add(s.code); });
    const cids = new Set(); data.classes.forEach(c => { if (cids.has(c.id)) errs.push('Duplicate class id ' + c.id); cids.add(c.id); if (c.room && !C.roomById[c.room]) errs.push(`Class ${c.name} uses unknown room ${c.room}`); if (!data.profiles[c.profile]) errs.push(`Class ${c.name} uses unknown timing profile ${c.profile}`); });
    const rids = new Set();
    data.reqs.forEach(r => {
      if (rids.has(r.id)) errs.push('Duplicate requirement id ' + r.id); rids.add(r.id);
      r.classes.forEach(c => { if (!C.classById[c]) errs.push(`${r.label}: unknown class ${c}`); });
      r.staff.forEach(s => { if (!C.staffByCode[s]) errs.push(`${r.label}: unknown staff code ${s}`); });
      if (!(r.hours > 0)) errs.push(`${r.label}: hours must be more than 0`);
      if (!(r.block >= 1 && r.block <= 4)) errs.push(`${r.label}: block must be 1 to 4`);
      if (r.rooms) (r.rooms.fixed || []).concat(r.rooms.pref || []).forEach(rm => { if (!C.roomById[rm]) errs.push(`${r.label}: unknown room ${rm}`); });
      if (r.pool && C.reqInfo[r.id].pool.size === 0) errs.push(`${r.label}: pool ${r.pool} has no slots for its semester`);
      if (r.pool && C.reqInfo[r.id].pool.size < r.hours) errs.push(`${r.label}: needs ${r.hours} M/H/R hours but the semester has only ${C.reqInfo[r.id].pool.size} M/H/R slots`);
    });
    data.classes.forEach(c => {
      const h = data.reqs.filter(r => r.classes.includes(c.id) && !r.pool).reduce((t, r) => t + r.hours, 0);
      const free = C.D * C.P - C.reservedByClass[c.id].size;
      if (h > free) errs.push(`${c.name} needs ${h} regular hours but only ${free} periods are free each week`);
    });
    return errs;
  }


  // ---------- subjects and allocation ----------
  function courseDefaults(c) {
    const o = Object.assign({}, c);
    o.L = +o.L || 0; o.T = +o.T || 0; o.P = +o.P || 0;
    if (o.R == null) o.R = (/^PB/.test(o.code) && o.L >= 3) ? 1 : (/^(PCCSP|CSD4|223PCS|222PCS)/.test(o.code) ? (o.P || 0) : 0);
    if (/^(PCCSP|CSD4|223PCS|222PCS)/.test(o.code) && o.P && !o.R) { o.R = o.P; }
    if (/^(PCCSP|CSD4|223PCS|222PCS)/.test(o.code)) o.P = 0;
    if (!o.program) o.program = /^\d/.test(o.code) ? 'MTECH' : 'BTECH';
    if (!o.labBlock) o.labBlock = o.P >= 3 ? 3 : (o.P >= 2 ? 2 : 1);
    if (!o.labs) o.labs = 1;
    if (o.remedial == null) o.remedial = 0;
    if (!o.short) o.short = o.code;
    if (!o.name) o.name = o.short;
    return o;
  }
  function uid(prefix) { return (prefix || 'A') + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6); }
  function allocKey(courses, classes) { return courses.slice().sort().join('+') + '|' + classes.slice().sort().join('+'); }
  // spec: { courses:[code..], classes:[id..], label?, title?, theory:{hours,staff}, tut:{hours,staff}, lab:{hours,block,staff,labs,pref,fixed}, project:{hours,staff}, remedial:{hours,staff} }
  function buildAlloc(data, spec) {
    const byCode = {}; (data.courses || []).forEach(c => { byCode[c.code] = c; });
    const cs = spec.courses.map(code => byCode[code] || { code, short: code, name: code });
    const key = spec.key || allocKey(spec.courses, spec.classes);
    const shorts = cs.map(c => c.short || c.code);
    const base = spec.label || (cs.length > 1 ? shorts.join(' / ') : shorts[0]);
    const title = spec.title || (cs.length > 1 ? cs.map(c => c.code + ' ' + c.name).join(' / ') : '');
    const out = [];
    const mk = (kind, label, part, extra) => {
      if (!part || !(part.hours > 0)) return;
      const staff = [...new Set((part.staff || []).filter(Boolean))];
      const r = Object.assign({ id: uid('A'), classes: spec.classes.slice(), label, course: cs[0].code, kind, staff, hours: +part.hours, block: 1, cur: [], alloc: key }, extra || {});
      if (title) r.title = title + (kind === 'T' ? ' - Tutorial' : kind === 'R' ? ' - Remedial (M/H/R slot)' : kind === 'PJ' ? ' - Project' : '');
      out.push(r);
    };
    const allLab = cs.every(c => !(+c.L) && +c.P > 0);
    mk('L', base, spec.theory);
    mk('T', base + ' (T)', spec.tut);
    if (spec.lab && spec.lab.hours > 0) {
      const lab = spec.lab; const any = Math.max(0, +lab.labs || 0); const fixed = (lab.fixed || []).filter(Boolean);
      mk('P', allLab ? base : base + ' LAB', lab, { block: Math.max(1, Math.min(4, +lab.block || 2)), rooms: (any || fixed.length) ? { fixed, any, pref: (lab.pref || []).filter(Boolean) } : undefined });
      if (out.length && out[out.length - 1].rooms === undefined) delete out[out.length - 1].rooms;
    }
    const allPj = cs.every(c => !(+c.L) && !(+c.P));
    mk('PJ', allPj ? base : base + ' PJT', spec.project);
    mk('R', 'M/H/R - ' + base + ' (R)', spec.remedial, { pool: 'MHR' });
    return { key, reqs: out };
  }
  function applyAlloc(data, spec) {
    const res = buildAlloc(data, spec);
    const old = data.reqs.filter(r => r.alloc === res.key || (spec.replace && spec.replace.includes(r.id)));
    const oldIds = new Set(old.map(r => r.id));
    data.reqs = data.reqs.filter(r => !oldIds.has(r.id)).concat(res.reqs);
    return { key: res.key, created: res.reqs.map(r => r.id), removed: [...oldIds] };
  }
  // what is allocated for a class: list of { course, reqs }
  function classAllocation(data, classId) {
    const map = new Map();
    data.reqs.filter(r => r.classes.includes(classId)).forEach(r => {
      const k = r.alloc || ('req:' + r.course + '|' + r.classes.slice().sort().join('+'));
      if (!map.has(k)) map.set(k, { key: k, course: r.course, classes: r.classes, reqs: [] });
      map.get(k).reqs.push(r);
    });
    return [...map.values()];
  }
  function specFromReqs(data, reqs) {
    // rebuild an allocation spec from existing requirements (for editing)
    const spec = { courses: [], classes: reqs[0] ? reqs[0].classes.slice() : [], theory: { hours: 0, staff: [] }, tut: { hours: 0, staff: [] }, lab: { hours: 0, block: 2, staff: [], labs: 1, pref: [], fixed: [] }, project: { hours: 0, staff: [] }, remedial: { hours: 0, staff: [] }, replace: reqs.map(r => r.id) };
    reqs.forEach(r => {
      if (!spec.courses.includes(r.course)) spec.courses.push(r.course);
      const part = r.kind === 'L' ? spec.theory : r.kind === 'T' ? spec.tut : r.kind === 'P' ? spec.lab : r.kind === 'PJ' ? spec.project : r.kind === 'R' ? spec.remedial : null;
      if (!part) return;
      part.hours += r.hours; r.staff.forEach(s => { if (!part.staff.includes(s)) part.staff.push(s); });
      if (r.kind === 'P') { part.block = r.block; if (r.rooms) { part.labs = r.rooms.any; part.pref = (r.rooms.pref || []).slice(); part.fixed = r.rooms.fixed.slice(); } else part.labs = 0; }
    });
    if (reqs[0] && reqs[0].alloc) spec.key = reqs[0].alloc;
    // keep the names the timetable already shows
    const th = reqs.find(r => r.kind === 'L');
    if (th) spec.label = th.label; else if (reqs.length === 1 && reqs[0].kind !== 'R') spec.label = reqs[0].label.replace(/ (LAB|PJT)$/, m => (spec.courses.length === 1 && (data.courses || []).some(c => c.code === spec.courses[0] && +c.L > 0)) ? '' : m);
    const tt = reqs.find(r => r.title); if (tt) spec.title = tt.title.replace(/ - (Tutorial|Remedial \(M\/H\/R slot\)|Project)$/, '');
    return spec;
  }
  const api = { KINDS, KIND_ORDER, clone, ctx, generate, generateBest, validate, workload, classGrid, staffGrid, roomGrid, checkMove,
    unplacedUnits, placedHours, plStaff, courseDefaults, buildAlloc, applyAlloc, classAllocation, specFromReqs, allocKey, uid, currentPlacements, checkData, describe, shortClassList, classLabel, interval, rng, State, conflicts, staticOk, placementRooms };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TTCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
