/* ÜL-Stunden – Übungsleiter-Abrechnung
   Alle Daten bleiben im Speicher dieses Geräts (localStorage). Kein Server. */
{
'use strict';

const KEY = 'ul-stunden-v1';
const MONATE = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const WT = ['So','Mo','Di','Mi','Do','Fr','Sa'];
const inClaude = !!(self.claude && self.claude.use);
const $ = id => document.getElementById(id);

/* ---------- Speicher ---------- */
let canStore = true;
function load() {
  try { const s = localStorage.getItem(KEY); if (s) return JSON.parse(s); }
  catch (e) { canStore = false; }
  return null;
}
let S = load() || { profile: null, entries: [], sig: '', sent: {} };
S.entries ||= []; S.sent ||= {};
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { canStore = false; }
}
// Reste des früheren Admin-Bereichs und der Anmeldung vom Gerät entfernen
if ('reg' in S || 'anm' in S) { delete S.reg; delete S.anm; save(); }
try { localStorage.removeItem('ul-stunden-admin'); } catch (e) {}
function askPersist() { try { navigator.storage?.persist?.(); } catch (e) {} }

/* ---------- Hilfen ---------- */
const pad = n => String(n).padStart(2, '0');
const isoOf = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => isoOf(new Date());
const fmtH = min => (Math.round(min / 60 * 100) / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 });
const fmtEur = v => v.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const fmtDate = s => { const d = parseIso(s); return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear(); };
const toMin = t => { if (!t) return NaN; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const parseSatz = s => { const v = parseFloat(String(s).replace(/\s|€/g, '').replace(',', '.')); return isFinite(v) && v >= 0 ? v : 0; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const qOf = iso => { const d = parseIso(iso); return { y: d.getFullYear(), q: Math.floor(d.getMonth() / 3) + 1 }; };
const qKey = Q => Q.y + '-Q' + Q.q;
const qName = Q => Q.q + '. Quartal ' + Q.y;
const qMonths = Q => [0, 1, 2].map(i => (Q.q - 1) * 3 + i);
const qShift = (Q, n) => { let i = Q.y * 4 + (Q.q - 1) + n; return { y: Math.floor(i / 4), q: i % 4 + 1 }; };
const inQ = (e, Q) => { const x = qOf(e.date); return x.y === Q.y && x.q === Q.q; };

const ROLLEN = { trainer: 'Übungsleiter/in', assistent: 'Assistenz-Übungsleiter/in' };
// Profile aus älteren Versionen haben keine Funktion: am Stundensatz erkennen
const rolle = () => ROLLEN[S.profile?.rolle] ? S.profile.rolle : parseSatz(S.profile?.satz ?? 13) === 6.5 ? 'assistent' : 'trainer';

/* ---------- Stundensätze: Datei saetze.json neben der App, gültig je ab Quartal ---------- */
const SKEY = 'ul-stunden-saetze';
let SAETZE = [{ ab: '2027-Q1', trainer: 13, assistent: 6.5 }];
const okSatz = v => typeof v === 'number' && v > 0 && v <= 100;
function takeSaetze(d) {
  const l = d?.saetze;
  if (!Array.isArray(l) || !l.length || !l.every(x => /^\d{4}-Q[1-4]$/.test(x?.ab) && okSatz(x.trainer) && okSatz(x.assistent))) return false;
  const neu = l.map(x => ({ ab: x.ab, trainer: x.trainer, assistent: x.assistent })).sort((a, b) => a.ab.localeCompare(b.ab));
  if (JSON.stringify(neu) === JSON.stringify(SAETZE)) return false;
  SAETZE = neu; return true;
}
try { takeSaetze(JSON.parse(localStorage.getItem(SKEY))); } catch (e) {}
const satzAt = (Q, r) => (SAETZE.filter(x => x.ab <= qKey(Q)).pop() || SAETZE[0])[r];
// Gesendete Quartale behalten Satz und Funktion vom Tag des Sendens
const rolleQ = Q => ROLLEN[S.sent[qKey(Q)]?.rolle] ? S.sent[qKey(Q)].rolle : rolle();
const satzQ = Q => okSatz(S.sent[qKey(Q)]?.satz) ? S.sent[qKey(Q)].satz : satzAt(Q, rolle());
async function loadSaetze() {
  if (inClaude) return;
  try {
    const r = await fetch('./saetze.json', { cache: 'no-cache' });
    if (!r.ok || !takeSaetze(await r.json())) return;
    try { localStorage.setItem(SKEY, JSON.stringify({ saetze: SAETZE })); } catch (e) {}
    fillRollen();
    if (!$('v-start').classList.contains('hidden')) renderStart();
    if (!$('v-abr').classList.contains('hidden')) renderAbr();
  } catch (e) {}
}
function fillRollen() {
  const Q = clampQ(qOf(today()));
  ['sRolle', 'mRolle'].forEach(id => [...$(id).options].forEach(o => { if (ROLLEN[o.value]) o.textContent = ROLLEN[o.value] + ': ' + fmtEur(satzAt(Q, o.value)); }));
}

/* ---------- Feiertage Rheinland-Pfalz (+ Tage aus dem Formular) ---------- */
const holiCache = {};
function holidays(y) {
  if (holiCache[y]) return holiCache[y];
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4,
    f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
    i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    mon = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const ostern = new Date(y, mon - 1, day);
  const off = n => { const x = new Date(ostern); x.setDate(x.getDate() + n); return isoOf(x); };
  const fix = (mo, da) => y + '-' + pad(mo) + '-' + pad(da);
  return holiCache[y] = {
    [fix(1, 1)]: 'Neujahr', [off(-48)]: 'Rosenmontag', [off(-2)]: 'Karfreitag', [off(1)]: 'Ostermontag',
    [fix(5, 1)]: 'Tag der Arbeit', [off(39)]: 'Christi Himmelfahrt', [off(50)]: 'Pfingstmontag',
    [off(60)]: 'Fronleichnam', [fix(10, 3)]: 'Tag der Dt. Einheit', [fix(11, 1)]: 'Allerheiligen',
    [fix(12, 24)]: 'Heiligabend', [fix(12, 25)]: '1. Weihnachtstag', [fix(12, 26)]: '2. Weihnachtstag', [fix(12, 31)]: 'Silvester'
  };
}
const holi = iso => holidays(parseIso(iso).getFullYear())[iso] || '';

/* ---------- Ansichten ---------- */
// Die App startet mit dem Abrechnungsjahr 2027 (frühere Quartale werden nicht angezeigt).
const START = { y: 2027, q: 1 };
const qNum = Q => Q.y * 4 + Q.q;
const clampQ = Q => qNum(Q) < qNum(START) ? { ...START } : Q;
let viewQ = clampQ(qOf(today()));
const views = ['setup', 'start', 'abr', 'mehr'];
function show(v) {
  views.forEach(x => $('v-' + x).classList.toggle('hidden', x !== v));
  $('nav').classList.toggle('hidden', v === 'setup');
  document.querySelectorAll('nav button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (b4(v)) b4(v)();
  scrollTo(0, 0);
}
const b4 = v => ({ start: renderStart, abr: renderAbr, mehr: renderMehr })[v];
document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));

function header() {
  const p = S.profile;
  $('hdrSub').textContent = p ? (p.name + ' · Abteilung ' + (p.abt || '')) : 'Übungsleiter-Abrechnung';
}

/* ---------- Ersteinrichtung ---------- */
$('setupForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('sName').value.trim();
  if (!name) { $('sName').focus(); return; }
  const r = $('sRolle').value;
  if (!ROLLEN[r]) { $('sRolle').focus(); return; }
  S.profile = { name, abt: $('sAbt').value.trim(), ort: $('sOrt').value.trim(), rolle: r };
  save(); askPersist(); header(); show('start');
});

/* ---------- Eintragen ---------- */
function quarterEntries(Q) {
  return S.entries.filter(e => inQ(e, Q)).sort((a, b) => (a.date + a.von).localeCompare(b.date + b.von));
}
function monthMin(Q) {
  const ms = qMonths(Q), r = [0, 0, 0];
  quarterEntries(Q).forEach(e => { r[ms.indexOf(parseIso(e.date).getMonth())] += e.min; });
  return r;
}

function renderStart() {
  $('qTitle').textContent = qName(viewQ);
  $('qPrev').disabled = qNum(viewQ) <= qNum(START);
  const mm = monthMin(viewQ), tot = mm[0] + mm[1] + mm[2], max = Math.max(...mm, 60);
  $('hTot').textContent = fmtH(tot);
  $('hEur').textContent = '= ' + fmtEur(tot / 60 * satzQ(viewQ));
  const curM = new Date().getMonth(), curQ = qKey(qOf(today())) === qKey(viewQ);
  $('hBars').innerHTML = qMonths(viewQ).map((m, i) =>
    `<button type="button" data-m="${m}" aria-label="${MONATE[m]}: ${fmtH(mm[i])} Stunden. Training eintragen" class="${curQ && m === curM ? 'cur' : ''}"><small>${fmtH(mm[i])} Std</small><i style="height:${Math.round(mm[i] / max * 70)}%"></i>${MONATE[m]}</button>`).join('');
  $('hBars').querySelectorAll('button').forEach(b => b.addEventListener('click', () => openSheet(null, +b.dataset.m)));

  // Erinnerung ans Senden
  const prev = qShift(qOf(today()), -1), last = qOf(today());
  let nud = '';
  const pending = [prev, last].filter(Q => qNum(Q) >= qNum(START)).find(Q => {
    const n = quarterEntries(Q).length; if (!n) return false;
    const end = new Date(Q.y, Q.q * 3, 0), days = (end - parseIso(today())) / 864e5;
    return !S.sent[qKey(Q)] && days <= 7 && days >= -30;
  });
  if (pending) nud = `<div class="nudge"><b>${esc(qName(pending))}:</b> ${parseIso(today()) > new Date(pending.y, pending.q * 3, 0) ? 'Das Quartal ist vorbei.' : 'Das Quartal endet bald.'} Denk an deine Abrechnung.<button id="nudgeGo">Zur Abrechnung</button></div>`;
  if (!canStore) nud += '<div class="nudge">Dieses Handy erlaubt gerade kein Speichern (z. B. privater Modus). Einträge gehen beim Schließen verloren.</div>';
  $('nudge').innerHTML = nud;
  $('nudgeGo')?.addEventListener('click', () => { viewQ = pending; show('abr'); });

  const list = quarterEntries(viewQ).reverse();
  if (!list.length) {
    $('list').innerHTML = `<p class="empty">Noch keine Trainings im ${esc(qName(viewQ))}.<br>Tippe auf „Training eintragen“.</p>`;
  } else {
    let html = '<p class="muted" style="margin:18px 0 0">Zum Ändern auf ein Training tippen, zum Löschen auf den Papierkorb.</p>', curMonth = -1;
    list.forEach(e => {
      const d = parseIso(e.date);
      const curMonth0 = curMonth >= 0;
      if (d.getMonth() !== curMonth) { curMonth = d.getMonth(); html += `${curMonth0 ? '</div>' : ''}<div class="month"><h3>${MONATE[curMonth]}</h3>`; }
      html += `<div class="zeile"><button class="entry" data-id="${esc(e.id)}">
        <span class="d">${WT[d.getDay()]}<small>${pad(d.getDate())}.${pad(d.getMonth() + 1)}.</small></span>
        <span>${esc(e.von)} – ${esc(e.bis)}</span><span class="h">${fmtH(e.min)} Std</span>
        ${e.vert ? `<span class="v">Vertretung für ${esc(e.vert)}</span>` : ''}</button>
        <button class="weg" data-id="${esc(e.id)}" aria-label="Training am ${esc(fmtDate(e.date))} löschen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button></div>`;
    });
    $('list').innerHTML = html + '</div>';
    $('list').querySelectorAll('.entry').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.id)));
    $('list').querySelectorAll('.weg').forEach(b => b.addEventListener('click', () => loeschen(b.dataset.id)));
  }
  renderInstall();
}
$('qPrev').addEventListener('click', () => { viewQ = clampQ(qShift(viewQ, -1)); renderStart(); });
$('qNext').addEventListener('click', () => { viewQ = qShift(viewQ, 1); renderStart(); });
$('addBtn').addEventListener('click', () => openSheet(null));

/* ---------- Formular ---------- */
let editId = null;
function recentSlots() {
  const seen = new Set(), out = [];
  [...S.entries].sort((a, b) => (b.ts || 0) - (a.ts || 0)).forEach(e => {
    const k = e.von + '–' + e.bis; if (!seen.has(k) && out.length < 4) { seen.add(k); out.push([e.von, e.bis]); }
  });
  return out;
}
// Tage eines Monats zum Antippen (wenn man über die Monatsübersicht kommt)
let tageAn = false, tageM = null;
function renderTage() {
  $('eTage').classList.toggle('hidden', !tageAn);
  if (!tageAn) return;
  const dv = $('eDate').value;
  if (dv) tageM = dv.slice(0, 7);
  const [y, m] = tageM.split('-').map(Number), n = new Date(y, m, 0).getDate(), leer = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  let html = `<b>${dv ? MONATE[m - 1] + ' ' + y : 'An welchem Tag im ' + MONATE[m - 1] + '?'}</b>` + [1, 2, 3, 4, 5, 6, 0].map(i => `<small>${WT[i]}</small>`).join('') + '<span></span>'.repeat(leer);
  for (let t = 1; t <= n; t++) {
    const iso = tageM + '-' + pad(t), hat = S.entries.some(x => x.date === iso);
    html += `<button type="button" data-d="${iso}" class="${hat ? 'hat' : ''}" aria-pressed="${iso === dv}" aria-label="${t}. ${MONATE[m - 1]}${hat ? ', schon eingetragen' : ''}">${t}</button>`;
  }
  $('eTage').innerHTML = html;
}
$('eTage').addEventListener('click', e => { const d = e.target.dataset.d; if (d) { $('eDate').value = d; calc(); $('eTage').querySelector(`[data-d="${d}"]`).focus(); } });
function openSheet(id, monat) {
  editId = id;
  tageAn = monat !== undefined;
  const e = id ? S.entries.find(x => x.id === id) : null;
  const slots = recentSlots();
  $('eTitle').textContent = e ? 'Eintrag ändern' : 'Training eintragen';
  let d = today();
  if (!e && !inQ({ date: d }, viewQ)) d = isoOf(new Date(viewQ.y, (viewQ.q - 1) * 3, 1));
  if (tageAn) { tageM = viewQ.y + '-' + pad(monat + 1); if (d.slice(0, 7) !== tageM) d = ''; }
  $('eDate').min = START.y + '-01-01';
  $('eDate').value = e ? e.date : d;
  $('eVon').value = e ? e.von : (slots[0]?.[0] || '18:00');
  $('eBis').value = e ? e.bis : (slots[0]?.[1] || '19:30');
  $('eVert').value = e ? (e.vert || '') : '';
  $('eDel').classList.toggle('hidden', !e);
  $('eChips').innerHTML = slots.map(([a, b]) => `<button type="button" data-a="${esc(a)}" data-b="${esc(b)}">${esc(a)} – ${esc(b)}</button>`).join('');
  $('eChips').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { $('eVon').value = b.dataset.a; $('eBis').value = b.dataset.b; calc(); }));
  const names = [...new Set(S.entries.map(x => x.vert).filter(Boolean))];
  $('vertList').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
  calc();
  $('sheet').classList.remove('hidden'); $('eForm').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function closeSheet() { $('sheet').classList.add('hidden'); document.body.style.overflow = ''; }
function calc() {
  const a = toMin($('eVon').value), b = toMin($('eBis').value), el = $('eCalc');
  const dv = $('eDate').value;
  renderTage();
  let hint = dv ? holi(dv) : '';
  if (dv) {
    const dup = S.entries.filter(x => x.date === dv && x.id !== editId);
    if (dup.length) hint = (hint ? hint + ' · ' : '') + 'An diesem Tag gibt es schon ' + dup.map(x => x.von + '–' + x.bis).join(', ');
  }
  $('eHoli').textContent = hint ? (holi(dv) ? 'Feiertag/Besonderer Tag: ' : '') + hint : '';
  if (isNaN(a) || isNaN(b)) { el.textContent = ''; return null; }
  if (b <= a) { el.textContent = '„bis“ muss nach „von“ liegen.'; el.classList.add('bad'); return null; }
  el.classList.remove('bad');
  el.textContent = '= ' + fmtH(b - a) + ' Stunden';
  return b - a;
}
['eVon', 'eBis', 'eDate'].forEach(i => $(i).addEventListener('input', calc));
$('eCancel').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); closeAsk(false); } });
$('eForm').addEventListener('submit', e => {
  e.preventDefault();
  const min = calc(); if (!min || !$('eDate').value) return;
  if ($('eDate').value < START.y + '-01-01') { $('eHoli').textContent = 'Bitte ein Datum ab dem 01.01.' + START.y + ' wählen.'; return; }
  const rec = { date: $('eDate').value, von: $('eVon').value, bis: $('eBis').value, min, vert: $('eVert').value.trim(), ts: Date.now() };
  if (editId) Object.assign(S.entries.find(x => x.id === editId), rec);
  else S.entries.push({ id: uid(), ...rec });
  save(); askPersist();
  viewQ = qOf(rec.date);
  closeSheet(); renderStart();
});
async function loeschen(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  if (!(await ask('Training löschen?', WT[parseIso(e.date).getDay()] + ', ' + fmtDate(e.date) + ', ' + e.von + ' – ' + e.bis + ' Uhr wird entfernt.'))) return;
  S.entries = S.entries.filter(x => x.id !== id); save(); closeSheet(); renderStart();
}
$('eDel').addEventListener('click', () => loeschen(editId));

/* ---------- Rückfrage ---------- */
let askRes = null;
function ask(t, p) {
  $('askT').textContent = t; $('askP').textContent = p; $('ask').classList.remove('hidden');
  return new Promise(r => { askRes = r; });
}
function closeAsk(v) { if (!askRes) return; $('ask').classList.add('hidden'); const r = askRes; askRes = null; r(v); }
$('askYes').addEventListener('click', () => closeAsk(true));
$('askNo').addEventListener('click', () => closeAsk(false));

/* ---------- Abrechnung ---------- */
function renderAbr() {
  $('aTitle').textContent = qName(viewQ);
  $('aPrev').disabled = qNum(viewQ) <= qNum(START);
  const mm = monthMin(viewQ), tot = mm[0] + mm[1] + mm[2];
  $('sumBody').innerHTML = qMonths(viewQ).map((m, i) => `<tr><td>${MONATE[m]}</td><td>${fmtH(mm[i])} Std</td></tr>`).join('') +
    `<tr><td>Summe</td><td>${fmtH(tot)} Std</td></tr>
     <tr><td>× ${fmtEur(satzQ(viewQ))} pro Stunde</td><td></td></tr>
     <tr class="t"><td>Auszahlungsbetrag</td><td>${fmtEur(tot / 60 * satzQ(viewQ))}</td></tr>`;
  const s = S.sent[qKey(viewQ)];
  $('sentInfo').innerHTML = s ? `<div class="sent">Gesendet am ${esc(fmtDate(s.date))} (${esc(s.h)} Std).${s.h !== fmtH(tot) ? ' <b>Seitdem geändert</b> – bitte neu senden.' : ''}</div>` : '';
  const neu = satzAt(viewQ, rolle());
  if (s && (satzQ(viewQ) !== neu || rolleQ(viewQ) !== rolle())) {
    $('sentInfo').innerHTML += `<div class="nudge">Gesendet als ${ROLLEN[rolleQ(viewQ)]} mit ${fmtEur(satzQ(viewQ))} pro Stunde. Aktuell wären es ${fmtEur(neu)} als ${ROLLEN[rolle()]}.<button id="reSatz">Mit ${fmtEur(neu)} neu berechnen</button></div>`;
    $('reSatz').addEventListener('click', async () => {
      if (!(await ask('Neu berechnen?', 'Dieses Quartal wird mit ' + fmtEur(neu) + ' pro Stunde neu berechnet. Du musst die Abrechnung danach noch einmal senden.'))) return;
      delete S.sent[qKey(viewQ)]; save(); renderAbr();
    });
  }
  $('aOrt').value ||= S.profile?.ort || '';
  $('aDat').value ||= today();
  $('aMsg').textContent = ''; fehlt('aOkF', ''); fehlt('sigF', '');
  sizeSig();
}
$('aPrev').addEventListener('click', () => { viewQ = clampQ(qShift(viewQ, -1)); renderAbr(); });
$('aNext').addEventListener('click', () => { viewQ = qShift(viewQ, 1); renderAbr(); });

/* Unterschrift */
const cv = $('sig'), cx = cv.getContext('2d');
let drawing = false, dirty = false, sigImg = null;
function sizeSig() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  const dpr = Math.max(1, devicePixelRatio || 1);
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cx.lineWidth = 2.4; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#13242e';
  dirty = false;
  if (S.sig) {
    sigImg = new Image();
    sigImg.onload = () => { cx.drawImage(sigImg, 0, 0, r.width, r.height); dirty = true; };
    sigImg.src = S.sig;
  }
  $('sigHint').textContent = S.sig ? 'Gespeicherte Unterschrift' : 'Hier unterschreiben';
}
const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener('pointerdown', e => { drawing = true; cv.setPointerCapture(e.pointerId); const [x, y] = pt(e); cx.beginPath(); cx.moveTo(x, y); cx.lineTo(x + .1, y + .1); cx.stroke(); });
cv.addEventListener('pointermove', e => { if (!drawing) return; const [x, y] = pt(e); cx.lineTo(x, y); cx.stroke(); });
const endDraw = () => { if (!drawing) return; drawing = false; dirty = true; S.sig = cv.toDataURL('image/png'); save(); $('sigHint').textContent = 'Unterschrift gespeichert'; fehlt('sigF', ''); };
cv.addEventListener('pointerup', endDraw); cv.addEventListener('pointercancel', endDraw);
$('sigClear').addEventListener('click', () => { S.sig = ''; save(); sizeSig(); });
addEventListener('resize', () => { if (!$('v-abr').classList.contains('hidden')) sizeSig(); });

/* ---------- PDF im Layout des Formulars ---------- */
function buildPdf(Q, ort, datum) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const p = S.profile, ms = qMonths(Q), ents = quarterEntries(Q), mm = monthMin(Q), tot = mm[0] + mm[1] + mm[2];
  const L = 10, W = 277, gap = 4, bw = (W - 2 * gap) / 3;
  const cols = [13, 30, 12, bw - 55]; // Datum, Uhrzeit, Stunden, Vertretung
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
  doc.text('Übungsleiter-Abrechnung ' + qName(Q), L, 13);
  doc.setFontSize(10); doc.text('Abteilung ' + (p.abt || ''), L + W, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text('Name, Vorname Übungsleiterin/Übungsleiter:', L, 20);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(p.name, L + 70, 20);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text('Funktion: ' + ROLLEN[rolleQ(Q)], L + W, 20, { align: 'right' });
  doc.setLineWidth(0.2); doc.line(L + 69, 21, L + 180, 21);

  const top = 25, rh = 3.95;
  ms.forEach((m, bi) => {
    const x0 = L + bi * (bw + gap);
    doc.setFillColor(230, 233, 222); doc.rect(x0, top, bw, 5.5, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(MONATE[m], x0 + 1.5, top + 4);
    let y = top + 5.5;
    doc.setFontSize(7); doc.setFont('helvetica', 'bold');
    const hd = ['Datum', 'Uhrzeit von – bis', 'Stunden', 'Vertretung für'];
    let cx0 = x0; hd.forEach((h, i) => { doc.text(h, cx0 + 1, y + 3); cx0 += cols[i]; });
    y += 4.2; doc.setLineWidth(0.3); doc.line(x0, y, x0 + bw, y);
    const dim = new Date(Q.y, m + 1, 0).getDate();
    for (let d = 1; d <= 31; d++) {
      const yy = y + (d - 1) * rh;
      if (d > dim) { doc.setFillColor(240, 240, 240); doc.rect(x0, yy, bw, rh, 'F'); continue; }
      const iso = Q.y + '-' + pad(m + 1) + '-' + pad(d), dt = new Date(Q.y, m, d), wd = dt.getDay();
      if (wd === 0 || wd === 6) { doc.setFillColor(246, 246, 238); doc.rect(x0, yy, bw, rh, 'F'); }
      const de = ents.filter(e => e.date === iso);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(19, 36, 46);
      doc.text(String(d), x0 + 4, yy + 2.9, { align: 'right' }); doc.text(WT[wd], x0 + 5.5, yy + 2.9);
      let cxx = x0 + cols[0];
      if (de.length) {
        const zeit = de.map(e => e.von + '–' + e.bis).join(', ');
        doc.setFontSize(de.length > 1 ? 6 : 7.5);
        doc.text(doc.splitTextToSize(zeit, cols[1] - 1.5)[0], cxx + 1, yy + 2.9);
        doc.setFontSize(7.5); doc.setFont('helvetica', 'bold');
        doc.text(fmtH(de.reduce((s, e) => s + e.min, 0)), cxx + cols[1] + cols[2] - 2, yy + 2.9, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        const vt = [...new Set(de.map(e => e.vert).filter(Boolean))].join(', ');
        if (vt) doc.text(doc.splitTextToSize(vt, cols[3] - 2)[0], cxx + cols[1] + cols[2] + 1, yy + 2.9);
      } else if (holi(iso)) {
        doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5); doc.setTextColor(120, 120, 120);
        doc.text(holi(iso), cxx + 1, yy + 2.9); doc.setTextColor(19, 36, 46);
      }
      doc.setDrawColor(205, 208, 195); doc.setLineWidth(0.1); doc.line(x0, yy + rh, x0 + bw, yy + rh);
    }
    doc.setDrawColor(19, 36, 46); doc.setLineWidth(0.3); doc.rect(x0, top, bw, 5.5 + 4.2 + 31 * rh);
    let lx = x0; cols.slice(0, 3).forEach(c => { lx += c; doc.setLineWidth(0.1); doc.line(lx, top + 5.5, lx, top + 5.5 + 4.2 + 31 * rh); });
  });

  // Fußbereich
  const fy = top + 5.5 + 4.2 + 31 * rh + 6;
  doc.setTextColor(19, 36, 46); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
  doc.text('Die v. a. Stunden habe ich persönlich geleistet (eine Stunde entspricht 60 Minuten):', L, fy);
  doc.text((ort || '') + ', den ' + fmtDate(datum), L, fy + 7);
  if (S.sig) { try { doc.addImage(S.sig, 'PNG', L + 50, fy + 1, 52, 17); } catch (e) {} }
  doc.setLineWidth(0.2); doc.line(L + 48, fy + 18.5, L + 108, fy + 18.5);
  doc.setFontSize(7.5); doc.text('Unterschrift Übungsleiterin/Übungsleiter', L + 48, fy + 22);

  doc.setFontSize(8.5); doc.text('Für die Richtigkeit:', L + 118, fy + 7);
  doc.line(L + 118, fy + 18.5, L + 178, fy + 18.5);
  doc.setFontSize(7.5); doc.text('(Abteilungsleiter ' + (p.abt || '') + ')', L + 118, fy + 22);

  const bx = L + 188, bwid = W - 188;
  doc.setLineWidth(0.3); doc.rect(bx, fy - 4, bwid, 33);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.text('Berechnung der Stunden:', bx + 2, fy);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
  ms.forEach((m, i) => {
    doc.text(MONATE[m], bx + 2, fy + 4.5 + i * 4);
    doc.text(fmtH(mm[i]) + ' Stunden', bx + bwid - 2, fy + 4.5 + i * 4, { align: 'right' });
  });
  doc.line(bx + 2, fy + 14.6, bx + bwid - 2, fy + 14.6);
  doc.setFont('helvetica', 'bold'); doc.text('Summe:', bx + 2, fy + 17.8); doc.text(fmtH(tot) + ' Stunden', bx + bwid - 2, fy + 17.8, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Gesamtstd. × ' + fmtEur(satzQ(Q)) + ' =', bx + 2, fy + 21.8); doc.text(fmtEur(tot / 60 * satzQ(Q)), bx + bwid - 2, fy + 21.8, { align: 'right' });
  doc.setFont('helvetica', 'bold'); doc.text('Auszahlungsbetrag:', bx + 2, fy + 26.5); doc.text(fmtEur(tot / 60 * satzQ(Q)), bx + bwid - 2, fy + 26.5, { align: 'right' });

  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  doc.text('Bemerkung (vom Verein):', L + 118, fy + 28);
  doc.line(L + 151, fy + 28.5, L + 182, fy + 28.5);
  doc.setFontSize(6.5); doc.setTextColor(110, 110, 110);
  doc.text('Einkommensteuerberechnung (falls steuerpflichtig) siehe entsprechendes Lohnkonto!', L, 203);
  doc.text('Erstellt mit ÜL-Stunden am ' + fmtDate(today()), L + W, 203, { align: 'right' });
  doc.setProperties({ title: 'Übungsleiter-Abrechnung ' + qName(Q) + ' – ' + p.name, subject: 'Abrechnung Übungsleiterstunden', keywords: PDFMARKE + b64(csvText(Q)) + ':ENDE' });
  return doc.output('blob');
}

/* ---------- Daten für die Abteilungsleitung ----------
   Die Einträge stehen als CSV-Text auch in den Dokumenteigenschaften der PDF.
   So genügt eine einzige Datei: WhatsApp übernimmt PDF und CSV zusammen nicht zuverlässig. */
const PDFMARKE = 'UL-STUNDEN-CSV1:';
const b64 = s => btoa(Array.from(new TextEncoder().encode(s), c => String.fromCharCode(c)).join(''));
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function csvText(Q) {
  const p = S.profile;
  const rows = [['Name', 'Abteilung', 'Jahr', 'Quartal', 'Datum', 'Von', 'Bis', 'Stunden', 'Vertretung für', 'Stundensatz', 'Funktion']];
  quarterEntries(Q).forEach(e => rows.push([p.name, p.abt, Q.y, Q.q, fmtDate(e.date), e.von, e.bis, fmtH(e.min), e.vert, satzQ(Q).toLocaleString('de-DE', { minimumFractionDigits: 2 }), ROLLEN[rolleQ(Q)]]));
  return rows.map(r => r.map(csvCell).join(';')).join('\r\n');
}
const safeName = s => s.replace(/[äÄöÖüÜß]/g, c => ({ ä: 'ae', Ä: 'Ae', ö: 'oe', Ö: 'Oe', ü: 'ue', Ü: 'Ue', ß: 'ss' }[c])).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const baseName = Q => 'Abrechnung_' + Q.y + '-Q' + Q.q + '_' + safeName(S.profile.name);

/* ---------- Ausliefern: Teilen, sonst Download ---------- */
async function deliver(files, msgEl) {
  if (inClaude) {
    const dl = await self.claude.use('downloads');
    if (!dl) { msgEl.textContent = 'In dieser Vorschau kann nichts gespeichert werden.'; return false; }
    for (const f of files) {
      try { await dl.save({ filename: f.name, data: f }); }
      catch (e) { msgEl.textContent = e?.code === 'declined' ? 'Speichern abgebrochen.' : 'Speichern hat nicht geklappt.'; return false; }
    }
    return true;
  }
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return true; }
    catch (e) { if (e.name === 'AbortError') { msgEl.textContent = 'Senden abgebrochen.'; return false; } }
  }
  files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, i * 400));
  msgEl.textContent = files[0].type === 'application/pdf' ? 'PDF gespeichert. Hänge sie an eine E-Mail an die Abteilungsleitung.' : 'Datei gespeichert.';
  return true;
}

function fehlt(id, text) {
  const el = $(id); el.textContent = text; el.classList.toggle('hidden', !text);
  if (text) el.scrollIntoView({ block: 'center' });
}
$('aOk').addEventListener('change', () => fehlt('aOkF', ''));
function checkReady(needOk) {
  const msg = $('aMsg');
  msg.textContent = ''; fehlt('aOkF', ''); fehlt('sigF', '');
  if (!quarterEntries(viewQ).length) { msg.textContent = 'In diesem Quartal ist noch nichts eingetragen.'; return false; }
  if (needOk && !$('aOk').checked) { $('aOk').focus({ preventScroll: true }); fehlt('aOkF', 'Noch nicht gesendet: Bitte setze hier den Haken und tippe dann noch einmal auf „Abrechnung senden“.'); return false; }
  if (needOk && !S.sig) { cv.focus({ preventScroll: true }); fehlt('sigF', 'Noch nicht gesendet: Bitte unterschreibe hier mit dem Finger und tippe dann noch einmal auf „Abrechnung senden“.'); return false; }
  if (!window.jspdf) { msg.textContent = 'PDF-Baustein fehlt. Bitte App einmal mit Internet öffnen.'; return false; }
  return true;
}
$('sendBtn').addEventListener('click', async () => {
  if (!checkReady(true)) return;
  const Q = viewQ, n = baseName(Q);
  const pdf = new File([buildPdf(Q, $('aOrt').value.trim(), $('aDat').value || today())], n + '.pdf', { type: 'application/pdf' });
  $('aMsg').textContent = '';
  if (await deliver([pdf], $('aMsg'))) {
    const mm = monthMin(Q);
    S.sent[qKey(Q)] = { date: today(), h: fmtH(mm[0] + mm[1] + mm[2]), satz: satzQ(Q), rolle: rolleQ(Q) }; save();
    const m = $('aMsg').textContent; renderAbr(); $('aMsg').textContent = m || 'Fertig. Danke!';
  }
});
$('pdfBtn').addEventListener('click', async () => {
  if (!checkReady(false)) return;
  const pdf = new File([buildPdf(viewQ, $('aOrt').value.trim(), $('aDat').value || today())], baseName(viewQ) + '.pdf', { type: 'application/pdf' });
  $('aMsg').textContent = '';
  await deliver([pdf], $('aMsg'));
});

/* ---------- Profil ---------- */
function renderMehr() {
  const p = S.profile || {};
  $('mName').value = p.name || ''; $('mAbt').value = p.abt || ''; $('mOrt').value = p.ort || ''; $('mRolle').value = rolle();
  $('mSaved').textContent = '';
}
['mName', 'mRolle', 'mAbt', 'mOrt'].forEach(id => $(id).addEventListener('change', () => {
  S.profile = { name: $('mName').value.trim() || S.profile.name, abt: $('mAbt').value.trim(), ort: $('mOrt').value.trim(), rolle: $('mRolle').value };
  save(); header(); $('mSaved').textContent = 'Gespeichert.';
}));
$('bkSave').addEventListener('click', async () => {
  const f = new File([JSON.stringify({ app: 'ul-stunden', v: 1, ...S }, null, 1)], 'UL-Stunden-Sicherung_' + today() + '.json', { type: 'application/json' });
  $('bkMsg').textContent = '';
  if (await deliver([f], $('bkMsg'))) $('bkMsg').textContent ||= 'Sicherung erstellt.';
});
$('bkLoadBtn').addEventListener('click', () => $('bkFile').click());
$('bkFile').addEventListener('change', async () => {
  const f = $('bkFile').files[0]; $('bkFile').value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'ul-stunden' || !Array.isArray(d.entries)) throw 0;
    if (!(await ask('Sicherung laden?', 'Die Einträge auf diesem Handy werden durch die Sicherung ersetzt (' + d.entries.length + ' Einträge).'))) return;
    S = { profile: d.profile, entries: d.entries, sig: d.sig || '', sent: d.sent || {} };
    save(); header(); renderMehr(); $('bkMsg').textContent = 'Sicherung geladen.';
  } catch (e) { $('bkMsg').textContent = 'Das ist keine gültige Sicherungsdatei.'; }
});
$('wipeBtn').addEventListener('click', async () => {
  if (!(await ask('Alle Daten löschen?', 'Alle Einträge, deine Angaben und deine Unterschrift werden von diesem Handy gelöscht. Das lässt sich nicht rückgängig machen.'))) return;
  S = { profile: null, entries: [], sig: '', sent: {} };
  try { localStorage.removeItem(KEY); } catch (e) {}
  header(); show('setup');
});

/* ---------- Installation ---------- */
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; renderInstall(); });
addEventListener('appinstalled', () => { installEvt = null; $('installCard').innerHTML = $('instProfil').innerHTML = '<div class="sent">Die App ist installiert. Öffne sie ab jetzt vom Startbildschirm.</div>'; });
function renderInstall() {
  const orte = [$('installCard'), $('instProfil')];
  orte.forEach(el => { el.innerHTML = ''; });
  if (inClaude || standalone()) return;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const knopf = '<p style="margin:10px 0 0"><button type="button" class="sec" style="width:100%">App installieren</button></p><p class="hint" role="status"></p>';
  orte[0].innerHTML = '<div class="card"><b>Als App auf den Startbildschirm legen</b>' + knopf + '</div>';
  orte[1].innerHTML = knopf;
  orte.forEach(el => el.querySelector('button').addEventListener('click', async () => {
    if (installEvt) { const e = installEvt; installEvt = null; e.prompt(); await e.userChoice; return; }
    el.querySelector('.hint').innerHTML = ios
      ? 'Öffne diese Seite in Safari. Tippe auf das Teilen-Symbol und dann auf „Zum Home-Bildschirm“. Öffne die App danach vom Startbildschirm und trage erst dort ein.'
      : 'Tippe oben rechts auf ⋮. Steht dort „In Chrome öffnen“, tippe zuerst darauf und dann noch einmal auf ⋮. Wähle nun „App installieren“ oder „Zum Startbildschirm hinzufügen“.<br>Steht dort „In ÜL-Stunden öffnen“ oder „App öffnen“, ist die App schon installiert.';
  }));
}

$('neuLaden')?.addEventListener('click', () => location.reload());

/* ---------- Start ---------- */
if (inClaude) $('preview').classList.remove('hidden');
if (!inClaude && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // Neue Version: beim Öffnen und bei jeder Rückkehr zur App suchen und laden,
  // aber nie mitten in einer Eingabe oder beim Senden (nur im Reiter „Eintragen“).
  const sw = navigator.serviceWorker, hatte = !!sw.controller;
  let neuDa = false;
  const laden = () => { if (neuDa && !$('v-start').classList.contains('hidden') && $('sheet').classList.contains('hidden') && $('ask').classList.contains('hidden')) { neuDa = false; location.reload(); } };
  sw.addEventListener('controllerchange', () => { if (hatte) { neuDa = true; laden(); } });
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); laden(); } });
  }).catch(() => {});
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', laden));
}
header();
fillRollen();
show(S.profile ? 'start' : 'setup');
loadSaetze();
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadSaetze(); });
}
