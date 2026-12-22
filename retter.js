// Egne retter (tilføj, ret, slet) og kogevisning. Bruger hjælperne fra app.js.
'use strict';

// ---------- Tilføj en ret: tekst, link eller billede, som Claude sætter op ----------
function openAddRecipe() {
  let photo = null;
  openSheet(`<div class="sheet-head"><h2>Tilføj en ret</h2><button class="xclose" id="aClose" type="button" aria-label="Luk">✕</button></div>
    <div class="muted small">Skriv retten, indsæt et link eller tag et billede af opskriften. Claude sætter den op med mængder, trin og næring.</div>
    <textarea class="input" id="aText" rows="5" maxlength="8000" placeholder="Fx farmors frikadeller, eller https://…" style="margin-top:.7rem"></textarea>
    <div id="aPhotoBox"></div>
    <div class="btn-row"><label class="btn soft icon" title="Tag eller vælg billede"><input type="file" id="aPhoto" accept="image/*" hidden>📷</label>
      <button class="btn" id="aGo" type="button">Tilføj</button></div>`);
  $('aClose').onclick = () => closeSheet();
  $('aPhoto').onchange = async (e) => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    try { photo = await shrinkImage(f); $('aPhotoBox').innerHTML = `<div class="lphoto"><img src="${photo}" alt="Billede af opskriften"></div>`; } catch { toast('Kunne ikke læse billedet'); }
  };
  $('aGo').onclick = async () => {
    const text = $('aText').value.trim();
    if (!text && !photo) return toast('Skriv en ret, indsæt et link eller tag et billede');
    const url = /^https?:\/\/\S+$/i.test(text) ? text : undefined;
    busy(true, url ? 'Claude læser opskriften…' : 'Claude sætter retten op…', 'Det tager typisk 10-30 sekunder.');
    try {
      const { recipe } = await fn({ action: 'recipe', text: url ? undefined : text, url, image: photo || undefined });
      state.recipes.set(recipe.id, recipe);
      closeSheet(); render(); openRecipe(recipe.id);
      toast('Retten er tilføjet. Tjek mængderne, og ret dem, hvis noget er forkert.', 4000);
    } catch (e) { toast(e.message, 6000); } finally { busy(false); } // arket bliver stående ved fejl, så teksten ikke tabes
  };
}

// ---------- Ret eller slet en ret ----------
const UNITS = ['g', 'kg', 'ml', 'dl', 'l', 'stk', 'spsk', 'tsk', 'fed', 'bundt', 'ds', 'pk', 'knsp', 'skive', 'skiver'];
const ingLine = (i) => [Number(i.qty) ? num(i.qty, 2).replace(/\./g, '') : '', i.unit || '', i.name].filter(Boolean).join(' ');

// "600 g Kyllingebryst" -> { qty:600, unit:'g', name:'Kyllingebryst' }. Kategorien følger med fra den gamle liste.
function parseIng(line, old = []) {
  const m = /^\s*(\d+(?:[.,]\d+)?|½|¼|¾)?\s*(.*)$/.exec(line);
  const frac = { '½': 0.5, '¼': 0.25, '¾': 0.75 };
  const qty = m[1] ? frac[m[1]] || Number(m[1].replace(',', '.')) : 0;
  let name = m[2].trim(); let unit = '';
  const u = /^(\S+)\s+(.+)$/.exec(name);
  if (u && UNITS.includes(u[1].toLowerCase())) { unit = u[1].toLowerCase(); name = u[2].trim(); }
  if (!name) return null;
  const was = old.find((i) => i.name.toLowerCase() === name.toLowerCase());
  return { name: name.slice(0, 80), qty, unit, category: was ? was.category : 'Andet' };
}

function openEditRecipe(r, day) {
  const n = (id, label, v, step = 1) => `<label class="field"><span>${label}</span><input class="input" id="${id}" type="number" inputmode="decimal" min="0" step="${step}" value="${esc(v ?? '')}"></label>`;
  const back = () => openRecipe(r.id, day);
  openSheet(`<div class="sheet-head"><h2>Ret opskrift</h2><button class="xclose" id="rClose" type="button" aria-label="Luk">✕</button></div>
    <label class="field"><span>Navn</span><input class="input" id="eName" maxlength="120" value="${esc(r.name)}"></label>
    <div class="lfields">${n('eMin', 'Minutter', r.minutes)}${n('eServ', 'Portioner', r.servings)}${n('eVegR', 'Grønt', r.veg, 0.5)}</div>
    <div class="lfields two">${n('eKcalR', 'kcal pr. portion', r.kcal)}${n('eProtR', 'Protein pr. portion', r.protein)}</div>
    <label class="field"><span>Ingredienser, én pr. linje</span><textarea class="input" id="eIng" rows="8">${esc((r.ingredients || []).map(ingLine).join('\n'))}</textarea></label>
    <label class="field"><span>Trin, ét pr. linje</span><textarea class="input" id="eSteps" rows="8">${esc((r.steps || []).join('\n'))}</textarea></label>
    <div class="muted small ehint">Lukker du arket, gemmes det.</div>
    <button class="btn ghost danger-btn" id="rDel" type="button">Slet retten</button>`, () => save());
  const el = Object.fromEntries(['eName', 'eMin', 'eServ', 'eVegR', 'eKcalR', 'eProtR', 'eIng', 'eSteps'].map((id) => [id, $(id)]));
  $('rClose').onclick = () => closeSheet();
  $('rDel').onclick = () => {
    const b = $('rDel');
    if (!b.classList.contains('confirm')) { b.classList.add('confirm'); b.textContent = 'Tryk igen for at slette'; setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.textContent = 'Slet retten'; } }, 4000); return; }
    deleteRecipe(r);
  };
  const read = () => {
    const v = (id, lo, hi, nul = true) => { const x = el[id].value.trim(); if (x === '') return nul ? null : lo; const k = Number(x.replace(',', '.')); return Number.isFinite(k) ? Math.min(hi, Math.max(lo, k)) : null; };
    const int = (x) => (x == null ? null : Math.round(x));
    const lines = (id) => el[id].value.split('\n').map((x) => x.trim()).filter(Boolean);
    return { name: el.eName.value.trim() || r.name, minutes: int(v('eMin', 1, 600)), servings: int(v('eServ', 1, 20, false)), veg: v('eVegR', 0, 20), kcal: int(v('eKcalR', 0, 5000)), protein: v('eProtR', 0, 500),
      ingredients: lines('eIng').map((x) => parseIng(x, r.ingredients || [])).filter(Boolean), steps: lines('eSteps').map((x) => x.slice(0, 400)) };
  };
  const first = read();
  // Kun de felter, der er rettet, gemmes
  async function save() {
    const now = read(); const keys = Object.keys(now).filter((k) => !sameVal(now[k], first[k]));
    if (!keys.length) return back();
    const upd = Object.fromEntries(keys.map((k) => [k, now[k]])); const old = Object.fromEntries(keys.map((k) => [k, r[k]]));
    const put = async (x) => { const { error } = await sb.from('meal_recipes').update({ ...x, updated_at: new Date().toISOString() }).eq('id', r.id); if (error) throw new Error(error.message); Object.assign(r, x); };
    try { await put(upd); } catch (e) { return toast(`Kunne ikke gemme: ${e.message}`, 5000); }
    render(); back();
    BronimoSheet.saved(async () => { await put(old); render(); if ($('rEdit')) back(); });
  }
}

async function deleteRecipe(r) {
  const { data: used, error: e0 } = await sb.from('meal_plan').select('*').eq('recipe_id', r.id);
  if (e0) return toast(`Kunne ikke slette: ${e0.message}`, 5000);
  const next = (used || []).filter((p) => p.day >= todayIso()).sort((a, b) => a.day.localeCompare(b.day))[0];
  if (next) return toast(`Retten står på madplanen ${fmtDay(next.day)}. Fjern den der først.`, 5000);
  const { error } = await sb.from('meal_recipes').delete().eq('id', r.id);
  if (error) return toast(`Kunne ikke slette: ${error.message}`, 5000);
  state.recipes.delete(r.id); (used || []).forEach((p) => state.plan.delete(p.day)); dropSheet(); render();
  toast(`${r.name} er slettet`, 5000, { label: 'Fortryd', run: async () => {
    const { error: e1 } = await sb.from('meal_recipes').insert(r);
    const { error: e2 } = !e1 && used && used.length ? await sb.from('meal_plan').insert(used) : {};
    if (e1 || e2) return toast(`Kunne ikke fortryde: ${(e1 || e2).message}`, 5000);
    state.recipes.set(r.id, r); (used || []).forEach((p) => state.plan.set(p.day, p)); render();
  } });
}

// ---------- Kogevisning: store trin, skærmen bliver tændt, og ingredienser kan krydses af ----------
const cook = { id: null, ing: new Set(), step: new Set(), lock: null };
async function keepAwake() {
  if (!$('cook') || document.hidden || !navigator.wakeLock) return;
  try { const l = await navigator.wakeLock.request('screen'); if ($('cook')) cook.lock = l; else l.release(); } catch { /* fx strømsparetilstand */ }
}
document.addEventListener('visibilitychange', keepAwake); // låsen slippes af telefonen, når appen lægges væk

function openCook(r) {
  if (!r) return;
  if (cook.id !== r.id) { cook.id = r.id; cook.ing.clear(); cook.step.clear(); }
  closeSheet();
  const row = (kind, i, html) => `<button type="button" class="ck-row${cook[kind].has(i) ? ' done' : ''}" data-ck="${kind}" data-i="${i}" aria-pressed="${cook[kind].has(i)}"><i aria-hidden="true"></i><span>${html}</span></button>`;
  document.body.insertAdjacentHTML('beforeend', `<div class="cook" id="cook" role="dialog" aria-modal="true" aria-label="${esc(r.name)}"><div class="ck-in">
    <div class="sheet-head"><h2>${esc(r.emoji)} ${esc(r.name)}</h2><button class="xclose" id="ckClose" type="button" aria-label="Luk">✕</button></div>
    <div class="section-label">Find frem <span class="r">${num(r.servings || 4)} portioner</span></div>
    ${(r.ingredients || []).map((i, n) => row('ing', n, `${esc(i.name)} <small>${esc(fmtQty(i.qty, i.unit))}</small>`)).join('')}
    <div class="section-label">Sådan gør du</div>
    ${(r.steps || []).map((s, n) => row('step', n, `<b>${n + 1}.</b> ${esc(s)}`)).join('')}
  </div></div>`);
  document.documentElement.classList.add('cooking');
  $('cook').onclick = (e) => {
    if (e.target.closest('#ckClose')) return closeCook();
    const b = e.target.closest('[data-ck]'); if (!b) return;
    const set = cook[b.dataset.ck]; const i = Number(b.dataset.i);
    if (set.has(i)) set.delete(i); else set.add(i);
    b.classList.toggle('done', set.has(i)); b.setAttribute('aria-pressed', set.has(i));
  };
  $('ckClose').focus();
  keepAwake();
}
function closeCook() {
  $('cook').remove(); document.documentElement.classList.remove('cooking');
  if (cook.lock) { cook.lock.release().catch(() => {}); cook.lock = null; }
}
