// Mad — familiens madplan (mad.bronimo.dk). Samme Supabase og login som dashboardet.
// Claude-forslag og kalenderen går gennem edge-funktionen "madplan"; indkøb skrives direkte i shopping_items.
'use strict';

const SUPABASE_URL = 'https://vydqkefzithnugprzreo.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor';
const DAY_NAMES = ['Søn', 'Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør'];
const CATEGORIES = ['Frugt & grønt', 'Kød & fisk', 'Mejeri & æg', 'Brød & bageri', 'Kolonial', 'Bagning & krydderier', 'Frost', 'Pålæg', 'Drikkevarer', 'Andet'];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* lukket */ } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fuld */ } },
};

let sb = null;
const state = {
  me: '', tab: 'week', week: null, prefs: {}, recipes: new Map(), plan: new Map(), lists: [],
  summary: ls.get('mad-summary', null), filter: 'alle', search: '',
  logDay: null, logPerson: ls.get('mad-log-person', ''), log: [], kids: [], habitTasks: [], habitDone: [], photo: null, cal: {},
};

// ---------- Datoer ----------
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}
const weekDays = () => Array.from({ length: 7 }, (_, i) => iso(addDays(state.week, i)));
const todayIso = () => iso(new Date());
const LONG_DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
const fmtDay = (s) => { const d = fromIso(s); return `${LONG_DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };

// Standard: denne uge, men fra fredag vises næste uge (det er der, man planlægger)
function defaultWeek() {
  const now = new Date();
  const m = monday(now);
  return now.getDay() === 0 || now.getDay() >= 5 ? addDays(m, 7) : m;
}

// ---------- Små hjælpere ----------
let toastTimer = 0;
function toast(msg, ms = 2600, action) {
  $('toastMsg').textContent = msg; $('toast').classList.add('show');
  const b = $('toastAct');
  b.classList.toggle('hidden', !action);
  b.textContent = action ? action.label : '';
  b.onclick = action ? () => { $('toast').classList.remove('show'); b.classList.add('hidden'); action.run(); } : null;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').classList.remove('show'); b.onclick = null; }, ms);
}
function busy(on, title, text) {
  $('busy').classList.toggle('hidden', !on);
  if (on) { $('busyTitle').textContent = title || 'Claude tænker…'; $('busyText').textContent = text || 'Det tager typisk 20-60 sekunder.'; }
}
// onClose køres, når arket lukkes (træk ned, tryk udenfor, ✕): luk = gem
let sheetOnClose = null;
function openSheet(html, onClose) {
  sheetOnClose = onClose || null;
  $('sheetBody').innerHTML = html;
  $('sheet').style.transform = '';
  $('sheet').classList.remove('hidden'); $('sheetBg').classList.remove('hidden');
  $('sheet').scrollTop = 0;
}
function closeSheet() {
  const f = sheetOnClose; sheetOnClose = null;
  $('sheet').classList.add('hidden'); $('sheetBg').classList.add('hidden'); $('sheetBody').innerHTML = '';
  $('sheet').style.transform = '';
  if (f) f();
}
// Luk uden at køre onClose (fx når noget lige er slettet)
function dropSheet() { sheetOnClose = null; closeSheet(); }
$('sheetBg').addEventListener('click', () => closeSheet());
// Træk arket ned for at lukke det
(() => {
  const el = $('sheet'); let y0 = null; let dy = 0;
  el.addEventListener('touchstart', (e) => {
    if (el.scrollTop > 0 || e.target.closest('input,select,textarea')) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 0) { el.style.transition = 'none'; el.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  el.addEventListener('touchend', () => {
    if (y0 == null) return;
    el.style.transition = '';
    if (dy > 90) closeSheet(); else el.style.transform = '';
    y0 = null; dy = 0;
  });
})();

const num = (n, dec = 0) => n == null || n === '' || !Number.isFinite(Number(n)) ? '' : Number(n).toLocaleString('da-DK', { maximumFractionDigits: dec });

// Mængde til visning, fx 600 g, 2,5 dl, 2 stk
function fmtQty(qty, unit) {
  if (qty == null || qty === '' || !Number(qty)) return unit || '';
  let q = Number(qty);
  let u = (unit || '').trim();
  if (u === 'g' && q >= 1000) { q /= 1000; u = 'kg'; }
  if (u === 'ml' && q >= 1000) { q /= 1000; u = 'l'; }
  const dec = q >= 100 ? 0 : q >= 10 ? (Number.isInteger(q) ? 0 : 1) : 2;
  if (u === 'g' && q >= 100) q = Math.round(q / 10) * 10;
  return `${num(q, dec)}${u ? ` ${u}` : ''}`;
}

async function fn(body) {
  const { data, error } = await sb.functions.invoke('madplan', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch { /* ingen JSON */ }
    throw new Error(msg);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

// ---------- Data ----------
async function loadAll() {
  if (state.tab === 'log') loadLog().then(() => { if (state.tab === 'log') renderLog(); }).catch(() => {});
  loadTargetData().then(() => { if (state.tab === 'log' || state.tab === 'week') render(); }).catch(() => {});
  loadCalendar().then((changed) => { if (changed && state.tab === 'week') render(); }).catch(() => {});
  // Ugen, der vises, og altid også i dag (kortet "I aften")
  const cur = monday(new Date()); const early = state.week < cur ? state.week : cur; const late = state.week > cur ? state.week : cur;
  const from = iso(addDays(early, -35)), to = iso(addDays(late, 21));
  const [prefs, recipes, plan, lists] = await Promise.all([
    sb.from('meal_prefs').select('data').eq('id', 1).maybeSingle(),
    sb.from('meal_recipes').select('*').order('name').limit(1000),
    sb.from('meal_plan').select('*').gte('day', from).lte('day', to),
    sb.from('shopping_lists').select('id,name,icon,position').order('position'),
  ]);
  const err = prefs.error || recipes.error || plan.error;
  if (err) throw new Error(err.message);
  state.prefs = (prefs.data && prefs.data.data) || {};
  state.recipes = new Map((recipes.data || []).map((r) => [r.id, r]));
  state.plan = new Map((plan.data || []).map((p) => [p.day, p]));
  state.lists = lists.data || [];
  ls.set('mad-cache', { me: state.me, prefs: state.prefs, recipes: recipes.data, plan: plan.data, lists: state.lists, cal: state.cal, at: Date.now() });
  loadedAt = Date.now();
}
let loadedAt = 0;

// Retter, familien selv har skrevet i iCloud-kalenderen "Madplan". Kalenderen er langsom (2-4 sek.),
// så den hentes ved siden af resten og højst hvert 5. minut pr. uge.
const calAt = new Map();
async function loadCalendar(force) {
  const wk = iso(state.week); const today = todayIso();
  if (!force && Date.now() - (calAt.get(wk) || 0) < 3e5) return false;
  calAt.set(wk, Date.now());
  try {
    const before = JSON.stringify(state.cal);
    const spans = [wk]; if (today < wk || today > iso(addDays(state.week, 6))) spans.push(today);
    for (const from of spans) {
      const n = from === wk ? 7 : 1;
      const { days } = await fn({ action: 'calendar', from, days: n });
      for (let i = 0; i < n; i++) delete state.cal[iso(addDays(fromIso(from), i))];
      Object.assign(state.cal, days);
    }
    return JSON.stringify(state.cal) !== before;
  } catch (e) { calAt.delete(wk); throw e; }
}

let reloadTimer = 0;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => { try { await loadAll(); if (!familyBusy()) render(); } catch { /* prøv næste gang */ } }, 400);
}

// ---------- Visning ----------
function setTab(tab) {
  if (state.tab === 'family') saveFamily(); // gem det, der lige er skrevet, før siden skiftes ud
  state.tab = tab;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (tab === 'log' && sb) { $('title').textContent = 'Madlog'; reloadLog(); } else render();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabbar button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

function render() {
  const t = { week: 'Madplan', log: 'Madlog', recipes: 'Retter', family: 'Familie' }[state.tab];
  $('title').textContent = t;
  if (state.tab === 'week') renderWeek();
  else if (state.tab === 'log') renderLog();
  else if (state.tab === 'recipes') renderRecipes();
  else renderFamily();
}

const adults = () => (state.prefs.people || []).filter((p) => p.adult);

function nutritionCard(days) {
  const rs = days.map((d) => state.plan.get(d)).filter(Boolean).map((p) => state.recipes.get(p.recipe_id)).filter(Boolean);
  if (!rs.length) return '';
  const avg = (k) => { const v = rs.map((r) => Number(r[k])).filter((x) => Number.isFinite(x) && x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const kcal = avg('kcal'), prot = avg('protein');
  const veg = rs.reduce((a, r) => a + (Number(r.veg) || 0), 0);
  const ad = adults().filter((p) => p.kcal || p.protein);
  // Pr. voksen: portion × ret mod aftensmålet (madlog + træning), i snit over ugens retter
  const per = ad.map((p) => {
    const xs = days.filter((d) => { const pl = state.plan.get(d); return pl && state.recipes.get(pl.recipe_id); }).map((d) => {
      const r = state.recipes.get(state.plan.get(d).recipe_id); const f = portionFor(p.name, d, r) || 1; const t = targetInfo(p.name).dinner(d);
      return { k: f * (Number(r.kcal) || 0), p: f * (Number(r.protein) || 0), gk: t.kcal, gp: t.protein };
    });
    if (!xs.length) return null;
    const m = (k) => xs.reduce((a, x) => a + x[k], 0) / xs.length;
    return { name: p.name, k: m('k'), p: m('p'), gk: m('gk'), gp: m('gp') };
  }).filter(Boolean);
  const bar = (v, g) => { if (!v || !g) return ''; const pct = Math.min(100, (v / g) * 100); return `<div class="bar"><i class="${pct < 80 ? 'warn' : ''}" style="width:${pct}%"></i></div>`; };
  return `<div class="card pad">
    <div class="stats">
      <div class="stat"><b class="num">${kcal ? num(kcal) : '–'}</b><span>kcal pr. portion</span></div>
      <div class="stat"><b class="num">${prot ? `${num(prot)} g` : '–'}</b><span>protein pr. portion</span></div>
      <div class="stat"><b class="num">${num(veg, 1)}</b><span>grønt i alt</span></div>
      <div class="stat"><b class="num">${rs.length}</b><span>retter</span></div>
    </div>
    ${per.length ? `<div style="margin-top:.6rem">
      ${per.map((x) => `${x.gp ? `<div class="goalrow"><span>${esc(x.name)}: protein pr. aften</span><span>${num(x.p)} / ${num(x.gp)} g</span></div>${bar(x.p, x.gp)}` : ''}`).join('')}
      <div class="muted small">Med jeres portioner. Aftensmål = dagsmålet minus det, I typisk spiser resten af dagen (madloggen), ellers en tredjedel. Træningsdage giver lidt mere.</div></div>`
      : '<div class="muted small" style="margin-top:.5rem">Sæt jeres kcal- og proteinmål under Familie for at se ugen mod målene.</div>'}
  </div>`;
}

function renderWeek() {
  const days = weekDays();
  const today = todayIso();
  const wk = isoWeek(state.week);
  const end = addDays(state.week, 6);
  const range = `${state.week.getDate()}/${state.week.getMonth() + 1} – ${end.getDate()}/${end.getMonth() + 1}`;
  const rows = days.map((d) => {
    const p = state.plan.get(d); const r = p && state.recipes.get(p.recipe_id);
    const dt = fromIso(d);
    const own = r ? '' : calTitle(d);
    const tag = own ? '<span class="tag t-kid">Fra kalenderen</span>' : p ? (p.status === 'godkendt' ? '<span class="tag t-ok">I kalenderen</span>' : '<span class="tag t-new">Forslag</span>') : '';
    return `<div class="day${d === today ? ' today' : ''}${d < today ? ' past' : ''}">
      <div class="dl">${DAY_NAMES[dt.getDay()]}<b>${dt.getDate()}</b></div>
      <div class="em">${r ? esc(r.emoji) : own ? '🍽️' : '·'}</div>
      <button class="dmain" data-open="${d}" type="button">
        <div class="dish${r || own ? '' : ' empty'}">${r ? esc(r.name) : own ? esc(own) : 'Ikke planlagt'}</div>
        ${tag ? `<div class="meta">${tag}${r && r.minutes ? `${r.minutes} min` : ''}</div>` : ''}
      </button>
      <button class="swap" data-swap="${d}" type="button" aria-label="Byt ret">⟳</button>
    </div>`;
  }).join('');

  const open = days.filter((d) => d >= today && state.plan.get(d)?.status !== 'godkendt' && (state.plan.get(d) || !calTitle(d)));
  const pending = days.filter((d) => state.plan.get(d)?.status === 'forslag');
  const planned = days.filter((d) => state.plan.get(d));
  const sum = state.summary && state.summary.week === iso(state.week) ? state.summary.text : '';

  $('view').innerHTML = `
    ${tonightCard()}
    ${tasteCard()}
    <div class="week-nav">
      <button class="round" id="prevWeek" type="button" aria-label="Forrige uge">‹</button>
      <div class="wk"><b>Uge ${wk}</b><small>${range}</small></div>
      <button class="round" id="nextWeek" type="button" aria-label="Næste uge">›</button>
    </div>
    ${sum ? `<div class="card pad ai">✨ ${esc(sum)}</div>` : ''}
    <div class="card days">${rows}</div>
    ${pending.length ? `<button class="btn" id="approveBtn" type="button">✓ Godkend ${pending.length === 1 ? '1 ret' : `${pending.length} retter`} → kalenderen</button>` : ''}
    <div class="btn-row">
      ${open.length ? `<button class="btn ${pending.length ? 'soft' : ''}" id="suggestBtn" type="button">✨ ${pending.length ? 'Nyt forslag' : `Foreslå ${open.length === 7 ? 'ugen' : `${open.length} dage`}`}</button>` : ''}
      ${planned.length ? `<button class="btn soft" id="shopWeekBtn" type="button">🛒 Indkøb til ugen</button>` : ''}
    </div>
    ${open.length ? '<div class="muted small" style="text-align:center;margin:-.2rem 0 .8rem">Claude foreslår kun til dage, der ikke er godkendt. ⟳ bytter én ret.</div>' : ''}
    ${nutritionCard(days)}
  `;
  bindTonight(); bindTaste();
  $('prevWeek').onclick = () => { state.week = addDays(state.week, -7); scheduleReload(); render(); };
  $('nextWeek').onclick = () => { state.week = addDays(state.week, 7); scheduleReload(); render(); };
  if ($('suggestBtn')) $('suggestBtn').onclick = () => suggestDays(open);
  if ($('approveBtn')) $('approveBtn').onclick = () => approve(pending);
  if ($('shopWeekBtn')) $('shopWeekBtn').onclick = () => openShop(planned.filter((d) => d >= today).length ? planned.filter((d) => d >= today) : planned);
  $('view').querySelectorAll('[data-open]').forEach((b) => b.onclick = () => {
    const p = state.plan.get(b.dataset.open);
    if (p && state.recipes.get(p.recipe_id)) openRecipe(p.recipe_id, b.dataset.open); else openSwap(b.dataset.open);
  });
  $('view').querySelectorAll('[data-swap]').forEach((b) => b.onclick = () => openSwap(b.dataset.swap));
}

async function suggestDays(days, wish = '') {
  if (!days.length) return;
  busy(true, days.length === 1 ? `Claude finder en ret til ${fmtDay(days[0])}…` : `Claude planlægger ${days.length} dage…`);
  try {
    const r = await fn({ action: 'suggest', days, wish });
    if (days.length > 1 && r.summary) { state.summary = { week: iso(state.week), text: r.summary }; ls.set('mad-summary', state.summary); }
    await loadAll(); render();
    if (r.errors && r.errors.length) toast(`Kalenderen blev ikke rettet: ${r.errors.join('; ')}. Tryk Godkend for at prøve igen.`, 6000);
    else toast(days.length === 1 ? 'Ny ret klar' : 'Forslaget er klar. Byt de retter, I ikke vil have, og godkend.');
  } catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
}

async function approve(days) {
  busy(true, 'Lægger retterne i kalenderen…', 'Kalenderen "Madplan" i iCloud.');
  try {
    const r = await fn({ action: 'approve', days });
    await loadAll(); render();
    if (r.errors && r.errors.length) toast(`Nogle dage fejlede: ${r.errors.join('; ')}`, 6000);
    else toast(`${r.plan.length === 1 ? '1 ret' : `${r.plan.length} retter`} lagt i kalenderen`);
  } catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
}

// ---------- Byt én ret ----------
function openSwap(day) {
  const p = state.plan.get(day); const cur = p && state.recipes.get(p.recipe_id);
  const favs = [...state.recipes.values()].filter((r) => r.rating !== -1).sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, 'da')).slice(0, 40);
  openSheet(`
    <h2>${esc(fmtDay(day)[0].toUpperCase() + fmtDay(day).slice(1))}</h2>
    <div class="muted">${cur ? `Nu: ${esc(cur.emoji)} ${esc(cur.name)}` : calTitle(day) ? `Fra kalenderen: ${esc(calTitle(day))}. Vælger du en ny ret, erstatter den teksten i kalenderen, når du godkender.` : 'Ingen ret endnu'}</div>
    <div class="section-label">Spørg Claude</div>
    <input class="input" id="swapWish" placeholder="Skriv selv, fx noget med oksekød (valgfrit)" maxlength="200">
    <div class="chips">${['Hurtig', 'Fisk', 'Vegetar', 'Børnefavorit', 'Rester', 'Hyggemad'].map((c) => `<button class="chip" data-wish="${c}" type="button">${c}</button>`).join('')}</div>
    <button class="btn" id="swapAsk" type="button" style="margin-top:.5rem">✨ Ny ret fra Claude</button>
    ${favs.length ? `<div class="section-label">Eller vælg en gemt ret</div>
      <div class="card rlist">${favs.map((r) => `<button class="r" data-pick="${r.id}" type="button"><span class="em">${esc(r.emoji)}</span><span style="flex:1"><b>${esc(r.name)}</b><div class="meta">${[r.minutes ? `${r.minutes} min` : '', r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : ''].filter(Boolean).join(' · ')}</div></span>${r.favorite ? '<span class="star">★</span>' : ''}</button>`).join('')}</div>` : ''}
    ${p ? '<button class="btn ghost danger-btn" id="swapClear" type="button" style="margin-top:.8rem">Fjern fra madplanen</button>' : ''}
  `);
  // Knapperne lægges til teksten, når der spørges, så det, man selv har skrevet, bliver stående
  $('sheetBody').querySelectorAll('[data-wish]').forEach((c) => c.onclick = () => c.classList.toggle('on'));
  $('swapAsk').onclick = () => {
    const w = [$('swapWish').value.trim(), ...[...$('sheetBody').querySelectorAll('[data-wish].on')].map((x) => x.dataset.wish.toLowerCase())].filter(Boolean).join(', ');
    closeSheet(); suggestDays([day], w);
  };
  $('sheetBody').querySelectorAll('[data-pick]').forEach((b) => b.onclick = async () => {
    closeSheet(); busy(true, 'Gemmer…', '');
    try { await fn({ action: 'set', day, recipe_id: b.dataset.pick }); await loadAll(); render(); toast('Retten er byttet'); }
    catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
  });
  if ($('swapClear')) $('swapClear').onclick = () => confirmRemove($('swapClear'), day);
}

// Fjern en ret helt fra madplanen (og fra iCloud-kalenderen). Rød knap, der spørger; Fortryd i 5 sek.
function confirmRemove(b, day) {
  if (!b.classList.contains('confirm')) {
    b.classList.add('confirm'); b.textContent = 'Tryk igen for at fjerne';
    setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.textContent = 'Fjern fra madplanen'; } }, 4000);
    return;
  }
  removeDay(day);
}
async function removeDay(day) {
  const old = state.plan.get(day); if (!old) return;
  const r = state.recipes.get(old.recipe_id);
  dropSheet(); busy(true, 'Fjerner…', '');
  try { await fn({ action: 'clear', day }); await loadAll(); render(); }
  catch (e) { busy(false); return toast(`Det gik galt: ${e.message}`, 5000); }
  busy(false);
  toast('Fjernet fra madplanen', 5000, { label: 'Fortryd', run: async () => {
    busy(true, 'Lægger retten tilbage…', '');
    try {
      await fn({ action: 'set', day, recipe_id: old.recipe_id });
      if (old.status === 'godkendt') await fn({ action: 'approve', days: [day] });
      await loadAll(); render();
    } catch (e) { toast(`Kunne ikke fortryde: ${e.message}`, 5000); } finally { busy(false); }
  } });
}

// ---------- Ret ----------
function openRecipe(id, day) {
  const r = state.recipes.get(id); if (!r) return;
  const p = day && state.plan.get(day);
  const base = r.servings || 4;
  let servings = base; // rettens eget antal: de voksnes portioner efter mål + børnene
  const pantry = pantryWords();
  const draw = () => {
    const f = servings / base;
    openSheet(`
      ${day ? `<div class="muted small">${esc(fmtDay(day))}${p ? ` · ${p.status === 'godkendt' ? 'i kalenderen' : 'forslag'}` : ''}</div>` : ''}
      <h2>${esc(r.emoji)} ${esc(r.name)}</h2>
      ${p && p.note ? `<div class="muted" style="margin-bottom:.5rem">✨ ${esc(p.note)}</div>` : ''}
      <div class="card pad"><div class="stats">
        <div class="stat"><b class="num">${r.kcal ? num(r.kcal) : '–'}</b><span>kcal/voksen</span></div>
        <div class="stat"><b class="num">${r.protein ? `${num(r.protein)} g` : '–'}</b><span>protein</span></div>
        <div class="stat"><b class="num">${r.veg != null ? num(r.veg, 1) : '–'}</b><span>grønt</span></div>
        <div class="stat"><b class="num">${r.minutes ? `${r.minutes}` : '–'}</b><span>minutter</span></div>
      </div></div>
      ${portionCard(r, day)}
      <div class="section-label">Ingredienser <span class="r stepper"><button id="sMinus" type="button">−</button>${servings} port.<button id="sPlus" type="button">+</button></span></div>
      <div class="card pad" style="padding-top:.3rem;padding-bottom:.3rem">${(r.ingredients || []).map((i) => {
        const home = isPantry(i.name, pantry);
        return `<div class="ing${home ? ' home' : ''}"><div>${esc(i.name)}${home ? ' <small>(har vi)</small>' : ''}</div><span>${esc(fmtQty(i.qty * f, i.unit))}</span></div>`;
      }).join('') || '<div class="muted">Ingen ingredienser</div>'}</div>
      <button class="btn" id="rShop" type="button">🛒 Læg på indkøbslisten</button>
      ${(r.steps || []).length ? '<button class="btn soft" id="rCook" type="button" style="margin-top:.5rem">👩‍🍳 Lav maden</button>' : ''}
      ${ratingRow(r)}
      ${(r.steps || []).length ? `<div class="section-label">Sådan gør du</div><div class="card pad"><ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
      <div class="btn-row">
        <button class="btn ghost" id="rFav" type="button">${r.favorite ? '★ Favorit' : '☆ Gem som favorit'}</button>
        ${day ? '<button class="btn ghost" id="rSwap" type="button">⟳ Byt ret</button>' : '<button class="btn ghost" id="rPlan" type="button">📅 Sæt på en dag</button>'}
      </div>
      <button class="btn ghost" id="rEdit" type="button" style="margin-bottom:.5rem">✏️ Ret opskrift</button>
      ${day && p ? '<button class="btn ghost danger-btn" id="rRemove" type="button">Fjern fra madplanen</button>' : ''}
    `);
    if ($('rCook')) $('rCook').onclick = () => openCook(r);
    $('rEdit').onclick = () => openEditRecipe(r, day);
    bindRating($('sheetBody'), r);
    if ($('rRemove')) $('rRemove').onclick = () => confirmRemove($('rRemove'), day);
    $('sMinus').onclick = () => { servings = Math.max(1, servings - 1); draw(); };
    $('sPlus').onclick = () => { servings = Math.min(20, servings + 1); draw(); };
    $('rShop').onclick = () => openShop(null, [{ recipe: r, factor: servings / base, day }]);
    $('rFav').onclick = async () => {
      const { error } = await sb.from('meal_recipes').update({ favorite: !r.favorite, updated_at: new Date().toISOString() }).eq('id', r.id);
      if (error) return toast(error.message);
      r.favorite = !r.favorite; draw(); toast(r.favorite ? 'Gemt som favorit. Claude bruger den igen.' : 'Ikke længere favorit');
    };
    if ($('rSwap')) $('rSwap').onclick = () => openSwap(day);
    if ($('rPlan')) $('rPlan').onclick = () => pickDay(r);
  };
  draw();
}

function pickDay(r) {
  const days = weekDays().filter((d) => d >= todayIso());
  const nextWeek = Array.from({ length: 7 }, (_, i) => iso(addDays(state.week, 7 + i)));
  const all = [...days, ...nextWeek];
  openSheet(`<h2>Hvilken dag?</h2><div class="muted">${esc(r.emoji)} ${esc(r.name)}</div>
    <div class="card rlist" style="margin-top:.7rem">${all.map((d) => {
      const p = state.plan.get(d); const cur = p && state.recipes.get(p.recipe_id);
      return `<button class="r" data-day="${d}" type="button"><b style="width:120px">${esc(fmtDay(d))}</b><span class="muted">${cur ? esc(cur.name) : 'ledig'}</span></button>`;
    }).join('')}</div>`);
  $('sheetBody').querySelectorAll('[data-day]').forEach((b) => b.onclick = async () => {
    closeSheet(); busy(true, 'Gemmer…', '');
    try { await fn({ action: 'set', day: b.dataset.day, recipe_id: r.id }); await loadAll(); render(); toast(`Sat på ${fmtDay(b.dataset.day)}`); }
    catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
  });
}

// ---------- Indkøb ----------
const pantryWords = () => String(state.prefs.pantry || '').split(/[,;\n]/).map((s) => s.trim().toLowerCase()).filter(Boolean);
function isPantry(name, words) {
  // Kun hele ord, så "peber" ikke rammer peberfrugt og "sukker" ikke rammer sukkerærter.
  // Få faste endelser er stadig samme vare: bouillonterning, hvidløgsfed.
  const n = String(name || '').toLowerCase();
  const parts = n.split(/[^a-zæøåéü0-9]+/).filter(Boolean).map((x) => x.replace(/s?(terning(er)?|fed)$/, '') || x);
  return words.some((w) => n === w || parts.includes(w) || (/[^a-zæøåéü0-9]/.test(w) && ` ${n} `.includes(` ${w} `)));
}

// Løs nøgle til at genkende samme vare: små bogstaver, uden "øko" og tegn, fx "Agurk (øko)" = "agurk"
const looseKey = (s) => String(s || '').toLowerCase().replace(/[^a-zæøå0-9 ]+/g, ' ').replace(/(^|\s)øko(logiske?)?(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();

// Saml ingredienser fra flere retter: samme navn og enhed lægges sammen
function collect(entries) {
  const map = new Map();
  for (const { recipe, factor, day } of entries) {
    for (const i of recipe.ingredients || []) {
      let unit = (i.unit || '').trim().toLowerCase(); let qty = Number(i.qty) * factor;
      if (unit === 'kg') { unit = 'g'; qty *= 1000; }
      if (unit === 'l') { unit = 'dl'; qty *= 10; }
      if (unit === 'ml') { unit = 'dl'; qty /= 100; }
      const key = `${i.name.trim().toLowerCase()}|${unit}`;
      const cur = map.get(key) || { name: i.name.trim(), unit, qty: 0, category: i.category, days: new Set() };
      cur.qty += Number.isFinite(qty) ? qty : 0;
      if (day) cur.days.add(day);
      map.set(key, cur);
    }
  }
  return [...map.values()];
}

// Mængde til indkøbslisten: stk som tal (Dosmor viser "2 x"), resten med enhed. Små mængder af krydderier o.l. rundes op.
function shopQty(it) {
  const u = it.unit; let q = it.qty;
  if (!q) return '';
  if (['stk', 'ds', 'bundt', 'pk', 'fed'].includes(u) || !u) { q = Math.ceil(q - 0.05); return u === 'stk' || !u ? String(q) : `${q} ${u}`; }
  if (['spsk', 'tsk'].includes(u)) return '';
  return fmtQty(q, u);
}

async function openShop(days, entries) {
  if (!entries) {
    entries = days.map((d) => { const p = state.plan.get(d); const r = p && state.recipes.get(p.recipe_id); return r ? { recipe: r, factor: 1, day: d } : null; }).filter(Boolean);
  }
  if (!entries.length) return toast('Ingen retter at handle ind til');
  const items = collect(entries);
  const pantry = pantryWords();
  // Indkøbsappens katalog: samme varenavn, kategori og butik som I plejer, så der ikke kommer dubletter
  const { data: cat } = await sb.from('shopping_catalog').select('name_key,name,category,last_store,use_count').order('use_count', { ascending: false }).limit(1000);
  const exact = new Map(); const loose = new Map();
  for (const c of cat || []) {
    if (!exact.has(c.name_key)) exact.set(c.name_key, c);
    const k = looseKey(c.name); if (k && !loose.has(k)) loose.set(k, c);
  }
  items.forEach((i) => {
    const c = exact.get(i.name.toLowerCase()) || loose.get(looseKey(i.name));
    if (c) { i.name = c.name || i.name; i.category = c.category || i.category; i.store = c.last_store || null; i.known = true; }
    i.home = isPantry(i.name, pantry);
    i.on = !i.home;
  });
  const listName = state.prefs.list || 'Indkøb';
  const lists = state.lists;
  let listId = (lists.find((l) => l.name === listName) || lists[0] || {}).id;
  const groups = CATEGORIES.concat([...new Set(items.map((i) => i.category))].filter((c) => !CATEGORIES.includes(c)));
  const CAT_EMOJI = { 'Frugt & grønt': '🥦', 'Kød & fisk': '🥩', 'Mejeri & æg': '🥚', 'Brød & bageri': '🍞', 'Kolonial': '🥫', 'Bagning & krydderier': '🧂', 'Frost': '🧊', 'Pålæg': '🧀', 'Drikkevarer': '🧃', 'Andet': '🛍️' };
  const btnText = () => { const on = items.filter((i) => i.on).length; return [on, `Læg ${on} ${on === 1 ? 'vare' : 'varer'} på listen`]; };
  const [on0, txt0] = btnText();
  openSheet(`
    <h2>🛒 Til indkøbslisten</h2>
    <div class="muted">${entries.length === 1 ? esc(entries[0].recipe.name) : `${entries.length} retter`} · tryk på det, I har hjemme, for at fjerne det.</div>
    <div class="field" style="margin-top:.7rem"><span>Liste</span><select class="input" id="shopList">${lists.map((l) => `<option value="${l.id}"${l.id === listId ? ' selected' : ''}>${esc(l.icon || '')} ${esc(l.name)}</option>`).join('')}</select></div>
    ${groups.filter((g) => items.some((i) => i.category === g)).map((g) => `
      <div class="cat"><span>${CAT_EMOJI[g] || '🛍️'} ${esc(g)}</span></div>
      <div class="shop-grid">${items.map((it, ix) => it.category !== g ? '' : `
        <button type="button" class="shop-tile${it.on ? ' on' : ''}" data-ix="${ix}" aria-pressed="${it.on}">
          <span class="shop-check" aria-hidden="true"></span>
          <span class="shop-txt"><b>${esc(it.name)}</b><small>${esc(shopQty(it) || fmtQty(it.qty, it.unit))}${it.home ? ' · har vi' : ''}${it.store ? ` · ${esc(it.store)}` : ''}</small></span>
        </button>`).join('')}</div>`).join('')}
    <div class="shop-foot"><button class="btn" id="shopGo" type="button"${on0 ? '' : ' disabled'}>${txt0}</button></div>
  `);
  $('shopList').onchange = (e) => { listId = e.target.value; };
  $('sheetBody').querySelectorAll('[data-ix]').forEach((t) => t.onclick = () => {
    const it = items[t.dataset.ix]; it.on = !it.on;
    t.classList.toggle('on', it.on); t.setAttribute('aria-pressed', it.on);
    const [on, txt] = btnText(); $('shopGo').textContent = txt; $('shopGo').disabled = !on;
  });
  $('shopGo').onclick = () => addToShopping(items.filter((i) => i.on), listId, entries);
}

async function addToShopping(items, listId, entries) {
  if (!listId) return toast('Fandt ingen indkøbsliste');
  $('shopGo').disabled = true;
  const { data: existing } = await sb.from('shopping_items').select('name').eq('list_id', listId).eq('checked', false);
  const have = new Set((existing || []).map((e) => looseKey(e.name)));
  const dayNote = (it) => [...it.days].sort().map((d) => DAY_NAMES[fromIso(d).getDay()]).join(', ');
  const rows = items.filter((i) => !have.has(looseKey(i.name))).map((i) => ({
    list_id: listId, name: i.name, qty: shopQty(i), category: i.category || 'Andet', store: i.store || null,
    note: entries.length === 1 ? `🍽️ ${entries[0].recipe.name}` : (i.days.size ? `🍽️ ${dayNote(i)}` : '🍽️ Madplan'),
    added_by: state.me || 'Mad', checked: false, urgent: false,
  }));
  const skipped = items.length - rows.length;
  if (rows.length) {
    const { error } = await sb.from('shopping_items').insert(rows);
    if (error) { $('shopGo').disabled = false; return toast(`Det gik galt: ${error.message}`, 5000); }
  }
  closeSheet();
  toast(`${rows.length} ${rows.length === 1 ? 'vare' : 'varer'} lagt på listen${skipped ? ` (${skipped} stod der allerede)` : ''}`, 3500);
}

// ---------- Retter ----------
function renderRecipes() {
  const q = state.search.trim().toLowerCase();
  const all = [...state.recipes.values()];
  const lastUsed = new Map();
  const nextUse = new Map(); const now = todayIso();
  for (const p of state.plan.values()) if (p.day >= now) { if (!nextUse.has(p.recipe_id) || nextUse.get(p.recipe_id) > p.day) nextUse.set(p.recipe_id, p.day); } else if (!lastUsed.has(p.recipe_id) || lastUsed.get(p.recipe_id) < p.day) lastUsed.set(p.recipe_id, p.day);
  let list = all.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.tags || []).some((t) => t.toLowerCase().includes(q)));
  if (state.filter === 'favoritter') list = list.filter((r) => r.favorite);
  if (state.filter === 'hurtige') list = list.filter((r) => r.minutes && r.minutes <= 25);
  list.sort((a, b) => (b.favorite - a.favorite) || ((b.rating || 0) - (a.rating || 0)) || a.name.localeCompare(b.name, 'da'));
  $('view').innerHTML = `
    <button class="btn soft" id="rAdd" type="button" style="margin:.2rem 0 .6rem">＋ Tilføj en ret</button>
    <input class="input" id="rSearch" placeholder="Søg i retter" value="${esc(state.search)}">
    <div class="chips">${['alle', 'favoritter', 'hurtige'].map((f) => `<button class="chip${state.filter === f ? ' on' : ''}" data-f="${f}" type="button">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}</div>
    ${list.length ? `<div class="card rlist" style="margin-top:.5rem">${list.map((r) => `<button class="r" data-r="${r.id}" type="button">
      <span class="em">${esc(r.emoji)}</span>
      <span style="flex:1;min-width:0"><b>${esc(r.name)}</b><div class="meta">${[r.minutes ? `${r.minutes} min` : '', r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : '', nextUse.get(r.id) ? `på planen ${fmtDay(nextUse.get(r.id))}` : lastUsed.get(r.id) ? `sidst ${fmtDay(lastUsed.get(r.id))}` : ''].filter(Boolean).join(' · ')}</div></span>
      ${r.rating === 1 ? '<span>👍</span>' : r.rating === -1 ? '<span>👎</span>' : ''}${r.favorite ? '<span class="star">★</span>' : ''}</button>`).join('')}</div>`
      : `<div class="card pad muted" style="margin-top:.5rem">${all.length ? 'Ingen retter matcher.' : 'Her samles alle retter, Claude har foreslået. Marker jeres favoritter med ★, så foreslår Claude dem igen.'}</div>`}
  `;
  $('rAdd').onclick = openAddRecipe;
  $('rSearch').oninput = (e) => { state.search = e.target.value; const pos = e.target.selectionStart; renderRecipes(); $('rSearch').focus(); $('rSearch').setSelectionRange(pos, pos); };
  $('view').querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { state.filter = b.dataset.f; renderRecipes(); });
  $('view').querySelectorAll('[data-r]').forEach((b) => b.onclick = () => openRecipe(b.dataset.r));
}

// ---------- Familie (mål og smag) ----------
const MODEL_OPTS = [['opus', 'Opus 5.6 (bedst)'], ['sonnet', 'Sonnet 5.6 (halv pris)'], ['haiku', 'Haiku 5.5 (billigst)']];
const modelSelect = (id, val) => `<select class="input" id="${id}">${MODEL_OPTS.map(([k, l]) => `<option value="${k}"${k === (val || 'opus') ? ' selected' : ''}>${l}</option>`).join('')}</select>`;

function renderFamily() {
  const p = state.prefs;
  const people = p.people || [];
  const lists = state.lists;
  clearTimeout(famTimer); // felterne tegnes om, så et ventende gem ville læse de nye
  $('view').innerHTML = `
    <div class="section-label">Personer og mål pr. dag</div>
    <div class="card pad">
      <div class="person-h"><span>Navn</span><span>Voksen</span><span>kcal/dag</span><span>Protein g</span><span></span></div>
      <div id="people">${people.map((x, i) => personRow(x, i)).join('')}</div>
      <button class="link-btn" id="addPerson" type="button">+ Tilføj person</button>
      <div class="muted small">Portionerne i retterne regnes ud fra de voksnes mål plus ½-¾ portion pr. barn.</div>
    </div>
    <div class="section-label">Smag og ønsker</div>
    <div class="card pad">
      <label class="field"><span>Kan lide</span><textarea class="input" id="fLikes" placeholder="Fx pasta, tacos, laks, frikadeller (Filippa elsker …)">${esc(p.likes || '')}</textarea></label>
      <label class="field"><span>Kan ikke lide</span><textarea class="input" id="fDislikes" placeholder="Fx William: svampe, Filippa: stærk mad">${esc(p.dislikes || '')}</textarea></label>
      <label class="field"><span>Allergier</span><input class="input" id="fAllergies" value="${esc(p.allergies || '')}" placeholder="Ingen"></label>
      <label class="field"><span>Faste ønsker</span><textarea class="input" id="fWishes" placeholder="Fx fisk to gange om ugen, fredag er hyggemad">${esc(p.wishes || '')}</textarea></label>
      <label class="field"><span>Basisvarer I altid har</span><textarea class="input" id="fPantry">${esc(p.pantry || '')}</textarea><small>Kommer ikke med på indkøbslisten. Skil med komma.</small></label>
    </div>
    <div class="section-label">Sunde vaner for de voksne <span class="r">giver ⭐ i Opgaver</span></div>
    <div class="card pad" id="habitBox">
      ${HABITS.map((h) => `<label class="habit-opt"><input type="checkbox" data-habit="${h.key}"${(p.habits || []).includes(h.key) ? ' checked' : ''}><span>${h.emoji} ${esc(h.title)}</span>${h.auto ? '<small>krydses af automatisk fra madloggen</small>' : ''}</label>`).join('')}
      <div class="muted small">Vanerne bliver til opgaver for hver voksen på dashboardets ⭐ Opgaver og kan krydses af i Madlog.</div>
    </div>
    <div class="section-label">Indstillinger</div>
    <div class="card pad">
      <label class="field"><span>Indkøbsliste</span><select class="input" id="fList">${lists.map((l) => `<option${l.name === (p.list || 'Indkøb') ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Claude-model</span>${modelSelect('fModel', (p.models || {}).plan)}<small>Bruges til både ugeforslag og madlog. Opus er bedst (ca. 15 øre pr. foto), Sonnet koster det halve, og Haiku er langt billigst.</small></label>
      <label class="field"><span>Kalender i iCloud</span><input class="input" id="fCal" value="${esc(p.calendar || 'Madplan')}"><small>Godkendte retter lægges her som heldagsbegivenheder, ligesom dashboardet læser dem.</small></label>
    </div>
    <div class="muted small" style="text-align:center;margin:.2rem 0 .4rem">Ændringer gemmes med det samme</div>
    <div class="section-label">Grundindstillinger <span class="r">ens i alle familiens apps</span></div>
    <div class="card pad" id="baseSettings"></div>
    <div class="muted small" style="text-align:center;margin-top:.6rem">Logget ind som ${esc(state.me)}</div>
  `;
  $('addPerson').onclick = () => {
    $('people').insertAdjacentHTML('beforeend', personRow({ name: '', adult: false }, Date.now()));
    $('people').lastElementChild.querySelector('[data-k="name"]').focus();
  };
  $('people').onclick = (e) => {
    const row = e.target.closest('.person'); if (!row) return;
    if (e.target.closest('[data-calc]')) openCalc(row);
    else if (e.target.closest('[data-del]')) askRemovePerson(row);
    else if (e.target.closest('.del-ask')) { row.remove(); saveFamily(); }
  };
  famBase = readFamily();
  if (window.BronimoSettings) BronimoSettings.mount($('baseSettings'), { sb });
}

// Luk = gem (fælles regel): hver ændring gemmes kort efter, med Fortryd i 5 sekunder.
// Lytter på hele siden, så felter på en nytilføjet person også er med.
$('view').addEventListener('change', (e) => {
  if (state.tab !== 'family' || e.target.closest('#baseSettings')) return;
  if (e.target.matches('[data-k="adult"]')) e.target.closest('.person').querySelector('[data-calc]').classList.toggle('hidden', !e.target.checked);
  clearTimeout(famTimer); famTimer = setTimeout(saveFamily, 400);
});
// Lægges appen væk midt i en tekst, gemmes den også
document.addEventListener('visibilitychange', () => { if (document.hidden && state.tab === 'family') saveFamily(); });

// Slet er rød og spørger først; en tom ny række fjernes bare
function askRemovePerson(row) {
  const name = row.querySelector('[data-k="name"]').value.trim();
  if (!name) { row.remove(); saveFamily(); return; }
  if (row.querySelector('.del-ask')) return;
  row.insertAdjacentHTML('beforeend', `<button class="del-ask" type="button">Fjern ${esc(name)}</button>`);
  const ask = row.querySelector('.del-ask');
  setTimeout(() => ask.remove(), 4000);
}

function personRow(x, i) {
  return `<div class="person" data-i="${i}" data-profile="${esc(JSON.stringify(x.profile || null))}">
    <input class="input" data-k="name" value="${esc(x.name || '')}" placeholder="Navn">
    <label style="justify-content:center"><input type="checkbox" data-k="adult"${x.adult ? ' checked' : ''} aria-label="Voksen"></label>
    <input class="input" data-k="kcal" type="number" inputmode="numeric" min="0" max="6000" value="${esc(x.kcal ?? '')}" placeholder="–">
    <input class="input" data-k="protein" type="number" inputmode="numeric" min="0" max="400" value="${esc(x.protein ?? '')}" placeholder="–">
    <button class="link-btn danger" data-del type="button" aria-label="Fjern">✕</button>
    <button class="calc-btn${x.adult ? '' : ' hidden'}" data-calc type="button">${calcLabel(x.profile)}</button>
  </div>`;
}
const calcLabel = (pr) => calcGoals(pr)
  ? `<span>🧮 ${GOALS[pr.goal].label} · ${num(pr.weight, 1)} kg · ${pr.train} træningsdage</span><span class="r">Ret ›</span>`
  : '<span>🧮 Beregn mål ud fra alder, vægt og ønske</span><span class="r">›</span>';

let famTimer = null;
let famBase = null; // felterne, som de så ud, da siden blev tegnet eller sidst gemt
const sameVal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function readFamily() {
  if (!$('fLikes')) return null; // Familie-siden er ikke åben
  const people = [...document.querySelectorAll('#people .person')].map((row) => {
    const v = (k) => row.querySelector(`[data-k="${k}"]`);
    const n = (k) => { const x = v(k).value.trim(); return x === '' ? null : Math.round(Number(x)); };
    let profile = null; try { profile = JSON.parse(row.dataset.profile || 'null'); } catch { /* tom */ }
    return { name: v('name').value.trim(), adult: v('adult').checked, kcal: n('kcal'), protein: n('protein'), ...(profile ? { profile } : {}) };
  }).filter((x) => x.name);
  return {
    people,
    likes: $('fLikes').value.trim(), dislikes: $('fDislikes').value.trim(), allergies: $('fAllergies').value.trim(),
    wishes: $('fWishes').value.trim(), pantry: $('fPantry').value.trim(),
    list: $('fList').value || 'Indkøb', calendar: $('fCal').value.trim() || 'Madplan',
    models: { plan: $('fModel').value, log: $('fModel').value },
    habits: [...document.querySelectorAll('[data-habit]')].filter((x) => x.checked).map((x) => x.dataset.habit),
  };
}

// Er man i gang på Familie-siden? Så må en opdatering fra en anden enhed ikke tegne den om.
function familyBusy() {
  if (state.tab !== 'family' || !$('fLikes')) return false;
  if (!$('sheet').classList.contains('hidden')) return true;
  const a = document.activeElement;
  return !!(a && a.matches('input,textarea,select') && $('view').contains(a)) || !sameVal(readFamily(), famBase);
}

// Gemmer kun de felter, der er ændret her, så den anden voksnes samtidige ændringer ikke overskrives
async function saveFamily() {
  clearTimeout(famTimer);
  const form = readFamily(); if (!form || !famBase) return;
  const keys = Object.keys(form).filter((k) => !sameVal(form[k], famBase[k]));
  if (!keys.length) return;
  const base = famBase; famBase = form;
  const ok = await savePrefs(Object.fromEntries(keys.map((k) => [k, form[k]])));
  if (!ok && famBase === form) famBase = base; // teksten står der stadig og prøves igen ved næste ændring
}

// Gemmer en del af familiens oplysninger med "Gemt ✓ Fortryd". Svarer false, hvis det ikke lykkedes.
async function savePrefs(part) {
  const old = Object.fromEntries(Object.keys(part).map((k) => [k, state.prefs[k]]));
  const store = async (x) => {
    const data = { ...state.prefs, ...x };
    state.prefs = data;
    const { error } = await sb.from('meal_prefs').upsert({ id: 1, data, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    return data;
  };
  let data;
  try { data = await store(part); } catch (e) {
    state.prefs = { ...state.prefs, ...old };
    toast(`Kunne ikke gemme: ${e.message}`, 5000); return false;
  }
  try { await syncHabits(data); } catch (e) { toast(`Gemt, men vanerne kunne ikke oprettes: ${e.message}`, 5000); return true; }
  BronimoSheet.saved(async () => {
    const back = await store(old);
    try { await syncHabits(back); } catch {}
    if (state.tab === 'family' || state.tab === 'week') render();
  });
  return true;
}

// ---------- Beregn kcal- og proteinmål (vejledende) ----------
// Hvilestofskifte: Mifflin-St Jeor. Forbrug = hvilestofskifte × aktivitetsfaktor.
// Aktivitetsfaktor: 1,2 + 0,075 pr. træningsdag (0 dage = 1,2, 4 dage = 1,5, 7 dage = 1,725) + hverdagens bevægelse.
const GOALS = {
  lose: { label: 'Tabe mig', kcal: -500, prot: 1.6, range: '1,4-1,8', note: 'ca. ½ kg om ugen' },
  recomp: { label: 'Tabe mig og bygge muskler', kcal: -350, prot: 2.0, range: '1,8-2,2', note: 'mindre underskud, så musklerne kan følge med' },
  maintain: { label: 'Holde vægten', kcal: 0, prot: 1.4, range: '1,2-1,6', note: 'spis det, du forbruger' },
  gain: { label: 'Øge muskler', kcal: 250, prot: 1.8, range: '1,6-2,2', note: 'lille overskud giver mest muskel og mindst fedt' },
};
const DAILY = [['sit', 'Mest siddende', 0], ['mix', 'Går en del', 0.1], ['active', 'Fysisk arbejde', 0.2]];
const roundTo = (n, step) => Math.round(n / step) * step;
const dec = (n, d = 2) => Number(n).toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${num(Math.abs(n))}`;

function calcGoals(pr) {
  if (!pr || !GOALS[pr.goal] || !(pr.age > 0 && pr.height > 0 && pr.weight > 0)) return null;
  const bmr = 10 * pr.weight + 6.25 * pr.height - 5 * pr.age + (pr.sex === 'm' ? 5 : -161);
  const daily = (DAILY.find((d) => d[0] === pr.daily) || DAILY[0])[2];
  const factor = 1.2 + 0.075 * (Number(pr.train) || 0) + daily;
  const tdee = bmr * factor;
  const g = GOALS[pr.goal];
  const floor = pr.sex === 'm' ? 1500 : 1200; // bunden i appen, uanset regnestykket
  const kcal = Math.max(floor, roundTo(tdee + g.kcal, 50));
  const protein = roundTo(pr.weight * g.prot, 5);
  return { bmr, factor, daily, tdee, kcal, protein, floor, floored: tdee + g.kcal < floor, g };
}

function openCalc(row) {
  const name = row.querySelector('[data-k="name"]').value.trim() || 'personen';
  let saved = null; try { saved = JSON.parse(row.dataset.profile || 'null'); } catch { /* tom */ }
  const pr = { sex: 'm', age: '', height: '', weight: '', train: 3, daily: 'sit', goal: 'maintain', ...(saved || {}) };
  // Justering i forhold til beregningen gemmes, så den følger med, når vægten ændres
  let adjK = Number(saved?.adjK) || 0; let adjP = Number(saved?.adjP) || 0;
  const field = (k, label, unit, max) => `<label class="field"><span>${label}</span><div class="unit-in"><input class="input" data-p="${k}" type="number" inputmode="decimal" min="0" max="${max}" value="${esc(pr[k])}"><i>${unit}</i></div></label>`;
  openSheet(`<div id="calcSheet">
    <div class="sheet-head"><h2>Mål for ${esc(name)}</h2><button class="link-btn" data-close type="button" aria-label="Luk">✕</button></div>
    <div class="muted small" style="margin:.1rem 0 .5rem">Udfyld, så regner appen et dagligt kcal- og proteinmål ud. Du kan rette resultatet bagefter.</div>
    <div class="chips" data-group="sex">${[['m', 'Mand'], ['k', 'Kvinde']].map(([k, l]) => `<button class="chip${pr.sex === k ? ' on' : ''}" data-v="${k}" type="button">${l}</button>`).join('')}</div>
    <div class="calc-grid">${field('age', 'Alder', 'år', 110)}${field('height', 'Højde', 'cm', 250)}${field('weight', 'Vægt', 'kg', 300)}</div>
    <div class="field"><span>Træningsdage om ugen</span>
      <div class="chips daygrid" data-group="train">${[0, 1, 2, 3, 4, 5, 6, 7].map((d) => `<button class="chip${Number(pr.train) === d ? ' on' : ''}" data-v="${d}" type="button">${d}</button>`).join('')}</div></div>
    <div class="field"><span>I hverdagen</span>
      <div class="chips" data-group="daily">${DAILY.map(([k, l]) => `<button class="chip${pr.daily === k ? ' on' : ''}" data-v="${k}" type="button">${l}</button>`).join('')}</div></div>
    <div class="field"><span>Hvad vil du opnå?</span>
      <div class="goal-opts" data-group="goal">${Object.entries(GOALS).map(([k, g]) => `<button class="goal-opt${pr.goal === k ? ' on' : ''}" data-v="${k}" type="button"><b>${g.label}</b><small>${signed(g.kcal)} kcal · ${g.range} g protein/kg</small></button>`).join('')}</div></div>
    <div id="calcOut"></div>
    <div class="muted small ehint">Lukker du arket, gemmes målene på ${esc(name)}.</div></div>`, () => save());

  let howOpen = false;
  const out = () => {
    const d = $('calcOut').querySelector('details'); if (d) howOpen = d.open;
    const r = calcGoals(pr);
    if (!r) { $('calcOut').innerHTML = '<div class="calc-res muted small">Udfyld alder, højde og vægt for at se målet.</div>'; return; }
    const kcal = r.kcal + adjK; const prot = Math.max(0, r.protein + adjP);
    const adj = (v, u) => v ? `<small class="adj">${signed(v)} ${u} rettet · <button class="link-btn" data-reset="${u}" type="button">nulstil</button></small>` : '<small class="adj">beregnet</small>';
    $('calcOut').innerHTML = `<div class="calc-res">
      <div class="calc-big">
        <div><span>Kcal om dagen</span><div class="cstep"><button data-adj="k-" type="button" aria-label="Mindre">−</button><b class="num">${num(kcal)}</b><button data-adj="k+" type="button" aria-label="Mere">+</button></div>${adj(adjK, 'kcal')}</div>
        <div><span>Protein om dagen</span><div class="cstep"><button data-adj="p-" type="button" aria-label="Mindre">−</button><b class="num">${num(prot)} g</b><button data-adj="p+" type="button" aria-label="Mere">+</button></div>${adj(adjP, 'g')}</div>
      </div>
      <details class="calc-how"${howOpen ? ' open' : ''}><summary>Sådan er det regnet</summary>
        <div class="how-row"><span>Hvilestofskifte (Mifflin-St Jeor)</span><b class="num">${num(roundTo(r.bmr, 1))} kcal</b></div>
        <div class="how-sub">10 × ${num(pr.weight, 1)} kg + 6,25 × ${num(pr.height)} cm − 5 × ${num(pr.age)} år ${pr.sex === 'm' ? '+ 5' : '− 161'}</div>
        <div class="how-row"><span>× Aktivitetsfaktor</span><b class="num">${dec(r.factor)}</b></div>
        <div class="how-sub">1,20 + 0,075 × ${num(pr.train)} træningsdage${r.daily ? ` + ${dec(r.daily)} for hverdagen` : ''}</div>
        <div class="how-row"><span>= Forbrug (holde vægten)</span><b class="num">${num(roundTo(r.tdee, 10))} kcal</b></div>
        <div class="how-row"><span>${r.g.kcal < 0 ? 'Underskud' : r.g.kcal > 0 ? 'Overskud' : 'Ingen justering'}: ${r.g.note}</span><b class="num">${signed(r.g.kcal)} kcal</b></div>
        ${r.floored ? `<div class="how-sub">Sat op til ${num(r.floor)} kcal, som er appens bund.</div>` : ''}
        <div class="how-row"><span>Protein: ${num(pr.weight, 1)} kg × ${dec(r.g.prot, 1)} g/kg</span><b class="num">${num(r.protein)} g</b></div>
        <div class="how-sub">Spænd for målet: ${r.g.range} g pr. kg. Afrundet til nærmeste 50 kcal og 5 g.</div>
      </details>
      <div class="calc-note">Vejledende tal ud fra almindelige formler, ikke en lægefaglig vurdering. Følg vægten et par uger og ret med − og +.</div>
    </div>`;
  };
  const box = $('calcSheet');
  box.onclick = (e) => {
    if (e.target.closest('[data-close]')) return closeSheet();
    const rs = e.target.closest('[data-reset]');
    if (rs) { if (rs.dataset.reset === 'g') adjP = 0; else adjK = 0; return out(); }
    const a = e.target.closest('[data-adj]');
    if (a) { const t = a.dataset.adj; if (t[0] === 'k') adjK += t[1] === '+' ? 50 : -50; else adjP += t[1] === '+' ? 5 : -5; return out(); }
    const b = e.target.closest('[data-group] [data-v]'); if (!b) return;
    const grp = b.closest('[data-group]'); const k = grp.dataset.group;
    pr[k] = k === 'train' ? Number(b.dataset.v) : b.dataset.v;
    grp.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b));
    out();
  };
  box.oninput = (e) => { const k = e.target.dataset.p; if (!k) return; const v = parseFloat(String(e.target.value).replace(',', '.')); pr[k] = Number.isFinite(v) && v > 0 ? v : ''; out(); };
  out();

  function save() {
    const keep = { sex: pr.sex, age: pr.age, height: pr.height, weight: pr.weight, train: pr.train, daily: pr.daily, goal: pr.goal };
    const r = calcGoals(keep);
    const profile = r ? { ...keep, adjK, adjP } : keep;
    if (JSON.stringify(profile) === JSON.stringify(saved)) return; // intet ændret
    if (!r && !saved && !keep.age && !keep.height && !keep.weight) return; // åbnet og lukket uden at taste noget
    row.dataset.profile = JSON.stringify(profile);
    if (r) {
      row.querySelector('[data-k="kcal"]').value = r.kcal + adjK;
      row.querySelector('[data-k="protein"]').value = Math.max(0, r.protein + adjP);
    }
    row.querySelector('[data-calc]').innerHTML = calcLabel(keep);
    saveFamily();
  }
}

// ---------- Madlog (kun voksne) og sunde vaner ----------
const MEALS = [['morgenmad', '🥣 Morgenmad'], ['frokost', '🥪 Frokost'], ['aftensmad', '🍽️ Aftensmad'], ['snack', '🍎 Snack']];
// Vaner bliver til ⭐-opgaver (chores_tasks) for hver voksen; titlen er nøglen, så de kan genkendes
const HABITS = [
  { key: 'veg', title: '3 portioner grønt', emoji: '🥦', auto: (t) => t.veg >= 3 },
  { key: 'protein', title: 'Proteinmål nået', emoji: '💪', auto: (t, g) => g.protein > 0 && t.protein >= g.protein },
  { key: 'water', title: '2 liter vand', emoji: '💧' },
  { key: 'sweets', title: 'Ingen slik eller sodavand', emoji: '🍏' },
  { key: 'kcal', title: 'Holdt kcal-målet', emoji: '🎯' },
];
const mealNow = () => { const h = new Date().getHours(); return h < 10 ? 'morgenmad' : h < 14 ? 'frokost' : h >= 17 && h < 21 ? 'aftensmad' : 'snack'; };

function logPerson() {
  const names = adults().map((a) => a.name);
  if (names.includes(state.logPerson)) return state.logPerson;
  const mine = names.find((n) => String(state.me || '').toLowerCase().includes(n.toLowerCase()));
  return mine || names[0] || '';
}
const goalsFor = (name, day) => targetInfo(name).day(day || state.logDay || todayIso());

// ---------- Mål pr. måltid, aftensportion og forslag: fælles fil mad-maal.js (samme som dashboardet) ----------
const mctx = () => ({ people: state.prefs.people || [], data: state.tdata, plan: state.plan, recipes: state.recipes });
const TRAIN_EXTRA = MadMaal.TRAIN_EXTRA;
const targetInfo = (name) => MadMaal.target(mctx(), name);
const portionFor = (name, day, r) => MadMaal.portion(mctx(), name, day, r);
const fmtPortion = MadMaal.fmtPortion;
const mealIdeas = (name, meal, need) => MadMaal.ideas(mctx(), name, meal, need);
const dayPlan = (name, day, log) => MadMaal.dayPlan(mctx(), name, day, log);
async function loadTargetData() { state.tdata = await MadMaal.load(sb); }

const kidFor = (name) => state.kids.find((k) => k.name.toLowerCase() === String(name).toLowerCase());

async function loadLog() {
  const day = state.logDay || todayIso();
  const person = logPerson();
  const [log, kids, tasks] = await Promise.all([
    sb.from('food_log').select('*').eq('day', day).eq('person', person).order('created_at'),
    sb.from('chores_kids').select('id,name,adult').eq('adult', true),
    sb.from('chores_tasks').select('id,title,emoji,stars,kid_id,active').eq('active', true),
  ]);
  if (log.error) throw new Error(log.error.message);
  state.log = log.data || [];
  state.kids = kids.data || [];
  const kid = kidFor(person);
  const titles = HABITS.map((h) => h.title);
  state.habitTasks = kid ? (tasks.data || []).filter((t) => t.kid_id === kid.id && titles.includes(t.title)) : [];
  state.habitDone = [];
  if (kid && state.habitTasks.length) {
    const { data } = await sb.from('chores_done').select('id,task_id').eq('kid_id', kid.id).eq('day', day).in('task_id', state.habitTasks.map((t) => t.id));
    state.habitDone = data || [];
  }
}
let logTimer = 0;
function scheduleLogReload() { clearTimeout(logTimer); logTimer = setTimeout(async () => { try { await loadLog(); if (state.tab === 'log') renderLog(); } catch { /* næste gang */ } }, 400); }

const totals = (rows) => rows.reduce((a, r) => ({ kcal: a.kcal + (Number(r.kcal) || 0), protein: a.protein + (Number(r.protein) || 0), veg: a.veg + (Number(r.veg) || 0) }), { kcal: 0, protein: 0, veg: 0 });

function bar(label, val, goal, unit, over) {
  const pct = goal ? Math.min(100, Math.round((val / goal) * 100)) : 0;
  const cls = goal && val > goal ? (over ? ' over' : ' ok') : goal && val >= goal ? ' ok' : '';
  return `<div class="lbar"><div class="lbar-h"><span>${label}</span><b class="num">${num(val)}${goal ? ` / ${num(goal)}` : ''} ${unit}</b></div>
    <div class="track"><i class="${cls.trim()}" style="width:${goal ? pct : 0}%"></i></div></div>`;
}

function renderLog() {
  if (!state.logDay) state.logDay = todayIso();
  const people = adults();
  if (!people.length) {
    $('view').innerHTML = '<div class="card pad muted">Madloggen er til de voksne. Sæt mindst én person som voksen under Familie, gerne med et kcal- og proteinmål.</div>';
    return;
  }
  const person = logPerson();
  const day = state.logDay; const today = todayIso();
  const g = goalsFor(person);
  const t = totals(state.log);
  const left = g.kcal ? g.kcal - t.kcal : null;
  const plan = state.plan.get(day); const dinner = plan && state.recipes.get(plan.recipe_id);
  const hasDinner = state.log.some((r) => r.meal === 'aftensmad');
  const sel = state.logMeal || mealNow();
  const speech = !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  const groups = MEALS.map(([k, label]) => {
    const rows = state.log.filter((r) => r.meal === k);
    if (!rows.length) return '';
    const sum = totals(rows);
    return `<div class="lgroup"><div class="lgroup-h"><span>${label}</span><small class="num">${num(sum.kcal)} kcal</small></div>
      ${rows.map((r) => `<button class="lentry" data-entry="${r.id}" type="button"><span class="em">${esc(r.emoji)}</span>
        <span class="lt"><b>${esc(r.title)}</b><small>${num(r.kcal)} kcal · ${num(r.protein)} g protein${Number(r.veg) ? ` · ${num(r.veg, 1)} grønt` : ''}${r.source === 'foto' ? ' · 📷' : r.source === 'tale' ? ' · 🎤' : ''}</small></span></button>`).join('')}</div>`;
  }).join('');

  const habits = state.habitTasks.map((task) => {
    const h = HABITS.find((x) => x.title === task.title);
    const done = state.habitDone.some((d) => d.task_id === task.id);
    return `<button class="habit${done ? ' done' : ''}" data-habit-task="${task.id}" type="button"><span>${esc(task.emoji || h.emoji)}</span><b>${esc(task.title)}</b><small>${done ? '✓' : `+${task.stars} ⭐`}</small></button>`;
  }).join('');

  $('view').innerHTML = `
    ${people.length > 1 ? `<div class="chips">${people.map((p) => `<button class="chip${p.name === person ? ' on' : ''}" data-person="${esc(p.name)}" type="button">${esc(p.name)}</button>`).join('')}</div>` : ''}
    <div class="week-nav">
      <button class="round" id="prevDay" type="button" aria-label="Dagen før">‹</button>
      <div class="wk"><b>${day === today ? 'I dag' : fmtDay(day)}</b><small>${day === today ? fmtDay(day) : ''}</small></div>
      <button class="round" id="nextDay" type="button" aria-label="Dagen efter"${day >= today ? ' disabled' : ''}>›</button>
    </div>
    <div class="section-label">Hvad har du spist?</div>
    <div class="card pad addlog">
      <div class="chips small">${MEALS.map(([k, label]) => `<button class="chip${k === sel ? ' on' : ''}" data-meal="${k}" type="button">${label}</button>`).join('')}</div>
      ${state.photo ? `<div class="lphoto"><img src="${state.photo}" alt=""><button class="link-btn danger" id="dropPhoto" type="button">Fjern billede</button></div>` : ''}
      <textarea class="input" id="logText" rows="2" placeholder="Fx 2 rugbrød med æg og en kaffe latte">${esc(state.logDraft || '')}</textarea>
      <div class="btn-row">
        <label class="btn soft icon" title="Tag billede"><input type="file" id="logPhoto" accept="image/*" capture="environment" hidden>📷</label>
        ${speech ? '<button class="btn soft icon" id="logMic" type="button" title="Sig det">🎤</button>' : ''}
        <button class="btn" id="logGo" type="button">Log</button>
      </div>
      ${dinner && !hasDinner ? `<button class="btn ghost" id="logDinner" type="button">${esc(dinner.emoji)} Aftensmad fra madplanen: ${esc(dinner.name)}${dinner.kcal ? ` (${num(Math.round(dinner.kcal * (portionFor(person, day, dinner) || 1)))} kcal)` : ''}</button>` : ''}
      <div class="muted small">Claude skønner kcal, protein og grønt. Bagefter kan du rette antal og gram eller fjerne linjer.</div>
    </div>
    <div class="card pad">
      <div class="lsum"><div><b class="num">${left == null ? num(t.kcal) : num(Math.abs(left))}</b><small>${left == null ? 'kcal i dag' : left >= 0 ? 'kcal tilbage' : 'kcal over'}</small></div></div>
      ${bar('Kalorier', t.kcal, g.kcal, 'kcal', true)}
      ${bar('Protein', t.protein, g.protein, 'g', false)}
      ${bar('Grønt', t.veg, 3, 'portioner', false)}
      ${!g.kcal && !g.protein ? '<div class="muted small">Sæt dine mål under Familie.</div>' : ''}
    </div>
    ${groups || '<div class="muted small" style="text-align:center">Intet logget endnu.</div>'}
    ${g.kcal || g.protein ? dayPlanCard(person, day) : ''}
    ${habits ? `<div class="section-label">Sunde vaner</div><div class="habits">${habits}</div>` : ''}
    ${g.kcal || g.protein ? weekCard(person) : ''}
  `;
  const v = $('view');
  v.querySelectorAll('[data-person]').forEach((b) => b.onclick = () => { state.logPerson = b.dataset.person; ls.set('mad-log-person', state.logPerson); reloadLog(); });
  $('prevDay').onclick = () => { state.logDay = iso(addDays(fromIso(day), -1)); reloadLog(); };
  $('nextDay').onclick = () => { if (day < today) { state.logDay = iso(addDays(fromIso(day), 1)); reloadLog(); } };
  v.querySelectorAll('[data-meal]').forEach((b) => b.onclick = () => { state.logMeal = b.dataset.meal; state.logDraft = $('logText').value; renderLog(); });
  $('logText').oninput = (e) => { state.logDraft = e.target.value; };
  $('logPhoto').onchange = async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try { state.photo = await shrinkImage(f); state.logDraft = $('logText').value; renderLog(); } catch { toast('Kunne ikke læse billedet'); }
  };
  if ($('dropPhoto')) $('dropPhoto').onclick = () => { state.photo = null; renderLog(); };
  if ($('logMic')) $('logMic').onclick = () => listen($('logMic'));
  $('logGo').onclick = () => submitLog(sel);
  if ($('logDinner')) $('logDinner').onclick = () => logDinner(dinner);
  v.querySelectorAll('[data-idea]').forEach((b) => b.onclick = () => logIdea(b.dataset.idea));
  v.querySelectorAll('[data-plan-dinner]').forEach((b) => b.onclick = () => logDinner(dinner));
  v.querySelectorAll('[data-entry]').forEach((b) => b.onclick = () => openEntry(b.dataset.entry));
  v.querySelectorAll('[data-habit-task]').forEach((b) => b.onclick = () => toggleHabit(b.dataset.habitTask));
}

async function reloadLog() {
  state.log = []; state.habitTasks = []; renderLog();
  try { await loadLog(); renderLog(); } catch (e) { toast(`Kunne ikke hente madloggen: ${e.message}`, 5000); }
}

// Billede gøres højst 1280 px og JPEG, så det er hurtigt at sende
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

let spokeIt = false;
function listen(btn) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const r = new SR(); r.lang = 'da-DK'; r.interimResults = true; r.continuous = false;
  const start = $('logText').value.trim();
  btn.classList.add('rec'); btn.textContent = '⏺';
  r.onresult = (e) => {
    const txt = [...e.results].map((x) => x[0].transcript).join(' ');
    $('logText').value = (start ? `${start} ` : '') + txt; state.logDraft = $('logText').value; spokeIt = true;
  };
  r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') toast('Kunne ikke høre dig. Tjek at mikrofonen er tilladt.'); };
  r.onend = () => { btn.classList.remove('rec'); btn.textContent = '🎤'; };
  r.start();
}

async function submitLog(meal) {
  const text = $('logText').value.trim();
  if (!text && !state.photo) return toast('Skriv, sig eller tag et billede af maden');
  busy(true, 'Claude kigger på maden…', 'Det tager typisk 5-15 sekunder.');
  try {
    const { entry } = await fn({ action: 'log', person: logPerson(), day: state.logDay || todayIso(), meal, text, image: state.photo || undefined, source: spokeIt ? 'tale' : 'tekst' });
    state.log.push(entry); state.photo = null; state.logDraft = ''; spokeIt = false;
    await autoHabits(); renderLog();
    openEntry(entry.id, true);
  } catch (e) { toast(e.message, 5000); } finally { busy(false); }
}

async function logDinner(r) {
  const n = Number(r.servings) || 4;
  const day = state.logDay || todayIso();
  const f = portionFor(logPerson(), day, r) || 1;
  const row = { person: logPerson(), day, meal: 'aftensmad', title: r.name, emoji: r.emoji || '🍽️',
    kcal: Math.round((Number(r.kcal) || 0) * f), protein: Math.round((Number(r.protein) || 0) * f), veg: halfUp((Number(r.veg) || 0) * f), items: [], source: 'madplan',
    note: `${fmtPortion(f)} voksenportion af ${n}`, created_by: state.me };
  const { data, error } = await sb.from('food_log').insert(row).select('*').single();
  if (error) return toast(`Kunne ikke logge: ${error.message}`, 5000);
  state.log.push(data); await autoHabits(); if (state.tab === 'log') renderLog();
}

// ---------- Ret et logget måltid: antal, gram og linjer ----------
const round1 = (n) => Math.round(n * 10) / 10;
const halfUp = (n) => Math.round(n * 2) / 2;
const parseNum = (t) => Number(String(t).replace(',', '.').replace('½', '.5'));

// Gør en linje regnbar. Nye linjer har qty/unit/grams fra Claude, ældre kun teksten "2 skiver (60 g)".
function normItem(i) {
  const amount = String(i.amount || '');
  let grams = Number(i.grams) || null;
  if (!grams) { const m = /(\d+(?:[.,]\d+)?)\s*(g|gram|ml)\b/i.exec(amount); if (m) grams = parseNum(m[1]); }
  let qty = Number(i.qty) || null;
  let unit = i.unit || '';
  if (!qty) {
    // "2 skiver (60 g)" giver 2 skiver; "150 g" er kun en mængde og giver 1 portion
    const m = /^\s*(\d+(?:[.,]\d+)?|½)(?![\d.,])\s*([a-zæøå]*)/i.exec(amount);
    if (m && !/^(g|gram|ml)$/i.test(m[2])) { qty = parseNum(m[1]) || 1; if (!unit) unit = m[2]; } else qty = 1;
    if (!unit && grams) unit = 'portion';
  }
  const kcal = Number(i.kcal) || 0; const protein = Number(i.protein) || 0;
  const veg = i.veg == null ? null : Number(i.veg) || 0;
  return { name: String(i.name || ''), unit, qty, grams, kcal, protein, veg, base: { qty, grams, kcal, protein, veg } };
}
// Linjens tal ud fra antal og gram i forhold til Claudes oprindelige skøn
function scaleItem(it) {
  const f = it.base.grams && it.grams != null ? it.grams / it.base.grams : it.qty / (it.base.qty || 1);
  it.kcal = Math.round(it.base.kcal * f); it.protein = round1(it.base.protein * f);
  it.veg = it.base.veg == null ? null : round1(it.base.veg * f);
}
function itemOut(it) {
  return { name: it.name, amount: `${num(it.qty, 1)}${it.unit ? ` ${it.unit}` : ''}${it.grams ? ` (${num(it.grams)} g)` : ''}`,
    qty: it.qty, unit: it.unit, grams: it.grams ? Math.round(it.grams) : 0, kcal: it.kcal, protein: it.protein, veg: it.veg == null ? 0 : it.veg };
}

function openEntry(id, fresh = false) {
  const r = state.log.find((x) => x.id === id); if (!r) return;
  const orig = { kcal: r.kcal, protein: r.protein, veg: r.veg, meal: r.meal, items: r.items };
  const lines = (Array.isArray(r.items) ? r.items : []).map(normItem);
  const hadLines = lines.length > 0;
  // Ældre linjer uden grønt pr. linje: grønt for hele måltidet skaleres med kcal
  const vegKnown = lines.every((l) => l.veg != null);
  const kcal0 = lines.reduce((a, l) => a + l.kcal, 0) || 1;
  let meal = r.meal; let manual = { kcal: r.kcal, protein: r.protein, veg: r.veg };

  const sums = () => {
    if (!lines.length) return hadLines ? { kcal: 0, protein: 0, veg: 0 } : manual;
    const kcal = lines.reduce((a, l) => a + l.kcal, 0);
    return { kcal, protein: Math.round(lines.reduce((a, l) => a + l.protein, 0)),
      veg: vegKnown ? halfUp(lines.reduce((a, l) => a + (l.veg || 0), 0)) : halfUp((Number(r.veg) || 0) * kcal / kcal0) };
  };
  const lineHtml = (l, i) => `<div class="eline" data-i="${i}">
      <div class="eline-t"><b>${esc(l.name)}</b><small class="num">${num(l.kcal)} kcal · ${num(l.protein)} g protein</small></div>
      <div class="eline-c">
        <div class="qty"><button type="button" data-q="-1" aria-label="Færre">−</button><span class="num">${num(l.qty, 1)}${l.unit ? `<small> ${esc(l.unit)}</small>` : ''}</span><button type="button" data-q="1" aria-label="Flere">+</button></div>
        ${l.grams != null ? `<label class="gram"><input class="input num" type="number" inputmode="decimal" value="${Math.round(l.grams)}" data-g aria-label="Gram"><span>g</span></label>` : '<span class="gram"></span>'}
        <button class="xline" type="button" data-x aria-label="Fjern linje">✕</button>
      </div></div>`;
  const totHtml = () => { const t = sums(); return `<b class="num">${num(t.kcal)}</b> kcal · <b class="num">${num(t.protein)}</b> g protein · <b class="num">${num(t.veg, 1)}</b> grønt`; };

  openSheet(`<div class="sheet-head"><h2>${esc(r.emoji)} ${esc(r.title)}</h2><button class="xclose" type="button" id="eClose" aria-label="Luk">✕</button></div>
    ${r.note ? `<div class="muted small">${esc(r.note)}</div>` : ''}
    <div class="chips small emeal">${MEALS.map(([k, l]) => `<button class="chip${k === meal ? ' on' : ''}" data-emeal="${k}" type="button">${l}</button>`).join('')}</div>
    ${hadLines ? `<div class="elines" id="eLines">${lines.map(lineHtml).join('')}</div>
      <div class="eadd"><input class="input" id="eAddText" placeholder="Tilføj linje, fx 1 banan" enterkeyhint="done"><button class="btn soft" id="eAdd" type="button">Tilføj</button></div>
      <div class="etot" id="eTot">${totHtml()}</div>`
    : `<div class="lfields">
      <label class="field"><span>kcal</span><input class="input" id="eKcal" type="number" inputmode="numeric" value="${esc(r.kcal)}"></label>
      <label class="field"><span>Protein g</span><input class="input" id="eProt" type="number" inputmode="numeric" value="${esc(r.protein)}"></label>
      <label class="field"><span>Grønt</span><input class="input" id="eVeg" type="number" inputmode="decimal" step="0.5" value="${esc(r.veg)}"></label>
    </div>`}
    <div class="muted small ehint">${fresh ? 'Ret antal og gram, hvis Claude har gættet forkert. ' : ''}Lukker du arket, gemmes det.</div>
    <button class="btn ghost danger-btn" id="eDel" type="button">Slet måltid</button>`, () => save());

  const box = $('eLines');
  const refresh = (i) => {
    const row = box.querySelector(`[data-i="${i}"]`);
    if (row) row.querySelector('.eline-t small').textContent = `${num(lines[i].kcal)} kcal · ${num(lines[i].protein)} g protein`;
    $('eTot').innerHTML = totHtml();
  };
  const redraw = () => { box.innerHTML = lines.map(lineHtml).join('') || '<div class="muted small" style="padding:.5rem 0">Ingen linjer. Tilføj en, eller slet måltidet.</div>'; $('eTot').innerHTML = totHtml(); };
  if (box) {
    box.addEventListener('click', (e) => {
      const row = e.target.closest('.eline'); if (!row) return;
      const i = Number(row.dataset.i); const l = lines[i];
      const q = e.target.closest('[data-q]');
      if (q) {
        const up = q.dataset.q === '1';
        const step = (up ? l.qty < 1 : l.qty <= 1) ? 0.5 : 1;
        const nq = Math.max(0.5, round1(l.qty + (up ? step : -step)));
        if (nq === l.qty) return;
        if (l.grams != null) l.grams = (l.grams / l.qty) * nq;
        l.qty = nq; scaleItem(l);
        row.querySelector('.qty .num').innerHTML = `${num(l.qty, 1)}${l.unit ? `<small> ${esc(l.unit)}</small>` : ''}`;
        const g = row.querySelector('[data-g]'); if (g) g.value = Math.round(l.grams);
        refresh(i);
      } else if (e.target.closest('[data-x]')) { lines.splice(i, 1); redraw(); }
    });
    box.addEventListener('input', (e) => {
      if (!e.target.matches('[data-g]')) return;
      const i = Number(e.target.closest('.eline').dataset.i); const l = lines[i];
      const g = parseNum(e.target.value);
      if (!Number.isFinite(g) || g < 0) return;
      l.grams = g; scaleItem(l); refresh(i);
    });
    const add = async () => {
      const text = $('eAddText').value.trim(); if (!text) return $('eAddText').focus();
      const btn = $('eAdd'); btn.disabled = true; btn.textContent = '…';
      try {
        const { items } = await fn({ action: 'estimate', meal, text });
        if (!$('eLines')) return; // arket blev lukket imens
        (items || []).forEach((x) => lines.push(normItem(x)));
        $('eAddText').value = ''; redraw();
      } catch (err) { toast(err.message, 5000); } finally { if ($('eAdd')) { btn.disabled = false; btn.textContent = 'Tilføj'; } }
    };
    $('eAdd').onclick = add;
    $('eAddText').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  }
  $('sheetBody').querySelectorAll('[data-emeal]').forEach((b) => b.onclick = () => {
    meal = b.dataset.emeal; $('sheetBody').querySelectorAll('[data-emeal]').forEach((x) => x.classList.toggle('on', x === b));
  });
  $('eClose').onclick = () => closeSheet();

  async function save() {
    let upd;
    if (hadLines) {
      const t = sums();
      upd = { kcal: t.kcal, protein: t.protein, veg: t.veg, meal, items: lines.map(itemOut) };
    } else {
      manual = { kcal: Math.max(0, Math.round(Number($('eKcal')?.value ?? r.kcal) || 0)), protein: Math.max(0, Math.round(Number($('eProt')?.value ?? r.protein) || 0)),
        veg: Math.max(0, parseNum($('eVeg')?.value ?? r.veg) || 0) };
      upd = { ...manual, meal };
    }
    const same = upd.kcal === orig.kcal && upd.protein === orig.protein && Number(upd.veg) === Number(orig.veg) && upd.meal === orig.meal
      && (!hadLines || JSON.stringify(upd.items) === JSON.stringify((orig.items || []).map((x) => itemOut(normItem(x)))));
    if (same) return;
    const { error } = await sb.from('food_log').update(upd).eq('id', id);
    if (error) return toast(`Kunne ikke gemme: ${error.message}`, 5000);
    Object.assign(r, upd); await autoHabits(); renderLog();
    toast('Gemt ✓', 5000, { label: 'Fortryd', run: async () => {
      const { error: e2 } = await sb.from('food_log').update(orig).eq('id', id);
      if (e2) return toast(`Kunne ikke fortryde: ${e2.message}`, 5000);
      Object.assign(r, orig); await autoHabits(); renderLog();
    } });
  }

  // Slet er rød og spørger først
  $('eDel').onclick = () => {
    const b = $('eDel');
    if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.textContent = 'Tryk igen for at slette'; setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.textContent = 'Slet måltid'; } }, 4000); return; }
    deleteEntry(r);
  };
}

async function deleteEntry(r) {
  const { error } = await sb.from('food_log').delete().eq('id', r.id);
  if (error) return toast(`Kunne ikke slette: ${error.message}`, 5000);
  state.log = state.log.filter((x) => x.id !== r.id); dropSheet(); renderLog();
  toast(`${r.title} er slettet`, 5000, { label: 'Fortryd', run: async () => {
    const { data, error: e2 } = await sb.from('food_log').insert(r).select('*').single();
    if (e2) return toast(`Kunne ikke fortryde: ${e2.message}`, 5000);
    state.log.push(data); state.log.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))); await autoHabits(); renderLog();
  } });
}

async function toggleHabit(taskId) {
  const task = state.habitTasks.find((t) => t.id === taskId); const kid = kidFor(logPerson());
  if (!task || !kid) return;
  const done = state.habitDone.find((d) => d.task_id === taskId);
  if (done) {
    const { error } = await sb.from('chores_done').delete().eq('id', done.id);
    if (error) return toast(error.message, 5000);
    state.habitDone = state.habitDone.filter((d) => d !== done);
  } else {
    const { data, error } = await sb.from('chores_done').insert({ task_id: taskId, kid_id: kid.id, day: state.logDay || todayIso(), stars: task.stars || 1, created_by: state.me }).select('id,task_id').single();
    if (error) return toast(error.message, 5000);
    state.habitDone.push(data); toast(`+${task.stars || 1} ⭐`);
  }
  renderLog();
}

// Grønt og protein krydses af af sig selv, når madloggen når målet (kun i dag)
async function autoHabits() {
  if ((state.logDay || todayIso()) !== todayIso()) return;
  const kid = kidFor(logPerson()); if (!kid) return;
  const t = totals(state.log); const g = goalsFor(logPerson());
  for (const task of state.habitTasks) {
    const h = HABITS.find((x) => x.title === task.title);
    if (!h || !h.auto || !h.auto(t, g) || state.habitDone.some((d) => d.task_id === task.id)) continue;
    const { data } = await sb.from('chores_done').insert({ task_id: task.id, kid_id: kid.id, day: todayIso(), stars: task.stars || 1, created_by: 'Madlog' }).select('id,task_id').single();
    if (data) { state.habitDone.push(data); toast(`${task.emoji} ${task.title}: +${task.stars || 1} ⭐`); }
  }
}

// Valgte vaner oprettes/aktiveres som opgaver for hver voksen; fravalgte sættes på pause
async function syncHabits(prefs) {
  const want = new Set(prefs.habits || []);
  const { data: kids, error: kErr } = await sb.from('chores_kids').select('id,name').eq('adult', true);
  if (kErr) throw new Error(kErr.message);
  const names = (prefs.people || []).filter((p) => p.adult).map((p) => p.name.toLowerCase());
  const mine = (kids || []).filter((k) => names.includes(k.name.toLowerCase()));
  const { data: tasks, error } = await sb.from('chores_tasks').select('id,title,kid_id,active').in('title', HABITS.map((h) => h.title));
  if (error) throw new Error(error.message);
  for (const h of HABITS) {
    for (const k of mine) {
      const t = (tasks || []).find((x) => x.title === h.title && x.kid_id === k.id);
      if (want.has(h.key) && !t) {
        const r = await sb.from('chores_tasks').insert({ title: h.title, emoji: h.emoji, stars: 1, kid_id: k.id, active: true, position: 900 });
        if (r.error) throw new Error(r.error.message);
      } else if (t && t.active !== want.has(h.key)) {
        const r = await sb.from('chores_tasks').update({ active: want.has(h.key) }).eq('id', t.id);
        if (r.error) throw new Error(r.error.message);
      }
    }
  }
}

// ---------- Opstart og login ----------
function showAuth(msg) { $('auth').classList.remove('hidden'); $('app').classList.add('hidden'); $('authError').textContent = msg || ''; }
function showApp() { $('auth').classList.add('hidden'); $('app').classList.remove('hidden'); }

let booted = false; let live = false; let listening = false;

// Uden net vises den gemte madplan, så den også kan bruges i butikken. Man logges kun ud, når serveren
// har svaret, at kontoen ikke har adgang, og ikke når svaret bare udebliver.
async function boot() {
  if (booted) return; booted = true;
  const cache = ls.get('mad-cache', null);
  if (cache) showCached(cache);
  await connect(cache);
}
// Vises med det samme ved start, før databasen har svaret
let cachedShown = false;
function showCached(cache) {
  if (cachedShown) return; cachedShown = true;
  state.me = cache.me || ''; state.cal = cache.cal || {};
  state.prefs = cache.prefs || {}; state.recipes = new Map((cache.recipes || []).map((r) => [r.id, r]));
  state.plan = new Map((cache.plan || []).map((p) => [p.day, p])); state.lists = cache.lists || [];
  state.week = defaultWeek();
  showApp(); setTab(state.tab);
}

let connecting = false;
async function connect(cache) {
  if (live || connecting) return; connecting = true;
  const { data: name, error } = await sb.rpc('my_display_name').then((r) => r, (e) => ({ data: null, error: e }));
  connecting = false;
  if (!booted) return; // logget ud imens
  if (error) {
    $('syncDot').classList.add('offline');
    if (cache) toast('Ingen forbindelse. Viser den gemte madplan.', 4000);
    else { booted = false; showAuth('Ingen forbindelse. Prøv igen, når du har net.'); }
    return;
  }
  if (!name) { ls.del('mad-cache'); await sb.auth.signOut({ scope: 'local' }); booted = false; cachedShown = false; showAuth('Din konto har ikke adgang. Bed om at blive tilføjet.'); return; }
  live = true;
  state.me = name;
  if (!state.week) state.week = defaultWeek();
  if (!cache) { showApp(); setTab(state.tab); }
  if (window.BronimoPasskey) BronimoPasskey.offer(sb);
  if (window.BronimoSettings) BronimoSettings.init(sb);
  try { await loadAll(); if (!familyBusy()) render(); } catch (e) { $('syncDot').classList.add('offline'); toast(`Kunne ikke hente data: ${e.message}`, 5000); }
  if (listening) return; listening = true;
  sb.channel('mad').on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_recipes' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_prefs' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'food_log' }, () => { if (state.tab === 'log') scheduleLogReload(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chores_done' }, () => { if (state.tab === 'log') scheduleLogReload(); })
    .subscribe((s) => $('syncDot').classList.toggle('offline', s !== 'SUBSCRIBED'));
}
// Tilbage på nettet eller tilbage i appen: hent det nyeste, eller prøv at forbinde igen
function wake() { if (!booted) return; if (live) { if (Date.now() - loadedAt > 60000 || $('syncDot').classList.contains('offline')) scheduleReload(); } else connect(ls.get('mad-cache', null)); }
window.addEventListener('online', wake);
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

// Er login udløbet uden net, melder Supabase "ingen session", selv om den stadig ligger på telefonen
const hasStoredLogin = () => { try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { return false; } };

if (!window.supabase || typeof window.supabase.createClient !== 'function') {
  showAuth('Kunne ikke indlæse. Tjek internetforbindelsen og genindlæs siden.');
} else {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { experimental: { passkey: true } } });
  sb.auth.onAuthStateChange((e, session) => {
    if (session) setTimeout(() => (booted ? wake() : boot()), 0);
    else if (e === 'INITIAL_SESSION' && hasStoredLogin() && ls.get('mad-cache', null)) setTimeout(boot, 0);
    else { booted = false; live = false; cachedShown = false; if (e === 'SIGNED_OUT') ls.del('mad-cache'); showAuth(); }
  });
  const saved = ls.get('mad-cache', null);
  if (saved && hasStoredLogin()) showCached(saved);
  const doLogin = async () => {
    const email = $('authEmail').value.trim(), password = $('authPassword').value;
    if (!email || !password) { $('authError').textContent = 'Udfyld e-mail og adgangskode.'; return; }
    $('authError').textContent = 'Logger ind…';
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $('authError').textContent = error ? (error.message === 'Invalid login credentials' ? 'Forkert e-mail eller adgangskode.' : error.message) : '';
  };
  $('authLoginBtn').addEventListener('click', doLogin);
  if(window.BronimoPasskey) BronimoPasskey.attachLogin(sb, { after: $('authLoginBtn'), msg: t => { $('authError').textContent = t; } });
  $('authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- Visning: dagens plan i madloggen og portioner ved retten ----------
function dayPlanCard(person, day) {
  const dp = dayPlan(person, day, state.log);
  const today = todayIso(); const isToday = day === today; const h = new Date().getHours();
  const t = totals(state.log);
  const leftK = Math.round(dp.g.kcal - t.kcal); const leftP = Math.round(dp.g.protein - t.protein);
  const cur = MEALS.findIndex(([k]) => k === mealNow());
  const rows = dp.meals.map((m, i) => {
    const pct = (v, g) => (g ? Math.min(100, Math.round((v / g) * 100)) : 0);
    if (m.logged) {
      const ok = m.plan.protein ? m.got.protein >= m.plan.protein * 0.8 : true;
      return `<div class="dp-row done"><div class="dp-h"><span>${m.label}</span><small class="num">${num(m.got.kcal)} kcal · ${num(m.got.protein)} g ${ok ? '✓' : `<span class="warn-t">(mål ${num(m.plan.protein)} g)</span>`}</small></div></div>`;
    }
    if (m.fixed) {
      return `<div class="dp-row"><div class="dp-h"><span>${m.label}</span><small class="num">${num(m.fixed.kcal)} kcal · ${num(m.fixed.protein)} g</small></div>
        <button class="idea plan" data-plan-dinner type="button"><span>${esc(dp.recipe.emoji)}</span><span class="it"><b>${esc(dp.recipe.name)}</b><small>Madplanen · spis ${fmtPortion(dp.portion)} ${dp.portion > 1 ? 'portioner' : 'portion'}</small></span><span class="add">+</span></button></div>`;
    }
    const tg = m.target; const passed = isToday && i < cur && m.key !== 'snack';
    const ideas = mealIdeas(person, m.key, tg);
    const next = isToday && (i === cur || (i > cur && !dp.meals.slice(cur, i).some((x) => !x.logged && !x.fixed && x.key !== 'snack')));
    return `<div class="dp-row${next ? ' next' : ''}${passed ? ' passed' : ''}"><div class="dp-h"><span>${m.label}${next ? ' <i class="nx">næste</i>' : ''}</span><small class="num">ca. ${num(tg.kcal)} kcal · ${num(tg.protein)} g protein</small></div>
      ${passed ? '' : `${next ? '' : '<details class="dp-more"><summary>Se forslag</summary>'}<div class="ideas">${ideas.map((x) => `<button class="idea" data-idea="${esc(JSON.stringify({ meal: m.key, title: x.title, emoji: x.emoji, kcal: x.kcal, protein: x.protein, veg: x.veg || 0, items: x.items || [] }))}" type="button"><span>${esc(x.emoji)}</span><span class="it"><b>${esc(x.title)}</b><small>${num(x.kcal)} kcal · ${num(x.protein)} g${x.fav ? ' · din favorit' : ''}</small></span><span class="add">+</span></button>`).join('')}</div>${next ? '' : '</details>'}`}
    </div>`;
  }).join('');
  const tips = [];
  if (dp.g.train) tips.push(`💪 <b>Træningsdag</b>: +${TRAIN_EXTRA.kcal} kcal og +${TRAIN_EXTRA.protein} g protein er lagt på. Spis et måltid med kulhydrat og lidt protein 1-3 timer før, og få 20-40 g protein inden for et par timer efter.`);
  if (isToday && h >= 20 && leftP > 15) tips.push(`🌙 Du mangler ${num(leftP)} g protein. En let proteinsnack som skyr eller hytteost klarer det uden mange kcal.`);
  else if (isToday && h >= 20 && leftK < 0) tips.push('🌙 Dagens kcal er brugt. Er du sulten, så vælg te, grønt eller en lille portion skyr.');
  const lowP = dp.meals.filter((m) => m.logged && m.key !== 'snack' && m.got.protein < 20);
  if (lowP.length && dp.g.protein) tips.push(`🥚 ${((t) => t[0].toUpperCase() + t.slice(1))(lowP.map((m) => m.label.replace(/^\S+\s/, '').toLowerCase()).join(' og '))} havde under 20 g protein. Kroppen udnytter protein bedst, når det fordeles jævnt med 25-40 g pr. måltid.`);
  if (dp.ti.other) tips.push(`📊 Ud fra madloggen (${dp.ti.other.days} dage) spiser du typisk ${num(dp.ti.other.k)} kcal og ${num(dp.ti.other.p)} g protein før aftensmaden.`);
  return `<div class="section-label">Dagens plan <span class="r">${leftK >= 0 ? `mangler ${num(leftK)} kcal` : `${num(-leftK)} kcal over`} · ${leftP > 0 ? `${num(leftP)} g protein` : 'protein nået ✓'}</span></div>
    <div class="card pad dayplan">${rows}
      ${tips.map((x) => `<div class="dp-tip">${x}</div>`).join('')}
      <div class="muted small">Tryk + for at logge et forslag. Målene pr. måltid er vejledende og fordeles igen, når du logger.</div>
    </div>`;
}

async function logIdea(json) {
  let x; try { x = JSON.parse(json); } catch { return; }
  const row = { person: logPerson(), day: state.logDay || todayIso(), meal: x.meal, title: x.title, emoji: x.emoji || '🍽️',
    kcal: Math.round(x.kcal) || 0, protein: Math.round(x.protein) || 0, veg: Number(x.veg) || 0, items: Array.isArray(x.items) ? x.items : [], source: 'tekst', created_by: state.me };
  const { data, error } = await sb.from('food_log').insert(row).select('*').single();
  if (error) return toast(`Kunne ikke logge: ${error.message}`, 5000);
  state.log.push(data); await autoHabits(); renderLog();
  toast(`${x.title} er logget`, 5000, { label: 'Fortryd', run: async () => {
    const { error: e2 } = await sb.from('food_log').delete().eq('id', data.id);
    if (e2) return toast(`Kunne ikke fortryde: ${e2.message}`, 5000);
    state.log = state.log.filter((r) => r.id !== data.id); renderLog();
  } });
}

function portionCard(r, day) {
  const d = day || todayIso();
  const rows = adults().map((a) => {
    const p = portionFor(a.name, d, r); if (!p) return '';
    const t = targetInfo(a.name).dinner(d);
    const k = Math.round(p * r.kcal); const pr = Math.round(p * (Number(r.protein) || 0));
    const short = t.protein && pr < t.protein - 5;
    return `<div class="por-row"><b>${esc(a.name)}${t.train ? ' 💪' : ''}</b><span class="num">${fmtPortion(p)} ${p > 1 ? 'portioner' : 'portion'}</span><small class="num">${num(k)} kcal · ${num(pr)} g protein${short ? ` <span class="warn-t">· mangler ${num(t.protein - pr)} g, tag fx skyr til</span>` : ''}</small></div>`;
  }).filter(Boolean).join('');
  return rows ? `<div class="section-label">Portion pr. voksen <span class="r">efter jeres mål</span></div><div class="card pad">${rows}</div>` : '';
}

// Ugens fremgang: de sidste 7 dage før i dag
function weekCard(person) {
  const td = state.tdata; if (!td) return '';
  const ti = targetInfo(person); const today = todayIso();
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(fromIso(today), -7 + i)));
  const stats = days.map((d) => {
    const rows = td.log.filter((r) => r.person === person && r.day === d); if (!rows.length) return null;
    const t = totals(rows); const g = ti.day(d);
    return { d, t, g, protOk: g.protein ? t.protein >= g.protein * 0.9 : false, kcalOk: g.kcal ? Math.abs(t.kcal - g.kcal) <= g.kcal * 0.1 : false };
  });
  const got = stats.filter(Boolean); if (!got.length) return '';
  const avgK = got.reduce((a, x) => a + x.t.kcal, 0) / got.length; const avgP = got.reduce((a, x) => a + x.t.protein, 0) / got.length;
  const dots = stats.map((x, i) => `<span class="wd${x ? (x.protOk && x.kcalOk ? ' ok' : x.protOk || x.kcalOk ? ' half' : ' miss') : ''}" title="${days[i]}">${DAY_NAMES[fromIso(days[i]).getDay()][0]}</span>`).join('');
  return `<div class="section-label">Ugens fremgang <span class="r">sidste 7 dage</span></div>
    <div class="card pad wk-prog">
      <div class="wdots">${dots}</div>
      <div class="stats">
        <div class="stat"><b class="num">${got.length}/7</b><span>dage logget</span></div>
        <div class="stat"><b class="num">${num(avgK)}</b><span>kcal snit${ti.K ? ` / ${num(ti.K)}` : ''}</span></div>
        <div class="stat"><b class="num">${num(avgP)} g</b><span>protein snit${ti.P ? ` / ${num(ti.P)}` : ''}</span></div>
        <div class="stat"><b class="num">${got.filter((x) => x.protOk).length}</b><span>dage protein nået</span></div>
      </div>
      <div class="muted small">Grøn: kcal inden for 10 % og protein nået. Gul: én af dem. Rød: ingen. Grå: intet logget.</div>
    </div>`;
}
