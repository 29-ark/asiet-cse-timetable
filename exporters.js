/* ASIET CSE Timetable Generator - Excel (ExcelJS) and PDF (jsPDF + AutoTable) builders, and Excel import.
   Works in the browser (window.TTExport) and in Node (module.exports). Libraries are passed in. */
(function (root) {
  'use strict';
  const T = (typeof module !== 'undefined' && module.exports) ? require('./core.js') : root.TTCore;

  const FILL_HEAD = 'FFCCC0D9', FILL_STAFF = 'FFD8D8D8', FILL_CLASH = 'FFFFC7CE', FILL_LAB = 'FFEAF1DD';
  const FONT = 'Times New Roman';
  const DAYS3 = d => d.slice(0, 3);

  function latin(s) { return String(s == null ? '' : s).replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\x00-\xFF]/g, ''); }
  function kindTag(k) { return k === 'T' ? 'Tutorial' : k === 'R' ? 'Remedy' : k === 'PJ' ? 'Project' : k === 'P' ? 'Lab' : ''; }

  // -------- cell text --------
  function cellText(data, it, forStaff) {
    const r = it.r, pl = it.pl;
    const staff = T.plStaff(r, pl);
    const rooms = (pl.rooms && pl.rooms.length) ? pl.rooms : [];
    if (forStaff) {
      const cls = T.shortClassList(data, r.classes) || (r.pool ? 'M/H/R' : '');
      return r.label + (cls ? ' ' + cls : '') + (rooms.length && r.rooms ? ' (' + rooms.join(', ') + ')' : '');
    }
    let t = r.label;
    if (rooms.length && r.rooms && (r.rooms.any || r.rooms.fixed.length)) t += ' (' + rooms.join(', ') + ')';
    t += ' (' + staff.join(',') + ')';
    return t;
  }
  function joinItems(data, items, forStaff) { return items.filter(i => i.start || true).map(i => cellText(data, i, forStaff)).filter((v, i, a) => a.indexOf(v) === i).join(' / '); }

  function profileOf(data, cls) { return data.profiles[cls.profile] || data.profiles[Object.keys(data.profiles)[0]]; }
  function segments(S, p, len) { // split a block at break/lunch boundaries
    const segs = []; let s = p;
    for (let q = p; q < p + len; q++) {
      const end = q === p + len - 1 || q + 1 === S.breakAfter || q + 1 === S.lunchAfter;
      if (end) { segs.push([s, q]); s = q + 1; }
    }
    return segs;
  }

  // ===================== EXCEL =====================
  const thin = { style: 'thin' }, med = { style: 'medium' };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  function style(c, o) {
    c.font = { name: FONT, size: o.size || 12, bold: o.bold !== false, color: o.color ? { argb: o.color } : undefined };
    c.alignment = { horizontal: o.h || 'center', vertical: 'middle', wrapText: o.wrap !== false, textRotation: o.rot || 0 };
    if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
    if (o.border !== false) c.border = box;
  }
  function setCell(ws, addr, v, o) { const c = ws.getCell(addr); c.value = v; style(c, o || {}); return c; }
  function merge(ws, a, b) { if (a !== b) ws.mergeCells(a + ':' + b); }
  function safeSheetName(n, used) {
    let s = String(n).replace(/[\\\/\?\*\[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
    let base = s, i = 2; while (used.has(s.toLowerCase())) { s = (base.slice(0, 28) + ' ' + i++); }
    used.add(s.toLowerCase()); return s;
  }

  const colL = n => { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }; // 0 -> A
  function layout(S) {
    // column B = day; then periods, with a break column and a lunch column inserted
    const P = [], cols = []; let c = 2; let brk = null, lun = null;
    for (let p = 0; p < S.periods; p++) {
      P.push(colL(c)); cols.push(colL(c)); c++;
      if (p + 1 === S.breakAfter && p + 1 < S.periods) { brk = colL(c); cols.push(brk); c++; }
      if (p + 1 === S.lunchAfter && p + 1 < S.periods) { lun = colL(c); cols.push(lun); c++; }
    }
    return { P, cols, brk, lun, last: colL(c - 1), lastIdx: c - 1 };
  }
  function addClassSheet(wb, data, placements, cls, used, report) {
    const S = data.settings, prof = profileOf(data, cls), M = data.meta;
    const Lo = layout(S); const PCOL = Lo.P, LAST = Lo.last;
    const ws = wb.addWorksheet(safeSheetName(cls.name.replace('CSE ', ''), used), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } } });
    ws.getColumn('A').width = 3; ws.getColumn('B').width = 13;
    PCOL.forEach(c => { ws.getColumn(c).width = 21; }); if (Lo.brk) ws.getColumn(Lo.brk).width = 7; if (Lo.lun) ws.getColumn(Lo.lun).width = 9;
    const mid = colL(Math.max(3, Math.floor(Lo.lastIdx * 0.6)));
    const midN = colL(Math.max(3, Math.floor(Lo.lastIdx * 0.6)) + 1);
    setCell(ws, 'B1', latin(M.college).toUpperCase(), { size: 14, border: false }); merge(ws, 'B1', LAST + '1');
    setCell(ws, 'B2', latin(M.dept).toUpperCase(), { size: 14 }); merge(ws, 'B2', LAST + '2');
    setCell(ws, 'B3', `ACADEMIC YEAR ${M.ay} ${M.term} SEMESTER - CLASS TIME TABLE`, { size: 13 }); merge(ws, 'B3', LAST + '3');
    setCell(ws, 'B4', `Class :- ${cls.name}`, { size: 13, h: 'left' }); merge(ws, 'B4', mid + '4');
    setCell(ws, midN + '4', `Room No :- ${cls.room || ''}`, { size: 13, h: 'right' }); merge(ws, midN + '4', LAST + '4');
    const head = (row, times, lunchTime) => {
      setCell(ws, 'B' + row, '', { fill: FILL_HEAD });
      PCOL.forEach((c, i) => setCell(ws, c + row, 'Period ' + (i + 1), { fill: FILL_HEAD }));
      if (Lo.lun) setCell(ws, Lo.lun + row, 'Period', { fill: FILL_HEAD, size: 9 });
      setCell(ws, 'B' + (row + 1), 'TIME', { fill: FILL_HEAD });
      PCOL.forEach((c, i) => setCell(ws, c + (row + 1), times[i] || '', { fill: FILL_HEAD }));
      if (Lo.lun) setCell(ws, Lo.lun + (row + 1), lunchTime || '', { fill: FILL_HEAD, size: 9 });
    };
    head(5, prof.times, prof.lunch);
    const grid = T.classGrid(data, placements, cls.id);
    const writeDay = (d, row) => {
      setCell(ws, 'B' + row, S.days[d], {});
      ws.getRow(row).height = 46;
      const done = new Set();
      for (let p = 0; p < S.periods; p++) {
        const items = grid[d][p];
        const col = PCOL[p];
        if (!items) { setCell(ws, col + row, cls.filler || '', { size: 11 }); continue; }
        if (done.has(p)) continue;
        const blk = items.length === 1 ? items[0] : null;
        const text = latin(joinItems(data, items, false));
        const clash = items.length > 1;
        if (blk && blk.start) {
          segments(S, p, blk.len).forEach(([a, b]) => {
            setCell(ws, PCOL[a] + row, text, { size: 11, fill: clash ? FILL_CLASH : (blk.r.kind === 'P' ? FILL_LAB : undefined) });
            for (let q = a + 1; q <= b; q++) setCell(ws, PCOL[q] + row, '', { size: 11 });
            if (b > a) merge(ws, PCOL[a] + row, PCOL[b] + row);
            for (let q = a; q <= b; q++) done.add(q);
          });
        } else {
          setCell(ws, col + row, text, { size: 11, fill: clash ? FILL_CLASH : undefined });
        }
      }
    };
    let row = 7;
    const nd = S.days.length;
    const normalDays = [], friDays = [];
    for (let d = 0; d < nd; d++) (/^fri/i.test(S.days[d]) && prof.fri && prof.fri.length ? friDays : normalDays).push(d);
    normalDays.forEach(d => writeDay(d, row++));
    const lastNormal = row - 1;
    if (Lo.lun) { merge(ws, Lo.lun + '7', Lo.lun + lastNormal); setCell(ws, Lo.lun + '7', 'LUNCH BREAK', { fill: FILL_HEAD, rot: 90, size: 11 }); }
    if (friDays.length) {
      head(row, prof.fri, prof.lunchFri); row += 2;
      const fr0 = row;
      friDays.forEach(d => writeDay(d, row++));
      if (Lo.lun) { merge(ws, Lo.lun + fr0, Lo.lun + (row - 1)); setCell(ws, Lo.lun + fr0, 'LUNCH', { fill: FILL_HEAD, rot: 90, size: 10 }); }
    }
    if (Lo.brk) { merge(ws, Lo.brk + '5', Lo.brk + (row - 1)); setCell(ws, Lo.brk + '5', 'BREAK (' + (prof.brk || '') + ')', { fill: FILL_HEAD, rot: 90, size: 11 }); }
    // legend: subject | code | staff names | staff codes, spread over the width
    const W = Lo.lastIdx; // index of last column
    const iSubEnd = Math.max(2, Math.round(1 + (W - 1) * 0.38)), iCode = iSubEnd + 1, iNameEnd = Math.max(iCode + 1, W - 1), iCodes = W;
    const cSub = colL(iSubEnd), cCode = colL(iCode), cName0 = colL(iCode + 1), cNameEnd = colL(iNameEnd), cCodes = colL(iCodes);
    row += 1;
    setCell(ws, 'B' + row, 'SUBJECT NAME', { fill: FILL_HEAD, size: 11 }); merge(ws, 'B' + row, cSub + row);
    setCell(ws, cCode + row, 'SUBJECT CODE', { fill: FILL_HEAD, size: 11 });
    setCell(ws, cName0 + row, 'STAFF NAME', { fill: FILL_HEAD, size: 11 }); merge(ws, cName0 + row, cNameEnd + row);
    if (cCodes !== cNameEnd) setCell(ws, cCodes + row, 'STAFF CODE', { fill: FILL_HEAD, size: 11 });
    row++;
    legendRows(data, cls.id).forEach(L => {
      setCell(ws, 'B' + row, latin(L.subject), { size: 10, h: 'left' }); merge(ws, 'B' + row, cSub + row);
      setCell(ws, cCode + row, L.code, { size: 10 });
      setCell(ws, cName0 + row, latin(L.names), { size: 10, h: 'left' }); merge(ws, cName0 + row, cNameEnd + row);
      if (cCodes !== cNameEnd) setCell(ws, cCodes + row, L.codes, { size: 10 });
      const lines = Math.max(Math.ceil(L.subject.length / 62), Math.ceil(L.names.length / 52), 1);
      ws.getRow(row).height = 15 * lines + 3;
      row++;
    });
    row += 2;
    setCell(ws, 'B' + row, 'TT Coordinator', { size: 11, border: false }); merge(ws, 'B' + row, 'C' + row);
    setCell(ws, colL(Math.round(W / 2) + 1) + row, 'HOD', { size: 11, border: false });
    setCell(ws, LAST + row, 'PRINCIPAL', { size: 11, border: false });
    if (report) { row += 2; setCell(ws, 'B' + row, latin(report), { size: 9, h: 'left', bold: false, border: false }); merge(ws, 'B' + row, LAST + row); }
    return ws;
  }

  function legendRows(data, classId) {
    const C = T.ctx(data); const rows = []; const seen = new Map();
    data.reqs.filter(r => r.classes.includes(classId)).forEach(r => {
      const course = C.courseByCode[r.course];
      const tag = kindTag(r.kind);
      const subject = r.title ? r.title : (course ? course.code + ' ' + course.name.toUpperCase() : r.label) + (tag && r.kind !== 'P' ? ' (' + tag + ')' : '');
      const key = r.label + '|' + subject;
      const names = r.staff.map(s => C.staffByCode[s] ? C.staffByCode[s].name : s);
      if (seen.has(key)) { const L = seen.get(key); r.staff.forEach((s, i) => { if (!L._codes.includes(s)) { L._codes.push(s); L._names.push(names[i]); } }); return; }
      const L = { label: r.label, subject: r.title ? subject : r.label + ' - ' + subject, code: course ? course.code : '', _codes: r.staff.slice(), _names: names, hours: r.hours };
      seen.set(key, L); rows.push(L);
    });
    rows.forEach(L => { L.codes = L._codes.join(', '); L.names = L._names.join(', '); });
    return rows;
  }

  function addStaffBlocks(ws, data, placements, codes, startRow) {
    const S = data.settings; const C = T.ctx(data);
    const profs = Object.keys(data.profiles).filter(pid => data.classes.some(c => c.profile === pid));
    const cols = []; for (let p = 0; p < S.periods; p++) cols.push(colL(2 + p)); const LASTS = cols[cols.length - 1];
    const wl = T.workload(data, placements); const wlBy = {}; wl.forEach(w => { wlBy[w.code] = w; });
    let row = startRow;
    codes.forEach((code, n) => {
      const s = C.staffByCode[code]; if (!s) return;
      setCell(ws, 'A' + row, n + 1, { size: 11 });
      setCell(ws, 'B' + row, latin(data.meta.dept).toUpperCase(), { size: 11 }); merge(ws, 'B' + row, LASTS + row); row++;
      const w = wlBy[code];
      const cMid = cols[Math.max(0, Math.floor(cols.length * 0.55))], cMid2 = cols[Math.min(cols.length - 1, Math.floor(cols.length * 0.55) + 1)];
      setCell(ws, 'B' + row, latin(`Name of Staff : ${s.name} (${code})`), { size: 11, h: 'left' }); merge(ws, 'B' + row, cMid + row);
      setCell(ws, cMid2 + row, `Hours / week : ${w ? w.scheduled : 0}`, { size: 11 }); if (cMid2 !== LASTS) merge(ws, cMid2 + row, LASTS + row); row++;
      const head = (fri) => {
        setCell(ws, 'B' + row, '', { fill: FILL_STAFF, size: 10 });
        cols.forEach((c, i) => setCell(ws, c + row, 'Period ' + (i + 1), { fill: FILL_STAFF, size: 10 })); row++;
        profs.forEach(pid => {
          const pr = data.profiles[pid];
          setCell(ws, 'B' + row, 'TIME (' + (pid === 'FIRST' ? '1st Year' : pid === 'HIGHER' ? 'Higher' : pr.name) + ')', { fill: FILL_STAFF, size: 9 });
          cols.forEach((c, i) => setCell(ws, c + row, (fri && pr.fri && pr.fri.length ? pr.fri : pr.times)[i] || '', { fill: FILL_STAFF, size: 9 })); row++;
        });
      };
      const grid = T.staffGrid(data, placements, code);
      const writeDay = d => {
        setCell(ws, 'B' + row, S.days[d], { size: 11 });
        for (let p = 0; p < S.periods; p++) {
          const items = grid[d][p];
          setCell(ws, cols[p] + row, items ? latin(joinItems(data, items, true)) : '', { size: 10, fill: items && items.length > 1 ? FILL_CLASH : undefined });
        }
        ws.getRow(row).height = 42; row++;
      };
      head(false);
      for (let d = 0; d < S.days.length; d++) if (!/^fri/i.test(S.days[d])) writeDay(d);
      if (S.days.some(x => /^fri/i.test(x))) { head(true); S.days.forEach((x, d) => { if (/^fri/i.test(x)) writeDay(d); }); }
      row += 2;
    });
    return row;
  }

  function addWorkloadSheet(wb, data, placements, used) {
    const ws = wb.addWorksheet(safeSheetName('Workload', used), { pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    [['A', 7], ['B', 30], ['C', 58], ['D', 18], ['E', 14], ['F', 12]].forEach(([c, w]) => { ws.getColumn(c).width = w; });
    setCell(ws, 'A1', latin(data.meta.dept).toUpperCase() + '\nSUBJECT ALLOCATION & WORKLOAD - ' + data.meta.term + ' SEMESTER (AY ' + data.meta.ay + ')', { size: 13 }); merge(ws, 'A1', 'F2');
    ws.getRow(1).height = 24; ws.getRow(2).height = 24;
    ['SL. NO', 'NAME', 'SUBJECT', 'CLASS', 'NO. OF HOURS ALLOTED', 'TOTAL HOURS'].forEach((h, i) => setCell(ws, String.fromCharCode(65 + i) + '4', h, { fill: FILL_HEAD, size: 11 }));
    const C = T.ctx(data); const wl = T.workload(data, placements);
    let row = 5, n = 0;
    wl.filter(w => !w.external && w.items.length).forEach(w => {
      n++; const r0 = row;
      w.items.forEach(it => {
        const course = C.courseByCode[it.course]; const tag = kindTag(it.kind);
        const subj = (course ? course.code + ' ' + course.name : it.label) + (tag ? ' (' + tag + ')' : '') + (course && it.label !== course.short && !it.label.startsWith(course.short) ? ' - ' + it.label : '');
        setCell(ws, 'C' + row, latin(subj), { size: 10, h: 'left', bold: false });
        setCell(ws, 'D' + row, latin(it.classes), { size: 10, bold: false });
        setCell(ws, 'E' + row, it.hours, { size: 10, bold: false });
        row++;
      });
      setCell(ws, 'A' + r0, n, { size: 11 }); merge(ws, 'A' + r0, 'A' + (row - 1));
      setCell(ws, 'B' + r0, latin(w.name), { size: 11 }); merge(ws, 'B' + r0, 'B' + (row - 1));
      setCell(ws, 'F' + r0, w.plan.total, { size: 12, fill: w.max && w.plan.total > w.max ? FILL_CLASH : undefined }); merge(ws, 'F' + r0, 'F' + (row - 1));
    });
    // summary sheet
    const ss = wb.addWorksheet(safeSheetName('Workload summary', used), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    const hdr = ['SL', 'Code', 'Name', 'Theory', 'Tutorial', 'Lab', 'Project', 'Remedial', 'Others', 'Total (allotted)', 'Scheduled in TT', 'Max', 'Status'];
    [5, 8, 30, 9, 9, 9, 9, 9, 9, 12, 12, 7, 14].forEach((w, i) => { ss.getColumn(i + 1).width = w; });
    setCell(ss, 'A1', latin(data.meta.dept).toUpperCase() + ' - STAFF WORKLOAD SUMMARY (' + data.meta.term + ' ' + data.meta.ay + ')', { size: 13 }); ss.mergeCells(1, 1, 1, hdr.length);
    hdr.forEach((h, i) => { const c = ss.getCell(3, i + 1); c.value = h; style(c, { fill: FILL_HEAD, size: 11 }); });
    let r = 4;
    wl.filter(w => !w.external).forEach((w, i) => {
      const vals = [i + 1, w.code, latin(w.name), w.plan.L, w.plan.T, w.plan.P, w.plan.PJ, w.plan.R, w.plan.O, w.plan.total, w.scheduled, w.max || '', w.status];
      vals.forEach((v, j) => { const c = ss.getCell(r, j + 1); c.value = v; style(c, { size: 11, bold: j === 9, h: j === 2 ? 'left' : 'center', fill: (j === 12 && w.status !== 'OK') ? FILL_CLASH : undefined }); });
      r++;
    });
    return ws;
  }

  function addLabSheet(wb, data, placements, used) {
    const labs = data.rooms.filter(r => r.type === 'lab');
    const ws = wb.addWorksheet(safeSheetName('LAB', used), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getColumn(1).width = 12; ws.getColumn(2).width = 6; labs.forEach((_, i) => { ws.getColumn(i + 3).width = 18; });
    const c1 = ws.getCell(1, 1); c1.value = 'LAB TIME TABLE - ' + data.meta.term + ' SEMESTER ' + data.meta.ay; style(c1, { size: 13 }); ws.mergeCells(1, 1, 1, labs.length + 2);
    style(ws.getCell(2, 1), { fill: FILL_HEAD }); ws.getCell(2, 1).value = 'DAY';
    style(ws.getCell(2, 2), { fill: FILL_HEAD }); ws.getCell(2, 2).value = 'P';
    labs.forEach((l, i) => { const c = ws.getCell(2, i + 3); c.value = l.id; style(c, { fill: FILL_HEAD, size: 11 }); });
    const grids = labs.map(l => T.roomGrid(data, placements, l.id));
    let row = 3; const S = data.settings;
    for (let d = 0; d < S.days.length; d++) {
      const r0 = row;
      for (let p = 0; p < S.periods; p++) {
        const pc = ws.getCell(row, 2); pc.value = p + 1; style(pc, { size: 11 });
        labs.forEach((l, i) => {
          const it = grids[i][d][p]; const c = ws.getCell(row, i + 3);
          c.value = it ? latin(it.map(x => T.shortClassList(data, x.r.classes) + ' ' + x.r.label).join(' / ')) : '';
          style(c, { size: 9, bold: false, fill: it && it.length > 1 ? FILL_CLASH : undefined });
        });
        row++;
      }
      const dc = ws.getCell(r0, 1); dc.value = S.days[d].toUpperCase(); style(dc, { size: 11 }); ws.mergeCells(r0, 1, row - 1, 1);
    }
  }

  function addCheckSheet(wb, data, placements, used) {
    const v = T.validate(data, placements);
    const ws = wb.addWorksheet(safeSheetName('Clash check', used));
    ws.getColumn(1).width = 6; ws.getColumn(2).width = 16; ws.getColumn(3).width = 110;
    const t = ws.getCell('A1'); t.value = 'CLASH CHECK REPORT - generated ' + stamp(); style(t, { size: 13 }); ws.mergeCells('A1:C1');
    const rows = [['Class clashes', v.counts.CLASS], ['Staff clashes', v.counts.STAFF], ['Room / lab clashes', v.counts.ROOM], ['Hours not matching', v.counts.HOURS], ['Rule breaks (lunch, M/H/R)', v.counts.RULE], ['Warnings', v.soft.length]];
    let r = 3;
    rows.forEach(([k, n]) => { const a = ws.getCell(r, 2); a.value = k; style(a, { size: 11, h: 'left' }); ws.mergeCells(r, 1, r, 2); const b = ws.getCell(r, 3); b.value = n; style(b, { size: 11, h: 'left', fill: n ? FILL_CLASH : 'FFC6EFCE' }); r++; });
    r++;
    const h = ws.getCell(r, 1); h.value = '#'; style(h, { fill: FILL_HEAD }); const h2 = ws.getCell(r, 2); h2.value = 'Type'; style(h2, { fill: FILL_HEAD }); const h3 = ws.getCell(r, 3); h3.value = 'Detail'; style(h3, { fill: FILL_HEAD }); r++;
    const all = v.hard.map(x => ['Error', x]).concat(v.soft.map(x => ['Warning', x]));
    if (!all.length) { const c = ws.getCell(r, 3); c.value = 'No clashes and no warnings.'; style(c, { size: 11, h: 'left' }); }
    all.forEach(([lvl, x], i) => {
      const a = ws.getCell(r, 1); a.value = i + 1; style(a, { size: 10, bold: false });
      const b = ws.getCell(r, 2); b.value = lvl + ' - ' + x.type; style(b, { size: 10, bold: false });
      const c = ws.getCell(r, 3); c.value = latin(x.msg); style(c, { size: 10, bold: false, h: 'left' });
      r++;
    });
    return v;
  }

  function stamp() { const d = new Date(); const z = n => String(n).padStart(2, '0'); return `${z(d.getDate())}-${z(d.getMonth() + 1)}-${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}`; }

  function newWb(ExcelJS, data) { const wb = new ExcelJS.Workbook(); wb.creator = 'ASIET CSE Timetable Generator'; wb.created = new Date(); return wb; }

  async function classWorkbook(ExcelJS, data, placements, classIds) {
    const wb = newWb(ExcelJS, data); const used = new Set();
    data.classes.filter(c => !classIds || classIds.includes(c.id)).forEach(c => addClassSheet(wb, data, placements, c, used));
    return wb.xlsx.writeBuffer();
  }
  async function staffWorkbook(ExcelJS, data, placements, codes) {
    const wb = newWb(ExcelJS, data); const used = new Set();
    const ws = wb.addWorksheet(safeSheetName('STAFFWISE', used), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getColumn('A').width = 5; ws.getColumn('B').width = 17; for (let p = 0; p < data.settings.periods; p++) ws.getColumn(colL(2 + p)).width = 22;
    const list = codes || data.staff.filter(s => !s.external).map(s => s.code);
    addStaffBlocks(ws, data, placements, list, 2);
    return wb.xlsx.writeBuffer();
  }
  async function workloadWorkbook(ExcelJS, data, placements) {
    const wb = newWb(ExcelJS, data); const used = new Set();
    addWorkloadSheet(wb, data, placements, used);
    return wb.xlsx.writeBuffer();
  }
  async function fullWorkbook(ExcelJS, data, placements) {
    const wb = newWb(ExcelJS, data); const used = new Set();
    data.classes.forEach(c => addClassSheet(wb, data, placements, c, used));
    const ws = wb.addWorksheet(safeSheetName('STAFFWISE', used), { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getColumn('A').width = 5; ws.getColumn('B').width = 17; for (let p = 0; p < data.settings.periods; p++) ws.getColumn(colL(2 + p)).width = 22;
    addStaffBlocks(ws, data, placements, data.staff.filter(s => !s.external).map(s => s.code), 2);
    addWorkloadSheet(wb, data, placements, used);
    addLabSheet(wb, data, placements, used);
    addCheckSheet(wb, data, placements, used);
    return wb.xlsx.writeBuffer();
  }
  async function checkWorkbook(ExcelJS, data, placements) {
    const wb = newWb(ExcelJS, data); const used = new Set(); addCheckSheet(wb, data, placements, used); addLabSheet(wb, data, placements, used); return wb.xlsx.writeBuffer();
  }

  // ---------- data workbook (editable master data, re-importable) ----------
  const DATA_SHEETS = {
    Staff: ['Code', 'Name', 'Department', 'Max load', 'External', 'Unavailable (Day-Period, e.g. Mon-1 Tue-7)', 'Designation'],
    Rooms: ['Room', 'Type (class/lab/other)'],
    Classes: ['Id', 'Name', 'Semester', 'Division', 'Room', 'Timing profile', 'Program (BTECH/MTECH)', 'Filler for free periods'],
    Courses: ['Code', 'Short name', 'Course name', 'Semester', 'L', 'T', 'P', 'Credits', 'Note', 'R (project)', 'Program', 'Lab block', 'Labs needed', 'Remedial hours', 'Elective group'],
    Requirements: ['Id', 'Classes (ids, space separated)', 'Label shown in timetable', 'Course code', 'Kind (L/T/P/PJ/R/O)', 'Staff codes (space separated)', 'Hours per week', 'Block length', 'Fixed rooms (comma separated)', 'Labs needed', 'Preferred labs (comma separated)', 'Slot pool (MHR or blank)', 'Pool semesters', 'Fixed slots (yes/no)', 'Legend title (optional)', 'Allocation key'],
    'MHR slots': ['Semester', 'Day', 'Period'],
    Timings: ['Profile', 'Name', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'Fri P1', 'Fri P2', 'Fri P3', 'Fri P4', 'Fri P5', 'Fri P6', 'Fri P7', 'Break', 'Lunch', 'Lunch Fri'],
    Timetable: ['Requirement id', 'Day', 'Period', 'Length', 'Rooms (comma separated)', 'Staff for this session (optional)', 'Locked (yes/no)'],
    Settings: ['Key', 'Value']
  };
  const dayShort = (data, d) => data.settings.days[d].slice(0, 3);
  function parseSlots(data, s) {
    return String(s || '').split(/[\s;]+/).filter(Boolean).map(t => { const m = /^([A-Za-z]{3})[^\d]*(\d)$/.exec(t); if (!m) return null; const d = data.settings.days.findIndex(x => x.slice(0, 3).toLowerCase() === m[1].toLowerCase()); return d >= 0 ? [d, +m[2] - 1] : null; }).filter(Boolean);
  }
  async function dataWorkbook(ExcelJS, data, placements) {
    const wb = newWb(ExcelJS, data);
    const add = (name, rows) => {
      const ws = wb.addWorksheet(name); ws.addRow(DATA_SHEETS[name]); ws.getRow(1).font = { bold: true }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL_HEAD } };
      rows.forEach(r => ws.addRow(r)); ws.columns.forEach((c, i) => { c.width = Math.min(48, Math.max(10, DATA_SHEETS[name][i] ? DATA_SHEETS[name][i].length + 2 : 12)); });
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    };
    add('Staff', data.staff.map(s => [s.code, s.name, s.dept || '', s.external ? '' : (s.maxLoad || ''), s.external ? 'yes' : '', (s.unavail || []).map(([d, p]) => dayShort(data, d) + '-' + (p + 1)).join(' '), s.designation || '']));
    add('Rooms', data.rooms.map(r => [r.id, r.type]));
    add('Classes', data.classes.map(c => [c.id, c.name, c.sem, c.div, c.room, c.profile, c.program, c.filler || '']));
    add('Courses', (data.courses || []).map(c => [c.code, c.short, c.name, c.sem, c.L, c.T, c.P, c.credits || '', c.note || '', c.R || 0, c.program || 'BTECH', c.labBlock || '', c.labs || '', c.remedial || 0, c.group || '']));
    add('Requirements', data.reqs.map(r => [r.id, r.classes.join(' '), r.label, r.course, r.kind, r.staff.join(' '), r.hours, r.block, r.rooms ? r.rooms.fixed.join(', ') : '', r.rooms ? r.rooms.any : '', r.rooms ? (r.rooms.pref || []).join(', ') : '', r.pool || '', (r.poolSems || []).join(' '), r.fixed ? 'yes' : '', r.title || '', r.alloc || '']));
    const mhr = []; Object.keys(data.pools || {}).forEach(sem => (data.pools[sem].MHR || []).forEach(([d, p]) => mhr.push([+sem, dayShort(data, d), p + 1])));
    add('MHR slots', mhr);
    add('Timings', Object.keys(data.profiles).map(k => { const p = data.profiles[k]; return [k, p.name].concat(p.times, p.fri || [], [p.brk, p.lunch, p.lunchFri]); }));
    add('Timetable', (placements || []).map(p => [p.req, dayShort(data, p.d), p.p + 1, p.len, (p.rooms || []).join(', '), (p.staff || []).join(' '), p.locked ? 'yes' : '']));
    const S = data.settings;
    add('Settings', [['College', data.meta.college], ['Department', data.meta.dept], ['Academic year', data.meta.ay], ['Term (ODD/EVEN)', data.meta.term], ['Days', S.days.join(', ')], ['Periods per day', S.periods], ['Break after period', S.breakAfter], ['Lunch after period', S.lunchAfter], ['Default max load', S.defaultMaxLoad], ['Max hours per staff per day', S.maxStaffPerDay], ['Max consecutive hours per staff', S.maxStaffConsecutive], ['Theory hours of a course per day', S.theoryPerDay], ['Labs per class per day', S.labPerDay], ['Lab pool', (S.labPool || []).join(', ')]]);
    return wb.xlsx.writeBuffer();
  }

  function cellStr(c) {
    let v = c && c.value; if (v == null) return '';
    if (typeof v === 'object') { if (v.richText) v = v.richText.map(x => x.text).join(''); else if (v.text != null) v = v.text; else if (v.result != null) v = v.result; else if (v instanceof Date) v = v.toISOString(); else v = String(v); }
    return String(v).trim();
  }
  function sheetRows(ws) { const out = []; ws.eachRow((row, i) => { if (i === 1) return; const vals = []; for (let c = 1; c <= row.cellCount; c++) vals.push(cellStr(row.getCell(c))); if (vals.some(x => x)) out.push(vals); }); return out; }
  const splitList = (s, sep) => String(s || '').split(sep || /[\s,]+/).map(x => x.trim()).filter(Boolean);
  const yes = s => /^(y|yes|true|1)$/i.test(String(s).trim());

  function toBuf(b) { const u = (b instanceof Uint8Array) ? b : new Uint8Array(b); const c = new Uint8Array(u.length); c.set(u); return c.buffer; }
  async function importDataWorkbook(ExcelJS, buffer, base) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(toBuf(buffer));
    const need = ['Staff', 'Classes', 'Requirements'];
    const missing = need.filter(n => !wb.getWorksheet(n));
    if (missing.length) throw new Error('This workbook is not a timetable data workbook. Missing sheets: ' + missing.join(', ') + '. Use "Export data workbook" to get the template.');
    const data = T.clone(base); const warn = [];
    const g = n => wb.getWorksheet(n);
    const st = g('Settings');
    if (st) {
      const kv = {}; sheetRows(st).forEach(r => { kv[r[0]] = r[1]; });
      if (kv['College']) data.meta.college = kv['College']; if (kv['Department']) data.meta.dept = kv['Department'];
      if (kv['Academic year']) data.meta.ay = kv['Academic year']; if (kv['Term (ODD/EVEN)']) data.meta.term = kv['Term (ODD/EVEN)'].toUpperCase();
      if (kv['Days']) data.settings.days = splitList(kv['Days'], /\s*,\s*/);
      const num = (k, f) => { if (kv[k] !== undefined && kv[k] !== '' && !isNaN(+kv[k])) data.settings[f] = +kv[k]; };
      num('Periods per day', 'periods'); num('Break after period', 'breakAfter'); num('Lunch after period', 'lunchAfter'); num('Default max load', 'defaultMaxLoad');
      num('Max hours per staff per day', 'maxStaffPerDay'); num('Max consecutive hours per staff', 'maxStaffConsecutive'); num('Theory hours of a course per day', 'theoryPerDay'); num('Labs per class per day', 'labPerDay');
      if (kv['Lab pool']) data.settings.labPool = splitList(kv['Lab pool'], /\s*,\s*/);
    }
    data.staff = sheetRows(g('Staff')).map(r => ({ code: r[0], name: r[1] || r[0], dept: r[2] || '', maxLoad: +r[3] || 0, external: yes(r[4]) || undefined, unavail: parseSlots(data, r[5]), designation: r[6] || '' })).filter(s => s.code);
    data.staff.forEach(s => { if (!s.external) delete s.external; if (!s.unavail.length) delete s.unavail; if (!s.designation) delete s.designation; });
    if (g('Rooms')) data.rooms = sheetRows(g('Rooms')).map(r => ({ id: r[0], type: (r[1] || 'class').toLowerCase() })).filter(r => r.id);
    data.classes = sheetRows(g('Classes')).map(r => ({ id: r[0], name: r[1] || r[0], sem: +r[2] || 0, div: r[3] || '', room: r[4] || '', profile: r[5] || 'HIGHER', program: (r[6] || 'BTECH').toUpperCase(), filler: r[7] || '' })).filter(c => c.id);
    if (g('Courses')) data.courses = sheetRows(g('Courses')).map(r => { const c = { code: r[0], short: r[1] || r[0], name: r[2] || r[0], sem: +r[3] || 0, L: +r[4] || 0, T: +r[5] || 0, P: +r[6] || 0, credits: r[7] || '', note: r[8] || '' }; if (r.length > 9) { c.R = +r[9] || 0; c.program = (r[10] || 'BTECH').toUpperCase(); if (+r[11]) c.labBlock = +r[11]; if (+r[12]) c.labs = +r[12]; c.remedial = +r[13] || 0; if (r[14]) c.group = r[14]; } return c; }).filter(c => c.code);
    data.reqs = sheetRows(g('Requirements')).map((r, i) => {
      const fixed = splitList(r[8], /\s*,\s*/), any = +r[9] || 0, pref = splitList(r[10], /\s*,\s*/);
      const q = { id: r[0] || ('R' + (i + 1)), classes: splitList(r[1]), label: r[2] || r[3] || 'Untitled', course: r[3] || '', kind: (r[4] || 'L').toUpperCase(), staff: splitList(r[5]), hours: +r[6] || 1, block: +r[7] || 1, cur: [] };
      if (fixed.length || any) q.rooms = { fixed, any, pref };
      if (r[11]) q.pool = r[11].toUpperCase(); const ps = splitList(r[12]).map(Number).filter(Boolean); if (ps.length) q.poolSems = ps;
      if (yes(r[13])) q.fixed = true;
      if (r[14]) q.title = r[14]; if (r[15]) q.alloc = r[15];
      return q;
    });
    data.courses = data.courses || [];
    data.reqs.forEach(r => { if (r.course && !data.courses.some(c => c.code === r.course)) data.courses.push({ code: r.course, short: r.label, name: r.label, sem: 0, L: 0, T: 0, P: 0 }); });
    if (g('MHR slots')) {
      const pools = {}; sheetRows(g('MHR slots')).forEach(r => { const d = data.settings.days.findIndex(x => x.slice(0, 3).toLowerCase() === String(r[1]).slice(0, 3).toLowerCase()); const p = +r[2] - 1; if (d < 0 || !(p >= 0)) return; (pools[String(+r[0])] = pools[String(+r[0])] || { MHR: [] }).MHR.push([d, p]); });
      data.pools = pools;
    }
    if (g('Timings')) {
      const prof = {}; sheetRows(g('Timings')).forEach(r => { if (!r[0]) return; prof[r[0]] = { name: r[1] || r[0], times: r.slice(2, 9), fri: r.slice(9, 16).filter(Boolean), brk: r[16] || '', lunch: r[17] || '', lunchFri: r[18] || '' }; });
      if (Object.keys(prof).length) data.profiles = prof;
    }
    let placements = null;
    if (g('Timetable')) {
      placements = sheetRows(g('Timetable')).map(r => {
        const d = data.settings.days.findIndex(x => x.slice(0, 3).toLowerCase() === String(r[1]).slice(0, 3).toLowerCase());
        const o = { req: r[0], d, p: +r[2] - 1, len: +r[3] || 1 };
        const rm = splitList(r[4], /\s*,\s*/); if (rm.length) o.rooms = rm; const sf = splitList(r[5]); if (sf.length) o.staff = sf; if (yes(r[6])) o.locked = true;
        return o;
      }).filter(p => p.d >= 0 && p.p >= 0 && data.reqs.some(r => r.id === p.req));
    }
    const errs = T.checkData(data);
    return { data, placements, errors: errs, warnings: warn };
  }

  // ---------- department Subject Allocation sheet -> allotted hours per staff ----------
  function normName(s) { return String(s || '').toLowerCase().replace(/\b(dr|ms|mr|mrs|prof)\b\.?/g, '').replace(/[^a-z]/g, ''); }
  async function importAllocation(ExcelJS, buffer, data) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(toBuf(buffer));
    const ws = wb.worksheets[0];
    let hdrRow = 0, cName = 0, cHours = 0, cTotal = 0, cSubj = 0, cClass = 0;
    ws.eachRow((row, i) => {
      if (hdrRow) return;
      for (let c = 1; c <= row.cellCount; c++) {
        const v = cellStr(row.getCell(c)).toUpperCase();
        if (v === 'NAME') cName = c; if (v.startsWith('NO. OF HOURS')) cHours = c; if (v.startsWith('TOTAL')) cTotal = c; if (v === 'SUBJECT') cSubj = c; if (v === 'CLASS') cClass = c;
      }
      if (cName && cHours) hdrRow = i;
    });
    if (!hdrRow) throw new Error('Could not find the NAME and NO. OF HOURS columns in the first sheet.');
    const totals = {}, items = {}; let cur = null;
    ws.eachRow((row, i) => {
      if (i <= hdrRow) return;
      const nm = cellStr(row.getCell(cName)); if (nm) cur = nm;
      if (!cur) return;
      const h = +cellStr(row.getCell(cHours)) || 0;
      totals[cur] = (totals[cur] || 0) + h;
      (items[cur] = items[cur] || []).push({ subject: cellStr(row.getCell(cSubj)), cls: cellStr(row.getCell(cClass)), hours: h });
    });
    const byCode = {}, unmatched = [];
    Object.keys(totals).forEach(nm => {
      const n = normName(nm);
      const s = data.staff.find(x => normName(x.name) === n) || data.staff.find(x => { const m = normName(x.name); return m && (m.includes(n) || n.includes(m)); });
      if (s) byCode[s.code] = totals[nm]; else unmatched.push(nm);
    });
    return { totals: byCode, unmatched, items };
  }

  // ===================== PDF =====================
  function pdfDoc(jsPDF, orient) { const doc = new jsPDF({ orientation: orient || 'landscape', unit: 'mm', format: 'a4' }); doc.setFont('times', 'bold'); return doc; }
  function pdfTitle(doc, lines, y) {
    const W = doc.internal.pageSize.getWidth();
    lines.forEach((t, i) => { doc.setFont('times', 'bold'); doc.setFontSize(i === 0 ? 13 : 11); doc.text(latin(t), W / 2, y + i * 5.5, { align: 'center' }); });
    return y + lines.length * 5.5;
  }
  function classPage(doc, autoTable, data, placements, cls) {
    const S = data.settings, prof = profileOf(data, cls), M = data.meta;
    let y = pdfTitle(doc, [M.college.toUpperCase(), M.dept.toUpperCase(), `ACADEMIC YEAR ${M.ay} ${M.term} SEMESTER - CLASS TIME TABLE`], 10);
    doc.setFontSize(11); doc.text(latin(`Class :- ${cls.name}`), 12, y + 2); doc.text(latin(`Room No :- ${cls.room || ''}`), doc.internal.pageSize.getWidth() - 12, y + 2, { align: 'right' });
    const grid = T.classGrid(data, placements, cls.id);
    const headRow = (times, lunchT) => {
      const r = [{ content: 'DAY / TIME', styles: { fontStyle: 'bold' } }];
      for (let p = 0; p < S.periods; p++) {
        r.push({ content: 'Period ' + (p + 1) + '\n' + (times[p] || '') });
        if (p + 1 === S.breakAfter) r.push({ content: 'B\nR\nE\nA\nK', styles: { fontSize: 5.5 } });
        if (p + 1 === S.lunchAfter) r.push({ content: 'LUNCH\n' + (lunchT || '').replace('-', '-\n'), styles: { fontSize: 5.5 } });
      }
      return r.map(c => Object.assign(c, { styles: Object.assign({ fillColor: [204, 192, 217], fontStyle: 'bold', halign: 'center' }, c.styles || {}) }));
    };
    const body = []; const clashCells = [];
    const dayRow = (d) => {
      const r = [{ content: S.days[d], styles: { fontStyle: 'bold' } }];
      let p = 0;
      while (p < S.periods) {
        const items = grid[d][p];
        if (items && items.length === 1 && items[0].start && items[0].len > 1) {
          const it = items[0];
          const segs = segments(S, p, it.len);
          segs.forEach(([a, b], si) => {
            r.push({ content: latin(joinItems(data, items, false)), colSpan: b - a + 1, styles: { fillColor: it.r.kind === 'P' ? [234, 241, 221] : undefined } });
            if (b + 1 === S.breakAfter) r.push({ content: '', _brk: true });
            if (b + 1 === S.lunchAfter) r.push({ content: '', _lun: true });
          });
          p += it.len; continue;
        }
        const txt = items ? latin(joinItems(data, items, false)) : (cls.filler || '');
        r.push({ content: txt, styles: items && items.length > 1 ? { fillColor: [255, 199, 206] } : {} });
        if (p + 1 === S.breakAfter) r.push({ content: '', _brk: true });
        if (p + 1 === S.lunchAfter) r.push({ content: '', _lun: true });
        p++;
      }
      return r;
    };
    const normal = [], fri = [];
    S.days.forEach((x, d) => ((/^fri/i.test(x) && prof.fri && prof.fri.length) ? fri : normal).push(d));
    normal.forEach(d => body.push(dayRow(d)));
    if (fri.length) { body.push(headRow(prof.fri, prof.lunchFri)); fri.forEach(d => body.push(dayRow(d))); }
    const nCols = S.periods + 3;
    const W = doc.internal.pageSize.getWidth();
    const pw = (W - 24 - 22 - 16) / S.periods;
    const colStyles = { 0: { cellWidth: 22, fontStyle: 'bold' } };
    let ci = 1; for (let p = 0; p < S.periods; p++) { colStyles[ci++] = { cellWidth: pw }; if (p + 1 === S.breakAfter) colStyles[ci++] = { cellWidth: 7 }; if (p + 1 === S.lunchAfter) colStyles[ci++] = { cellWidth: 9 }; }
    autoTable(doc, {
      startY: y + 5, head: [headRow(prof.times, prof.lunch)], body, theme: 'grid', margin: { left: 12, right: 12 },
      styles: { font: 'times', fontSize: 8, cellPadding: 1.2, halign: 'center', valign: 'middle', lineColor: [60, 60, 60], lineWidth: 0.2, textColor: [0, 0, 0], minCellHeight: 13 },
      headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0] }, columnStyles: colStyles,
      didParseCell: (h) => { if (h.cell.raw && (h.cell.raw._brk || h.cell.raw._lun)) h.cell.styles.fillColor = [204, 192, 217]; }
    });
    let y2 = doc.lastAutoTable.finalY + 4;
    const leg = legendRows(data, cls.id).map(L => [latin(L.subject), L.code, latin(L.names), L.codes]);
    autoTable(doc, {
      startY: y2, head: [['SUBJECT NAME', 'SUBJECT CODE', 'STAFF NAME', 'STAFF CODE']], body: leg, theme: 'grid', margin: { left: 12, right: 12 },
      styles: { font: 'times', fontSize: 7, cellPadding: 0.8, textColor: [0, 0, 0], lineColor: [60, 60, 60], lineWidth: 0.15 },
      headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0], fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 100 }, 1: { cellWidth: 24 }, 3: { cellWidth: 30 } }
    });
    let y3 = doc.lastAutoTable.finalY + 12;
    const H = doc.internal.pageSize.getHeight();
    if (y3 > H - 8) { doc.addPage(); y3 = 20; }
    doc.setFont('times', 'bold'); doc.setFontSize(10);
    doc.text('TT Coordinator', 20, y3); doc.text('HOD', W / 2, y3, { align: 'center' }); doc.text('PRINCIPAL', W - 20, y3, { align: 'right' });
  }
  function staffPage(doc, autoTable, data, placements, code, y0) {
    const S = data.settings; const C = T.ctx(data); const s = C.staffByCode[code];
    const wl = T.workload(data, placements).find(w => w.code === code);
    const W = doc.internal.pageSize.getWidth();
    doc.setFont('times', 'bold'); doc.setFontSize(11);
    doc.text(latin(data.meta.dept.toUpperCase()), W / 2, y0, { align: 'center' });
    doc.setFontSize(10);
    doc.text(latin(`Name of Staff : ${s.name} (${code})`), 12, y0 + 6);
    doc.text(`Hours / week : ${wl ? wl.scheduled : 0}`, W - 12, y0 + 6, { align: 'right' });
    const grid = T.staffGrid(data, placements, code);
    const profs = Object.keys(data.profiles).filter(pid => data.classes.some(c => c.profile === pid));
    const head = [[{ content: 'Day', styles: { cellWidth: 22 } }].concat([...Array(S.periods)].map((_, p) => 'Period ' + (p + 1)))];
    const timeRows = fri => profs.map(pid => { const pr = data.profiles[pid]; const t = (fri && pr.fri && pr.fri.length) ? pr.fri : pr.times; return [{ content: 'TIME (' + (pid === 'FIRST' ? '1st yr' : pid === 'HIGHER' ? 'Higher' : pr.name) + ')', styles: { fontSize: 6.5, fillColor: [216, 216, 216] } }].concat(t.map(x => ({ content: x || '', styles: { fontSize: 6.5, fillColor: [216, 216, 216] } }))); });
    const body = timeRows(false);
    S.days.forEach((dn, d) => {
      if (/^fri/i.test(dn)) body.push(...timeRows(true));
      body.push([{ content: dn, styles: { fontStyle: 'bold' } }].concat([...Array(S.periods)].map((_, p) => { const it = grid[d][p]; return { content: it ? latin(joinItems(data, it, true)) : '', styles: it && it.length > 1 ? { fillColor: [255, 199, 206] } : {} }; })));
    });
    const cw = { 0: { cellWidth: 22 } }; const pwid = (W - 24 - 22) / S.periods; for (let p = 1; p <= S.periods; p++) cw[p] = { cellWidth: pwid };
    autoTable(doc, { startY: y0 + 9, head, body, theme: 'grid', margin: { left: 12, right: 12 }, columnStyles: cw,
      styles: { font: 'times', fontSize: 7, cellPadding: 1, halign: 'center', valign: 'middle', textColor: [0, 0, 0], lineColor: [60, 60, 60], lineWidth: 0.15, minCellHeight: 8 },
      headStyles: { fillColor: [216, 216, 216], textColor: [0, 0, 0], fontStyle: 'bold' } });
    return doc.lastAutoTable.finalY;
  }

  function classPdf(jsPDF, autoTable, data, placements, classIds) {
    const doc = pdfDoc(jsPDF, 'landscape'); let first = true;
    data.classes.filter(c => !classIds || classIds.includes(c.id)).forEach(c => { if (!first) doc.addPage(); first = false; classPage(doc, autoTable, data, placements, c); });
    return doc.output('arraybuffer');
  }
  function staffPdf(jsPDF, autoTable, data, placements, codes) {
    const doc = pdfDoc(jsPDF, 'portrait'); const H = doc.internal.pageSize.getHeight();
    const list = codes || data.staff.filter(s => !s.external).map(s => s.code);
    let y = 12, onPage = 0;
    list.forEach((code, i) => {
      if (onPage === 2) { doc.addPage(); y = 12; onPage = 0; }
      const end = staffPage(doc, autoTable, data, placements, code, y);
      onPage++; y = Math.max(end + 14, H / 2 + 6);
    });
    return doc.output('arraybuffer');
  }
  function workloadPdf(jsPDF, autoTable, data, placements) {
    const doc = pdfDoc(jsPDF, 'landscape');
    const y = pdfTitle(doc, [data.meta.college.toUpperCase(), data.meta.dept.toUpperCase(), `STAFF WORKLOAD - ${data.meta.term} SEMESTER (AY ${data.meta.ay})`], 12);
    const wl = T.workload(data, placements).filter(w => !w.external);
    autoTable(doc, { startY: y + 3, head: [['SL', 'Code', 'Name', 'Theory', 'Tutorial', 'Lab', 'Project', 'Remedial', 'Others', 'Total', 'Scheduled', 'Max', 'Status']],
      body: wl.map((w, i) => [i + 1, w.code, latin(w.name), w.plan.L, w.plan.T, w.plan.P, w.plan.PJ, w.plan.R, w.plan.O, w.plan.total, w.scheduled, w.max || '', w.status]),
      theme: 'grid', styles: { font: 'times', fontSize: 9, halign: 'center', textColor: [0, 0, 0], lineColor: [60, 60, 60], lineWidth: 0.15, cellPadding: 1.2 }, headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0] },
      columnStyles: { 2: { halign: 'left', cellWidth: 60 } },
      didParseCell: h => { if (h.section === 'body' && h.column.index === 12 && h.cell.raw !== 'OK') h.cell.styles.fillColor = [255, 199, 206]; } });
    doc.addPage();
    const y2 = pdfTitle(doc, [`SUBJECT ALLOCATION & WORKLOAD - ${data.meta.term} SEMESTER (AY ${data.meta.ay})`], 12);
    const C = T.ctx(data); const body = [];
    wl.filter(w => w.items.length).forEach((w, n) => {
      w.items.forEach((it, k) => {
        const course = C.courseByCode[it.course]; const tag = kindTag(it.kind);
        const subj = (course ? course.code + ' ' + course.name : it.label) + (tag ? ' (' + tag + ')' : '');
        const row = [];
        if (k === 0) { row.push({ content: n + 1, rowSpan: w.items.length }); row.push({ content: latin(w.name), rowSpan: w.items.length }); }
        row.push(latin(subj), latin(it.classes), it.hours);
        if (k === 0) row.push({ content: w.plan.total, rowSpan: w.items.length, styles: { fontStyle: 'bold' } });
        body.push(row);
      });
    });
    autoTable(doc, { startY: y2 + 2, head: [['SL. NO', 'NAME', 'SUBJECT', 'CLASS', 'HOURS', 'TOTAL']], body, theme: 'grid',
      styles: { font: 'times', fontSize: 8, textColor: [0, 0, 0], lineColor: [60, 60, 60], lineWidth: 0.15, cellPadding: 0.9, valign: 'middle' }, headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0] },
      columnStyles: { 0: { cellWidth: 12, halign: 'center' }, 1: { cellWidth: 48 }, 3: { cellWidth: 45 }, 4: { cellWidth: 16, halign: 'center' }, 5: { cellWidth: 16, halign: 'center' } } });
    return doc.output('arraybuffer');
  }
  function checkPdf(jsPDF, autoTable, data, placements) {
    const doc = pdfDoc(jsPDF, 'portrait'); const v = T.validate(data, placements);
    const y = pdfTitle(doc, [data.meta.dept.toUpperCase(), 'CLASH CHECK REPORT', 'Generated ' + stamp()], 14);
    autoTable(doc, { startY: y + 3, head: [['Check', 'Count']], body: [['Class clashes', v.counts.CLASS], ['Staff clashes', v.counts.STAFF], ['Room / lab clashes', v.counts.ROOM], ['Hours not matching', v.counts.HOURS], ['Rule breaks (lunch, M/H/R)', v.counts.RULE], ['Warnings', v.soft.length]],
      theme: 'grid', styles: { font: 'times', fontSize: 10, textColor: [0, 0, 0] }, headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0] }, columnStyles: { 1: { halign: 'center', cellWidth: 25 } }, margin: { left: 40, right: 40 },
      didParseCell: h => { if (h.section === 'body' && h.column.index === 1) h.cell.styles.fillColor = h.cell.raw ? [255, 199, 206] : [198, 239, 206]; } });
    const rows = v.hard.map(x => ['Error', x.type, latin(x.msg)]).concat(v.soft.map(x => ['Warning', x.type, latin(x.msg)]));
    autoTable(doc, { startY: doc.lastAutoTable.finalY + 6, head: [['Level', 'Type', 'Detail']], body: rows.length ? rows : [['', '', 'No clashes and no warnings.']], theme: 'grid',
      styles: { font: 'times', fontSize: 8, textColor: [0, 0, 0], cellPadding: 1 }, headStyles: { fillColor: [204, 192, 217], textColor: [0, 0, 0] }, columnStyles: { 0: { cellWidth: 16 }, 1: { cellWidth: 20 } } });
    return doc.output('arraybuffer');
  }
  function fullPdf(jsPDF, autoTable, data, placements) {
    const doc = pdfDoc(jsPDF, 'landscape'); let first = true;
    data.classes.forEach(c => { if (!first) doc.addPage(); first = false; classPage(doc, autoTable, data, placements, c); });
    const list = data.staff.filter(s => !s.external).map(s => s.code);
    const H = () => doc.internal.pageSize.getHeight();
    for (let i = 0; i < list.length; i++) { doc.addPage('a4', 'landscape'); staffPage(doc, autoTable, data, placements, list[i], 12); }
    return doc.output('arraybuffer');
  }

  const api = { classWorkbook, staffWorkbook, workloadWorkbook, fullWorkbook, checkWorkbook, dataWorkbook, importDataWorkbook, importAllocation, classPdf, staffPdf, workloadPdf, checkPdf, fullPdf, legendRows, cellText, latin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TTExport = api;
})(typeof window !== 'undefined' ? window : globalThis);
