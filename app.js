/* Time Table Generator ASIET - user interface */
{
  const T = window.TTCore, X = window.TTExport;
  const KEY = 'asiet-cse-tt-v2', KEY_OLD = 'asiet-cse-tt-v1';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KN = { L: 'Theory', T: 'Tutorial', P: 'Lab', PJ: 'Project', R: 'Remedial', O: 'Other' };

  // ---------------- state ----------------
  // ST = { terms: { id: { id, name, data, placements, source, updatedAt, edited } }, cur }
  let ST = null;
  let S = null;            // the open semester (a term)
  let hist = [], fut = [];
  let ui = { cls: null, staff: null, sel: null, selUnit: null, lab: null, q: '', sem: 'all', acls: null, mhrSem: null, day: null, layout: 'day', flash: null };
  const small = window.matchMedia('(max-width:600px)');
  let C = null;            // cached context
  let V = null;            // cached validation
  let cloud = { db: null, state: 'local', msg: '', remote: {}, busy: false, queue: new Set(), timer: null };

  function enrich(data) {
    data.courses = (data.courses || []).map(c => { const o = T.courseDefaults(c); if (!o.group) { if (/^(PE|OE)[A-Z]{2}T/.test(o.code)) o.group = o.code.slice(0, 2) + ' (S' + o.sem + ')'; else if (/^MN/.test(o.code)) o.group = 'Minor'; else if (/^HN/.test(o.code)) o.group = 'Honours'; } return o; });
    data.meta = data.meta || {}; data.settings = data.settings || {};
    data.pools = data.pools || {};
    data.staff.forEach(s => { if (!s.external && !s.maxLoad) s.maxLoad = data.settings.defaultMaxLoad || 24; });
    return data;
  }
  function seedTerm() {
    const data = enrich(T.clone(window.TT_SEED));
    const placements = (window.TT_GENERATED && window.TT_GENERATED.length) ? T.clone(window.TT_GENERATED) : T.currentPlacements(data);
    return { id: 'even-2026-27', name: 'Even semester 2026-27', data, placements, source: window.TT_GENERATED ? 'generated' : 'current', updatedAt: 0, edited: false };
  }
  function blankData(from) {
    const base = from ? T.clone(from) : enrich(T.clone(window.TT_SEED));
    return base;
  }
  // where this person's work is kept in the browser: null for guests, whose changes are not kept
  let store = KEY;
  const AC = window.TTAccounts || { enabled: false, me: null };
  const isAdmin = () => !!(AC.me && AC.me.role === 'admin' && AC.me.active);
  let guest = false;
  function saveLocal() {
    if (!store) return;
    try { localStorage.setItem(store, JSON.stringify(ST)); } catch (e) { /* storage may be unavailable or full */ }
  }
  function loadLocal(key) {
    try { const s = localStorage.getItem(key || KEY); if (s) { const o = JSON.parse(s); if (o && o.terms && o.cur && o.terms[o.cur]) return o; } } catch (e) { }
    if (key && key !== KEY) return null;
    try {
      const s = localStorage.getItem(KEY_OLD);
      if (s) { const o = JSON.parse(s); if (o && o.data && Array.isArray(o.placements)) { const t = seedTerm(); t.data = enrich(o.data); t.placements = o.placements; t.source = o.source || 'generated'; t.edited = true; t.updatedAt = Date.now(); return { terms: { [t.id]: t }, cur: t.id }; } }
    } catch (e) { }
    return null;
  }
  function openTerm(id) {
    S = ST.terms[id]; ST.cur = id; hist = []; fut = [];
    ui = Object.assign(ui, { cls: null, staff: null, sel: null, selUnit: null, lab: null, acls: null, mhrSem: null, sem: 'all' });
    recompute();
  }
  // full staff names come from the database after sign-in; guests only ever have the codes
  let names = null;
  function putNames() { if (names) S.data.staff.forEach(s => { if (s.name !== s.code && !s.shared) return; if (names[s.code]) { s.name = names[s.code]; s.shared = true; } else { s.name = s.code; delete s.shared; } }); }
  async function loadNames() { try { names = await AC.names(); return true; } catch (e) { console.error(e); return false; } }
  function recompute() { putNames(); C = T.ctx(S.data); V = T.validate(S.data, S.placements); }
  function snap() { return JSON.stringify({ data: S.data, placements: S.placements, source: S.source }); }
  function commit(label) {
    hist.push(snap()); if (hist.length > 60) hist.shift(); fut = [];
    if (label) S.lastAction = label;
  }
  function touch() { S.updatedAt = Date.now(); S.edited = true; saveLocal(); queueCloud(S.id); }
  function changed() { recompute(); touch(); render(); }
  function undo() { if (!hist.length) return; fut.push(snap()); Object.assign(S, JSON.parse(hist.pop())); ui.sel = null; changed(); toast('Undone'); }
  function redo() { if (!fut.length) return; hist.push(snap()); Object.assign(S, JSON.parse(fut.pop())); ui.sel = null; changed(); toast('Redone'); }

  // ---------------- saving to an account ----------------
  const PART = 180000;
  function setCloud(state, msg) { cloud.state = state; cloud.msg = msg || ''; const el = $('sync'); if (el) { el.textContent = ({ local: guest ? 'Guest: changes are not saved' : 'Saved on this device', saving: 'Saving to your account\u2026', saved: 'Saved to your account', error: 'Saved on this device only', loading: 'Loading your saved semesters\u2026' })[state] || ''; el.title = cloud.msg; } }
  function queueCloud(id) { if (!cloud.db) return; cloud.queue.add(id); clearTimeout(cloud.timer); cloud.timer = setTimeout(flushCloud, 1500); }
  async function flushCloud() {
    if (!cloud.db || cloud.busy) { if (cloud.db) { clearTimeout(cloud.timer); cloud.timer = setTimeout(flushCloud, 1200); } return; }
    const ids = [...cloud.queue]; cloud.queue.clear(); if (!ids.length) return;
    cloud.busy = true; setCloud('saving');
    try {
      for (const id of ids) await pushTerm(id);
      setCloud('saved');
    } catch (e) {
      console.error(e); ids.forEach(i => cloud.queue.add(i));
      setCloud('error', (e && (e.code || e.message)) || 'could not save');
      if (e && e.code === 'quota_exceeded') toast('Your online storage is full. Delete an old semester under Home.', 5000);
    } finally { cloud.busy = false; if (cloud.queue.size) { clearTimeout(cloud.timer); cloud.timer = setTimeout(flushCloud, 4000); } }
  }
  async function pushTerm(id) {
    const db = cloud.db; const t = ST.terms[id]; const prev = cloud.remote[id];
    if (!t) { // deleted: leave a marker so other devices drop it too
      await db.doc(cloud.base + 'terms/' + id).set({ name: prev ? prev.name : id, updatedAt: Date.now(), deleted: true, parts: 0 });
      if (prev) for (let k = 0; k < (prev.parts || 0); k++) await db.doc(cloud.base + 'parts/' + id + '__' + k).delete();
      cloud.remote[id] = { deleted: true, updatedAt: Date.now(), parts: 0 }; return;
    }
    const body = JSON.stringify({ data: t.data, placements: t.placements, source: t.source });
    const n = Math.max(1, Math.ceil(body.length / PART));
    for (let k = 0; k < n; k++) await db.doc(cloud.base + 'parts/' + id + '__' + k).set({ s: body.slice(k * PART, (k + 1) * PART) });
    await db.doc(cloud.base + 'terms/' + id).set({ name: t.name, updatedAt: t.updatedAt, parts: n, size: body.length });
    if (prev && prev.parts > n) for (let k = n; k < prev.parts; k++) await db.doc(cloud.base + 'parts/' + id + '__' + k).delete();
    cloud.remote[id] = { name: t.name, updatedAt: t.updatedAt, parts: n };
  }
  async function pullTerm(id, meta) {
    let body = '';
    for (let k = 0; k < meta.parts; k++) { const sn = await cloud.db.doc(cloud.base + 'parts/' + id + '__' + k).get(); if (!sn.exists) throw new Error('missing part'); body += sn.data().s; }
    const o = JSON.parse(body);
    return { id, name: meta.name, data: enrich(o.data), placements: o.placements || [], source: o.source || 'imported', updatedAt: meta.updatedAt, edited: true };
  }
  async function connectCloud() {
    let db = null;
    if (AC.enabled) { if (!AC.me) { setCloud('local'); return; } db = AC.db; }
    else try { if (window.claude && typeof window.claude.use === 'function') db = await Promise.race([window.claude.use('db'), new Promise(r => setTimeout(() => r(null), 20000))]); } catch (e) { db = null; }
    if (!db) { setCloud('local'); return; }
    // each person's semesters are kept in their own private space
    let uid = AC.enabled ? AC.me.uid : null;
    if (!uid) try { const u = await window.claude.use('user'); uid = u && await u.id(); } catch (e) { uid = null; }
    if (!uid) { setCloud('local'); return; }
    cloud.base = AC.enabled ? 'users/' + uid + '/' : 'data/users/' + uid + '/lists/';
    cloud.db = db; setCloud('loading');
    try {
      let snapq = null;
      for (let i = 0; i < 4; i++) { snapq = await db.collection(cloud.base + 'terms').get(); if (!snapq.metadata || !snapq.metadata.fromCache) break; await new Promise(r => setTimeout(r, 2500)); }
      if (snapq.metadata && snapq.metadata.fromCache) { setCloud('error', 'the saved data could not be reached yet'); cloud.db = db; return; }
      let changedOpen = false, pulled = 0;
      for (const d of snapq.docs) {
        const m = d.data(); cloud.remote[d.id] = m;
        const local = ST.terms[d.id];
        if (m.deleted) { if (local && (local.updatedAt || 0) <= m.updatedAt) { delete ST.terms[d.id]; if (ST.cur === d.id) changedOpen = true; } continue; }
        if (!local || (local.updatedAt || 0) < m.updatedAt) {
          try { ST.terms[d.id] = await pullTerm(d.id, m); pulled++; if (ST.cur === d.id) changedOpen = true; } catch (e) { console.error(e); }
        }
      }
      // local edits that are newer go up
      Object.values(ST.terms).forEach(t => { const m = cloud.remote[t.id]; if (t.edited && (!m || (m.updatedAt || 0) < (t.updatedAt || 0))) cloud.queue.add(t.id); });
      if (!ST.terms[ST.cur]) { const ids = Object.keys(ST.terms); if (!ids.length) { const t = seedTerm(); ST.terms[t.id] = t; } ST.cur = Object.keys(ST.terms)[0]; changedOpen = true; }
      if (pulled && !ST.terms[ST.cur].edited) changedOpen = true;
      saveLocal();
      if (changedOpen) { openTerm(ST.cur); render(); toast('Loaded your saved semesters'); } else render();
      setCloud(cloud.queue.size ? 'saving' : 'saved');
      if (cloud.queue.size) flushCloud();
      cloud.empty = !snapq.docs.length;
    } catch (e) { console.error(e); setCloud('error', (e && (e.code || e.message)) || 'could not load'); }
  }

  // ---------------- helpers ----------------
  function toast(msg, ms) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => { t.style.display = 'none'; }, ms || 2600); }
  function busy(on, text, frac) { $('busy').classList.toggle('on', !!on); if (text) $('busyT').textContent = text; $('busyP').style.width = Math.round((frac || 0) * 100) + '%'; }
  function dialog(title, bodyHtml, buttons) {
    return new Promise(resolve => {
      const d = $('dlg'); $('dlgH').textContent = title; $('dlgB').innerHTML = bodyHtml; const f = $('dlgF'); f.innerHTML = '';
      (buttons || [{ label: 'Close', value: null }]).forEach(b => {
        const el = document.createElement('button'); el.type = 'button'; el.textContent = b.label; if (b.pri) el.className = 'pri';
        el.addEventListener('click', () => { const v = typeof b.value === 'function' ? b.value() : b.value; if (v === false && typeof b.value === 'function') return; d.close(); resolve(v); });
        f.appendChild(el);
      });
      d.oncancel = () => resolve(null);
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    });
  }
  function cls(id) { return C.classById[id]; }
  function reqName(r) { return r.label + ' - ' + (T.shortClassList(S.data, r.classes) || 'staff only'); }
  function slotTxt(d, p, len) { return S.data.settings.days[d].slice(0, 3) + ' P' + (p + 1) + (len > 1 ? '-' + (p + len) : ''); }
  function profOf(c) { return S.data.profiles[c.profile] || S.data.profiles[Object.keys(S.data.profiles)[0]]; }
  function isMHR(c, d, p) { return c && c.program === 'BTECH' && C.reservedByClass[c.id] && C.reservedByClass[c.id].has(d * C.P + p); }

  function updatePill() {
    const n = V.hard.length; const p = $('pill');
    p.className = 'pill' + (n ? ' bad' : '');
    p.textContent = n ? `${n} problem${n === 1 ? '' : 's'} to fix` : 'No clashes';
    $('bUndo').disabled = !hist.length; $('bRedo').disabled = !fut.length;
    const M = S.data.meta; $('sub').textContent = M.college || ''; $('hDept').textContent = M.dept || ''; $('fDept').textContent = (M.dept || '').replace(/^Department of /i, ''); $('fCol').textContent = M.college || ''; $('fTerm').textContent = S.name;
  }

  // ---------------- routing ----------------
  const SECTIONS = {
    home: ['home'],
    setup: ['semester', 'rooms', 'people', 'classes', 'subjects', 'allocation', 'rules', 'requirements'],
    tt: ['class', 'staff', 'labs'],
    workload: ['workload'], check: ['check'], files: ['files'], admin: ['admin']
  };
  const SUBNAMES = { semester: '1 Semester and bell', rooms: '2 Rooms and labs', people: '3 Staff', classes: '4 Classes', subjects: '5 Subjects', allocation: '6 Allocation', rules: '7 Rules and M/H/R', requirements: 'All requirements', class: 'Class timetable', staff: 'Staff timetable', labs: 'Lab use' };
  const VIEWS = { home: viewHome, semester: viewSemester, rooms: viewRooms, people: viewPeople, classes: viewClasses, subjects: viewSubjects, allocation: viewAllocation, rules: viewRules, requirements: viewRequirements, class: viewClass, staff: viewStaff, labs: viewLabs, workload: viewWorkload, check: viewCheck, files: viewFiles, data: viewRequirements, admin: viewAdmin };
  function route() { const h = (location.hash || '#home').slice(1); if (h === 'admin' && !isAdmin()) return 'home'; return VIEWS[h] ? (h === 'data' ? 'requirements' : h) : 'home'; }
  function sectionOf(r) { return Object.keys(SECTIONS).find(k => SECTIONS[k].includes(r)) || 'home'; }
  let lastView = '';
  function render() {
    const r = route(); const sec = sectionOf(r);
    // keep the sideways scroll and keyboard focus when the same page is drawn again
    const oldTt = document.querySelector('#view .tt'); const left = oldTt ? oldTt.parentElement.scrollLeft : 0;
    const act = document.activeElement; const at = act && act.matches('#view td.cell') ? [act.dataset.d, act.dataset.p] : null;
    document.querySelectorAll('#nav a').forEach(a => { if (a.dataset.sec === sec) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    const sub = $('subnav');
    if (sub) {
      const items = SECTIONS[sec].length > 1 ? SECTIONS[sec] : [];
      sub.innerHTML = items.map(k => `<a href="#${k}"${k === r ? ' aria-current="page"' : ''}>${esc(SUBNAMES[k] || k)}</a>`).join('');
      sub.parentElement.style.display = items.length ? '' : 'none';
    }
    updatePill();
    try { VIEWS[r](); } catch (e) { console.error(e); $('view').innerHTML = `<div class="banner">Something went wrong drawing this view: ${esc(e.message)}. Your data is safe; try Undo or reload.</div>`; }
    if (r === lastView) {
      const tt = document.querySelector('#view .tt'); if (tt && left) tt.parentElement.scrollLeft = left;
      if (at) { const td = document.querySelector(`#view td.cell[data-d="${at[0]}"][data-p="${at[1]}"]`); if (td) td.focus({ preventScroll: true }); }
    }
    lastView = r;
    const box = document.querySelector('#view .chips.line'), on = box && box.querySelector('[aria-pressed=true]');
    if (on) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
    if (SECTIONS.tt.includes(r)) ui.flash = null;
  }
  function go(r) { if (route() === r) render(); else location.hash = '#' + r; }
  window.addEventListener('hashchange', () => { ui.sel = null; ui.selUnit = null; ui.q = ''; render(); try { window.scrollTo(0, 0); } catch (e) { } });
  // people are added and sign in on other devices, so the Users page reads the list again whenever it is opened or returned to
  const freshUsers = () => { if (users && isAdmin() && route() === 'admin') loadUsers(); };
  window.addEventListener('hashchange', freshUsers);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) freshUsers(); });

  // ---------------- small form helpers ----------------
  const DAYS3 = () => S.data.settings.days.map(d => d.slice(0, 3));
  const num = (v, lo, hi, def) => { const n = +v; return (v !== '' && isFinite(n) && n >= lo && n <= hi) ? n : def; };
  const codesIn = s => String(s || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
  function staffOptions(sel) { const set = new Set(sel || []); return S.data.staff.map(s => `<option value="${esc(s.code)}"${set.has(s.code) ? ' selected' : ''}>${esc(s.code)}${s.name === s.code ? '' : ' - ' + esc(s.name)}</option>`).join(''); }
  function staffPicker(id, sel, label) {
    // chips with search, works well on phones
    const set = new Set(sel || []);
    return `<div class="full"><label>${esc(label)}</label><input class="spSearch" data-sp="${id}" type="search" placeholder="Type a code or name to filter" aria-label="Filter ${esc(label)}"><div class="chips spBox" id="${id}" style="max-height:170px;overflow:auto;padding:4px 0">${S.data.staff.map(s => `<button type="button" class="chip" data-code="${esc(s.code)}" data-nm="${esc((s.code + ' ' + s.name).toLowerCase())}" aria-pressed="${set.has(s.code)}">${esc(s.code)}${s.name === s.code ? '' : ` <span class="muted">${esc(s.name.replace(/^(Dr|Ms|Mr|Mrs|Prof)\.?\s*/i, ''))}</span>`}</button>`).join('')}</div></div>`;
  }
  function bindPickers(root) {
    (root || document).querySelectorAll('.spBox .chip').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
    (root || document).querySelectorAll('.spSearch').forEach(inp => inp.addEventListener('input', () => { const q = inp.value.toLowerCase().trim(); $(inp.dataset.sp).querySelectorAll('.chip').forEach(c => { c.style.display = !q || c.dataset.nm.includes(q) || c.getAttribute('aria-pressed') === 'true' ? '' : 'none'; }); }));
  }
  const picked = id => [...$(id).querySelectorAll('.chip[aria-pressed=true]')].map(b => b.dataset.code);
  function slotGrid(id, slots, label) {
    const Sx = S.data.settings, set = new Set((slots || []).map(([d, p]) => d + ':' + p));
    let h = `<div class="full"><label>${esc(label)}</label><div class="scroll"><table class="pick" id="${id}"><thead><tr><th></th>${[...Array(Sx.periods)].map((_, p) => `<th>P${p + 1}</th>`).join('')}</tr></thead><tbody>`;
    Sx.days.forEach((dn, d) => { h += `<tr><th>${esc(dn.slice(0, 3))}</th>${[...Array(Sx.periods)].map((_, p) => `<td><button type="button" class="sq" data-dp="${d}:${p}" aria-pressed="${set.has(d + ':' + p)}" aria-label="${esc(dn)} period ${p + 1}"></button></td>`).join('')}</tr>`; });
    return h + '</tbody></table></div></div>';
  }
  function bindSlotGrids(root) { (root || document).querySelectorAll('.pick .sq').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'))); }
  const slotsOf = id => [...$(id).querySelectorAll('.sq[aria-pressed=true]')].map(b => b.dataset.dp.split(':').map(Number));

  // ---------------- home ----------------
  function setupSteps() {
    const d = S.data;
    const btech = d.classes.filter(c => c.program === 'BTECH');
    const subjSems = new Set(d.courses.map(c => c.sem));
    const classNoReq = d.classes.filter(c => !d.reqs.some(r => r.classes.includes(c.id)));
    const cap = c => C.D * C.P - (C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0);
    const over = d.classes.filter(c => d.reqs.filter(r => r.classes.includes(c.id) && !r.pool).reduce((t, r) => t + r.hours, 0) > cap(c));
    const unalloc = [];
    d.classes.forEach(c => d.courses.filter(k => k.sem === c.sem && (k.program || 'BTECH') === c.program && !k.group).forEach(k => { if (!d.reqs.some(r => r.classes.includes(c.id) && (r.course === k.code || (r.title || '').includes(k.code) || (r.kind === 'P' && k.P > 0 && r.label.split(/\s*\/\s*/).includes(k.short))))) unalloc.push(c.name + ': ' + k.short); }));
    const semsNoMHR = [...new Set(btech.map(c => c.sem))].filter(s => s >= 3 && s <= 7 && !(d.pools[String(s)] && (d.pools[String(s)].MHR || []).length));
    const unpl = T.unplacedUnits(d, S.placements).reduce((t, u) => t + u.len, 0);
    return [
      { k: 'semester', t: 'Semester and bell times', ok: !!(d.meta.ay && d.settings.days.length), info: `${d.settings.days.length} days, ${d.settings.periods} periods, ${Object.keys(d.profiles).length} bell schedule${Object.keys(d.profiles).length === 1 ? '' : 's'}` },
      { k: 'rooms', t: 'Rooms and labs', ok: d.rooms.length > 0, info: `${d.rooms.filter(r => r.type === 'class').length} class rooms, ${d.rooms.filter(r => r.type === 'lab').length} labs` },
      { k: 'people', t: 'Staff', ok: d.staff.length > 0, info: `${d.staff.filter(s => !s.external).length} CSE staff, ${d.staff.filter(s => s.external).length} from other departments` },
      { k: 'classes', t: 'Classes and divisions', ok: d.classes.length > 0 && !over.length, info: `${d.classes.length} classes` + (over.length ? `; ${over.length} have more hours than periods` : '') },
      { k: 'subjects', t: 'Subjects', ok: d.courses.length > 0, info: `${d.courses.length} subjects` + ([...new Set(d.classes.map(c => c.sem))].filter(s => !subjSems.has(s)).length ? '; some semesters have none' : '') },
      { k: 'allocation', t: 'Subject allocation', ok: !classNoReq.length && !unalloc.length, info: classNoReq.length ? `${classNoReq.length} class${classNoReq.length === 1 ? ' has' : 'es have'} nothing allotted` : unalloc.length ? `${unalloc.length} subject${unalloc.length === 1 ? '' : 's'} not allotted yet` : `${d.reqs.length} teaching requirements` },
      { k: 'rules', t: 'Rules and M/H/R slots', ok: !semsNoMHR.length, info: semsNoMHR.length ? `S${semsNoMHR.join(', S')} ha${semsNoMHR.length === 1 ? 's' : 've'} no M/H/R slots` : `max ${d.settings.defaultMaxLoad} h a week, ${d.settings.maxStaffPerDay} h a day` },
      { k: 'class', t: 'Generate and review', ok: V.hard.length === 0 && unpl === 0, info: V.hard.length ? `${V.hard.length} problem${V.hard.length === 1 ? '' : 's'}` + (unpl ? `, ${unpl} h not placed` : '') : 'No clashes' }
    ].map(x => Object.assign(x, { unalloc, over }));
  }
  function viewHome() {
    const steps = setupSteps(); const done = steps.filter(s => s.ok).length;
    const terms = Object.values(ST.terms).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    let html = `<div class="hero"><div><h2 style="font-size:clamp(26px,4vw,40px);margin:0">${esc(S.name)}</h2><p class="muted" style="margin:6px 0 0">${esc(S.data.meta.dept || '')} &middot; ${S.data.classes.length} classes &middot; ${S.data.staff.filter(s => !s.external).length} staff &middot; ${S.data.reqs.reduce((t, r) => t + r.hours, 0)} teaching hours a week</p><p class="muted" id="syncInfo" style="margin:4px 0 0"></p></div>
      <div class="row"><button type="button" class="pri" id="hNew">Start a new semester</button><button type="button" id="hGen">Generate timetable</button></div></div>`;
    html += `<h3>Set up, step by step <span class="muted" style="font-weight:400">(${done} of ${steps.length} done)</span></h3><ol class="steps">${steps.map(s => `<li class="${s.ok ? 'done' : ''}"><a href="#${s.k}"><b>${esc(s.t)}</b><span class="muted">${esc(s.info)}</span></a></li>`).join('')}</ol>`;
    const un = steps[0].unalloc, ov = steps[0].over;
    if (un.length) html += `<details class="panel"><summary>${un.length} subject${un.length === 1 ? '' : 's'} not allotted to a class yet</summary><ul>${un.slice(0, 60).map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
    if (ov.length) html += `<div class="banner">${esc(ov.map(c => c.name).join(', '))} ${ov.length === 1 ? 'has' : 'have'} more hours than free periods. Remove hours under Allocation or add periods under Semester.</div>`;
    html += `<h3>Semesters</h3><div class="scroll"><table class="dt stack"><thead><tr><th>Semester</th><th>Classes</th><th>Last change</th><th></th></tr></thead><tbody>${terms.map(t => `<tr><td><b>${esc(t.name)}</b>${t.id === S.id ? ' <span class="tag">Open</span>' : ''}</td><td>${t.data.classes.length}</td><td>${t.updatedAt ? esc(new Date(t.updatedAt).toLocaleString()) : 'From your sheets'}</td><td class="row" style="gap:6px">${t.id === S.id ? '' : `<button type="button" class="small" data-open="${esc(t.id)}">Open</button>`}<button type="button" class="small" data-ren="${esc(t.id)}">Rename</button><button type="button" class="small" data-dup="${esc(t.id)}">Copy</button>${terms.length > 1 ? `<button type="button" class="small" data-del="${esc(t.id)}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    $('view').innerHTML = html;
    const si = $('syncInfo'); if (si) si.textContent = ({ local: guest ? 'You are a guest. Try anything; your changes are gone when you close or reload the page.' : 'Your work is saved in this browser.', saving: 'Saving to your account\u2026', saved: 'Your work is saved to your account, so it opens on your phone and computer.', error: 'Saved in this browser. Saving to your account did not work this time' + (cloud.msg ? ' (' + cloud.msg + ')' : '') + '.', loading: 'Loading your saved semesters\u2026' })[cloud.state];
    $('hNew').addEventListener('click', newSemesterWizard);
    $('hGen').addEventListener('click', () => generate(false));
    $('view').querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => { openTerm(b.dataset.open); saveLocal(); render(); toast('Opened ' + S.name); }));
    $('view').querySelectorAll('[data-ren]').forEach(b => b.addEventListener('click', async () => {
      const t = ST.terms[b.dataset.ren];
      const v = await dialog('Rename semester', `<div class="form"><label class="full">Name<input id="rnName" value="${esc(t.name)}"></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Save', pri: true, value: () => $('rnName').value.trim() || false }]);
      if (!v) return; t.name = v; t.updatedAt = Date.now(); t.edited = true; saveLocal(); queueCloud(t.id); render();
    }));
    $('view').querySelectorAll('[data-dup]').forEach(b => b.addEventListener('click', () => {
      const t = ST.terms[b.dataset.dup]; const n = T.clone(t); n.id = 't-' + T.uid('').toLowerCase(); n.name = t.name + ' (copy)'; n.updatedAt = Date.now(); n.edited = true;
      ST.terms[n.id] = n; saveLocal(); queueCloud(n.id); render(); toast('Copied. The copy is listed under Semesters.');
    }));
    $('view').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const t = ST.terms[b.dataset.del];
      const ok = await dialog('Delete this semester?', `<p>${esc(t.name)} and its timetable will be deleted from this browser${cloud.db ? ' and from your account' : ''}. This can't be undone. Export a project file first if you may need it.</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true }]);
      if (!ok) return; delete ST.terms[t.id]; if (ST.cur === t.id) openTerm(Object.keys(ST.terms)[0]); saveLocal(); queueCloud(t.id); render(); toast('Deleted');
    }));
  }

  async function newSemesterWizard() {
    const cur = S.data.meta; const nextOdd = cur.term !== 'ODD';
    const ayNext = (() => { const m = /^(\d{4})-(\d{2,4})$/.exec(cur.ay || ''); if (!m) return cur.ay || ''; return nextOdd ? (+m[1] + 1) + '-' + String(+m[1] + 2).slice(-2) : cur.ay; })();
    const body = `<div class="form">
      <label>Semester type<select id="wTerm"><option value="ODD"${nextOdd ? ' selected' : ''}>Odd (S1, S3, S5, S7)</option><option value="EVEN"${!nextOdd ? ' selected' : ''}>Even (S2, S4, S6, S8)</option></select></label>
      <label>Academic year<input id="wAy" value="${esc(ayNext)}"></label>
      <label class="full">Name<input id="wName" value="${esc((nextOdd ? 'Odd' : 'Even') + ' semester ' + ayNext)}"></label>
      <label class="full">Start from<select id="wFrom"><option value="keep">Copy staff, rooms, bell times and rules from ${esc(S.name)}</option><option value="all">Copy everything from ${esc(S.name)}, including subjects and allocation</option><option value="blank">Start empty (only the bell times and rules)</option></select></label>
      <label>B.Tech semesters<input id="wSems" value="${nextOdd ? '1 3 5 7' : '2 4 6 8'}"></label>
      <label>Divisions in each<input id="wDivs" value="A B C"></label>
      <label>M.Tech semesters (blank for none)<input id="wMt" value="${nextOdd ? '1 3' : '2 4'}"></label>
      <label><span>Add KTU 2024 subjects for these semesters</span><select id="wKtu"><option value="yes">Yes, add the core subjects</option><option value="no">No</option></select></label>
    </div><p class="muted">Classes from the copied semester are replaced by the semesters above. You can change anything afterwards. The current semester stays as it is.</p>`;
    const res = await dialog('Start a new semester', body, [{ label: 'Cancel', value: null }, { label: 'Create', pri: true, value: () => ({ term: $('wTerm').value, ay: $('wAy').value.trim(), name: $('wName').value.trim(), from: $('wFrom').value, sems: codesIn($('wSems').value).map(Number).filter(x => x >= 1 && x <= 8), divs: codesIn($('wDivs').value).map(x => x.toUpperCase()), mt: codesIn($('wMt').value).map(Number).filter(x => x >= 1 && x <= 4), ktu: $('wKtu').value === 'yes' }) }]);
    if (!res) return;
    if (!res.name) res.name = (res.term === 'ODD' ? 'Odd' : 'Even') + ' semester ' + res.ay;
    const d = T.clone(S.data);
    d.meta.ay = res.ay || d.meta.ay; d.meta.term = res.term; d.meta.title = `TIME TABLE - ${res.term} SEMESTER (AY ${d.meta.ay})`;
    if (res.from !== 'all') { d.reqs = []; d.courses = res.from === 'blank' ? [] : d.courses.filter(c => ['DA', 'LIB', 'CT'].includes(c.code)); }
    if (res.from === 'blank') { d.staff = []; d.rooms = d.rooms.filter(r => r.type === 'lab'); }
    delete d.allocTotals;
    if (res.from !== 'all') {
      const oldRooms = {}; S.data.classes.forEach(c => { oldRooms[c.program + c.div + (c.sem % 2)] = c.room; });
      d.classes = [];
      res.sems.forEach(sem => (res.divs.length ? res.divs : ['']).forEach(div => d.classes.push({ id: 'S' + sem + div, name: `S${sem} CSE ${div}`.trim(), sem, div, room: '', profile: sem <= 2 ? (d.profiles.FIRST ? 'FIRST' : Object.keys(d.profiles)[0]) : (d.profiles.HIGHER ? 'HIGHER' : Object.keys(d.profiles)[0]), program: 'BTECH', filler: '' })));
      res.mt.forEach(sem => d.classes.push({ id: 'MT' + sem, name: `S${sem} M.Tech CSE`, sem, div: '', room: '', profile: d.profiles.HIGHER ? 'HIGHER' : Object.keys(d.profiles)[0], program: 'MTECH', filler: 'LIBRARY' }));
      // M/H/R slots: keep the pattern by parity of the old semesters when possible
      const pools = {}; Object.keys(d.pools || {}).forEach(k => { const s = +k; const ns = res.term === 'ODD' ? s - 1 : s + 1; if (ns >= 1 && ns <= 8) pools[String(ns)] = T.clone(d.pools[k]); });
      res.sems.forEach(s => { if (s >= 3 && s <= 7 && !pools[String(s)]) pools[String(s)] = { MHR: [] }; });
      Object.keys(pools).forEach(k => { if (!res.sems.includes(+k) || (!(pools[k].MHR || []).length && !(+k >= 3 && +k <= 7))) delete pools[k]; });
      d.pools = pools;
    }
    if (res.ktu && window.KTU2024) {
      res.sems.forEach(sem => window.KTU2024.list.filter(k => k.sem === sem && !k.group).forEach(k => { if (!d.courses.some(c => c.code === k.code)) d.courses.push(courseFromKtu(k)); }));
    }
    const t = { id: 't-' + T.uid('').toLowerCase(), name: res.name, data: enrich(d), placements: [], source: 'new', updatedAt: Date.now(), edited: true };
    ST.terms[t.id] = t; openTerm(t.id); touch(); location.hash = '#home'; render();
    toast('Created ' + t.name + '. Work through the steps below.', 4500);
  }
  function shortOf(name) {
    const stop = new Set(['and', 'of', 'for', 'the', 'in', 'to', 'a', 'an', 'with']);
    const w = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(x => x && !stop.has(x.toLowerCase()));
    let s = w.map(x => /^\d+$/.test(x) ? x : x[0].toUpperCase()).join('');
    if (s.length < 2) s = name.slice(0, 6).toUpperCase();
    return s.slice(0, 8);
  }
  function courseFromKtu(k) {
    const known = { GAMAT101: 'MATHS', GAMAT201: 'MATHS', GAMAT301: 'MATHS', GAMAT401: 'MATHS', GAPHT121: 'PHYSICS', GXCYT122: 'CHEMISTRY', UCHWT127: 'HW', UCHUT346: 'EE', UCHUT347: 'EESD', GXESL208: 'IT WSHOP', PCCSS705: 'SEMINAR', PCCSP706: 'PROJECT', PCCSP806: 'PROJECT', PCCSP608: 'MINI PJT' };
    const isLab = !k.L && k.P > 0;
    const seminar = /^PCCSS/.test(k.code);
    let short = known[k.code] || shortOf(k.name); if (isLab && !seminar && !/LAB/.test(short)) short = short.replace(/L$/, '') + ' LAB';
    const o = T.courseDefaults({ code: k.code, short, name: k.name, sem: k.sem, L: k.L, T: k.T, P: k.P, R: k.R, credits: k.credits, program: 'BTECH', group: k.group || '', note: 'KTU 2024 scheme', remedial: (k.L >= 3 && k.sem >= 3 && k.sem <= 7 && /^(PCC|PBC)/.test(k.code)) ? 1 : 0 });
    if (seminar) { o.labs = 0; o.labBlock = 3; }
    if (!o.group) delete o.group;
    return o;
  }

  // ---------------- 1 semester ----------------
  function viewSemester() {
    const d = S.data, M = d.meta, s = d.settings;
    const allDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const prof = Object.keys(d.profiles).map(k => { const p = d.profiles[k]; return `<div class="panel"><div class="row" style="justify-content:space-between"><b>${esc(p.name)}</b><span class="muted">used by ${d.classes.filter(c => c.profile === k).length} classes</span></div><div class="form" style="margin-top:8px"><label class="full">Name<input data-pn="${esc(k)}" value="${esc(p.name)}"></label>${[...Array(s.periods)].map((_, i) => `<label>P${i + 1} Mon-Thu<input data-pt="${esc(k)}:times:${i}" value="${esc(p.times[i] || '')}" placeholder="08:50-09:45"></label>`).join('')}${[...Array(s.periods)].map((_, i) => `<label>P${i + 1} Friday<input data-pt="${esc(k)}:fri:${i}" value="${esc((p.fri || [])[i] || '')}" placeholder="same as other days"></label>`).join('')}<label>Break<input data-pt="${esc(k)}:brk" value="${esc(p.brk || '')}"></label><label>Lunch<input data-pt="${esc(k)}:lunch" value="${esc(p.lunch || '')}"></label><label>Lunch Friday<input data-pt="${esc(k)}:lunchFri" value="${esc(p.lunchFri || '')}"></label></div></div>`; }).join('');
    $('view').innerHTML = `<h2>Semester and bell times</h2><div class="form">
      <label class="full">Semester name<input id="sName" value="${esc(S.name)}"></label>
      <label class="full">College<input id="sCol" value="${esc(M.college || '')}"></label>
      <label>Department<input id="sDep" value="${esc(M.dept || '')}"></label>
      <label>Academic year<input id="sAy" value="${esc(M.ay || '')}"></label>
      <label>Semester type<select id="sTerm"><option value="EVEN"${M.term === 'EVEN' ? ' selected' : ''}>Even (S2, S4, S6, S8)</option><option value="ODD"${M.term === 'ODD' ? ' selected' : ''}>Odd (S1, S3, S5, S7)</option></select></label>
      <label>Periods a day<input id="sPer" type="number" min="4" max="10" value="${s.periods}"></label>
      <label>Break comes after period<input id="sBrk" type="number" min="0" max="9" value="${s.breakAfter}"></label>
      <label>Lunch comes after period<input id="sLun" type="number" min="0" max="9" value="${s.lunchAfter}"></label>
      <div class="full"><label>Working days</label><div class="chips" id="sDays">${allDays.map(dn => `<button type="button" class="chip" data-day="${dn}" aria-pressed="${s.days.includes(dn)}">${dn}</button>`).join('')}</div></div>
    </div><h3>Bell times</h3><p class="muted">First-year and higher semesters can have their own bell. Times decide the clock-time clash check, so write them as 08:50-09:45 (afternoon times like 01:30-02:20 are fine).</p>${prof}
    <div class="row" style="margin-top:12px"><button type="button" class="pri" id="sSave">Save</button><button type="button" id="sAddP">Add another bell schedule</button></div>`;
    $('sDays').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
    $('sAddP').addEventListener('click', () => { commit(); const k = 'P' + (Object.keys(d.profiles).length + 1); const base = d.profiles.HIGHER || d.profiles[Object.keys(d.profiles)[0]]; d.profiles[k] = T.clone(base); d.profiles[k].name = 'New bell schedule'; changed(); });
    $('sSave').addEventListener('click', () => {
      const days = allDays.filter(dn => $('sDays').querySelector(`[data-day="${dn}"]`).getAttribute('aria-pressed') === 'true');
      if (!days.length) { toast('Pick at least one working day'); return; }
      const per = num($('sPer').value, 4, 10, s.periods), brk = num($('sBrk').value, 0, per, s.breakAfter), lun = num($('sLun').value, 0, per, s.lunchAfter);
      commit();
      const oldDays = s.days.slice();
      S.name = $('sName').value.trim() || S.name;
      M.college = $('sCol').value.trim(); M.dept = $('sDep').value.trim(); M.ay = $('sAy').value.trim(); M.term = $('sTerm').value;
      $('view').querySelectorAll('[data-pt]').forEach(inp => { const [k, f, i] = inp.dataset.pt.split(':'); const p = d.profiles[k]; if (i != null) { p[f] = p[f] || []; p[f][+i] = inp.value.trim(); } else p[f] = inp.value.trim(); });
      $('view').querySelectorAll('[data-pn]').forEach(inp => { d.profiles[inp.dataset.pn].name = inp.value.trim() || d.profiles[inp.dataset.pn].name; });
      Object.values(d.profiles).forEach(p => { p.times = (p.times || []).slice(0, per); while (p.times.length < per) p.times.push(''); p.fri = (p.fri || []).slice(0, per); if (p.fri.every(x => !x)) p.fri = []; else while (p.fri.length < per) p.fri.push(''); });
      // remap days in placements, pools and unavailability
      const map = oldDays.map(dn => days.indexOf(dn));
      const remap = ([dd, pp]) => [map[dd], pp];
      S.placements = S.placements.map(pl => Object.assign({}, pl, { d: map[pl.d] })).filter(pl => pl.d >= 0 && pl.p + pl.len <= per);
      Object.keys(d.pools).forEach(k => { d.pools[k].MHR = (d.pools[k].MHR || []).map(remap).filter(([dd, pp]) => dd >= 0 && pp < per); });
      d.staff.forEach(st => { if (st.unavail) st.unavail = st.unavail.map(remap).filter(([dd, pp]) => dd >= 0 && pp < per); });
      d.reqs.forEach(r => { if (r.cur) r.cur = r.cur.map(c => Object.assign({}, c, { d: map[c.d] })).filter(c => c.d >= 0 && c.p + c.len <= per); });
      s.days = days; s.periods = per; s.breakAfter = brk; s.lunchAfter = lun;
      changed(); toast('Semester saved');
    });
  }

  // ---------------- 2 rooms ----------------
  function viewRooms() {
    const d = S.data;
    const use = id => d.classes.filter(c => c.room === id).map(c => c.name).join(', ');
    $('view').innerHTML = `<h2>Rooms and labs</h2><p class="muted">Class rooms are home rooms for classes. Labs are shared and are checked for clashes; a lab subject can ask for any free lab or a fixed one.</p>
      <div class="row" style="margin-bottom:10px"><button type="button" class="pri" id="rAdd">Add rooms</button></div>
      <div class="scroll"><table class="dt stack"><thead><tr><th>Room</th><th>Type</th><th>Used by</th><th>Generator may pick it</th><th></th></tr></thead><tbody>${d.rooms.map((r, i) => `<tr><td><b>${esc(r.id)}</b></td><td>${esc(r.type)}</td><td>${esc(use(r.id))}</td><td>${r.type === 'lab' ? ((d.settings.labPool || []).includes(r.id) ? 'Yes' : 'No') : ''}</td><td><button type="button" class="small" data-ri="${i}">Edit</button></td></tr>`).join('')}</tbody></table></div>`;
    $('rAdd').addEventListener('click', async () => {
      const res = await dialog('Add rooms', `<div class="form"><label class="full">Room names, one per line or separated by commas<textarea id="raN" rows="4" placeholder="F10, F11"></textarea></label><label>Type<select id="raT"><option value="class">Class room</option><option value="lab">Lab</option><option value="other">Other (hall)</option></select></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Add', pri: true, value: () => ({ names: $('raN').value.split(/[\n,]+/).map(x => x.trim()).filter(Boolean), type: $('raT').value }) }]);
      if (!res || !res.names.length) return;
      const dup = res.names.filter(n => d.rooms.some(r => r.id.toLowerCase() === n.toLowerCase()));
      commit(); res.names.filter(n => !dup.includes(n)).forEach(n => { d.rooms.push({ id: n, type: res.type }); if (res.type === 'lab') d.settings.labPool = (d.settings.labPool || []).concat([n]); });
      changed(); toast(dup.length ? 'Added. Already there: ' + dup.join(', ') : 'Added');
    });
    $('view').querySelectorAll('[data-ri]').forEach(b => b.addEventListener('click', async () => {
      const r = d.rooms[+b.dataset.ri]; const inPool = (d.settings.labPool || []).includes(r.id);
      const res = await dialog('Edit room', `<div class="form"><label>Room name<input id="reN" value="${esc(r.id)}"></label><label>Type<select id="reT">${['class', 'lab', 'other'].map(t => `<option${r.type === t ? ' selected' : ''}>${t}</option>`).join('')}</select></label><label class="full"><span>Generator may pick this lab when a subject asks for any lab</span><select id="reP"><option value="1"${inPool ? ' selected' : ''}>Yes</option><option value=""${inPool ? '' : ' selected'}>No</option></select></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Delete', value: 'del' }, { label: 'Save', pri: true, value: () => { const n = $('reN').value.trim(); if (!n) return false; if (n !== r.id && d.rooms.some(x => x.id === n)) { toast(n + ' already exists'); return false; } return { n, t: $('reT').value, p: !!$('reP').value }; } }]);
      if (!res) return;
      if (res === 'del') { const by = d.classes.filter(c => c.room === r.id).length + d.reqs.filter(q => q.rooms && (q.rooms.fixed.includes(r.id) || (q.rooms.pref || []).includes(r.id))).length; if (by) { toast(`${r.id} is still used by ${by} class${by === 1 ? '' : 'es'} or subject${by === 1 ? '' : 's'}. Change those first.`, 4500); return; } commit(); d.rooms.splice(+b.dataset.ri, 1); d.settings.labPool = (d.settings.labPool || []).filter(x => x !== r.id); S.placements.forEach(p => { if (p.rooms) p.rooms = p.rooms.filter(x => x !== r.id); }); changed(); return; }
      commit(); if (res.n !== r.id) renameKey('rooms', r.id, res.n); r.id = res.n; r.type = res.t;
      d.settings.labPool = (d.settings.labPool || []).filter(x => x !== res.n); if (res.p && res.t === 'lab') d.settings.labPool.push(res.n);
      changed(); toast('Saved');
    }));
  }

  // ---------------- 3 staff ----------------
  function viewPeople() {
    const d = S.data; const q = ui.q.toLowerCase();
    const wl = {}; T.workload(d, S.placements).forEach(w => { wl[w.code] = w; });
    const list = d.staff.filter(s => !q || (s.code + ' ' + s.name + ' ' + (s.designation || '') + ' ' + (s.dept || '')).toLowerCase().includes(q));
    $('view').innerHTML = `<h2>Staff</h2><div class="row" style="margin-bottom:10px"><input id="q" type="search" placeholder="Search name or code" value="${esc(ui.q)}" style="flex:1;min-width:200px" aria-label="Search staff"><button type="button" class="pri" id="pAdd">Add staff</button><button type="button" id="pBulk">Paste a list</button></div>
      <div class="scroll"><table class="dt stack"><thead><tr><th>Code</th><th>Name</th><th>Designation</th><th>Department</th><th class="num">Max a week</th><th class="num">Allotted</th><th>Not available</th><th></th></tr></thead><tbody>${list.map(s => { const w = wl[s.code]; const over = w && w.max && w.plan.total > w.max; return `<tr class="${over ? 'over' : ''}"><td><b>${esc(s.code)}</b></td><td>${esc(s.name)}</td><td>${esc(s.designation || '')}</td><td>${s.external ? esc(s.dept || 'Other') : 'CSE'}</td><td class="num">${s.external ? '' : esc(s.maxLoad || d.settings.defaultMaxLoad)}</td><td class="num">${w ? w.plan.total : 0}</td><td>${(s.unavail || []).length ? (s.unavail.length + ' period' + (s.unavail.length === 1 ? '' : 's')) : ''}</td><td><button type="button" class="small" data-sc="${esc(s.code)}">Edit</button></td></tr>`; }).join('')}</tbody></table></div><p class="muted">${list.length} of ${d.staff.length} shown. Staff from other departments (maths, physics, humanities) are kept so their clashes are checked too; their load is not counted.</p>`;
    const qi = $('q'); qi.addEventListener('input', () => { ui.q = qi.value; const pos = qi.selectionStart; render(); const n = $('q'); n.focus(); n.setSelectionRange(pos, pos); });
    $('pAdd').addEventListener('click', () => editStaff(null));
    $('pBulk').addEventListener('click', bulkStaff);
    $('view').querySelectorAll('[data-sc]').forEach(b => b.addEventListener('click', () => editStaff(b.dataset.sc)));
  }
  async function editStaff(code) {
    const d = S.data; const s = code ? d.staff.find(x => x.code === code) : { code: '', name: '', designation: 'Assistant Professor', dept: 'CSE', maxLoad: d.settings.defaultMaxLoad || 24 };
    const body = `<div class="form"><label>Short code<input id="eC" value="${esc(s.code)}" placeholder="ARK" autocapitalize="characters"></label><label>Full name<input id="eN" value="${esc(s.name)}" placeholder="Dr. First Last"></label>
      <label>Designation<input id="eD" value="${esc(s.designation || '')}" list="desigs"><datalist id="desigs"><option>Professor</option><option>Associate Professor</option><option>Assistant Professor</option><option>HOD</option><option>Lab Instructor</option><option>Guest Faculty</option></datalist></label>
      <label>Department<select id="eX"><option value="">CSE (load is counted)</option><option value="1"${s.external ? ' selected' : ''}>Another department</option></select></label>
      <label>Department name if another<input id="eDep" value="${esc(s.external ? (s.dept || '') : '')}" placeholder="Mathematics"></label>
      <label>Max hours a week<input id="eM" type="number" min="0" max="40" value="${esc(s.maxLoad || '')}"></label>
      ${slotGrid('eU', s.unavail || [], 'Periods this person cannot teach (tap to mark)')}</div>`;
    const btns = [{ label: 'Cancel', value: null }]; if (code) btns.push({ label: 'Delete', value: 'del' });
    btns.push({ label: 'Save', pri: true, value: () => { const c = $('eC').value.trim().toUpperCase().replace(/\s+/g, ''); const n = $('eN').value.trim(); if (!c || !n) { toast('Fill in the code and the name'); return false; } if (!/^[A-Z0-9._-]+$/.test(c)) { toast('Use letters and numbers only in the code'); return false; } if (c !== s.code && d.staff.some(x => x.code === c)) { toast(c + ' is already used by ' + d.staff.find(x => x.code === c).name); return false; } return { c, n, des: $('eD').value.trim(), ext: !!$('eX').value, dep: $('eDep').value.trim(), m: num($('eM').value, 0, 40, 0), un: slotsOf('eU') }; } });
    const p = dialog(code ? 'Edit staff' : 'Add staff', body, btns); bindSlotGrids($('dlgB'));
    const res = await p; if (!res) return;
    if (res === 'del') {
      const used = d.reqs.filter(r => r.staff.includes(code));
      if (used.length) { const ok = await dialog('Remove from subjects too?', `<p>${esc(s.name)} is allotted to ${used.length} subject${used.length === 1 ? '' : 's'}: ${esc(used.slice(0, 6).map(r => r.label).join(', '))}${used.length > 6 ? '\u2026' : ''}. Deleting removes them from those subjects; subjects left with nobody stay, so you can allot someone else.</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true }]); if (!ok) return; }
      commit(); d.staff = d.staff.filter(x => x.code !== code); d.reqs.forEach(r => { r.staff = r.staff.filter(x => x !== code); }); S.placements.forEach(pl => { if (pl.staff) pl.staff = pl.staff.filter(x => x !== code); }); changed(); toast('Deleted'); return;
    }
    commit();
    const tgt = code ? s : {}; if (!code) d.staff.push(tgt);
    const oldCode = s.code; if (res.n !== s.name || res.c !== s.code) delete tgt.shared;
    Object.assign(tgt, { code: res.c, name: res.n, designation: res.des || undefined, dept: res.ext ? (res.dep || 'Other') : 'CSE', maxLoad: res.ext ? 0 : (res.m || d.settings.defaultMaxLoad || 24) });
    if (res.ext) tgt.external = true; else delete tgt.external;
    if (res.un.length) tgt.unavail = res.un; else delete tgt.unavail;
    if (!tgt.designation) delete tgt.designation;
    if (code && oldCode !== res.c) renameKey('staff', oldCode, res.c);
    changed(); toast(code ? 'Saved' : 'Added ' + res.n);
  }
  async function bulkStaff() {
    const res = await dialog('Paste a staff list', `<p class="muted">One person per line: code, full name, designation (optional), max hours (optional). You can copy columns straight from Excel.</p><textarea id="bsT" rows="8" style="width:100%" placeholder="ABC, Dr. First Last, Assistant Professor, 24"></textarea>`, [{ label: 'Cancel', value: null }, { label: 'Add', pri: true, value: () => $('bsT').value }]);
    if (!res) return;
    const d = S.data; let added = 0; const skip = [];
    commit();
    res.split(/\r?\n/).map(l => l.split(/\t|,/).map(x => x.trim())).filter(a => a[0]).forEach(a => {
      const c = a[0].toUpperCase().replace(/\s+/g, ''); if (!/^[A-Z0-9._-]+$/.test(c) || !a[1]) { skip.push(a.join(' ')); return; }
      if (d.staff.some(x => x.code === c)) { skip.push(c + ' (already there)'); return; }
      d.staff.push({ code: c, name: a[1], designation: a[2] || undefined, dept: 'CSE', maxLoad: num(a[3], 1, 40, d.settings.defaultMaxLoad || 24) }); added++;
    });
    d.staff.forEach(x => { if (!x.designation) delete x.designation; });
    changed(); toast(`Added ${added}` + (skip.length ? `; skipped ${skip.length}: ${skip.slice(0, 3).join('; ')}` : ''), 5000);
  }

  // ---------------- 4 classes ----------------
  function viewClasses() {
    const d = S.data;
    const cap = c => C.D * C.P - (C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0);
    const hrs = c => d.reqs.filter(r => r.classes.includes(c.id) && !r.pool).reduce((t, r) => t + r.hours, 0);
    $('view').innerHTML = `<h2>Classes and divisions</h2><div class="row" style="margin-bottom:10px"><button type="button" class="pri" id="cAdd">Add a semester's classes</button></div>
      <div class="scroll"><table class="dt stack"><thead><tr><th>Class</th><th>Semester</th><th>Program</th><th>Room</th><th>Bell</th><th class="num">Hours allotted</th><th class="num">Free periods</th><th></th></tr></thead><tbody>${d.classes.map((c, i) => { const h = hrs(c), cp = cap(c); return `<tr class="${h > cp ? 'over' : ''}"><td><b>${esc(c.name)}</b> <span class="muted">${esc(c.id)}</span></td><td>S${esc(c.sem)}</td><td>${esc(c.program)}</td><td>${esc(c.room || '')}</td><td>${esc((d.profiles[c.profile] || {}).name || c.profile)}</td><td class="num">${h}</td><td class="num">${cp}</td><td><button type="button" class="small" data-ci="${i}">Edit</button></td></tr>`; }).join('')}</tbody></table></div><p class="muted">Free periods are the week's periods minus the M/H/R slots of that semester. B.Tech classes are usually filled to the last period; M.Tech free periods show the filler word (for example LIBRARY).</p>`;
    $('cAdd').addEventListener('click', addClasses);
    $('view').querySelectorAll('[data-ci]').forEach(b => b.addEventListener('click', () => editClass(+b.dataset.ci)));
  }
  function roomSelect(id, val) { return `<select id="${id}"><option value="">None</option>${S.data.rooms.map(r => `<option${r.id === val ? ' selected' : ''}>${esc(r.id)}</option>`).join('')}</select>`; }
  function profSelect(id, val) { return `<select id="${id}">${Object.keys(S.data.profiles).map(k => `<option value="${esc(k)}"${k === val ? ' selected' : ''}>${esc(S.data.profiles[k].name)}</option>`).join('')}</select>`; }
  async function addClasses() {
    const d = S.data;
    const res = await dialog("Add a semester's classes", `<div class="form"><label>Program<select id="acP"><option>BTECH</option><option>MTECH</option></select></label><label>Semester<input id="acS" type="number" min="1" max="8" value="1"></label><label>Divisions<input id="acD" value="A B C" placeholder="A B C"></label><label>Bell times${profSelect('acB', d.profiles.FIRST ? 'FIRST' : Object.keys(d.profiles)[0])}</label><label class="full">Rooms in the same order as the divisions (optional)<input id="acR" placeholder="F01 F02 F03"></label><label>Filler for free periods<input id="acF" placeholder="LIBRARY"></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Add', pri: true, value: () => ({ p: $('acP').value, s: num($('acS').value, 1, 8, 0), divs: codesIn($('acD').value).map(x => x.toUpperCase()), b: $('acB').value, rooms: codesIn($('acR').value), f: $('acF').value.trim() }) }]);
    if (!res || !res.s) return;
    const divs = res.p === 'MTECH' && !res.divs.length ? [''] : (res.divs.length ? res.divs : ['']);
    const bad = res.rooms.filter(r => !d.rooms.some(x => x.id === r));
    commit(); let n = 0; const skip = [];
    bad.forEach(r => d.rooms.push({ id: r, type: 'class' }));
    divs.forEach((dv, i) => {
      const id = (res.p === 'MTECH' ? 'MT' : 'S') + res.s + dv;
      if (d.classes.some(c => c.id === id)) { skip.push(id); return; }
      d.classes.push({ id, name: res.p === 'MTECH' ? `S${res.s} M.Tech CSE${dv ? ' ' + dv : ''}` : `S${res.s} CSE ${dv}`.trim(), sem: res.s, div: dv, room: res.rooms[i] || '', profile: res.b, program: res.p, filler: res.f || (res.p === 'MTECH' ? 'LIBRARY' : '') }); n++;
    });
    if (res.p === 'BTECH' && res.s >= 3 && res.s <= 7 && !d.pools[String(res.s)]) d.pools[String(res.s)] = { MHR: [] };
    changed(); toast(`Added ${n} class${n === 1 ? '' : 'es'}` + (skip.length ? '. Already there: ' + skip.join(', ') : '') + (bad.length ? '. New rooms added: ' + bad.join(', ') : ''), 4500);
  }
  async function editClass(i) {
    const d = S.data; const c = d.classes[i];
    const res = await dialog('Edit class', `<div class="form"><label>Id (short, no spaces)<input id="ecI" value="${esc(c.id)}"></label><label>Name<input id="ecN" value="${esc(c.name)}"></label><label>Semester<input id="ecS" type="number" min="1" max="8" value="${esc(c.sem)}"></label><label>Division<input id="ecD" value="${esc(c.div || '')}"></label><label>Room${roomSelect('ecR', c.room)}</label><label>Bell times${profSelect('ecB', c.profile)}</label><label>Program<select id="ecP"><option${c.program === 'BTECH' ? ' selected' : ''}>BTECH</option><option${c.program === 'MTECH' ? ' selected' : ''}>MTECH</option></select></label><label>Filler for free periods<input id="ecF" value="${esc(c.filler || '')}"></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Delete', value: 'del' }, { label: 'Save', pri: true, value: () => { const id = $('ecI').value.trim().replace(/\s+/g, ''); if (!id) return false; if (id !== c.id && d.classes.some(x => x.id === id)) { toast(id + ' already exists'); return false; } return { id, n: $('ecN').value.trim() || id, s: num($('ecS').value, 1, 8, c.sem), dv: $('ecD').value.trim(), r: $('ecR').value, b: $('ecB').value, p: $('ecP').value, f: $('ecF').value.trim() }; } }]);
    if (!res) return;
    if (res === 'del') {
      const used = d.reqs.filter(r => r.classes.includes(c.id));
      const ok = await dialog('Delete ' + c.name + '?', `<p>This removes the class${used.length ? ` and its ${used.length} teaching requirement${used.length === 1 ? '' : 's'} (shared electives keep their other classes)` : ''}. Undo can bring it back during this visit.</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true }]);
      if (!ok) return;
      commit(); d.classes.splice(i, 1);
      d.reqs.forEach(r => { r.classes = r.classes.filter(x => x !== c.id); });
      const gone = new Set(d.reqs.filter(r => !r.classes.length && !r.pool).map(r => r.id));
      d.reqs = d.reqs.filter(r => !gone.has(r.id)); S.placements = S.placements.filter(p => !gone.has(p.req));
      changed(); toast('Deleted'); return;
    }
    commit(); const old = c.id;
    Object.assign(c, { id: res.id, name: res.n, sem: res.s, div: res.dv, room: res.r, profile: res.b, program: res.p, filler: res.f });
    if (old !== res.id) renameKey('classes', old, res.id);
    if (c.program === 'BTECH' && c.sem >= 3 && c.sem <= 7 && !d.pools[String(c.sem)]) d.pools[String(c.sem)] = { MHR: [] };
    changed(); toast('Saved');
  }

  // ---------------- 5 subjects ----------------
  function viewSubjects() {
    const d = S.data; const sems = [...new Set(d.classes.map(c => c.sem).concat(d.courses.map(c => c.sem)))].filter(x => x > 0).sort((a, b) => a - b);
    const f = ui.sem;
    const list = d.courses.filter(c => f === 'all' || (f === 'other' ? !c.sem : String(c.sem) === String(f)));
    const allotted = code => d.reqs.filter(r => r.course === code).length;
    $('view').innerHTML = `<h2>Subjects</h2><p class="muted">Hours a week come from L (lectures), T (tutorial), P (lab) and R (project) as in the KTU scheme. You can change them to match how your department runs the course.</p>
      <div class="row" style="margin-bottom:10px"><button type="button" class="pri" id="sbAdd">Add a subject</button><button type="button" id="sbKtu">Add from the KTU 2024 scheme</button><button type="button" id="sbBulk">Paste a list</button></div>
      <div class="chips" style="margin-bottom:10px">${['all'].concat(sems).concat(['other']).map(x => `<button type="button" class="chip" data-sem="${x}" aria-pressed="${String(f) === String(x)}">${x === 'all' ? 'All' : x === 'other' ? 'Activities' : 'S' + x}</button>`).join('')}</div>
      <div class="scroll"><table class="dt stack"><thead><tr><th>Code</th><th>Subject</th><th>Sem</th><th class="num">L-T-P-R</th><th>Lab block</th><th>Elective group</th><th class="num">Allotted</th><th></th></tr></thead><tbody>${list.map(c => `<tr><td><b>${esc(c.code)}</b><div class="muted">${esc(c.short)}</div></td><td>${esc(c.name)}${c.program === 'MTECH' ? ' <span class="tag">M.Tech</span>' : ''}</td><td>${c.sem ? 'S' + esc(c.sem) : ''}</td><td class="num">${c.L}-${c.T}-${c.P}-${c.R || 0}</td><td>${c.P ? esc(c.labBlock) + ' periods' : ''}</td><td>${esc(c.group || '')}</td><td class="num">${allotted(c.code)}</td><td><button type="button" class="small" data-co="${esc(c.code)}">Edit</button></td></tr>`).join('')}</tbody></table></div><p class="muted">${list.length} subject${list.length === 1 ? '' : 's'} shown. "Allotted" counts teaching requirements made from the subject.</p>`;
    $('view').querySelectorAll('[data-sem]').forEach(b => b.addEventListener('click', () => { ui.sem = b.dataset.sem; render(); }));
    $('sbAdd').addEventListener('click', () => editCourse(null));
    $('sbKtu').addEventListener('click', addFromKtu);
    $('sbBulk').addEventListener('click', bulkCourses);
    $('view').querySelectorAll('[data-co]').forEach(b => b.addEventListener('click', () => editCourse(b.dataset.co)));
  }
  async function editCourse(code) {
    const d = S.data; const c = code ? d.courses.find(x => x.code === code) : T.courseDefaults({ code: '', short: '', name: '', sem: ui.sem !== 'all' && ui.sem !== 'other' ? +ui.sem : 1, L: 3, T: 0, P: 0, R: 0, remedial: 0, program: 'BTECH' });
    const body = `<div class="form"><label>Course code<input id="kC" value="${esc(c.code)}" placeholder="PCCST302"></label><label>Short name shown in the timetable<input id="kS" value="${esc(c.short)}" placeholder="TOC"></label><label class="full">Course name<input id="kN" value="${esc(c.name)}" placeholder="Theory of Computation"></label>
      <label>Semester (0 for department activities)<input id="kSem" type="number" min="0" max="8" value="${esc(c.sem)}"></label><label>Program<select id="kP"><option${c.program !== 'MTECH' ? ' selected' : ''}>BTECH</option><option${c.program === 'MTECH' ? ' selected' : ''}>MTECH</option></select></label>
      <label>L - lecture hours<input id="kL" type="number" min="0" max="10" value="${c.L}"></label><label>T - tutorial hours<input id="kT" type="number" min="0" max="5" value="${c.T}"></label><label>P - lab hours<input id="kPr" type="number" min="0" max="12" value="${c.P}"></label><label>R - project hours<input id="kR" type="number" min="0" max="16" value="${c.R || 0}"></label>
      <label>Lab block length<select id="kB">${[1, 2, 3, 4].map(n => `<option${+c.labBlock === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label><label>Labs needed at once<input id="kLabs" type="number" min="0" max="4" value="${c.labs || 1}"></label>
      <label>Remedial hours in M/H/R slots<input id="kRem" type="number" min="0" max="4" value="${c.remedial || 0}"></label><label>Elective group (blank if core)<input id="kG" value="${esc(c.group || '')}" placeholder="PE-1 (S4)"></label>
      <label>Credits<input id="kCr" value="${esc(c.credits || '')}"></label></div>`;
    const btns = [{ label: 'Cancel', value: null }]; if (code) btns.push({ label: 'Delete', value: 'del' });
    btns.push({ label: 'Save', pri: true, value: () => { const k = $('kC').value.trim().toUpperCase().replace(/\s+/g, ''); const nm = $('kN').value.trim(); if (!k || !nm) { toast('Fill in the code and the name'); return false; } if (k !== c.code && d.courses.some(x => x.code === k)) { toast(k + ' is already in the list'); return false; } return { code: k, short: $('kS').value.trim() || shortOf(nm), name: nm, sem: num($('kSem').value, 0, 8, 0), program: $('kP').value, L: num($('kL').value, 0, 10, 0), T: num($('kT').value, 0, 5, 0), P: num($('kPr').value, 0, 12, 0), R: num($('kR').value, 0, 16, 0), labBlock: +$('kB').value, labs: num($('kLabs').value, 0, 4, 1), remedial: num($('kRem').value, 0, 4, 0), group: $('kG').value.trim(), credits: $('kCr').value.trim() }; } });
    const res = await dialog(code ? 'Edit subject' : 'Add subject', body, btns);
    if (!res) return;
    if (res === 'del') {
      const used = d.reqs.filter(r => r.course === code);
      const ok = await dialog('Delete ' + code + '?', `<p>${used.length ? `Its ${used.length} teaching requirement${used.length === 1 ? '' : 's'} and their timetable blocks are removed too.` : 'It is not allotted to any class yet.'}</p>`, [{ label: 'Cancel', value: false }, { label: 'Delete', value: true }]);
      if (!ok) return; commit(); const ids = new Set(used.map(r => r.id)); d.reqs = d.reqs.filter(r => !ids.has(r.id)); S.placements = S.placements.filter(p => !ids.has(p.req)); d.courses = d.courses.filter(x => x.code !== code); changed(); toast('Deleted'); return;
    }
    commit();
    if (code) { if (code !== res.code) renameKey('courses', code, res.code); Object.assign(c, res); if (!c.group) delete c.group; }
    else d.courses.push(T.courseDefaults(res));
    changed(); toast(code ? 'Saved. Re-allot the subject if its hours changed.' : 'Added. Allot it to classes under Allocation.', 4000);
  }
  async function addFromKtu() {
    const K = window.KTU2024; if (!K) { toast('The KTU list did not load'); return; }
    const d = S.data; const sems = [...new Set(d.classes.filter(c => c.program === 'BTECH').map(c => c.sem))].sort();
    const body = `<p class="muted">From the KTU B.Tech CSE 2024 scheme. Tick what this semester offers; electives come in their groups. Check hours against the latest syllabus.</p>${[1, 2, 3, 4, 5, 6, 7, 8].map(sem => { const items = K.list.filter(k => k.sem === sem); return `<details${sems.includes(sem) ? ' open' : ''}><summary><b>S${sem}</b> <span class="muted">${items.length} courses</span></summary><div class="kl">${items.map(k => { const have = d.courses.some(c => c.code === k.code); return `<label class="ck"><input type="checkbox" data-k="${esc(k.code)}" data-s="${sem}"${have ? ' disabled checked' : ''}> <span><b>${esc(k.code)}</b> ${esc(k.name)} <span class="muted">${k.L}-${k.T}-${k.P}-${k.R}${k.group ? ' &middot; ' + esc(k.group) : ''}${have ? ' &middot; already added' : ''}</span></span></label>`; }).join('')}</div></details>`; }).join('')}`;
    const res = await dialog('Add from the KTU 2024 scheme', body, [{ label: 'Cancel', value: null }, { label: 'Add ticked', pri: true, value: () => [...$('dlgB').querySelectorAll('input[data-k]:checked:not(:disabled)')].map(i => ({ code: i.dataset.k, sem: +i.dataset.s })) }]);
    if (!res || !res.length) return;
    commit(); res.forEach(({ code, sem }) => { const k = K.list.find(x => x.code === code && x.sem === sem); if (k && !d.courses.some(c => c.code === code)) d.courses.push(courseFromKtu(k)); });
    changed(); toast(`Added ${res.length} subject${res.length === 1 ? '' : 's'}. Allot them under Allocation.`, 4000);
  }
  async function bulkCourses() {
    const res = await dialog('Paste a subject list', `<p class="muted">One subject per line: code, name, semester, L, T, P, R (R is project hours, optional). Copy the columns straight from Excel.</p><textarea id="bcT" rows="8" style="width:100%" placeholder="PCCST302, Theory of Computation, 3, 3, 1, 0, 0"></textarea>`, [{ label: 'Cancel', value: null }, { label: 'Add', pri: true, value: () => $('bcT').value }]);
    if (!res) return; const d = S.data; let n = 0; const skip = [];
    commit();
    res.split(/\r?\n/).map(l => l.split(/\t|,/).map(x => x.trim())).filter(a => a[0]).forEach(a => {
      const code = a[0].toUpperCase().replace(/\s+/g, ''); if (!a[1]) { skip.push(code); return; }
      if (d.courses.some(c => c.code === code)) { skip.push(code + ' (already there)'); return; }
      d.courses.push(T.courseDefaults({ code, name: a[1], short: shortOf(a[1]), sem: num(a[2], 0, 8, 0), L: num(a[3], 0, 10, 3), T: num(a[4], 0, 5, 0), P: num(a[5], 0, 12, 0), R: num(a[6], 0, 16, 0), remedial: 0 })); n++;
    });
    changed(); toast(`Added ${n}` + (skip.length ? `; skipped ${skip.slice(0, 3).join('; ')}` : ''), 4500);
  }

  // ---------------- 6 allocation ----------------
  function viewAllocation() {
    const d = S.data;
    if (!ui.acls || !d.classes.some(c => c.id === ui.acls)) ui.acls = d.classes[0] && d.classes[0].id;
    const c = d.classes.find(x => x.id === ui.acls);
    let html = `<h2>Subject allocation</h2><p class="muted">For each class, allot every subject to staff. The app turns L, T, P and R into theory, tutorial, lab and project hours, and adds the remedial hour to the M/H/R slots.</p><div class="chips" style="margin-bottom:10px">${d.classes.map(x => { const n = d.reqs.filter(r => r.classes.includes(x.id)).length; return `<button type="button" class="chip" data-ac="${esc(x.id)}" aria-pressed="${x.id === ui.acls}">${esc(x.name.replace(' CSE', ''))}${n ? '' : ' <span class="muted">empty</span>'}</button>`; }).join('')}</div>`;
    if (!c) { $('view').innerHTML = html + '<p>Add classes first.</p>'; return; }
    const groups = T.classAllocation(d, c.id);
    const cap = C.D * C.P - (C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0);
    const used = d.reqs.filter(r => r.classes.includes(c.id) && !r.pool).reduce((t, r) => t + r.hours, 0);
    const mhrUsed = d.reqs.filter(r => r.classes.includes(c.id) && r.pool).reduce((t, r) => t + r.hours, 0);
    const mhrCap = C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0;
    html += `<div class="cards" style="margin-bottom:10px"><div class="stat ${used > cap ? 'bad' : used === cap ? 'ok' : ''}"><b>${used} / ${cap}</b>Periods filled</div><div class="stat ${mhrUsed > mhrCap ? 'bad' : ''}"><b>${mhrUsed} / ${mhrCap}</b>M/H/R slots used</div><div class="stat"><b>${groups.length}</b>Subjects allotted</div></div>`;
    const courses = d.courses.filter(k => k.sem === c.sem && (k.program || 'BTECH') === c.program && !k.group);
    const name = code => staffName(code);
    html += `<h3>${esc(c.name)} subjects</h3><div class="scroll"><table class="dt stack"><thead><tr><th>Subject</th><th class="num">L-T-P-R</th><th>Staff</th><th class="num">Hours</th><th></th></tr></thead><tbody>`;
    const shown = new Set();
    courses.forEach(k => {
      const g = groups.filter(x => x.reqs.some(r => r.course === k.code || (r.title || '').includes(k.code) || (r.kind === 'P' && k.P > 0 && r.label.split(/\s*\/\s*/).includes(k.short))));
      g.forEach(x => shown.add(x.key));
      const staff = [...new Set(g.flatMap(x => x.reqs.flatMap(r => r.staff)))];
      const h = g.reduce((t, x) => t + x.reqs.reduce((a, r) => a + r.hours, 0), 0);
      html += `<tr><td><b>${esc(k.short)}</b> <span class="muted">${esc(k.code)}</span><div class="muted">${esc(k.name)}</div></td><td class="num">${k.L}-${k.T}-${k.P}-${k.R || 0}</td><td>${staff.length ? esc(staff.map(s => s + ' ' + name(s)).join(', ')) : '<span class="warnTxt">Not allotted</span>'}</td><td class="num">${h || ''}</td><td><button type="button" class="small${g.length ? '' : ' pri'}" data-al="${esc(k.code)}" data-key="${esc(g[0] ? g[0].key : '')}">${g.length ? 'Edit' : 'Allot'}</button></td></tr>`;
    });
    html += '</tbody></table></div>';
    const rest = groups.filter(x => !shown.has(x.key));
    html += `<h3>Electives, labs in rotation, activities and other hours</h3><div class="row" style="margin-bottom:8px"><button type="button" id="alEl">Add an elective group</button><button type="button" id="alPair">Add two labs in rotation</button><button type="button" id="alAct">Add an activity (DA, library, Code Tantra)</button></div>`;
    html += rest.length ? `<div class="scroll"><table class="dt stack"><thead><tr><th>Shown as</th><th>Classes</th><th>Staff</th><th class="num">Hours</th><th></th></tr></thead><tbody>${rest.map(x => `<tr><td><b>${esc(x.reqs[0].label)}</b>${x.reqs.length > 1 ? `<div class="muted">${esc(x.reqs.map(r => KN[r.kind] + ' ' + r.hours).join(', '))}</div>` : ''}</td><td>${esc(T.shortClassList(d, x.classes))}</td><td>${esc([...new Set(x.reqs.flatMap(r => r.staff))].join(', '))}</td><td class="num">${x.reqs.reduce((t, r) => t + r.hours, 0)}</td><td><button type="button" class="small" data-gk="${esc(x.key)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">None yet.</p>';
    const otherSemCourses = d.courses.filter(k => k.group && k.sem === c.sem);
    if (otherSemCourses.length) html += `<p class="muted">Elective subjects for S${c.sem}: ${esc(otherSemCourses.map(k => k.short).join(', '))}. Use "Add an elective group" to give them common periods across divisions.</p>`;
    html += `<div class="row" style="margin-top:12px"><button type="button" id="alCopy">Copy this allocation to another division</button></div>`;
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-ac]').forEach(b => b.addEventListener('click', () => { ui.acls = b.dataset.ac; render(); }));
    $('view').querySelectorAll('[data-al]').forEach(b => b.addEventListener('click', () => allotDialog(c, b.dataset.al, b.dataset.key)));
    $('view').querySelectorAll('[data-gk]').forEach(b => b.addEventListener('click', () => { const g = groups.find(x => x.key === b.dataset.gk); if (g.reqs.length === 1 && !g.reqs[0].alloc && !/^(L|T|P|PJ|R)$/.test(g.reqs[0].kind)) editReq(g.reqs[0].id); else allotDialog(c, g.course, g.key); }));
    $('alEl').addEventListener('click', () => electiveDialog(c));
    $('alPair').addEventListener('click', () => pairDialog(c));
    $('alAct').addEventListener('click', () => activityDialog(c));
    $('alCopy').addEventListener('click', () => copyAllocation(c));
  }
  const cellName = code => { const n = staffName(code); return n && !n.includes('(') ? n : code; }; // '(name not in sheet)' stays a code
  function staffName(code) { const s = C.staffByCode[code]; return s ? s.name.replace(/^(Dr|Ms|Mr|Mrs|Prof)\.?\s*/i, '') : ''; }
  async function allotDialog(c, courseCode, key) {
    const d = S.data; const k = d.courses.find(x => x.code === courseCode) || { code: courseCode, short: courseCode, name: courseCode, L: 0, T: 0, P: 0, R: 0, labBlock: 2, labs: 1 };
    const g = key ? T.classAllocation(d, c.id).find(x => x.key === key) : null;
    const spec = g ? T.specFromReqs(d, g.reqs) : { courses: [k.code], classes: [c.id], theory: { hours: k.L, staff: [] }, tut: { hours: k.T, staff: [] }, lab: { hours: k.P, block: k.labBlock || 2, staff: [], labs: k.labs || 1, pref: [], fixed: [] }, project: { hours: (/^PB/.test(k.code) && +k.R <= 1 && k.remedial) ? 0 : (k.R || 0), staff: [] }, remedial: { hours: (c.program === 'BTECH' && C.reservedByClass[c.id] && C.reservedByClass[c.id].size) ? (k.remedial || 0) : 0, staff: [] } };
    const divs = d.classes.filter(x => x.sem === c.sem && x.program === c.program);
    const labs = d.rooms.filter(r => r.type === 'lab');
    const body = `<p><b>${esc(k.short)}</b> ${esc(k.name)} <span class="muted">${k.L}-${k.T}-${k.P}-${k.R || 0}</span></p><div class="form">
      <div class="full"><label>Classes taught together (tick more than one only for a combined class)</label><div class="chips" id="adC">${divs.map(x => `<button type="button" class="chip" data-c="${esc(x.id)}" aria-pressed="${spec.classes.includes(x.id)}">${esc(x.name.replace(' CSE', ''))}</button>`).join('')}</div></div>
      <label>Theory hours a week<input id="adL" type="number" min="0" max="10" value="${spec.theory.hours}"></label><div></div>
      ${staffPicker('adLS', spec.theory.staff, 'Theory staff')}
      <label>Tutorial hours<input id="adT" type="number" min="0" max="5" value="${spec.tut.hours}"></label><div></div>
      ${staffPicker('adTS', spec.tut.staff, 'Tutorial staff (the theory teacher plus any second teacher)')}
      <label>Lab hours<input id="adP" type="number" min="0" max="12" value="${spec.lab.hours}"></label><label>Lab block length<select id="adPB">${[1, 2, 3, 4].map(n => `<option${+spec.lab.block === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Labs needed at once<input id="adPN" type="number" min="0" max="4" value="${spec.lab.labs}"></label><label>Preferred labs<select id="adPP" multiple size="3">${labs.map(r => `<option${spec.lab.pref.includes(r.id) ? ' selected' : ''}>${esc(r.id)}</option>`).join('')}</select></label>
      ${staffPicker('adPS', spec.lab.staff, 'Lab staff')}
      <label>Project hours<input id="adR" type="number" min="0" max="16" value="${spec.project.hours}"></label><div></div>
      ${staffPicker('adRS', spec.project.staff, 'Project guides')}
      <label>Remedial hours (M/H/R slot)<input id="adM" type="number" min="0" max="4" value="${spec.remedial.hours}"></label><div></div>
      ${staffPicker('adMS', spec.remedial.staff.length ? spec.remedial.staff : spec.theory.staff, 'Remedial staff')}
    </div><p class="muted">Leave staff empty for a part you don't need; hours with no staff are kept as unassigned so you can see them.</p>`;
    const btns = [{ label: 'Cancel', value: null }]; if (g) btns.push({ label: 'Remove allotment', value: 'del' });
    btns.push({ label: 'Save', pri: true, value: () => {
      const classes = [...$('adC').querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.c); if (!classes.length) { toast('Pick at least one class'); return false; }
      const thS = picked('adLS');
      const o = { courses: spec.courses, classes, label: spec.label, title: spec.title, key: spec.key && spec.classes.slice().sort().join('+') === classes.slice().sort().join('+') ? spec.key : undefined, replace: spec.replace,
        theory: { hours: num($('adL').value, 0, 10, 0), staff: thS }, tut: { hours: num($('adT').value, 0, 5, 0), staff: picked('adTS').length ? picked('adTS') : thS },
        lab: { hours: num($('adP').value, 0, 12, 0), block: +$('adPB').value, labs: num($('adPN').value, 0, 4, 1), pref: [...$('adPP').selectedOptions].map(o => o.value), fixed: spec.lab.fixed || [], staff: picked('adPS') },
        project: { hours: num($('adR').value, 0, 16, 0), staff: picked('adRS') }, remedial: { hours: num($('adM').value, 0, 4, 0), staff: picked('adMS').length ? picked('adMS') : thS } };
      const tot = o.theory.hours + o.tut.hours + o.lab.hours + o.project.hours + o.remedial.hours; if (!tot) { toast('Give it some hours, or press Remove allotment'); return false; }
      if (o.lab.hours && o.lab.block > o.lab.hours) o.lab.block = o.lab.hours;
      return o;
    } });
    const p = dialog('Allot ' + k.short + ' - ' + c.name, body, btns);
    bindPickers($('dlgB')); $('adC').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
    const res = await p; if (!res) return;
    commit();
    if (res === 'del') { const ids = new Set(g.reqs.map(r => r.id)); d.reqs = d.reqs.filter(r => !ids.has(r.id)); S.placements = S.placements.filter(pl => !ids.has(pl.req)); changed(); toast('Allotment removed'); return; }
    const out = T.applyAlloc(d, res);
    const gone = new Set(out.removed); S.placements = S.placements.filter(pl => !gone.has(pl.req));
    changed(); toast('Allotted. Generate the timetable to place it.', 3500);
  }
  async function electiveDialog(c) {
    const d = S.data; const divs = d.classes.filter(x => x.sem === c.sem && x.program === c.program);
    const el = d.courses.filter(k => k.sem === c.sem && (k.group || /^PE|^OE/.test(k.code)));
    const groupsList = [...new Set(el.map(k => k.group).filter(Boolean))];
    const body = `<p class="muted">An elective group runs at the same periods for every division you tick, with one teacher for each elective offered.</p><div class="form">
      <label class="full">Name shown in the timetable<input id="egN" value="${esc('ELECTIVE' + (groupsList[0] ? ' ' + groupsList[0].replace(/\s*\(.*\)/, '') : ''))}"></label>
      <div class="full"><label>Divisions</label><div class="chips" id="egC">${divs.map(x => `<button type="button" class="chip" data-c="${esc(x.id)}" aria-pressed="true">${esc(x.name.replace(' CSE', ''))}</button>`).join('')}</div></div>
      <div class="full"><label>Electives offered and their teachers</label>${el.length ? el.map((k, i) => `<div class="row" style="margin:4px 0"><label class="ck" style="min-width:220px"><input type="checkbox" data-ek="${esc(k.code)}"> ${esc(k.short)} <span class="muted">${esc(k.name)}</span></label><input data-es="${esc(k.code)}" placeholder="staff codes" style="flex:1;min-width:120px"></div>`).join('') : '<p class="muted">No elective subjects for this semester yet. Add them under Subjects (the KTU list has them).</p>'}</div>
      <label>Theory hours a week<input id="egL" type="number" min="1" max="6" value="3"></label><label>Remedial hours (M/H/R)<input id="egM" type="number" min="0" max="2" value="${C.reservedByClass[c.id] && C.reservedByClass[c.id].size ? 1 : 0}"></label></div>`;
    const res = await dialog('Add an elective group - S' + c.sem, body, [{ label: 'Cancel', value: null }, { label: 'Save', pri: true, value: () => {
      const classes = [...$('egC').querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.c);
      const ks = [...$('dlgB').querySelectorAll('input[data-ek]:checked')].map(i => i.dataset.ek);
      if (!classes.length || !ks.length) { toast('Tick the divisions and at least one elective'); return false; }
      const staffBy = {}; let bad = '';
      ks.forEach(code => { const v = codesIn($('dlgB').querySelector(`[data-es="${code}"]`).value).map(x => x.toUpperCase()); v.forEach(x => { if (!C.staffByCode[x]) bad = x; }); staffBy[code] = v; });
      if (bad) { toast('Unknown staff code: ' + bad); return false; }
      return { classes, ks, staffBy, label: $('egN').value.trim() || 'ELECTIVE', L: num($('egL').value, 1, 6, 3), M: num($('egM').value, 0, 2, 0) };
    } }]);
    $('egC') && null;
    if (!res) return;
    const staff = [...new Set(res.ks.flatMap(k => res.staffBy[k]))];
    const title = res.label + ': ' + res.ks.map(code => { const k = d.courses.find(x => x.code === code); return code + ' ' + (k ? k.name : '') + (res.staffBy[code].length ? ' (' + res.staffBy[code].join(', ') + ')' : ''); }).join(' / ');
    const label = res.label + ' (' + res.ks.map(code => (d.courses.find(x => x.code === code) || {}).short || code).join('/') + ')';
    commit(); T.applyAlloc(d, { courses: res.ks, classes: res.classes, label, title, theory: { hours: res.L, staff }, remedial: { hours: res.M, staff } });
    changed(); toast('Elective group added');
  }
  async function pairDialog(c) {
    const d = S.data; const labsC = d.courses.filter(k => k.sem === c.sem && (k.program || 'BTECH') === c.program && k.P > 0);
    if (labsC.length < 2) { toast('This semester needs two lab subjects for a rotation'); return; }
    const body = `<p class="muted">Two labs in rotation split the class into two batches: while one batch does the first lab, the other does the second, then they swap. Both labs run at the same periods in two rooms.</p><div class="form">
      <label>First lab<select id="prA">${labsC.map(k => `<option value="${esc(k.code)}">${esc(k.short)}</option>`).join('')}</select></label><label>Second lab<select id="prB">${labsC.map((k, i) => `<option value="${esc(k.code)}"${i === 1 ? ' selected' : ''}>${esc(k.short)}</option>`).join('')}</select></label>
      ${staffPicker('prS', [], 'Staff for both labs')}
      <label>Block length<select id="prBl"><option>2</option><option selected>3</option></select></label><label>Total periods a week<input id="prH" type="number" min="2" max="12" value="${(labsC[0].P || 3) + (labsC[1].P || 3)}"></label></div>`;
    const p = dialog('Two labs in rotation - ' + c.name, body, [{ label: 'Cancel', value: null }, { label: 'Save', pri: true, value: () => { const a = $('prA').value, b = $('prB').value; if (a === b) { toast('Pick two different labs'); return false; } return { a, b, staff: picked('prS'), block: +$('prBl').value, hours: num($('prH').value, 2, 12, 6) }; } }]);
    bindPickers($('dlgB'));
    const res = await p; if (!res) return;
    commit();
    // remove separate lab allotments of these two subjects for this class
    const ids = new Set(d.reqs.filter(r => r.classes.length === 1 && r.classes[0] === c.id && r.kind === 'P' && (r.course === res.a || r.course === res.b)).map(r => r.id));
    d.reqs = d.reqs.filter(r => !ids.has(r.id)); S.placements = S.placements.filter(pl => !ids.has(pl.req));
    T.applyAlloc(d, { courses: [res.a, res.b], classes: [c.id], lab: { hours: res.hours, block: res.block, staff: res.staff, labs: 2, pref: [], fixed: [] } });
    changed(); toast('Lab rotation added');
  }
  async function activityDialog(c) {
    const d = S.data;
    const acts = [['DA', 'DA', 'Department Activity', 1], ['LIB', 'LIBRARY', 'Library', 1], ['CT', 'CODE TANTRA', 'Code Tantra coding practice', 2]];
    const body = `<div class="form"><label>Activity<select id="acA">${acts.map(a => `<option value="${a[0]}">${a[2]}</option>`).join('')}<option value="other">Something else</option></select></label><label>Name shown (for something else)<input id="acN" placeholder="SEMINAR"></label><label>Hours a week<input id="acH" type="number" min="1" max="6" value="1"></label><label>Block length<select id="acB"><option>1</option><option>2</option></select></label><label>Labs needed<input id="acL" type="number" min="0" max="3" value="0"></label><div></div>${staffPicker('acS', [], 'Staff')}</div>`;
    const p = dialog('Add an activity - ' + c.name, body, [{ label: 'Cancel', value: null }, { label: 'Save', pri: true, value: () => ({ a: $('acA').value, n: $('acN').value.trim(), h: num($('acH').value, 1, 6, 1), b: +$('acB').value, l: num($('acL').value, 0, 3, 0), s: picked('acS') }) }]);
    bindPickers($('dlgB'));
    $('acA').addEventListener('change', () => { const a = acts.find(x => x[0] === $('acA').value); if (a) { $('acH').value = a[3]; $('acB').value = a[3] > 1 ? '2' : '1'; $('acL').value = a[0] === 'CT' ? 1 : 0; } });
    const res = await p; if (!res) return;
    commit();
    let code = res.a, label;
    if (res.a === 'other') { label = (res.n || 'ACTIVITY').toUpperCase(); code = 'ACT-' + label.replace(/[^A-Z0-9]/g, '').slice(0, 10); if (!d.courses.some(k => k.code === code)) d.courses.push(T.courseDefaults({ code, short: label, name: res.n || label, sem: 0, L: 0, T: 0, P: 0, R: 0 })); }
    else { const a = acts.find(x => x[0] === res.a); label = a[1]; if (!d.courses.some(k => k.code === code)) d.courses.push(T.courseDefaults({ code, short: a[1], name: a[2], sem: 0, L: 0, T: 0, P: 0, R: 0 })); }
    const r = { id: T.uid('A'), classes: [c.id], label, course: code, kind: 'O', staff: res.s, hours: res.h, block: Math.min(res.b, res.h), cur: [] };
    if (res.l) r.rooms = { fixed: [], any: res.l, pref: [] };
    d.reqs.push(r); changed(); toast('Added ' + label);
  }
  async function copyAllocation(c) {
    const d = S.data; const others = d.classes.filter(x => x.id !== c.id && x.sem === c.sem && x.program === c.program);
    if (!others.length) { toast('No other division of this semester'); return; }
    const own = d.reqs.filter(r => r.classes.length === 1 && r.classes[0] === c.id);
    const res = await dialog('Copy allocation', `<p>Copy the ${own.length} requirement${own.length === 1 ? '' : 's'} that belong only to ${esc(c.name)} to another division. Staff are copied too; change them there afterwards. Shared electives are left as they are.</p><div class="form"><label class="full">To<select id="cpT">${others.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label class="full"><span>Existing requirements of that class</span><select id="cpM"><option value="keep">Keep them and add the copies</option><option value="replace">Replace them</option></select></label></div>`, [{ label: 'Cancel', value: null }, { label: 'Copy', pri: true, value: () => ({ to: $('cpT').value, mode: $('cpM').value }) }]);
    if (!res) return;
    commit();
    if (res.mode === 'replace') { const ids = new Set(d.reqs.filter(r => r.classes.length === 1 && r.classes[0] === res.to).map(r => r.id)); d.reqs = d.reqs.filter(r => !ids.has(r.id)); S.placements = S.placements.filter(pl => !ids.has(pl.req)); }
    own.forEach(r => { const n = T.clone(r); n.id = T.uid('A'); n.classes = [res.to]; n.cur = []; if (n.alloc) n.alloc = n.alloc.split('|')[0] + '|' + res.to; d.reqs.push(n); });
    changed(); toast('Copied to ' + (d.classes.find(x => x.id === res.to) || {}).name);
  }

  // ---------------- 7 rules ----------------
  function viewRules() {
    const d = S.data, s = d.settings;
    const sems = [...new Set(d.classes.filter(c => c.program === 'BTECH').map(c => String(c.sem)).concat(Object.keys(d.pools || {})))].sort((a, b) => a - b);
    if (!ui.mhrSem || !sems.includes(ui.mhrSem)) ui.mhrSem = sems[0];
    const labs = d.rooms.filter(r => r.type === 'lab');
    $('view').innerHTML = `<h2>Rules</h2><div class="form">
      <label>Default max hours a week for CSE staff<input id="rMax" type="number" min="1" max="40" value="${esc(s.defaultMaxLoad)}"></label>
      <label>Max hours a staff member teaches in one day<input id="rDay" type="number" min="1" max="10" value="${esc(s.maxStaffPerDay)}"></label>
      <label>Max hours in a row for a staff member<input id="rCon" type="number" min="1" max="10" value="${esc(s.maxStaffConsecutive)}"></label>
      <label>Theory hours of one subject in a day<input id="rTh" type="number" min="1" max="3" value="${esc(s.theoryPerDay)}"></label>
      <label>Lab sessions a class has in a day<input id="rLb" type="number" min="1" max="3" value="${esc(s.labPerDay)}"></label>
      <div class="full"><label>Labs the generator may pick when a subject asks for any lab</label><div class="chips" id="rPool">${labs.map(l => `<button type="button" class="chip" data-l="${esc(l.id)}" aria-pressed="${(s.labPool || []).includes(l.id)}">${esc(l.id)}</button>`).join('')}</div></div>
    </div><p class="muted">The per-day and in-a-row limits are aims: the generator tries hard to meet them and the clash check lists any it could not. The other rules are always kept.</p>
    <h3>M/H/R slots (minor, honours and remedial)</h3><p class="muted">Pick the semester, then tap its periods. These periods are kept free of other subjects; remedial hours, minors and honours go only here. KTU gives S3 to S5 four hours and S6 and S7 three.</p>
    <div class="chips" style="margin-bottom:8px">${sems.map(x => `<button type="button" class="chip" data-ms="${x}" aria-pressed="${x === ui.mhrSem}">S${x} <span class="muted">${((d.pools[x] || {}).MHR || []).length} slots</span></button>`).join('')}</div>
    ${ui.mhrSem ? slotGrid('rMhr', (d.pools[ui.mhrSem] || {}).MHR || [], 'M/H/R slots for S' + ui.mhrSem) : '<p class="muted">Add B.Tech classes first.</p>'}
    <div class="row" style="margin-top:12px"><button type="button" class="pri" id="rSave">Save rules</button></div>
    <h3>Minors and honours</h3><p class="muted">A minor or honours course has no class of its own: it takes the M/H/R slots of its semester. Add one here.</p><div class="row"><button type="button" id="rMin">Add a minor or honours course</button></div>
    <div class="scroll" style="margin-top:8px"><table class="dt stack"><thead><tr><th>Course</th><th>Semester</th><th>Staff</th><th class="num">Hours</th><th></th></tr></thead><tbody>${d.reqs.filter(r => !r.classes.length).map(r => `<tr><td>${esc(r.label)}</td><td>${esc((r.poolSems || []).map(x => 'S' + x).join(', '))}</td><td>${esc(r.staff.join(', '))}</td><td class="num">${r.hours}</td><td><button type="button" class="small" data-mr="${esc(r.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>`;
    $('rPool').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
    bindSlotGrids($('view'));
    $('view').querySelectorAll('[data-ms]').forEach(b => b.addEventListener('click', () => { saveRules(true); ui.mhrSem = b.dataset.ms; render(); }));
    $('rSave').addEventListener('click', () => saveRules(false));
    $('rMin').addEventListener('click', () => editReq(null, { pool: 'MHR', poolSems: ui.mhrSem ? [+ui.mhrSem] : [], kind: 'L', label: 'MINOR: ', classes: [] }));
    $('view').querySelectorAll('[data-mr]').forEach(b => b.addEventListener('click', () => editReq(b.dataset.mr)));
  }
  function saveRules(quiet) {
    const d = S.data, s = d.settings;
    const before = JSON.stringify([s, d.pools]);
    const next = T.clone(s);
    next.defaultMaxLoad = num($('rMax').value, 1, 40, s.defaultMaxLoad); next.maxStaffPerDay = num($('rDay').value, 1, 10, s.maxStaffPerDay); next.maxStaffConsecutive = num($('rCon').value, 1, 10, s.maxStaffConsecutive); next.theoryPerDay = num($('rTh').value, 1, 3, s.theoryPerDay); next.labPerDay = num($('rLb').value, 1, 3, s.labPerDay);
    next.labPool = [...$('rPool').querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.l);
    const pools = T.clone(d.pools); if (ui.mhrSem && $('rMhr')) { const sl = slotsOf('rMhr'); if (sl.length || pools[ui.mhrSem]) pools[ui.mhrSem] = Object.assign({}, pools[ui.mhrSem], { MHR: sl }); }
    if (JSON.stringify([next, pools]) === before) { if (!quiet) toast('Nothing changed'); return; }
    commit();
    const oldMax = s.defaultMaxLoad;
    Object.assign(s, next); d.pools = pools;
    if (next.defaultMaxLoad !== oldMax) d.staff.forEach(x => { if (!x.external && (!x.maxLoad || x.maxLoad === oldMax)) x.maxLoad = next.defaultMaxLoad; });
    changed(); if (!quiet) toast('Rules saved');
  }

  // ---------------- all requirements (advanced) ----------------
  function viewRequirements() {
    const q = ui.q.toLowerCase();
    const rows = S.data.reqs.filter(r => !q || (r.label + ' ' + r.course + ' ' + r.classes.join(' ') + ' ' + r.staff.join(' ')).toLowerCase().includes(q));
    $('view').innerHTML = `<h2>All teaching requirements</h2><p class="muted">Every block the generator places. Allocation writes these for you; edit here for special cases such as a tutorial that runs inside an elective period.</p><div class="row" style="margin-bottom:10px"><input id="q" type="search" placeholder="Search subject, class or staff code" value="${esc(ui.q)}" style="flex:1;min-width:220px" aria-label="Search requirements"><button type="button" id="addReq" class="pri">Add requirement</button></div>
    <div class="scroll"><table class="dt stack"><thead><tr><th>Subject label</th><th>Classes</th><th>Staff</th><th>Type</th><th class="num">Hours</th><th class="num">Block</th><th>Rooms</th><th>Slots</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.label)}<div class="muted">${esc(r.course)}</div></td><td>${esc(T.shortClassList(S.data, r.classes) || 'staff only')}</td><td>${esc(r.staff.join(', ')) || '<span class="warnTxt">nobody</span>'}</td><td>${esc(KN[r.kind] || r.kind)}</td><td class="num">${r.hours}</td><td class="num">${r.block}</td><td>${r.rooms ? esc([].concat(r.rooms.fixed, r.rooms.any ? [r.rooms.any + ' lab' + (r.rooms.any > 1 ? 's' : '') + (r.rooms.pref && r.rooms.pref.length ? ' (' + r.rooms.pref.join(', ') + ')' : '')] : []).join(' + ')) : 'Class room'}</td><td>${r.pool ? 'M/H/R' : r.fixed ? 'Fixed' : 'Any'}</td><td><button type="button" class="small" data-er="${esc(r.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div><p class="muted">${rows.length} of ${S.data.reqs.length} shown.</p>`;
    const qi = $('q'); qi.addEventListener('input', () => { ui.q = qi.value; const pos = qi.selectionStart; render(); const n = $('q'); n.focus(); n.setSelectionRange(pos, pos); });
    $('addReq').addEventListener('click', () => editReq(null));
    $('view').querySelectorAll('[data-er]').forEach(b => b.addEventListener('click', () => editReq(b.dataset.er)));
  }

  // ---------------- timetable grid ----------------
  function gridHtml(owner, kind) {
    const data = S.data, Sx = data.settings; const D = Sx.days.length, P = Sx.periods;
    let grid, prof, filler = '';
    if (kind === 'class') { grid = T.classGrid(data, S.placements, owner.id); prof = profOf(owner); filler = owner.filler || ''; }
    else if (kind === 'staff') { grid = T.staffGrid(data, S.placements, owner.code); prof = data.profiles.HIGHER || profOf(data.classes[0]); }
    else { grid = T.roomGrid(data, S.placements, owner.id); prof = data.profiles.HIGHER || profOf(data.classes[0]); }
    const clashIdx = new Set(); V.hard.forEach(h => { if (h.pls) h.pls.forEach(x => clashIdx.add(x)); });
    const target = (kind === 'class' && (ui.sel != null || ui.selUnit)) ? targets(owner) : null;
    const head = (times) => {
      let h = '<tr><th class="day">Day</th>';
      for (let p = 0; p < P; p++) {
        h += `<th>Period ${p + 1}<br><span class="muted">${esc(times[p] || '')}</span></th>`;
        if (p + 1 === Sx.breakAfter) h += '<th class="gap">Break</th>';
        if (p + 1 === Sx.lunchAfter) h += '<th class="gap">Lunch</th>';
      }
      return h + '</tr>';
    };
    const isFri = d => /^fri/i.test(Sx.days[d]) && prof.fri && prof.fri.length;
    const cellAt = (d, p, vertical) => {
        const items = grid[d][p];
        let span = 1;
        if (items && items.length === 1 && items[0].start && items[0].len > 1) {
          // span until break/lunch boundary
          const it = items[0]; span = 1;
          while (span < it.len && p + span !== Sx.breakAfter && p + span !== Sx.lunchAfter) span++;
        } else if (items && items.length === 1 && !items[0].start) {
          // continuation after a break boundary
          const it = items[0]; const startP = it.pl.p; const off = p - startP; span = 1;
          while (off + span < it.len && p + span !== Sx.breakAfter && p + span !== Sx.lunchAfter) span++;
        }
        let cls_ = 'cell', inner = '', title = '';
        const c0 = kind === 'class' ? owner : null;
        if (items) {
          const it = items[0];
          cls_ += ' k-' + it.r.kind;
          if (items.length > 1 || items.some(x => clashIdx.has(x.idx))) cls_ += ' clash';
          if (ui.sel != null && items.some(x => x.idx === ui.sel)) cls_ += ' sel';
          if (ui.flash && items.some(x => ui.flash.includes(x.idx))) cls_ += ' hit';
          inner = items.map(x => {
            const st = T.plStaff(x.r, x.pl).map(cellName).join(', ');
            const rooms = (x.pl.rooms || []).join(', ');
            const who = kind === 'class' ? st : (T.shortClassList(data, x.r.classes) || (x.r.pool ? 'M/H/R' : ''));
            return `<div class="blk" data-x="${x.idx}"><b>${esc(x.r.label)}</b><small>${esc(who)}</small>${rooms && x.r.rooms ? `<small>${esc(rooms)}</small>` : ''}</div>`;
          }).join('<hr style="margin:2px 0;border:0;border-top:1px solid var(--line)">');
          if (items.some(x => x.pl.locked)) inner += '<span class="lock">LOCK</span>';
          title = items.map(x => reqName(x.r) + ' (' + T.plStaff(x.r, x.pl).map(cellName).join(', ') + ')').join(' | ');
        } else {
          if (kind === 'class') { inner = filler ? esc(filler) : ''; if (filler) cls_ += ' filler'; }
        }
        if (c0 && isMHR(c0, d, p)) cls_ += ' mhr';
        if (target) { const t = target[d][p]; if (t) { cls_ += t.ok ? ' okT' : t.swap ? ' swapT' : ' badT'; title = (t.ok ? 'Free: move here' : t.swap ? 'Swap with this block: no clash' : 'Clash: ' + t.probs.join('; ')); } }
        const idx = items ? items[0].idx : '';
        return { span, html: `<td class="${cls_}" ${vertical ? 'rowspan' : 'colspan'}="${span}" data-n="${span}" data-d="${d}" data-p="${p}" data-i="${idx}" tabindex="0" title="${esc(title)}">${inner}</td>` };
    };
    if (small.matches && ui.layout === 'day') return layoutSwitch() + dayHtml(Sx, prof, cellAt, target, isFri) + legendHtml(kind);
    let html = (small.matches ? layoutSwitch() : '') + `<div class="scroll"><table class="tt" aria-label="Timetable"><thead>${head(prof.times)}</thead><tbody>`;
    for (let d = 0; d < D; d++) {
      if (isFri(d)) html += `<tr class="frihead">${head(prof.fri).replace('<tr>', '').replace('</tr>', '')}</tr>`;
      html += `<tr><th class="day" scope="row">${esc(Sx.days[d])}</th>`;
      let p = 0;
      while (p < P) {
        const cell = cellAt(d, p); const span = cell.span; html += cell.html;
        for (let q = p; q < p + span; q++) {
          if (q + 1 === Sx.breakAfter) html += '<td class="gap" aria-hidden="true"></td>';
          if (q + 1 === Sx.lunchAfter) html += '<td class="gap" aria-hidden="true"></td>';
        }
        p += span;
      }
      html += '</tr>';
    }
    html += '</tbody></table></div>';
    return html + legendHtml(kind);
  }
  function legendHtml(kind) {
    return `<div class="legend"><span style="--c:var(--bg)">Theory</span><span style="--c:var(--tut)">Tutorial</span><span style="--c:var(--lab)">Lab</span><span style="--c:var(--pj)">Project</span><span style="--c:var(--rem)">Remedial</span>${kind === 'class' ? '<span style="--c:repeating-linear-gradient(135deg,transparent 0 4px,#8884 4px 6px)">M/H/R slot</span>' : ''}<span style="--c:var(--badBg)">Clash</span></div>`;
  }
  function layoutSwitch() {
    return `<div class="seg" role="group" aria-label="Timetable layout">${[['day', 'Day'], ['week', 'Whole week']].map(([k, t]) => `<button type="button" data-layout="${k}" aria-pressed="${ui.layout === k}">${t}</button>`).join('')}</div>`;
  }
  // phone layout: one day at a time, periods from top to bottom
  function dayHtml(Sx, prof, cellAt, target, isFri) {
    const D = Sx.days.length, P = Sx.periods;
    if (ui.day == null || ui.day >= D) { const t = new Date().toLocaleDateString('en-GB', { weekday: 'long' }).toLowerCase(); ui.day = Math.max(0, Sx.days.findIndex(x => x.toLowerCase() === t)); }
    const me = ui.sel != null ? S.placements[ui.sel] : null;
    const d = ui.day, times = isFri(d) ? prof.fri : prof.times;
    let html = `<div class="days" role="group" aria-label="Day">${Sx.days.map((n, i) => { const free = target ? target[i].filter((t, p) => t && (t.ok || t.swap) && !(me && me.d === i && me.p === p)).length : 0; return `<button type="button" data-day="${i}" aria-pressed="${i === d}" aria-label="${esc(n)}${target ? ', ' + free + ' possible' : ''}">${esc(n.slice(0, 3))}${target ? `<small>${free || 'none'}</small>` : ''}</button>`; }).join('')}</div>`;
    html += `<table class="tt dayv" aria-label="${esc(Sx.days[d])}"><tbody>`;
    let until = 0;
    for (let p = 0; p < P; p++) {
      html += `<tr><th scope="row">P${p + 1}<br><span class="muted">${esc(String(times[p] || '').replace('-', ' - '))}</span></th>`;
      if (p === until) { const c = cellAt(d, p, true); html += c.html; until = p + c.span; }
      html += '</tr>';
      if (p + 1 === Sx.breakAfter) html += '<tr class="brk"><td colspan="2">Break</td></tr>';
      if (p + 1 === Sx.lunchAfter) html += '<tr class="brk"><td colspan="2">Lunch</td></tr>';
    }
    return html + '</tbody></table>';
  }
  function bindGrid() {
    $('view').querySelectorAll('[data-layout]').forEach(b => b.addEventListener('click', () => { ui.layout = b.dataset.layout; render(); }));
    $('view').querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { ui.day = +b.dataset.day; render(); }));
  }
  // staff and lab pages: open the class a block belongs to, with the block highlighted
  function openBlock(td) {
    if (td.dataset.i === '') return;
    const i = +td.dataset.i, r = C.reqById[S.placements[i].req];
    if (r.classes.length) { ui.cls = r.classes[0]; showBlocks([i]); go('class'); }
  }
  function bindOpen() {
    $('view').querySelectorAll('td.cell').forEach(td => { td.addEventListener('click', () => openBlock(td)); td.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBlock(td); } }); });
    bindGrid();
  }
  function showBlocks(idxs) { ui.flash = idxs; if (idxs.length && S.placements[idxs[0]]) ui.day = S.placements[idxs[0]].d; }

  // valid targets for selected placement or unit within a class grid
  function targets(owner) {
    const D = C.D, P = C.P; const out = [];
    for (let d = 0; d < D; d++) { out.push(new Array(P).fill(null)); }
    let pls = S.placements, idx = ui.sel;
    if (ui.selUnit) { pls = S.placements.concat([{ req: ui.selUnit.req, d: 0, p: 0, len: ui.selUnit.len }]); idx = pls.length - 1; }
    if (idx == null || !pls[idx]) return out;
    const r = C.reqById[pls[idx].req]; if (!r.classes.includes(owner.id) && r.classes.length) return out;
    const me = pls[idx];
    for (let d = 0; d < D; d++) for (let p = 0; p < P; p++) {
      if (p + me.len > P) continue;
      const res = T.checkMove(S.data, pls, idx, d, p);
      if (!res.ok && !ui.selUnit && !me.locked) {
        // can it swap with the block that starts here in this class?
        const oi = pls.findIndex((o, i) => i !== idx && o.d === d && o.p === p && o.len === me.len && !o.locked && C.reqById[o.req].classes.includes(owner.id));
        if (oi >= 0) {
          const trial = pls.map(x => Object.assign({}, x)); trial[idx] = Object.assign({}, me, { d, p }); trial[oi] = Object.assign({}, pls[oi], { d: me.d, p: me.p });
          const a = T.checkMove(S.data, trial, idx, d, p), b = T.checkMove(S.data, trial, oi, me.d, me.p);
          if (a.ok && b.ok) res.swap = true;
        }
      }
      out[d][p] = res;
    }
    return out;
  }

  // ---------------- class view ----------------
  function viewClass() {
    const data = S.data;
    if (!ui.cls || !C.classById[ui.cls]) ui.cls = data.classes[0] && data.classes[0].id;
    const c = C.classById[ui.cls];
    const clashByClass = {}; V.hard.forEach(h => { if (!h.pls) return; (h.ids || []).forEach(rid => { const r = C.reqById[rid]; if (r) r.classes.forEach(x => { clashByClass[x] = 1; }); }); });
    const units = T.unplacedUnits(data, S.placements).filter(u => { const r = C.reqById[u.req]; return r.classes.includes(ui.cls) || (!r.classes.length && r.pool && (r.poolSems || []).includes(c.sem) && c.program === 'BTECH'); });
    let html = '';
    if (S.source === 'current') html += `<div class="banner">You are looking at your current V2 timetable as uploaded. It has ${V.hard.length} problem${V.hard.length === 1 ? '' : 's'}; see Clash check. Generate timetable builds a new clash-free one, and Fix clashes keeps as much of this one as it can.</div>`;
    html += `<h2>${esc(c ? c.name : 'No classes')}${c && c.room ? ` <span class="muted" style="font-size:16px">Room ${esc(c.room)}</span>` : ''}</h2>`;
    html += `<div class="chips line" role="group" aria-label="Classes">${data.classes.map(x => `<button type="button" class="chip" data-cls="${esc(x.id)}" aria-pressed="${x.id === ui.cls}">${esc(x.name.replace(' CSE', ''))}${clashByClass[x.id] ? '<span class="dot" title="has clashes"></span>' : ''}</button>`).join('')}</div>`;
    if (!c) { $('view').innerHTML = html; return; }
    html += '<p class="muted" style="margin:10px 0">' + (small.matches ? 'Tap a block, then tap a green period to move it or a yellow block to swap. You can also press and hold a block to drag it.' : 'Drag a block to a green period to move it, or onto a yellow block to swap the two. Red would clash. You can also click a block, then click where it goes.') + '</p>';
    html += gridHtml(c, 'class');
    // selection panel
    if (ui.sel != null && S.placements[ui.sel]) {
      const pl = S.placements[ui.sel]; const r = C.reqById[pl.req];
      html += `<div class="panel selbar"><div class="row" style="justify-content:space-between"><div><b>${esc(reqName(r))}</b><div class="muted">${esc(slotTxt(pl.d, pl.p, pl.len))} &middot; ${esc(KN[r.kind] || r.kind)} &middot; ${esc(T.plStaff(r, pl).map(s => C.staffByCode[s] ? C.staffByCode[s].name : s).join(', '))}${pl.rooms && pl.rooms.length ? ' &middot; ' + esc(pl.rooms.join(', ')) : ''}</div></div>
      <div class="row"><button type="button" id="selLock">${pl.locked ? 'Unlock' : 'Lock here'}</button><button type="button" id="selDel">Remove</button><button type="button" id="selCancel" class="ghost">Cancel</button></div></div></div>`;
    } else if (ui.selUnit) {
      const r = C.reqById[ui.selUnit.req];
      html += `<div class="panel selbar"><b>Place ${esc(reqName(r))} (${ui.selUnit.len} h)</b><div class="muted">Tap a green period in the grid.</div><button type="button" id="selCancel" class="ghost">Cancel</button></div>`;
    }
    html += `<h3>Not yet placed (${units.reduce((t, u) => t + u.len, 0)} h)</h3>`;
    html += units.length ? `<div class="tray">${units.map((u, i) => { const r = C.reqById[u.req]; const on = ui.selUnit && ui.selUnit.req === u.req && ui.selUnit.len === u.len; return `<button type="button" class="unit" data-unit="${i}" data-req="${esc(u.req)}" data-len="${u.len}" aria-pressed="${!!on}">${esc(r.label)} <span class="muted">${u.len} h</span></button>`; }).join('')}</div>` : '<p class="muted">Every hour of this class is placed.</p>';
    // subjects
    const L = X.legendRows(data, c.id);
    html += `<h3>Subjects and staff</h3><div class="scroll"><table class="dt stack"><thead><tr><th>Subject</th><th>Code</th><th>Staff</th><th class="num">Hours</th></tr></thead><tbody>${L.map(x => `<tr><td>${esc(x.subject)}</td><td>${esc(x.code)}</td><td>${esc(x.names)}</td><td class="num">${esc(x.hours)}</td></tr>`).join('')}</tbody></table></div>`;
    html += `<div class="row noprint" style="margin-top:14px"><button type="button" id="xClsX">Excel for ${esc(c.name)}</button><button type="button" id="xClsP">PDF for ${esc(c.name)}</button></div>`;
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-cls]').forEach(b => b.addEventListener('click', () => { ui.cls = b.dataset.cls; ui.sel = null; ui.selUnit = null; render(); }));
    bindGrid();
    $('view').querySelectorAll('td.cell').forEach(td => {
      const act = e => { const b = ui.sel == null && e && e.target.closest('[data-x]'); onCell(c, +td.dataset.d, +td.dataset.p, b ? +b.dataset.x : td.dataset.i === '' ? null : +td.dataset.i); };
      td.addEventListener('click', act); td.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    });
    $('view').querySelectorAll('[data-unit]').forEach(b => b.addEventListener('click', () => { const u = units[+b.dataset.unit]; ui.sel = null; ui.selUnit = (ui.selUnit && ui.selUnit.req === u.req && ui.selUnit.len === u.len) ? null : u; render(); }));
    const on = (id, f) => { const el = $(id); if (el) el.addEventListener('click', f); };
    on('selCancel', () => { ui.sel = null; ui.selUnit = null; render(); });
    on('selLock', () => { commit(); const pl = S.placements[ui.sel]; if (pl.locked) delete pl.locked; else pl.locked = true; toast(pl.locked ? 'Locked. Generate and Fix clashes keep it in place.' : 'Unlocked'); changed(); });
    on('selDel', () => { commit(); S.placements.splice(ui.sel, 1); ui.sel = null; changed(); toast('Removed. It is now in the Not yet placed list.'); });
    on('xClsX', () => exportFile('class-xlsx', [c.id]));
    on('xClsP', () => exportFile('class-pdf', [c.id]));
  }

  async function onCell(c, d, p, idx, quick) {
    // placing an unplaced unit
    if (ui.selUnit) {
      const u = ui.selUnit; const r = C.reqById[u.req];
      const pls = S.placements.concat([{ req: u.req, d, p, len: u.len }]);
      const res = T.checkMove(S.data, pls, pls.length - 1, d, p);
      if (p + u.len > C.P) { toast('It does not fit in the day from here'); return; }
      if (!res.ok) { const go = await dialog('Place with a clash?', `<p>${esc(reqName(r))} at ${esc(slotTxt(d, p, u.len))}:</p><ul>${res.probs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`, [{ label: 'Cancel', value: false }, { label: 'Place anyway', value: true, pri: true }]); if (!go) return; }
      commit(); const o = { req: u.req, d, p, len: u.len }; if (res.rooms && res.rooms.length) o.rooms = res.rooms; S.placements.push(o); ui.selUnit = null; showBlocks([S.placements.length - 1]); changed(); toast('Placed at ' + slotTxt(d, p, u.len)); return;
    }
    if (ui.sel == null) { if (idx != null) { ui.sel = idx; render(); } return; }
    if (idx === ui.sel) { ui.sel = null; render(); return; }
    const pl = S.placements[ui.sel]; const r = C.reqById[pl.req];
    // swap with another block of the same length in the same class
    if (idx != null) {
      const o = S.placements[idx]; const r2 = C.reqById[o.req];
      if (o.len === pl.len && o.p === p && o.d === d) {
        if (pl.locked || o.locked) { toast((pl.locked ? 'This block' : r2.label) + ' is locked. Unlock it first.'); return; }
        const trial = S.placements.map(x => Object.assign({}, x));
        trial[ui.sel] = Object.assign({}, pl, { d: o.d, p: o.p }); trial[idx] = Object.assign({}, o, { d: pl.d, p: pl.p });
        [[ui.sel, r], [idx, r2]].forEach(([i, q]) => { const m = T.checkMove(S.data, trial, i, trial[i].d, trial[i].p); if (m.ok && m.rooms && m.rooms.length && q.rooms) trial[i].rooms = m.rooms; });
        const v0 = T.validate(S.data, S.placements).hard.length, v1 = T.validate(S.data, trial).hard.length;
        const go = (quick && v1 <= v0) || await dialog('Swap these two blocks?', `<p><b>${esc(reqName(r))}</b> moves to ${esc(slotTxt(o.d, o.p, o.len))} and <b>${esc(reqName(r2))}</b> moves to ${esc(slotTxt(pl.d, pl.p, pl.len))}.</p><p>${v1 > v0 ? `This adds ${v1 - v0} clash${v1 - v0 === 1 ? '' : 'es'}.` : v1 < v0 ? `This removes ${v0 - v1} clash${v0 - v1 === 1 ? '' : 'es'}.` : 'Clash count stays the same.'}</p>`, [{ label: 'Cancel', value: false }, { label: 'Swap', value: true, pri: true }]);
        if (!go) return;
        commit(); S.placements = trial; showBlocks([ui.sel, idx]); ui.sel = null; changed(); toast('Swapped ' + r.label + ' and ' + r2.label); return;
      }
    }
    const res = T.checkMove(S.data, S.placements, ui.sel, d, p);
    if (p + pl.len > C.P) { toast('It does not fit in the day from here'); return; }
    if (pl.locked) { toast('This block is locked. Unlock it first.'); return; }
    if (!res.ok) {
      const go = await dialog('Move with a clash?', `<p>${esc(reqName(r))} to ${esc(slotTxt(d, p, pl.len))}:</p><ul>${res.probs.map(x => `<li>${esc(x)}</li>`).join('')}</ul><p class="muted">You can move it anyway and fix the other block afterwards.</p>`, [{ label: 'Cancel', value: false }, { label: 'Move anyway', value: true, pri: true }]);
      if (!go) return;
    }
    commit(); const np = Object.assign({}, pl, { d, p }); if (res.rooms && res.rooms.length && r.rooms) np.rooms = res.rooms; S.placements[ui.sel] = np; showBlocks([ui.sel]); ui.sel = null; changed(); toast('Moved to ' + slotTxt(d, p, pl.len));
  }

  // ---------------- staff view ----------------
  function viewStaff() {
    const data = S.data; const wl = T.workload(data, S.placements); const wlBy = {}; wl.forEach(w => { wlBy[w.code] = w; });
    const list = data.staff.filter(s => !s.external);
    const ext = data.staff.filter(s => s.external);
    if (!ui.staff || !C.staffByCode[ui.staff]) ui.staff = list[0] && list[0].code;
    const s = C.staffByCode[ui.staff]; const w = wlBy[ui.staff];
    let html = `<h2>${esc(s ? s.name : 'No staff')}</h2><div class="row"><label for="stSel" style="display:flex;flex-direction:column;gap:4px">Staff member<select id="stSel">${list.map(x => `<option value="${esc(x.code)}"${x.code === ui.staff ? ' selected' : ''}>${esc(x.name)}${x.name === x.code ? '' : ` (${esc(x.code)})`} - ${wlBy[x.code] ? wlBy[x.code].scheduled : 0} h</option>`).join('')}<optgroup label="Other departments">${ext.map(x => `<option value="${esc(x.code)}"${x.code === ui.staff ? ' selected' : ''}>${esc(x.name)} (${esc(x.code)})</option>`).join('')}</optgroup></select></label>`;
    if (w) html += `<div class="cards" style="flex:1;min-width:280px">${[['Theory', w.plan.L], ['Tutorial', w.plan.T], ['Lab', w.plan.P], ['Project', w.plan.PJ], ['Remedial', w.plan.R], ['Others', w.plan.O], ['Total', w.plan.total]].map(([k, v]) => `<div class="stat${k === 'Total' && w.max && v > w.max ? ' bad' : ''}"><b>${v}</b>${k}</div>`).join('')}</div>`;
    html += '</div>';
    if (s) html += gridHtml(s, 'staff');
    if (w) html += `<h3>Duties</h3><div class="scroll"><table class="dt stack"><thead><tr><th>Subject</th><th>Class</th><th>Type</th><th class="num">Hours</th></tr></thead><tbody>${w.items.map(it => `<tr><td>${esc(it.label)}</td><td>${esc(it.classes)}</td><td>${esc(KN[it.kind] || it.kind)}</td><td class="num">${it.hours}</td></tr>`).join('')}</tbody></table></div>`;
    html += `<div class="row noprint" style="margin-top:14px"><button type="button" id="xStX">Excel for this staff member</button><button type="button" id="xStP">PDF for this staff member</button></div>`;
    $('view').innerHTML = html;
    $('stSel').addEventListener('change', e => { ui.staff = e.target.value; render(); });
    bindOpen();
    $('xStX').addEventListener('click', () => exportFile('staff-xlsx', [ui.staff]));
    $('xStP').addEventListener('click', () => exportFile('staff-pdf', [ui.staff]));
  }

  // ---------------- workload ----------------
  function viewWorkload() {
    const data = S.data; const wl = T.workload(data, S.placements).filter(w => !w.external);
    const over = wl.filter(w => w.max && w.plan.total > w.max).length;
    const tot = wl.reduce((t, w) => t + w.plan.total, 0);
    const hasAlloc = wl.some(w => w.alloc != null);
    let html = `<h2>Staff workload</h2><div class="cards"><div class="stat"><b>${wl.length}</b>Staff</div><div class="stat"><b>${tot}</b>Hours a week in all</div><div class="stat"><b>${wl.length ? (tot / wl.length).toFixed(1) : 0}</b>Average per staff</div><div class="stat ${over ? 'bad' : 'ok'}"><b>${over}</b>Above max load</div></div>`;
    html += `<div class="row" style="margin:14px 0"><label style="display:flex;flex-direction:column;gap:4px">Default max hours a week<input id="defMax" type="number" min="1" max="40" value="${esc(data.settings.defaultMaxLoad)}" style="width:120px"></label><button type="button" id="applyMax">Use for everyone</button><span class="muted">Hours count once for a combined class. Labs count full hours for every staff member in the lab.</span></div>`;
    html += `<div class="scroll"><table class="dt"><thead><tr><th class="name">Staff</th><th class="num">Theory</th><th class="num">Tutorial</th><th class="num">Lab</th><th class="num">Project</th><th class="num">Remedial</th><th class="num">Others</th><th class="num">Total</th><th class="num">In timetable</th>${hasAlloc ? '<th class="num">Allocation sheet</th>' : ''}<th class="num">Max</th><th>Status</th></tr></thead><tbody>`;
    wl.forEach(w => {
      const bad = w.max && w.plan.total > w.max;
      html += `<tr class="${bad ? 'over' : ''}"><td class="name"><a href="#staff" data-st="${esc(w.code)}">${esc(w.name)}</a> <span class="muted">${esc(w.code)}</span></td><td class="num">${w.plan.L}</td><td class="num">${w.plan.T}</td><td class="num">${w.plan.P}</td><td class="num">${w.plan.PJ}</td><td class="num">${w.plan.R}</td><td class="num">${w.plan.O}</td><td class="num"><b>${w.plan.total}</b></td><td class="num">${w.scheduled}</td>${hasAlloc ? `<td class="num">${w.alloc == null ? '' : w.alloc}${w.alloc != null && w.alloc !== w.plan.total ? ` <span class="muted">(${w.plan.total - w.alloc > 0 ? '+' : ''}${w.plan.total - w.alloc})</span>` : ''}</td>` : ''}<td class="num"><input class="mx" type="number" min="0" max="40" data-max="${esc(w.code)}" value="${w.max}" aria-label="Max hours for ${esc(w.name)}"></td><td>${bad ? 'Above max' : w.status === 'Unscheduled' ? 'Not all hours placed' : 'OK'}</td></tr>`;
    });
    html += '</tbody></table></div>';
    html += `<div class="row noprint" style="margin-top:14px"><button type="button" id="xWlX">Workload Excel</button><button type="button" id="xWlP">Workload PDF</button></div>`;
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-st]').forEach(a => a.addEventListener('click', () => { ui.staff = a.dataset.st; }));
    $('view').querySelectorAll('[data-max]').forEach(inp => inp.addEventListener('change', () => { const s = C.staffByCode[inp.dataset.max]; const v = Math.max(0, Math.min(40, +inp.value || 0)); commit(); s.maxLoad = v; changed(); }));
    $('applyMax').addEventListener('click', () => { const v = Math.max(1, Math.min(40, +$('defMax').value || 24)); commit(); S.data.settings.defaultMaxLoad = v; S.data.staff.forEach(s => { if (!s.external) s.maxLoad = v; }); changed(); toast('Max load set to ' + v + ' for every CSE staff member'); });
    $('xWlX').addEventListener('click', () => exportFile('workload-xlsx'));
    $('xWlP').addEventListener('click', () => exportFile('workload-pdf'));
  }

  // ---------------- labs ----------------
  function viewLabs() {
    const labs = S.data.rooms.filter(r => r.type === 'lab');
    if (!ui.lab || !labs.some(l => l.id === ui.lab)) ui.lab = labs[0] && labs[0].id;
    let html = `<h2>Lab use</h2><div class="chips line">${labs.map(l => { const n = S.placements.filter(p => (p.rooms || []).includes(l.id)).reduce((t, p) => t + p.len, 0); return `<button type="button" class="chip" data-lab="${esc(l.id)}" aria-pressed="${l.id === ui.lab}">${esc(l.id)} <span class="muted">${n} h</span></button>`; }).join('')}</div><p class="muted">Times follow the higher-semester bell. First-year lab sessions are checked against their own bell times.</p>`;
    const lab = labs.find(l => l.id === ui.lab);
    if (lab) html += gridHtml(lab, 'room');
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-lab]').forEach(b => b.addEventListener('click', () => { ui.lab = b.dataset.lab; render(); }));
    bindOpen();
  }

  // ---------------- check ----------------
  function viewCheck() {
    const c = V.counts;
    const errs = T.checkData(S.data);
    let html = `<h2>Clash check</h2><div class="cards">${[['Class clashes', c.CLASS], ['Staff clashes', c.STAFF], ['Room and lab clashes', c.ROOM], ['Hours not matching', c.HOURS], ['Rule breaks', c.RULE]].map(([k, v]) => `<div class="stat ${v ? 'bad' : 'ok'}"><b>${v}</b>${k}</div>`).join('')}<div class="stat"><b>${V.soft.length}</b>Warnings</div></div>`;
    if (errs.length) html += `<h3>Data problems</h3><ul class="list">${errs.map(e => `<li class="err">${esc(e)}</li>`).join('')}</ul>`;
    html += '<p class="muted">The check covers every class, staff member and lab, including clock-time overlaps between the first-year bell and the higher-semester bell, M/H/R slots and lunch.</p>';
    if (!V.hard.length && !V.soft.length) html += '<div class="banner">No clashes and no warnings.</div>';
    html += `<ul class="list">${V.hard.map((h, i) => `<li class="err"><a href="#class" data-h="${i}">${esc(h.msg)}</a></li>`).join('')}${V.soft.map(h => `<li class="warn">${esc(h.msg)}</li>`).join('')}</ul>`;
    html += `<div class="row noprint" style="margin-top:14px"><button type="button" id="xCkX">Clash report Excel</button><button type="button" id="xCkP">Clash report PDF</button></div>`;
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-h]').forEach(a => a.addEventListener('click', () => { const h = V.hard[+a.dataset.h]; const r = h.ids && C.reqById[h.ids[0]]; if (r && r.classes.length) ui.cls = r.classes[0]; showBlocks([...(h.pls || [])]); }));
    $('xCkX').addEventListener('click', () => exportFile('check-xlsx'));
    $('xCkP').addEventListener('click', () => exportFile('check-pdf'));
  }

  // ---------------- data editing ----------------
  async function loadV2() {
    const go = await dialog('Load your current V2 timetable?', '<p>This shows the timetable from your uploaded sheets, with its clashes, so you can compare or fix it. Undo brings back what you have now.</p>', [{ label: 'Cancel', value: false }, { label: 'Load V2', value: true, pri: true }]);
    if (!go) return; commit(); S.placements = T.currentPlacements(S.data); S.source = 'current'; ui.sel = null; changed(); location.hash = '#class';
  }
  async function editReq(id, preset) {
    const d = S.data; const r = id ? d.reqs.find(x => x.id === id) : Object.assign({ id: null, classes: [], label: '', course: '', kind: 'L', staff: [], hours: 3, block: 1, cur: [] }, preset || {});
    const roomOpts = d.rooms.filter(x => x.type === 'lab');
    const body = `<div class="form">
      <label class="full">Label shown in the timetable<input id="fLabel" value="${esc(r.label)}" required></label>
      <label>Course code<input id="fCourse" list="courseList" value="${esc(r.course)}"><datalist id="courseList">${(d.courses || []).map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}</datalist></label>
      <label>Type<select id="fKind">${Object.keys(KN).map(k => `<option value="${k}"${r.kind === k ? ' selected' : ''}>${KN[k]}</option>`).join('')}</select></label>
      <label class="full">Classes (tick more than one for a combined class or common elective)<div class="chips" id="fClasses">${d.classes.map(c => `<button type="button" class="chip" data-c="${esc(c.id)}" aria-pressed="${r.classes.includes(c.id)}">${esc(c.name.replace(' CSE', ''))}</button>`).join('')}</div></label>
      <label class="full">Staff codes, space separated (first one leads)<input id="fStaff" value="${esc(r.staff.join(' '))}" list="staffList"><datalist id="staffList">${d.staff.map(s => `<option value="${esc(s.code)}">${esc(s.name)}</option>`).join('')}</datalist></label>
      <label>Hours per week<input id="fHours" type="number" min="1" max="35" value="${r.hours}"></label>
      <label>Continuous block length (1 theory, 2 or 3 labs)<input id="fBlock" type="number" min="1" max="4" value="${r.block}"></label>
      <label>Labs needed at the same time<input id="fAny" type="number" min="0" max="4" value="${r.rooms ? r.rooms.any : 0}"></label>
      <label>Fixed rooms (comma separated)<input id="fFixed" value="${esc(r.rooms ? r.rooms.fixed.join(', ') : '')}" placeholder="PHYSICS LAB"></label>
      <label class="full">Preferred labs (comma separated)<input id="fPref" value="${esc(r.rooms ? (r.rooms.pref || []).join(', ') : '')}" placeholder="${esc(roomOpts.slice(0, 2).map(x => x.id).join(', '))}"></label>
      <label>Slots<select id="fPool"><option value="">Any period</option><option value="MHR"${r.pool === 'MHR' ? ' selected' : ''}>M/H/R slots only</option></select></label>
      <label>Semester for M/H/R (for staff-only minors)<input id="fPoolSem" value="${esc((r.poolSems || []).join(' '))}" placeholder="4"></label>
    </div><p class="muted">Staff-only minors and honours have no class; give them M/H/R slots and the semester.</p>`;
    const btns = [{ label: 'Cancel', value: null }];
    if (id) btns.push({ label: 'Delete', value: 'del' }, { label: 'Duplicate', value: 'dup' });
    btns.push({ label: 'Save', value: () => readReq(), pri: true });
    const pr = dialog(id ? 'Edit requirement' : 'Add requirement', body, btns);
    $('fClasses').querySelectorAll('[data-c]').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true')));
    function readReq() {
      const label = $('fLabel').value.trim(); if (!label) { toast('Give it a label'); return false; }
      const staff = $('fStaff').value.split(/[\s,]+/).filter(Boolean);
      const unknown = staff.filter(s => !C.staffByCode[s]); if (unknown.length) { toast('Unknown staff code: ' + unknown.join(', '), 4000); return false; }
      const classes = [...$('fClasses').querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.c);
      const hours = Math.max(1, Math.min(35, +$('fHours').value || 1)), block = Math.max(1, Math.min(4, +$('fBlock').value || 1));
      const any = Math.max(0, Math.min(4, +$('fAny').value || 0));
      const fixed = $('fFixed').value.split(',').map(x => x.trim()).filter(Boolean), pref = $('fPref').value.split(',').map(x => x.trim()).filter(Boolean);
      const badRoom = fixed.concat(pref).filter(x => !d.rooms.some(rm => rm.id === x)); if (badRoom.length) { toast('Unknown room: ' + badRoom.join(', '), 4000); return false; }
      const pool = $('fPool').value; const poolSems = $('fPoolSem').value.split(/[\s,]+/).filter(Boolean).map(Number).filter(Boolean);
      if (!classes.length && !pool) { toast('Pick at least one class, or use M/H/R slots for a staff-only minor'); return false; }
      return { label, course: $('fCourse').value.trim(), kind: $('fKind').value, staff, classes, hours, block, rooms: (any || fixed.length) ? { fixed, any, pref } : null, pool, poolSems };
    }
    const res = await pr; if (!res) return;
    commit();
    if (res === 'del') { d.reqs = d.reqs.filter(x => x.id !== id); S.placements = S.placements.filter(p => p.req !== id); changed(); toast('Requirement deleted'); return; }
    if (res === 'dup') { const n = T.clone(r); n.id = newId(); n.cur = []; d.reqs.push(n); changed(); toast('Duplicated. Edit the copy to change it.'); return; }
    const tgt = id ? r : { id: newId(), cur: [] };
    Object.assign(tgt, { label: res.label, course: res.course || res.label, kind: res.kind, staff: res.staff, classes: res.classes, hours: res.hours, block: res.block });
    if (res.rooms) tgt.rooms = res.rooms; else delete tgt.rooms;
    if (res.pool) tgt.pool = res.pool; else delete tgt.pool;
    if (res.poolSems.length) tgt.poolSems = res.poolSems; else delete tgt.poolSems;
    if (!id) d.reqs.push(tgt);
    if (tgt.course && !(d.courses || []).some(c => c.code === tgt.course)) (d.courses = d.courses || []).push({ code: tgt.course, short: tgt.label, name: tgt.label, sem: 0, L: 0, T: 0, P: 0 });
    // drop placements that no longer fit the new hours
    let have = 0; S.placements = S.placements.filter(p => { if (p.req !== tgt.id) return true; if (have + p.len > tgt.hours) return false; have += p.len; return true; });
    changed(); toast(id ? 'Saved' : 'Added. It shows in Not yet placed until you place or generate it.');
  }
  function newId() { let n = S.data.reqs.length + 1; while (S.data.reqs.some(r => r.id === 'R' + String(n).padStart(3, '0'))) n++; return 'R' + String(n).padStart(3, '0'); }
  function renameKey(kind, a, b) {
    const d = S.data;
    if (kind === 'staff') { d.reqs.forEach(r => { r.staff = r.staff.map(x => x === a ? b : x); }); S.placements.forEach(p => { if (p.staff) p.staff = p.staff.map(x => x === a ? b : x); }); }
    if (kind === 'classes') d.reqs.forEach(r => { r.classes = r.classes.map(x => x === a ? b : x); });
    if (kind === 'rooms') { d.classes.forEach(c => { if (c.room === a) c.room = b; }); d.reqs.forEach(r => { if (r.rooms) { r.rooms.fixed = r.rooms.fixed.map(x => x === a ? b : x); r.rooms.pref = (r.rooms.pref || []).map(x => x === a ? b : x); } }); S.placements.forEach(p => { if (p.rooms) p.rooms = p.rooms.map(x => x === a ? b : x); }); d.settings.labPool = (d.settings.labPool || []).map(x => x === a ? b : x); }
    if (kind === 'courses') d.reqs.forEach(r => { if (r.course === a) r.course = b; });
  }


  // ---------------- files ----------------
  function viewFiles() {
    const E = [
      ['all-xlsx', 'Everything (Excel)', 'Every class sheet, STAFFWISE, workload, lab use and the clash check in one workbook'],
      ['class-xlsx', 'Class timetables (Excel)', 'One sheet per class in the department layout'],
      ['staff-xlsx', 'Staff timetables (Excel)', 'STAFFWISE sheet with every CSE staff member'],
      ['workload-xlsx', 'Workload (Excel)', 'Subject allocation and workload, with a summary sheet'],
      ['check-xlsx', 'Clash check and lab use (Excel)', 'Counts, every clash or warning, and the lab timetable'],
      ['all-pdf', 'Everything (PDF)', 'Class timetables then staff timetables, ready to print'],
      ['class-pdf', 'Class timetables (PDF)', 'One landscape page per class'],
      ['staff-pdf', 'Staff timetables (PDF)', 'Two staff members per page'],
      ['workload-pdf', 'Workload (PDF)', 'Summary table and the subject allocation list'],
      ['check-pdf', 'Clash check (PDF)', 'The clash report as a printable page']
    ];
    let html = `<h2>Export and import</h2><div class="banner" id="dlNote">Files download to your device. If a confirmation appears, accept it to save the file.</div><h3>Export</h3><div class="exp">${E.map(([k, t, d]) => `<button type="button" data-x="${k}"><span>${t}</span><small>${d}</small></button>`).join('')}</div>
    <h3>Your data</h3><div class="exp"><button type="button" data-x="data-xlsx"><span>Data workbook (Excel)</span><small>Staff, classes, rooms, requirements, M/H/R slots, bell times and the current timetable. Edit it in Excel and import it back.</small></button><button type="button" data-x="project-json"><span>Project file (JSON)</span><small>A full backup of everything in the app</small></button></div>
    <h3>Import</h3><div class="exp"><button type="button" data-i="data"><span>Import data workbook</span><small>An .xlsx made with Data workbook, edited or not</small></button><button type="button" data-i="json"><span>Import project file</span><small>A .json backup from this app</small></button><button type="button" data-i="alloc"><span>Import subject allocation sheet</span><small>Your department's allocation .xlsx; the workload page then compares hours with it</small></button></div>
    <h3>Start again</h3><div class="row"><button type="button" id="resetAll">Add your Even 2026-27 sheets again as a new semester</button>${S.data.reqs.some(r => r.cur && r.cur.length) ? '<button type="button" id="loadV2">Show the timetable from your uploaded V2 sheets</button>' : ''}</div>`;
    $('view').innerHTML = html;
    $('view').querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => exportFile(b.dataset.x)));
    $('view').querySelectorAll('[data-i]').forEach(b => b.addEventListener('click', () => pickFile(b.dataset.i)));
    $('resetAll').addEventListener('click', () => { const t = seedTerm(); t.id = 't-' + T.uid('').toLowerCase(); t.name = 'Even semester 2026-27 (from your sheets)'; t.updatedAt = Date.now(); t.edited = true; ST.terms[t.id] = t; openTerm(t.id); touch(); render(); toast('Added and opened ' + t.name); });
    const v2 = $('loadV2'); if (v2) v2.addEventListener('click', loadV2);
  }
  function pickFile(kind) {
    const inp = $('fileIn'); inp.value = ''; inp.accept = kind === 'json' ? '.json,application/json' : '.xlsx';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        busy(true, 'Reading ' + f.name);
        if (kind === 'json') {
          const o = JSON.parse(await f.text());
          if (!o || !o.data || !Array.isArray(o.placements)) throw new Error('This is not a project file from this app.');
          const errs = T.checkData(o.data); if (errs.length > 20) throw new Error('The project file has too many data problems: ' + errs.slice(0, 3).join('; '));
          commit(); Object.assign(S, { data: enrich(o.data), placements: o.placements, source: o.source || 'imported' });
        } else if (kind === 'data') {
          const res = await X.importDataWorkbook(window.ExcelJS, await f.arrayBuffer(), S.data);
          commit(); S.data = enrich(res.data); if (res.placements) S.placements = res.placements; else S.placements = S.placements.filter(p => res.data.reqs.some(r => r.id === p.req)); S.source = 'imported';
          if (res.errors.length) { busy(false); recompute(); touch(); render(); await dialog('Imported with data problems', `<ul>${res.errors.slice(0, 30).map(e => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
        } else {
          const res = await X.importAllocation(window.ExcelJS, await f.arrayBuffer(), S.data);
          commit(); S.data.allocTotals = res.totals;
          busy(false); changed();
          await dialog('Allocation sheet read', `<p>Allotted hours were read for ${Object.keys(res.totals).length} staff members. The workload page now shows them beside the timetable hours.</p>${res.unmatched.length ? `<p>These names did not match a staff member: ${esc(res.unmatched.join(', '))}. Add them under Set up, Staff, using the same name.</p>` : ''}`);
          location.hash = '#workload'; return;
        }
        busy(false); changed(); toast('Imported ' + f.name);
      } catch (e) { busy(false); dialog('Could not import', `<p>${esc(e.message || e)}</p>`); }
    };
    inp.click();
  }

  let dl = null; let dlTried = false;
  async function saveBlob(name, data) {
    if (!dlTried) { dlTried = true; try { if (window.claude && typeof window.claude.use === 'function') dl = await Promise.race([window.claude.use('downloads'), new Promise(r => setTimeout(() => r(null), 8000))]); } catch (e) { dl = null; } }
    const blob = data instanceof Blob ? data : new Blob([data]);
    if (dl) {
      try { await dl.save({ filename: name, data: blob }); toast('Saved ' + name); return; }
      catch (e) {
        if (e && e.code === 'declined') { toast('Download cancelled'); return; }
        if (e && e.code === 'rate_limited') { toast('Another download is waiting for your answer. Try again in a moment.'); return; }
        if (e && e.code === 'host_unavailable') { dialog('Downloads are not available here', '<p>This app cannot save files in this view. Open it in a web browser or on a computer to download.</p>'); return; }
        if (!(e && /unavailable|not_granted|capability/.test(e.code || ''))) { dialog('Download failed', `<p>${esc(e.message || e.code || e)}</p>`); return; }
      }
    }
    try {
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000); toast('Downloading ' + name);
    } catch (e) { dialog('Download failed', `<p>${esc(e.message || e)}</p>`); }
  }
  function fname(base, ext) { const M = S.data.meta; return `${base} ${M.term} ${M.ay}.${ext}`.replace(/[\\/:*?"<>|]/g, '-'); }
  async function exportFile(kind, ids) {
    const data = S.data, pl = S.placements;
    const EX = window.ExcelJS; const J = window.jspdf && window.jspdf.jsPDF;
    const at = (doc, o) => doc.autoTable(o);
    try {
      if (/xlsx$/.test(kind) && !EX) throw new Error('The Excel library did not load. Reload the page and try again.');
      if (/pdf$/.test(kind) && !(J && J.API && J.API.autoTable)) throw new Error('The PDF library did not load. Reload the page and try again.');
      busy(true, 'Preparing the file', .3);
      await new Promise(r => setTimeout(r, 30));
      const v = T.validate(data, pl);
      const tag = v.hard.length ? ' (with clashes)' : '';
      let out, name;
      const one = ids && ids.length === 1 ? (kind.startsWith('class') ? C.classById[ids[0]].name : C.staffByCode[ids[0]].name) : null;
      switch (kind) {
        case 'all-xlsx': out = await X.fullWorkbook(EX, data, pl); name = fname('CSE Time Table' + tag, 'xlsx'); break;
        case 'class-xlsx': out = await X.classWorkbook(EX, data, pl, ids); name = fname((one ? one : 'Class Time Tables') + tag, 'xlsx'); break;
        case 'staff-xlsx': out = await X.staffWorkbook(EX, data, pl, ids); name = fname((one ? 'Staff TT ' + one : 'Staff Time Table') + tag, 'xlsx'); break;
        case 'workload-xlsx': out = await X.workloadWorkbook(EX, data, pl); name = fname('Staff Workload', 'xlsx'); break;
        case 'check-xlsx': out = await X.checkWorkbook(EX, data, pl); name = fname('Clash Check', 'xlsx'); break;
        case 'data-xlsx': out = await X.dataWorkbook(EX, data, pl); name = fname('Timetable Data', 'xlsx'); break;
        case 'all-pdf': out = X.fullPdf(J, at, data, pl); name = fname('CSE Time Table' + tag, 'pdf'); break;
        case 'class-pdf': out = X.classPdf(J, at, data, pl, ids); name = fname((one ? one : 'Class Time Tables') + tag, 'pdf'); break;
        case 'staff-pdf': out = X.staffPdf(J, at, data, pl, ids); name = fname((one ? 'Staff TT ' + one : 'Staff Time Table') + tag, 'pdf'); break;
        case 'workload-pdf': out = X.workloadPdf(J, at, data, pl); name = fname('Staff Workload', 'pdf'); break;
        case 'check-pdf': out = X.checkPdf(J, at, data, pl); name = fname('Clash Check', 'pdf'); break;
        case 'project-json': out = JSON.stringify({ app: 'asiet-cse-tt', saved: new Date().toISOString(), data, placements: pl, source: S.source }, null, 1); name = fname('Timetable Project', 'json'); break;
        default: throw new Error('Unknown export ' + kind);
      }
      busy(false);
      await saveBlob(name, out instanceof ArrayBuffer || ArrayBuffer.isView(out) ? new Blob([out]) : new Blob([out]));
    } catch (e) { busy(false); console.error(e); dialog('Export failed', `<p>${esc(e.message || e)}</p>`); }
  }

  // ---------------- generate / repair ----------------
  let worker = null;
  function runEngine(opts) {
    return new Promise((resolve, reject) => {
      const payload = { data: S.data, opts };
      const fallback = () => {
        // main-thread, one try at a time so the page can update
        let best = null, i = 0; const tries = opts.tries || 12; const base = opts.seed;
        const step = () => {
          try {
            const res = T.generate(S.data, Object.assign({}, opts, { seed: base + i * 7919 }));
            res.report = T.validate(S.data, res.placements); res.badness = res.report.hard.length + res.unplaced.length * 3 + res.report.soft.length * 0.01;
            if (!best || res.badness < best.badness) best = res;
            i++; busy(true, `${opts.repair ? 'Fixing clashes' : 'Generating'}: try ${i} of ${tries}`, i / tries);
            if ((best.report.hard.length === 0 && best.report.soft.length === 0) || i >= tries || (best.report.hard.length === 0 && i >= (opts.minTries || 3))) resolve(best); else setTimeout(step, 10);
          } catch (e) { reject(e); }
        };
        setTimeout(step, 30);
      };
      try {
        if (!worker) {
          const src = `importScripts(${JSON.stringify(new URL('core.js', location.href).href)});
          onmessage = e => { const { data, opts } = e.data; let best = null; const tries = opts.tries || 12;
            for (let i = 0; i < tries; i++) { const res = TTCore.generate(data, Object.assign({}, opts, { seed: opts.seed + i * 7919 }));
              res.report = TTCore.validate(data, res.placements); res.badness = res.report.hard.length + res.unplaced.length * 3 + res.report.soft.length * 0.01;
              if (!best || res.badness < best.badness) best = res; postMessage({ progress: (i + 1) / tries, i: i + 1, tries });
              if ((best.report.hard.length === 0 && best.report.soft.length === 0) || (best.report.hard.length === 0 && i + 1 >= (opts.minTries || 3))) break; }
            postMessage({ done: best }); };`;
          worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
        }
        let gotMsg = false;
        const timer = setTimeout(() => { if (!gotMsg) { try { worker.terminate(); } catch (e) { } worker = null; fallback(); } }, 15000);
        worker.onmessage = e => { gotMsg = true; clearTimeout(timer); if (e.data.progress) busy(true, `${opts.repair ? 'Fixing clashes' : 'Generating'}: try ${e.data.i} of ${e.data.tries}`, e.data.progress); if (e.data.done) resolve(e.data.done); };
        worker.onerror = ev => { ev.preventDefault && ev.preventDefault(); clearTimeout(timer); try { worker.terminate(); } catch (e) { } worker = null; fallback(); };
        worker.postMessage(payload);
      } catch (e) { worker = null; fallback(); }
    });
  }
  async function generate(repair) {
    const errs = T.checkData(S.data);
    if (errs.length) { await dialog('Fix the data first', `<p>The generator found problems in the data:</p><ul>${errs.slice(0, 20).map(e => `<li>${esc(e)}</li>`).join('')}</ul>`); return; }
    const locked = S.placements.filter(p => p.locked).length;
    if (!repair) {
      const go = await dialog('Generate a new timetable?', `<p>This builds every class timetable again from the requirements.${locked ? ` Your ${locked} locked block${locked === 1 ? '' : 's'} stay where they are.` : ''} Undo brings back the current one.</p>`, [{ label: 'Cancel', value: false }, { label: 'Generate', value: true, pri: true }]);
      if (!go) return;
    }
    busy(true, repair ? 'Fixing clashes' : 'Generating', 0.02);
    const before = S.placements;
    try {
      const res = await runEngine({ seed: (Date.now() & 0xfffff) + 1, tries: 12, minTries: repair ? 1 : 3, repair: !!repair, start: before });
      busy(false);
      commit(repair ? 'repair' : 'generate');
      // keep locks from before
      const lockedSig = new Set(before.filter(p => p.locked).map(p => p.req + '@' + p.d + ',' + p.p));
      res.placements.forEach(p => { if (lockedSig.has(p.req + '@' + p.d + ',' + p.p)) p.locked = true; });
      S.placements = res.placements; S.source = 'generated'; ui.sel = null; ui.selUnit = null;
      changed();
      const moved = repair ? res.placements.filter(p => !before.some(b => b.req === p.req && b.d === p.d && b.p === p.p && b.len === p.len)).length : null;
      const h = V.hard.length;
      if (h === 0) toast(repair ? `Clashes fixed. ${moved} block${moved === 1 ? '' : 's'} moved.` : 'Done: no clashes.' + (V.soft.length ? ` ${V.soft.length} warning${V.soft.length === 1 ? '' : 's'}.` : ''), 4500);
      else { const why = diagnose(); dialog('Not every hour could be placed', `<p>${h} problem${h === 1 ? '' : 's'} remain; the Clash check page lists them.</p>${why.length ? `<p>Likely reasons:</p><ul>${why.slice(0, 8).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p>Try Generate again, unlock some blocks, or loosen a rule under Set up, Rules.</p>'}`); }
    } catch (e) { busy(false); console.error(e); dialog('Generation failed', `<p>${esc(e.message || e)}</p>`); }
  }

  function diagnose() {
    const d = S.data, out = [];
    d.classes.forEach(c => {
      const cap = C.D * C.P - (C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0);
      const h = d.reqs.filter(r => r.classes.includes(c.id) && !r.pool).reduce((t, r) => t + r.hours, 0);
      if (h > cap) out.push(`${c.name} has ${h} hours but only ${cap} free periods.`);
      const mh = C.reservedByClass[c.id] ? C.reservedByClass[c.id].size : 0; const ph = d.reqs.filter(r => r.classes.includes(c.id) && r.pool).reduce((t, r) => t + r.hours, 0);
      if (ph > mh) out.push(`${c.name} has ${ph} remedial or minor hours but ${mh} M/H/R slots.`);
    });
    const wk = {}; d.reqs.forEach(r => r.staff.forEach(sc => { wk[sc] = (wk[sc] || 0) + r.hours; }));
    Object.keys(wk).forEach(sc => { const st = C.staffByCode[sc]; const free = C.D * C.P - ((st && st.unavail) || []).length; if (wk[sc] > free) out.push(`${(st && st.name) || sc} has ${wk[sc]} hours but only ${free} periods in the week.`); else if (wk[sc] > d.settings.maxStaffPerDay * C.D) out.push(`${(st && st.name) || sc} has ${wk[sc]} hours, more than ${d.settings.maxStaffPerDay} a day allows.`); });
    const labs = d.rooms.filter(r => r.type === 'lab').length; const labH = d.reqs.filter(r => r.rooms && r.rooms.any).reduce((t, r) => t + r.hours * r.rooms.any, 0);
    if (labH > labs * C.D * C.P * 0.85) out.push(`Lab subjects need ${labH} lab periods a week but ${labs} labs give ${labs * C.D * C.P}. Add labs under Rooms or share them.`);
    return out;
  }

  // ---------------- drag and drop (mouse, pen and touch) ----------------
  let drag = null, noClickUntil = 0;
  function dragDown(e) {
    if (drag || e.button || !e.isPrimary || route() !== 'class' || !e.target.closest) return;
    const un = e.target.closest('#view [data-unit]'), td = e.target.closest('#view td.cell');
    if (!un && (!td || td.dataset.i === '')) return;
    const b = e.target.closest('[data-x]');
    drag = { id: e.pointerId, touch: e.pointerType === 'touch', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, moved: false, sel: un ? null : +(b ? b.dataset.x : td.dataset.i), unit: un ? { req: un.dataset.req, len: +un.dataset.len } : null };
    if (drag.touch) drag.hold = setTimeout(dragStart, 320);
  }
  function dragStart() {
    const g = drag; if (!g) return;
    const pl = g.unit || S.placements[g.sel]; const r = pl && C.reqById[pl.req];
    if (!r) { dragEnd(); return; }
    if (pl.locked) { dragEnd(); noClickUntil = performance.now() + 400; toast(r.label + ' is locked. Unlock it first.'); return; }
    g.on = true; g.pl = pl; ui.sel = g.sel; ui.selUnit = g.unit;
    g.targets = targets(C.classById[ui.cls]);
    document.body.classList.add('dragging');
    document.querySelectorAll('#view td.cell').forEach(td => {
      td.classList.remove('sel', 'hit', 'okT', 'badT', 'swapT');
      if (g.sel != null && +td.dataset.i === g.sel && td.dataset.i !== '') { td.classList.add('sel'); return; }
      const t = g.targets[+td.dataset.d][+td.dataset.p]; if (t) td.classList.add(t.ok ? 'okT' : t.swap ? 'swapT' : 'badT');
    });
    g.el = document.createElement('div'); g.el.className = 'ghost-blk';
    g.el.innerHTML = `<b>${esc(r.label)}</b> <span>${pl.len} h</span><small></small>`;
    document.body.appendChild(g.el);
    g.timer = setInterval(dragScroll, 16);
    if (g.touch && navigator.vibrate) navigator.vibrate(15);
    dragHover();
  }
  function dragHit(g) {
    const el = document.elementFromPoint(g.x, g.y); const td = el && el.closest('#view td.cell'); if (!td) return null;
    const box = td.getBoundingClientRect(), n = +td.dataset.n, d = +td.dataset.d;
    const f = td.rowSpan > 1 ? (g.y - box.top) / box.height : (g.x - box.left) / box.width;
    let p = +td.dataset.p + Math.max(0, Math.min(n - 1, Math.floor(f * n)));
    const oi = td.dataset.i === '' ? null : +td.dataset.i, o = oi == null ? null : S.placements[oi];
    // over another block of the same length: aim at that block, so the two can swap
    if (g.sel != null && o && oi !== g.sel && o.len === g.pl.len) return { d, p: o.p, idx: oi };
    p = Math.min(p, C.P - g.pl.len);
    return { d, p, idx: null, same: g.sel != null && d === g.pl.d && p === g.pl.p };
  }
  function dragHover() {
    const g = drag; if (!g || !g.on) return;
    const h = g.hit = dragHit(g); let kind = '', msg = 'Drop on a period';
    document.querySelectorAll('#view td.dropT').forEach(td => td.classList.remove('dropT'));
    if (h) {
      const t = g.targets[h.d][h.p]; const where = slotTxt(h.d, h.p, g.pl.len);
      if (h.same) msg = where + ': where it is now';
      else if (t) { kind = t.ok ? 'ok' : t.swap ? 'swap' : 'bad'; msg = where + ': ' + (t.ok ? 'free' : t.swap ? 'swap with ' + C.reqById[S.placements[h.idx].req].label : t.probs[0] + (t.probs.length > 1 ? ' and ' + (t.probs.length - 1) + ' more' : '')); }
      else msg = where;
      document.querySelectorAll(`#view td.cell[data-d="${h.d}"]`).forEach(td => { const a = +td.dataset.p; if (a < h.p + g.pl.len && a + +td.dataset.n > h.p) td.classList.add('dropT'); });
    }
    g.el.dataset.k = kind; g.el.lastChild.textContent = msg;
    const w = g.el.offsetWidth, ht = g.el.offsetHeight;
    g.el.style.left = Math.max(6, Math.min(innerWidth - w - 6, g.x + (g.touch ? -w / 2 : 14))) + 'px';
    g.el.style.top = Math.max(6, Math.min(innerHeight - ht - 6, g.touch ? g.y - ht - 34 : g.y + 16)) + 'px';
  }
  function dragScroll() {
    const g = drag; if (!g || !g.on || !g.moved) return;
    const top = small.matches ? 50 : 110; let hit = false;
    const dy = g.y < top ? -10 : g.y > innerHeight - 50 ? 10 : 0; if (dy) { window.scrollBy(0, dy); hit = true; }
    const box = document.querySelector('#view .scroll'); if (box && box.querySelector('.tt')) { const r = box.getBoundingClientRect(); const dx = g.x < r.left + 40 ? -8 : g.x > r.right - 40 ? 8 : 0; if (dx && g.y > r.top && g.y < r.bottom) { box.scrollLeft += dx; hit = true; } }
    if (hit) dragHover();
  }
  function dragMove(e) {
    const g = drag; if (!g || e.pointerId !== g.id) return;
    g.x = e.clientX; g.y = e.clientY;
    if (Math.hypot(g.x - g.x0, g.y - g.y0) > 6) g.moved = true;
    if (!g.on) { if (!g.moved) return; if (g.touch) { dragEnd(); return; } dragStart(); }
    if (drag) { e.preventDefault(); dragHover(); }
  }
  function dragEnd() {
    const g = drag; if (!g) return null; drag = null;
    clearTimeout(g.hold); clearInterval(g.timer); if (g.el) g.el.remove(); document.body.classList.remove('dragging');
    return g;
  }
  function dragCancel() { const g = dragEnd(); if (g && g.on) { ui.sel = null; ui.selUnit = null; render(); } }
  async function dragUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const g = dragEnd(); if (!g.on) return;
    noClickUntil = performance.now() + 60;
    if (!g.moved) { render(); return; } // press and hold without moving: leave it selected
    if (!g.hit || g.hit.same) { ui.sel = null; ui.selUnit = null; render(); return; }
    render();
    await onCell(C.classById[ui.cls], g.hit.d, g.hit.p, g.hit.idx, true);
    if ((g.sel != null && ui.sel === g.sel) || (g.unit && ui.selUnit === g.unit)) { ui.sel = null; ui.selUnit = null; render(); }
  }
  function bindDrag() {
    document.addEventListener('pointerdown', dragDown);
    document.addEventListener('pointermove', dragMove);
    document.addEventListener('pointerup', dragUp);
    document.addEventListener('pointercancel', dragCancel);
    window.addEventListener('blur', dragCancel);
    document.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
    document.addEventListener('contextmenu', e => { if (drag && drag.touch) e.preventDefault(); });
    document.addEventListener('click', e => { if (performance.now() < noClickUntil) { e.preventDefault(); e.stopPropagation(); } }, true);
    small.addEventListener('change', () => { if (SECTIONS.tt.includes(route())) render(); });
  }
  // arrow keys move between periods
  function gridKeys(e) {
    const td = e.target; if (!td.matches || !td.matches('#view td.cell') || !/^Arrow/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
    const all = [...document.querySelectorAll('#view td.cell')], i = all.indexOf(td), dayv = td.closest('.dayv'); let to = null;
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key], up = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (dayv) to = up && all[i + up];
    else if (side) { to = all[i + side]; if (to && to.dataset.d !== td.dataset.d) to = null; }
    else to = all.find(x => +x.dataset.d === +td.dataset.d + up && +x.dataset.p <= +td.dataset.p && +x.dataset.p + +x.dataset.n > +td.dataset.p);
    e.preventDefault(); if (to) to.focus();
  }

  // ---------------- quick search ----------------
  let found = [], foundAt = 0;
  function searchItems() {
    const d = S.data, out = [];
    d.classes.forEach(c => out.push({ t: c.name, k: 'Class', s: c.room ? 'Room ' + c.room : '', run: () => { ui.cls = c.id; go('class'); } }));
    d.staff.forEach(s => out.push({ t: s.name, k: 'Staff', s: s.code, run: () => { ui.staff = s.code; go('staff'); } }));
    d.rooms.filter(r => r.type === 'lab').forEach(r => out.push({ t: r.id, k: 'Lab', s: r.name && r.name !== r.id ? r.name : '', run: () => { ui.lab = r.id; go('labs'); } }));
    d.reqs.forEach(r => r.classes.forEach(id => { const c = C.classById[id]; if (!c) return; const k = d.courses.find(x => x.code === r.course);
      out.push({ t: r.label, k: 'Subject', s: c.name + (r.staff && r.staff.length ? ' \u00b7 ' + r.staff.join(', ') : ''), x: [r.course, r.title, k && (k.title || k.name)].join(' '), run: () => {
        const at = S.placements.map((p, i) => p.req === r.id ? i : -1).filter(i => i >= 0); ui.cls = id; showBlocks(at); go('class'); if (!at.length) toast(r.label + ' is not placed yet'); } }); }));
    Object.values(SECTIONS).flat().filter(k => k !== 'admin' || isAdmin()).forEach(k => out.push({ t: (SUBNAMES[k] || { home: 'Home', workload: 'Workload', check: 'Clash check', files: 'Export and import', admin: 'Users' }[k]).replace(/^\d+ /, ''), k: 'Page', s: '', run: () => go(k) }));
    return out;
  }
  function searchDraw() {
    const q = $('findQ').value.toLowerCase().trim(), words = q.split(/\s+/).filter(Boolean);
    const score = o => { const t = o.t.toLowerCase(), s = (o.s || '').toLowerCase(), all = t + ' ' + s + ' ' + (o.x || '').toLowerCase(); if (!words.every(w => all.includes(w))) return 0; return t === q || s === q ? 5 : t.startsWith(q) ? 4 : (' ' + t + ' ' + s).includes(' ' + words[0]) ? 3 : (t + ' ' + s).includes(words[0]) ? 2 : 1; };
    found = words.length ? searchDraw.items.map(o => [score(o), o]).filter(x => x[0]).sort((m, n) => n[0] - m[0]).slice(0, 40).map(x => x[1]) : searchDraw.items.filter(o => o.k === 'Class' || o.k === 'Page');
    foundAt = 0;
    $('findL').innerHTML = found.map((o, i) => `<li role="option" id="fo${i}" data-f="${i}"><span><b>${esc(o.t)}</b>${o.s ? ` <span class="muted">${esc(o.s)}</span>` : ''}</span><span class="tag">${o.k}</span></li>`).join('');
    $('findN').textContent = found.length ? '' : 'Nothing matches. Try a class, staff name or code, subject or lab.';
    $('findL').scrollTop = 0; searchMark();
  }
  function searchMark() {
    $('findL').querySelectorAll('li').forEach((li, i) => { li.setAttribute('aria-selected', i === foundAt); if (i === foundAt) li.scrollIntoView({ block: 'nearest' }); });
    if (found.length) $('findQ').setAttribute('aria-activedescendant', 'fo' + foundAt); else $('findQ').removeAttribute('aria-activedescendant');
  }
  function searchPick(i) { const o = found[i]; if (!o) return; $('find').close(); ui.sel = null; ui.selUnit = null; o.run(); }
  function openSearch() { if (gated() || document.querySelector('dialog[open]') || $('busy').classList.contains('on')) return; dragCancel(); searchDraw.items = searchItems(); $('findQ').value = ''; $('find').showModal(); searchDraw(); $('findQ').focus(); }
  function bindSearch() {
    $('bFind').addEventListener('click', openSearch);
    $('findQ').addEventListener('input', searchDraw);
    $('findQ').addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (found.length) { foundAt = (foundAt + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length; searchMark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); searchPick(foundAt); }
    });
    $('findL').addEventListener('click', e => { const li = e.target.closest('[data-f]'); if (li) searchPick(+li.dataset.f); });
    $('findX').addEventListener('click', () => $('find').close());
    $('find').addEventListener('click', e => { if (e.target === $('find')) $('find').close(); });
    document.addEventListener('keydown', e => {
      const typing = /input|textarea|select/i.test(document.activeElement.tagName);
      if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); openSearch(); }
    });
  }

  // ---------------- signing in ----------------
  const gated = () => document.body.classList.contains('gated');
  let tab = 'user', entered = false;
  function gate(msg, bad) {
    document.body.className = 'gated';
    document.querySelectorAll('#gate [data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === tab));
    const g = tab === 'guest'; $('gForm').hidden = g; $('gGuest').hidden = !g;
    $('gGoogle').hidden = tab !== 'admin';
    $('gTitle').textContent = { user: 'User sign in', admin: 'Admin sign in', guest: 'Look around as a guest' }[tab];
    $('gHint').textContent = { user: 'Your timetables are kept in your own account. Your admin gives you the login.', admin: 'For the people who add and manage users.', guest: '' }[tab];
    $('gMsg').textContent = msg || ''; $('gMsg').className = bad ? 'warnTxt' : 'muted';
  }
  async function refuse(msg) { sessionStorage.setItem('tt-msg', msg); await AC.signOut(); } // onUser(null) then shows the message
  function bindGate() {
    document.querySelectorAll('#gate [data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; gate(); }));
    $('gForm').addEventListener('submit', async e => {
      e.preventDefault(); const b = $('gGo'); b.disabled = true; gate('Signing in\u2026');
      sessionStorage.setItem('tt-tab', tab);
      try { await AC.signIn($('gEmail').value, $('gPass').value, $('gKeep').checked); $('gPass').value = ''; }
      catch (err) { sessionStorage.removeItem('tt-tab'); gate(AC.text(err), true); } finally { b.disabled = false; }
    });
    $('gGoogle').addEventListener('click', async () => {
      const b = $('gGoogle'); b.disabled = true; gate('Choose your account in the Google window\u2026'); sessionStorage.setItem('tt-tab', tab);
      try { await AC.google($('gKeep').checked); } catch (err) { sessionStorage.removeItem('tt-tab'); gate(AC.text(err), true); } finally { b.disabled = false; }
    });
    $('gForgot').addEventListener('click', async () => {
      const m = $('gEmail').value.trim(); if (!m) { gate('Type your email first, then choose Forgot password.', true); $('gEmail').focus(); return; }
      try { await AC.reset(m); gate('If that email has a login, a reset link is on its way. Check the spam folder too.'); } catch (err) { gate(AC.text(err), true); }
    });
    $('gEnter').addEventListener('click', () => { try { sessionStorage.setItem('tt-guest', '1'); } catch (e) { } enterGuest(); });
    $('bAcc').addEventListener('click', accountDialog);
  }
  function enterApp() { document.body.className = ''; $('bAcc').textContent = guest ? 'Guest' : AC.me.name; $('navAdmin').hidden = !isAdmin(); $('fSave').textContent = guest ? 'Guest visit: changes are not saved.' : 'Your work is saved to your account.'; setCloud('local'); render(); }
  function enterGuest() { if (entered) return; entered = true; guest = true; store = null; enterApp(); }
  async function onUser(u) {
    if (entered) { if (!u || !AC.me || u.uid !== AC.me.uid) location.reload(); return; } // signed out or changed in another tab
    if (!u) {
      if (sessionStorage.getItem('tt-guest')) return enterGuest();
      const m = sessionStorage.getItem('tt-msg'); sessionStorage.removeItem('tt-msg'); return gate(m, !!m);
    }
    try {
      const want = sessionStorage.getItem('tt-tab'); sessionStorage.removeItem('tt-tab'); sessionStorage.removeItem('tt-guest');
      const me = await AC.loadMe(u);
      if (!me) return refuse('This login has not been set up by an admin yet.');
      if (!me.active) return refuse('This account has been turned off. Ask your admin.');
      if (want === 'admin' && me.role !== 'admin') return refuse('That is not an admin account. Use User sign in.');
      const named = await loadNames();
      entered = true; store = KEY + ':' + me.uid;
      const mine = loadLocal(store); if (mine) { ST = mine; Object.values(ST.terms).forEach(t => enrich(t.data)); }
      openTerm(ST.cur);
      if (want === 'admin') location.hash = '#admin'; else if (want) location.hash = '#home';
      enterApp(); if (!named) toast('Full staff names could not be loaded, so codes are shown', 5000); await connectCloud(); offerOld();
    } catch (e) { console.error(e); gate(AC.text(e), true); }
  }
  // work saved in this browser before there were logins
  async function offerOld() {
    const flag = KEY + ':asked:' + AC.me.uid; let old = null;
    try { if (!cloud.empty || localStorage.getItem(flag)) return; old = loadLocal(); } catch (e) { return; }
    const list = old ? Object.values(old.terms).filter(t => t.edited && t.data && t.data.reqs) : []; if (!list.length) return;
    const ok = await dialog('Bring in your earlier work?', `<p>This browser has timetables saved before logins were added: <b>${esc(list.map(t => t.name).join(', '))}</b>.</p><p>Copy them to your account? If someone else made them on this computer, choose No.</p>`, [{ label: 'No', value: false }, { label: 'Copy to my account', value: true, pri: true }]);
    if (ok == null) return; localStorage.setItem(flag, '1'); if (!ok) return;
    list.forEach(t => { enrich(t.data); t.updatedAt = Date.now(); ST.terms[t.id] = t; queueCloud(t.id); });
    openTerm(list.some(t => t.id === old.cur) ? old.cur : list[0].id); saveLocal(); render(); toast('Copied to your account');
  }
  async function signOut() {
    if (guest) { sessionStorage.removeItem('tt-guest'); location.reload(); return; }
    if (cloud.queue.size || cloud.busy) {
      setCloud('saving'); const end = Date.now() + 10000; clearTimeout(cloud.timer);
      while ((cloud.queue.size || cloud.busy) && Date.now() < end) { if (!cloud.busy) flushCloud(); await new Promise(r => setTimeout(r, 200)); }
    }
    const left = cloud.queue.size || cloud.busy || cloud.state === 'error';
    if (left && !await dialog('Some changes are not saved online', '<p>They are kept in this browser and will be saved the next time you sign in here.</p>', [{ label: 'Stay signed in', value: false }, { label: 'Sign out anyway', value: true, pri: true }])) return;
    entered = false; if (!left) localStorage.removeItem(store); // leave nothing behind on a shared computer
    store = null; await AC.signOut(); location.hash = ''; location.reload();
  }
  async function accountDialog() {
    if (guest) { const v = await dialog('Guest visit', '<p>You can try everything, but changes are not saved. Sign in to keep your work.</p>', [{ label: 'Close', value: null }, { label: 'Sign in', value: 'out', pri: true }]); if (v) signOut(); return; }
    const v = await dialog(AC.me.name, `<p>${esc(AC.me.email)}</p><p><span class="tag">${AC.me.role === 'admin' ? 'Admin' : 'User'}</span></p>`, [{ label: 'Close', value: null }, ...(AC.hasPassword() ? [{ label: 'Change password', value: 'pw' }] : []), { label: 'Sign out', value: 'out', pri: true }]);
    if (v === 'out') signOut();
    if (v === 'pw') {
      const x = await dialog('Change password', `<div class="form"><label class="full">Current password<input id="pwC" type="password" autocomplete="current-password"></label><label class="full">New password, at least 8 characters<input id="pwN" type="password" autocomplete="new-password"></label></div><p id="pwE" class="warnTxt" role="alert"></p>`, [{ label: 'Cancel', value: null }, { label: 'Change', pri: true, value: () => { if ($('pwN').value.length < 8) { $('pwE').textContent = 'Use at least 8 characters.'; return false; } return [$('pwC').value, $('pwN').value]; } }]);
      if (x) try { await AC.changePassword(x[0], x[1]); toast('Password changed'); } catch (e) { toast(AC.text(e), 5000); }
    }
  }

  // ---------------- users (admin) ----------------
  let users = null, usersErr = '';
  async function loadUsers() { try { users = await AC.list(); usersErr = ''; } catch (e) { usersErr = AC.text(e); } if (route() === 'admin') render(); }
  function viewAdmin() {
    if (!users) { $('view').innerHTML = `<h2>Users</h2><p>${usersErr ? `<span class="warnTxt">${esc(usersErr)}</span> <button type="button" id="uRetry">Try again</button>` : 'Loading users\u2026'}</p>`; if (usersErr) $('uRetry').addEventListener('click', () => { usersErr = ''; render(); }); else loadUsers(); return; }
    const week = Date.now() - 7 * 864e5, n = f => users.filter(f).length, when = t => t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
    const tiles = [['Total accounts', users.length], ['Users', n(u => u.role === 'user')], ['Admins', n(u => u.role === 'admin')], ['Turned off', n(u => !u.active)], ['Here in the last 7 days', n(u => u.lastSeen > week)], ['Never signed in', n(u => !u.lastSeen)]];
    const q = ui.q.toLowerCase().trim(), list = users.filter(u => !q || (u.name + ' ' + u.email).toLowerCase().includes(q));
    $('view').innerHTML = `<h2>Users</h2><div class="cards">${tiles.map(t => `<div class="stat"><b>${t[1]}</b>${t[0]}</div>`).join('')}</div>
      <p class="muted">Guests have no account, so they are not counted.</p>
      <div class="row" style="margin:16px 0 10px"><input id="q" type="search" placeholder="Search name or email" value="${esc(ui.q)}" style="flex:1;min-width:200px" aria-label="Search users"><button type="button" class="pri" id="uAdd">Add user</button></div>
      <div class="scroll"><table class="dt stack"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last here</th><th>Added</th><th></th></tr></thead><tbody>${list.map(u => `<tr><td><b>${esc(u.name)}</b>${u.uid === AC.me.uid ? ' <span class="tag">You</span>' : ''}</td><td>${esc(u.email)}</td><td>${u.role === 'admin' ? 'Admin' : 'User'}</td><td>${u.active ? 'On' : '<span class="warnTxt">Off</span>'}</td><td>${when(u.lastSeen)}</td><td>${when(u.createdAt)}</td><td>${u.uid === AC.me.uid ? '' : `<div class="row" style="gap:6px"><button type="button" class="small" data-on="${esc(u.uid)}">${u.active ? 'Turn off' : 'Turn on'}</button><button type="button" class="small" data-role="${esc(u.uid)}">${u.role === 'admin' ? 'Make user' : 'Make admin'}</button><button type="button" class="small" data-mail="${esc(u.uid)}">Email password reset</button></div>`}</td></tr>`).join('') || '<tr><td colspan="7">No one matches.</td></tr>'}</tbody></table></div>`;
    $('view').insertAdjacentHTML('beforeend', `<h3>Staff names</h3><p>${names ? `${Object.keys(names).length} full names are stored. Everyone who signs in sees them; guests see codes only.` : '<span class="warnTxt">The staff names could not be loaded.</span>'}</p><button type="button" id="nEdit">Edit staff names</button>`);
    $('nEdit').addEventListener('click', editNames);
    const inp = $('q'); inp.addEventListener('input', () => { ui.q = inp.value; const at = inp.selectionStart; render(); const m = $('q'); m.focus(); m.setSelectionRange(at, at); });
    $('uAdd').addEventListener('click', addUser);
    const act = (sel, fn) => $('view').querySelectorAll('[' + sel + ']').forEach(b => b.addEventListener('click', async () => { const u = users.find(x => x.uid === b.getAttribute(sel)); try { const m = await fn(u); if (m) { toast(m, 4000); loadUsers(); } } catch (e) { toast(AC.text(e), 5000); } }));
    act('data-on', async u => { if (u.active && !await dialog('Turn off this account?', `<p>${esc(u.name)} will not be able to open or save timetables. Nothing is deleted, and you can turn it on again.</p>`, [{ label: 'Cancel', value: false }, { label: 'Turn off', value: true, pri: true }])) return; await AC.update(u.uid, { active: !u.active }); return u.name + (u.active ? ' is turned off' : ' is turned on'); });
    act('data-role', async u => { const up = u.role !== 'admin'; if (!await dialog(up ? 'Make admin?' : 'Remove admin rights?', up ? `<p>${esc(u.name)} will be able to add, change and turn off users.</p>` : `<p>${esc(u.name)} will become a normal user.</p>`, [{ label: 'Cancel', value: false }, { label: up ? 'Make admin' : 'Make user', value: true, pri: true }])) return; await AC.update(u.uid, { role: up ? 'admin' : 'user' }); return u.name + (up ? ' is now an admin' : ' is now a user'); });
    act('data-mail', async u => { if (!await dialog('Email a password reset?', `<p>Firebase will email a reset link to <b>${esc(u.email)}</b>.</p>`, [{ label: 'Cancel', value: false }, { label: 'Send email', value: true, pri: true }])) return; await AC.reset(u.email); return 'Reset email sent to ' + u.email; });
  }
  async function editNames() {
    if (!await loadNames()) { toast('The staff names could not be loaded. Try again.', 5000); return; }
    let text = [...new Set([...S.data.staff.map(s => s.code), ...Object.keys(names)])].map(c => c + ', ' + (names[c] || '')).join('\n'), err = '';
    for (;;) {
      const v = await dialog('Staff names', `<p class="muted">One person per line: code, full name. A line with no name shows the code.</p><textarea id="nT" rows="14" style="width:100%" spellcheck="false" aria-label="Staff names">${esc(text)}</textarea><p id="nErr" class="warnTxt" role="alert">${esc(err)}</p>`, [{ label: 'Cancel', value: null }, { label: 'Save', pri: true, value: () => {
        const map = {}; let bad = '';
        $('nT').value.split(/\r?\n/).forEach(l => { const m = l.trim().match(/^([^,\t]+)[,\t]?(.*)$/); if (!m) return; const c = m[1].trim().toUpperCase(), n = m[2].trim(); if (!/^[A-Z0-9._-]+$/.test(c) || n.length > 80) bad = bad || l.trim(); else if (n) map[c] = n; });
        if (bad) { $('nErr').textContent = 'Check this line: ' + bad.slice(0, 60); return false; } return { map, text: $('nT').value }; } }]);
      if (!v) return; text = v.text;
      try { await AC.saveNames(v.map); names = v.map; recompute(); render(); toast('Staff names saved'); return; } catch (e) { console.error(e); err = AC.text(e); }
    }
  }
  async function addUser() {
    let v = { name: '', email: '', role: 'user' }, err = '';
    for (;;) {
      const x = await dialog('Add user', `<div class="form"><label>Name<input id="uN" value="${esc(v.name)}" maxlength="80" autocomplete="off"></label><label>Email<input id="uE" type="email" value="${esc(v.email)}" autocomplete="off"></label><label>Starting password, at least 8 characters<input id="uP" type="text" autocomplete="off" spellcheck="false"></label><label>Role<select id="uR"><option value="user">User</option><option value="admin"${v.role === 'admin' ? ' selected' : ''}>Admin</option></select></label></div><p class="muted">Give the person this password yourself. They can change it after signing in.</p><p id="uErr" class="warnTxt" role="alert">${esc(err)}</p>`, [{ label: 'Cancel', value: null }, { label: 'Add user', pri: true, value: () => { const o = { name: $('uN').value.trim(), email: $('uE').value.trim(), password: $('uP').value, role: $('uR').value }; const bad = !o.name ? 'Type a name.' : !/^\S+@\S+\.\S+$/.test(o.email) ? 'Type a full email address.' : o.password.length < 8 ? 'The password needs at least 8 characters.' : ''; if (bad) { $('uErr').textContent = bad; return false; } return o; } }]);
      if (!x) return; v = x;
      try { await AC.create(x); toast(x.name + ' can now sign in', 4000); loadUsers(); return; } catch (e) { console.error(e); err = AC.text(e); }
    }
  }

  // ---------------- boot ----------------
  function start(hotData) {
    try {
      ST = (hotData && hotData.terms && hotData.cur && hotData.terms[hotData.cur]) ? hotData : AC.enabled ? null : loadLocal();
      if (!ST) { const t = seedTerm(); ST = { terms: { [t.id]: t }, cur: t.id }; }
      Object.values(ST.terms).forEach(t => { if (!t.data || !t.data.reqs || !t.data.settings) delete ST.terms[t.id]; else enrich(t.data); });
      if (!ST.terms[ST.cur]) { const ids = Object.keys(ST.terms); if (!ids.length) { const t = seedTerm(); ST.terms[t.id] = t; } ST.cur = Object.keys(ST.terms)[0]; }
      openTerm(ST.cur);
    } catch (e) { console.error(e); const t = seedTerm(); ST = { terms: { [t.id]: t }, cur: t.id }; openTerm(t.id); }
    $('bGen').addEventListener('click', () => generate(false));
    $('bFix').addEventListener('click', () => generate(true));
    bindDrag(); bindSearch(); document.addEventListener('keydown', gridKeys);
    $('bUndo').addEventListener('click', undo); $('bRedo').addEventListener('click', redo);
    document.addEventListener('keydown', e => { if (gated()) return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } if (e.key === 'Escape') dragCancel(); if (e.key === 'Escape' && (ui.sel != null || ui.selUnit)) { ui.sel = null; ui.selUnit = null; render(); } });
    try { window.claude && window.claude.hot && window.claude.hot.snapshot(() => ST); } catch (e) { }
    if (AC.enabled) { bindGate(); render(); AC.init(onUser).catch(e => { console.error(e); gate('Sign-in could not load. Check your internet and reload. You can still look around as a guest.', true); }); return; }
    setCloud('local');
    render();
    connectCloud();
  }
  try {
    if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
    else start(window.claude && window.claude.hot && window.claude.hot.data);
  } catch (e) { start(null); }
  window.TTApp = { get state() { return S; }, get store() { return ST; }, get cloud() { return cloud; }, generate, exportFile, undo, redo, render, onCell, ui, loadV2 };
}
