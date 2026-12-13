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
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* fuld */ } },
};

let sb = null;
const state = {
  me: '', tab: 'week', week: null, prefs: {}, recipes: new Map(), plan: new Map(), lists: [],
  summary: ls.get('mad-summary', null), filter: 'alle', search: '',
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
function toast(msg, ms = 2600) {
  $('toastMsg').textContent = msg; $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms);
}
function busy(on, title, text) {
  $('busy').classList.toggle('hidden', !on);
  if (on) { $('busyTitle').textContent = title || 'Claude tænker…'; $('busyText').textContent = text || 'Det tager typisk 20-60 sekunder.'; }
}
function openSheet(html) {
  $('sheetBody').innerHTML = html;
  $('sheet').classList.remove('hidden'); $('sheetBg').classList.remove('hidden');
  $('sheet').scrollTop = 0;
}
function closeSheet() { $('sheet').classList.add('hidden'); $('sheetBg').classList.add('hidden'); $('sheetBody').innerHTML = ''; }
$('sheetBg').addEventListener('click', closeSheet);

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
  const from = iso(addDays(state.week, -35)), to = iso(addDays(state.week, 21));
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
  ls.set('mad-cache', { prefs: state.prefs, recipes: recipes.data, plan: plan.data, lists: state.lists, at: Date.now() });
}

let reloadTimer = 0;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => { try { await loadAll(); render(); } catch { /* prøv næste gang */ } }, 400);
}

// ---------- Visning ----------
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  render();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabbar button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

function render() {
  const t = { week: 'Madplan', recipes: 'Retter', family: 'Familie' }[state.tab];
  $('title').textContent = t;
  if (state.tab === 'week') renderWeek();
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
  // Aftensmaden bør dække ca. en tredjedel af dagens mål
  const goalK = ad.filter((p) => p.kcal).length ? ad.filter((p) => p.kcal).reduce((a, p) => a + Number(p.kcal), 0) / ad.filter((p) => p.kcal).length / 3 : null;
  const goalP = ad.filter((p) => p.protein).length ? ad.filter((p) => p.protein).reduce((a, p) => a + Number(p.protein), 0) / ad.filter((p) => p.protein).length / 3 : null;
  const bar = (v, g) => { if (!v || !g) return ''; const pct = Math.min(100, (v / g) * 100); return `<div class="bar"><i class="${pct < 80 ? 'warn' : ''}" style="width:${pct}%"></i></div>`; };
  return `<div class="card pad">
    <div class="stats">
      <div class="stat"><b class="num">${kcal ? num(kcal) : '–'}</b><span>kcal snit</span></div>
      <div class="stat"><b class="num">${prot ? `${num(prot)} g` : '–'}</b><span>protein snit</span></div>
      <div class="stat"><b class="num">${num(veg, 1)}</b><span>grønt i alt</span></div>
      <div class="stat"><b class="num">${rs.length}</b><span>retter</span></div>
    </div>
    ${goalK || goalP ? `<div style="margin-top:.6rem">
      ${goalP ? `<div class="goalrow"><span>Protein pr. voksenportion</span><span>${prot ? num(prot) : '–'} / ${num(goalP)} g</span></div>${bar(prot, goalP)}` : ''}
      ${goalK ? `<div class="goalrow"><span>Kcal pr. voksenportion</span><span>${kcal ? num(kcal) : '–'} / ${num(goalK)}</span></div>${bar(kcal, goalK)}` : ''}
      <div class="muted small">Mål for aftensmad = ca. en tredjedel af de voksnes dagsmål.</div></div>`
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
    const tags = [];
    if (p) tags.push(p.status === 'godkendt' ? '<span class="tag t-ok">I kalenderen</span>' : '<span class="tag t-new">Forslag</span>');
    if (r && r.minutes && r.minutes <= 25) tags.push(`<span class="tag t-busy">${r.minutes} min</span>`);
    if (r && (r.tags || []).some((t) => /børn/i.test(t))) tags.push('<span class="tag t-kid">Børnefavorit</span>');
    const meta = r ? [r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : '', r.veg ? `${num(r.veg, 1)} grønt` : ''].filter(Boolean).join(' · ') : '';
    return `<div class="day${d === today ? ' today' : ''}${d < today ? ' past' : ''}">
      <div class="dl">${DAY_NAMES[dt.getDay()]}<b>${dt.getDate()}</b></div>
      <div class="em">${r ? esc(r.emoji) : '·'}</div>
      <button class="dmain" data-open="${d}" type="button">
        <div class="dish${r ? '' : ' empty'}">${r ? esc(r.name) : 'Ikke planlagt'}</div>
        ${r || p ? `<div class="meta">${tags.join('')}${esc(meta)}</div>` : ''}
      </button>
      <button class="swap" data-swap="${d}" type="button" aria-label="Byt ret">⟳</button>
    </div>`;
  }).join('');

  const open = days.filter((d) => d >= today && state.plan.get(d)?.status !== 'godkendt');
  const pending = days.filter((d) => state.plan.get(d)?.status === 'forslag');
  const planned = days.filter((d) => state.plan.get(d));
  const sum = state.summary && state.summary.week === iso(state.week) ? state.summary.text : '';

  $('view').innerHTML = `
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
    toast(days.length === 1 ? 'Ny ret klar' : 'Forslaget er klar. Byt de retter, I ikke vil have, og godkend.');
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
  const favs = [...state.recipes.values()].sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, 'da')).slice(0, 40);
  openSheet(`
    <h2>${esc(fmtDay(day)[0].toUpperCase() + fmtDay(day).slice(1))}</h2>
    <div class="muted">${cur ? `Nu: ${esc(cur.emoji)} ${esc(cur.name)}` : 'Ingen ret endnu'}</div>
    <div class="section-label">Spørg Claude</div>
    <input class="input" id="swapWish" placeholder="Ønske (valgfrit), fx fisk, hurtig, vegetar" maxlength="200">
    <div class="chips">${['Hurtig', 'Fisk', 'Vegetar', 'Børnefavorit', 'Rester', 'Hyggemad'].map((c) => `<button class="chip" data-wish="${c}" type="button">${c}</button>`).join('')}</div>
    <button class="btn" id="swapAsk" type="button" style="margin-top:.5rem">✨ Ny ret fra Claude</button>
    ${favs.length ? `<div class="section-label">Eller vælg en gemt ret</div>
      <div class="card rlist">${favs.map((r) => `<button class="r" data-pick="${r.id}" type="button"><span class="em">${esc(r.emoji)}</span><span style="flex:1"><b>${esc(r.name)}</b><div class="meta">${[r.minutes ? `${r.minutes} min` : '', r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : ''].filter(Boolean).join(' · ')}</div></span>${r.favorite ? '<span class="star">★</span>' : ''}</button>`).join('')}</div>` : ''}
    ${p ? '<button class="link-btn danger" id="swapClear" type="button" style="margin-top:.6rem">Fjern retten fra dagen</button>' : ''}
  `);
  $('sheetBody').querySelectorAll('[data-wish]').forEach((c) => c.onclick = () => {
    c.classList.toggle('on');
    $('swapWish').value = [...$('sheetBody').querySelectorAll('[data-wish].on')].map((x) => x.dataset.wish.toLowerCase()).join(', ');
  });
  $('swapAsk').onclick = () => { const w = $('swapWish').value.trim(); closeSheet(); suggestDays([day], w); };
  $('sheetBody').querySelectorAll('[data-pick]').forEach((b) => b.onclick = async () => {
    closeSheet(); busy(true, 'Gemmer…', '');
    try { await fn({ action: 'set', day, recipe_id: b.dataset.pick }); await loadAll(); render(); toast('Retten er byttet'); }
    catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
  });
  if ($('swapClear')) $('swapClear').onclick = async () => {
    closeSheet(); busy(true, 'Fjerner…', '');
    try { await fn({ action: 'clear', day }); await loadAll(); render(); toast('Dagen er tømt'); }
    catch (e) { toast(`Det gik galt: ${e.message}`, 5000); } finally { busy(false); }
  };
}

// ---------- Ret ----------
function openRecipe(id, day) {
  const r = state.recipes.get(id); if (!r) return;
  const p = day && state.plan.get(day);
  const base = r.servings || 4;
  let servings = Number(state.prefs.servings) || base;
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
      <div class="section-label">Ingredienser <span class="r stepper"><button id="sMinus" type="button">−</button>${servings} pers.<button id="sPlus" type="button">+</button></span></div>
      <div class="card pad" style="padding-top:.3rem;padding-bottom:.3rem">${(r.ingredients || []).map((i) => {
        const home = isPantry(i.name, pantry);
        return `<div class="ing${home ? ' home' : ''}"><div>${esc(i.name)}${home ? ' <small>(har vi)</small>' : ''}</div><span>${esc(fmtQty(i.qty * f, i.unit))}</span></div>`;
      }).join('') || '<div class="muted">Ingen ingredienser</div>'}</div>
      <button class="btn" id="rShop" type="button">🛒 Læg på indkøbslisten</button>
      ${(r.steps || []).length ? `<div class="section-label">Sådan gør du</div><div class="card pad"><ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>` : ''}
      <div class="btn-row">
        <button class="btn ghost" id="rFav" type="button">${r.favorite ? '★ Favorit' : '☆ Gem som favorit'}</button>
        ${day ? '<button class="btn ghost" id="rSwap" type="button">⟳ Byt ret</button>' : '<button class="btn ghost" id="rPlan" type="button">📅 Sæt på en dag</button>'}
      </div>
    `);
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
  const n = String(name || '').toLowerCase();
  return words.some((w) => n === w || n.split(/[\s-]+/).includes(w) || (w.length > 4 && n.includes(w)));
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
    entries = days.map((d) => { const p = state.plan.get(d); const r = p && state.recipes.get(p.recipe_id); return r ? { recipe: r, factor: (Number(state.prefs.servings) || r.servings || 4) / (r.servings || 4), day: d } : null; }).filter(Boolean);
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
  const draw = () => {
    const on = items.filter((i) => i.on).length;
    openSheet(`
      <h2>🛒 Til indkøbslisten</h2>
      <div class="muted">${entries.length === 1 ? esc(entries[0].recipe.name) : `${entries.length} retter`} · fjern flueben ved det, I har hjemme.</div>
      <div class="field" style="margin-top:.7rem"><span>Liste</span><select class="input" id="shopList">${lists.map((l) => `<option value="${l.id}"${l.id === listId ? ' selected' : ''}>${esc(l.icon || '')} ${esc(l.name)}</option>`).join('')}</select></div>
      ${groups.filter((g) => items.some((i) => i.category === g)).map((g) => `<div class="cat">${esc(g)}</div>${items.map((it, ix) => it.category !== g ? '' : `
        <label class="shop${it.on ? '' : ' off'}"><input type="checkbox" data-ix="${ix}"${it.on ? ' checked' : ''}>${esc(it.name)}${it.home ? ' <small class="muted">(har vi)</small>' : ''}<span class="q">${esc(shopQty(it) || fmtQty(it.qty, it.unit))}${it.store ? ` · ${esc(it.store)}` : ''}</span></label>`).join('')}`).join('')}
      <button class="btn" id="shopGo" type="button" style="margin-top:1rem"${on ? '' : ' disabled'}>Læg ${on} ${on === 1 ? 'vare' : 'varer'} på listen</button>
    `);
    $('shopList').onchange = (e) => { listId = e.target.value; };
    $('sheetBody').querySelectorAll('[data-ix]').forEach((c) => c.onchange = () => { items[c.dataset.ix].on = c.checked; draw(); });
    $('shopGo').onclick = () => addToShopping(items.filter((i) => i.on), listId, entries);
  };
  draw();
}

async function addToShopping(items, listId, entries) {
  if (!listId) return toast('Fandt ingen indkøbsliste');
  $('shopGo').disabled = true;
  const { data: existing } = await sb.from('shopping_items').select('name').eq('list_id', listId).eq('checked', false);
  const have = new Set((existing || []).map((e) => looseKey(e.name)));
  const dayNote = (it) => [...it.days].sort().map((d) => DAY_NAMES[fromIso(d).getDay()]).join(', ');
  const rows = items.filter((i) => !have.has(looseKey(i.name))).map((i) => ({
    list_id: listId, name: i.name, qty: shopQty(i) || null, category: i.category || 'Andet', store: i.store || null,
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
  for (const p of state.plan.values()) if (!lastUsed.has(p.recipe_id) || lastUsed.get(p.recipe_id) < p.day) lastUsed.set(p.recipe_id, p.day);
  let list = all.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.tags || []).some((t) => t.toLowerCase().includes(q)));
  if (state.filter === 'favoritter') list = list.filter((r) => r.favorite);
  if (state.filter === 'hurtige') list = list.filter((r) => r.minutes && r.minutes <= 25);
  list.sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name, 'da'));
  $('view').innerHTML = `
    <input class="input" id="rSearch" placeholder="Søg i retter" value="${esc(state.search)}">
    <div class="chips">${['alle', 'favoritter', 'hurtige'].map((f) => `<button class="chip${state.filter === f ? ' on' : ''}" data-f="${f}" type="button">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}</div>
    ${list.length ? `<div class="card rlist" style="margin-top:.5rem">${list.map((r) => `<button class="r" data-r="${r.id}" type="button">
      <span class="em">${esc(r.emoji)}</span>
      <span style="flex:1;min-width:0"><b>${esc(r.name)}</b><div class="meta">${[r.minutes ? `${r.minutes} min` : '', r.kcal ? `${num(r.kcal)} kcal` : '', r.protein ? `${num(r.protein)} g protein` : '', lastUsed.get(r.id) ? `sidst ${fmtDay(lastUsed.get(r.id))}` : ''].filter(Boolean).join(' · ')}</div></span>
      ${r.favorite ? '<span class="star">★</span>' : ''}</button>`).join('')}</div>`
      : `<div class="card pad muted" style="margin-top:.5rem">${all.length ? 'Ingen retter matcher.' : 'Her samles alle retter, Claude har foreslået. Marker jeres favoritter med ★, så foreslår Claude dem igen.'}</div>`}
  `;
  $('rSearch').oninput = (e) => { state.search = e.target.value; const pos = e.target.selectionStart; renderRecipes(); $('rSearch').focus(); $('rSearch').setSelectionRange(pos, pos); };
  $('view').querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { state.filter = b.dataset.f; renderRecipes(); });
  $('view').querySelectorAll('[data-r]').forEach((b) => b.onclick = () => openRecipe(b.dataset.r));
}

// ---------- Familie (mål og smag) ----------
function renderFamily() {
  const p = state.prefs;
  const people = p.people || [];
  const lists = state.lists;
  $('view').innerHTML = `
    <div class="section-label">Personer og mål pr. dag</div>
    <div class="card pad">
      <div class="person-h"><span>Navn</span><span>Voksen</span><span>kcal/dag</span><span>Protein g</span><span></span></div>
      <div id="people">${people.map((x, i) => personRow(x, i)).join('')}</div>
      <button class="link-btn" id="addPerson" type="button">+ Tilføj person</button>
      <div class="muted small">Madplanen sigter efter, at aftensmaden dækker ca. en tredjedel af de voksnes mål. Børnene har ingen mål.</div>
    </div>
    <div class="section-label">Smag og ønsker</div>
    <div class="card pad">
      <label class="field"><span>Kan lide</span><textarea class="input" id="fLikes" placeholder="Fx pasta, tacos, laks, frikadeller (Filippa elsker …)">${esc(p.likes || '')}</textarea></label>
      <label class="field"><span>Kan ikke lide</span><textarea class="input" id="fDislikes" placeholder="Fx William: svampe, Filippa: stærk mad">${esc(p.dislikes || '')}</textarea></label>
      <label class="field"><span>Allergier</span><input class="input" id="fAllergies" value="${esc(p.allergies || '')}" placeholder="Ingen"></label>
      <label class="field"><span>Faste ønsker</span><textarea class="input" id="fWishes" placeholder="Fx fisk to gange om ugen, fredag er hyggemad">${esc(p.wishes || '')}</textarea></label>
      <label class="field"><span>Basisvarer I altid har</span><textarea class="input" id="fPantry">${esc(p.pantry || '')}</textarea><small>Kommer ikke med på indkøbslisten. Skil med komma.</small></label>
    </div>
    <div class="section-label">Indstillinger</div>
    <div class="card pad">
      <label class="field"><span>Portioner pr. ret</span><input class="input" id="fServings" type="number" min="1" max="20" inputmode="numeric" value="${esc(p.servings || 4)}"></label>
      <label class="field"><span>Indkøbsliste</span><select class="input" id="fList">${lists.map((l) => `<option${l.name === (p.list || 'Indkøb') ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Kalender i iCloud</span><input class="input" id="fCal" value="${esc(p.calendar || 'Madplan')}"><small>Godkendte retter lægges her som heldagsbegivenheder, ligesom dashboardet læser dem.</small></label>
    </div>
    <button class="btn" id="saveFam" type="button">Gem</button>
    <div class="muted small" style="text-align:center;margin-top:1rem">Logget ind som ${esc(state.me)} · <button class="link-btn" id="logout" type="button">Log ud</button></div>
  `;
  const bindPeople = () => $('people').querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { b.closest('.person').remove(); });
  bindPeople();
  $('addPerson').onclick = () => { $('people').insertAdjacentHTML('beforeend', personRow({ name: '', adult: false }, Date.now())); bindPeople(); };
  $('saveFam').onclick = saveFamily;
  $('logout').onclick = async () => { await sb.auth.signOut(); location.reload(); };
}

function personRow(x, i) {
  return `<div class="person" data-i="${i}">
    <input class="input" data-k="name" value="${esc(x.name || '')}" placeholder="Navn">
    <label style="justify-content:center"><input type="checkbox" data-k="adult"${x.adult ? ' checked' : ''} aria-label="Voksen"></label>
    <input class="input" data-k="kcal" type="number" inputmode="numeric" min="0" max="6000" value="${esc(x.kcal ?? '')}" placeholder="–">
    <input class="input" data-k="protein" type="number" inputmode="numeric" min="0" max="400" value="${esc(x.protein ?? '')}" placeholder="–">
    <button class="link-btn danger" data-del type="button" aria-label="Fjern">✕</button>
  </div>`;
}

async function saveFamily() {
  const people = [...document.querySelectorAll('#people .person')].map((row) => {
    const v = (k) => row.querySelector(`[data-k="${k}"]`);
    const n = (k) => { const x = v(k).value.trim(); return x === '' ? null : Math.round(Number(x)); };
    return { name: v('name').value.trim(), adult: v('adult').checked, kcal: n('kcal'), protein: n('protein') };
  }).filter((x) => x.name);
  const data = {
    ...state.prefs,
    people,
    likes: $('fLikes').value.trim(), dislikes: $('fDislikes').value.trim(), allergies: $('fAllergies').value.trim(),
    wishes: $('fWishes').value.trim(), pantry: $('fPantry').value.trim(),
    servings: Math.min(20, Math.max(1, Number($('fServings').value) || 4)),
    list: $('fList').value || 'Indkøb', calendar: $('fCal').value.trim() || 'Madplan',
  };
  const { error } = await sb.from('meal_prefs').upsert({ id: 1, data, updated_at: new Date().toISOString() });
  if (error) return toast(`Kunne ikke gemme: ${error.message}`, 5000);
  state.prefs = data; toast('Gemt');
}

// ---------- Opstart og login ----------
function showAuth(msg) { $('auth').classList.remove('hidden'); $('app').classList.add('hidden'); $('authError').textContent = msg || ''; }
function showApp() { $('auth').classList.add('hidden'); $('app').classList.remove('hidden'); }

let booted = false;
async function boot() {
  if (booted) return; booted = true;
  const { data: name, error } = await sb.rpc('my_display_name');
  if (error || !name) { await sb.auth.signOut(); booted = false; showAuth('Din konto har ikke adgang. Bed om at blive tilføjet.'); return; }
  state.me = name;
  showApp();
  state.week = defaultWeek();
  const cache = ls.get('mad-cache', null);
  if (cache) {
    state.prefs = cache.prefs || {}; state.recipes = new Map((cache.recipes || []).map((r) => [r.id, r]));
    state.plan = new Map((cache.plan || []).map((p) => [p.day, p])); state.lists = cache.lists || [];
  }
  setTab(state.tab);
  try { await loadAll(); render(); } catch (e) { $('syncDot').classList.add('offline'); toast(`Kunne ikke hente data: ${e.message}`, 5000); }
  sb.channel('mad').on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_recipes' }, scheduleReload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_prefs' }, scheduleReload)
    .subscribe((s) => $('syncDot').classList.toggle('offline', s !== 'SUBSCRIBED'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleReload(); });
}

if (!window.supabase || typeof window.supabase.createClient !== 'function') {
  showAuth('Kunne ikke indlæse. Tjek internetforbindelsen og genindlæs siden.');
} else {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  sb.auth.onAuthStateChange((_e, session) => { if (session) setTimeout(boot, 0); else { booted = false; showAuth(); } });
  const doLogin = async () => {
    const email = $('authEmail').value.trim(), password = $('authPassword').value;
    if (!email || !password) { $('authError').textContent = 'Udfyld e-mail og adgangskode.'; return; }
    $('authError').textContent = 'Logger ind…';
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $('authError').textContent = error ? (error.message === 'Invalid login credentials' ? 'Forkert e-mail eller adgangskode.' : error.message) : '';
  };
  $('authLoginBtn').addEventListener('click', doLogin);
  $('authPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
