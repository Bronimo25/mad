// "I aften" øverst på Uge, tommel op/ned og den korte opstart om smag. Bruger hjælperne fra app.js.
'use strict';

const calTitle = (day) => (state.cal && state.cal[day]) || '';

// Den, der er logget ind, ellers den, madloggen sidst stod på
function eater() {
  const mine = adults().find((a) => String(state.me || '').toLowerCase().includes(a.name.toLowerCase()));
  return mine ? mine.name : logPerson();
}
const eatenTonight = (name) => !!(state.tdata && state.tdata.log.some((r) => r.person === name && r.day === todayIso() && r.meal === 'aftensmad'));

function tonightCard() {
  const day = todayIso(); const p = state.plan.get(day); const r = p && state.recipes.get(p.recipe_id);
  if (!r) {
    const t = calTitle(day);
    return `<div class="card pad tonight"><div class="tn-l">I aften</div>
      <div class="tn-h"><span class="em">🍽️</span><div><b>${t ? esc(t) : 'Ikke planlagt'}</b>${t ? '<small>Fra kalenderen</small>' : ''}</div></div>
      ${t ? '' : '<div class="btn-row"><button class="btn soft" id="tnPlan" type="button">✨ Find en ret</button></div>'}</div>`;
  }
  const por = adults().map((a) => { const x = portionFor(a.name, day, r); return x ? `${esc(a.name)} ${fmtPortion(x)}` : ''; }).filter(Boolean).join(' · ');
  const who = eater(); const done = who && eatenTonight(who);
  return `<div class="card pad tonight"><div class="tn-l">I aften</div>
    <button class="tn-h" data-open="${day}" type="button"><span class="em">${esc(r.emoji)}</span><div><b>${esc(r.name)}</b>
      <small>${[r.minutes ? `${r.minutes} min` : '', por ? `Portioner: ${por}` : ''].filter(Boolean).join(' · ')}</small></div></button>
    <div class="btn-row">
      ${(r.steps || []).length ? '<button class="btn soft" id="tnCook" type="button">👩‍🍳 Lav maden</button>' : ''}
      ${who ? (done ? '<div class="tn-done">✓ Spist og logget</div>' : '<button class="btn" id="tnEat" type="button">✓ Spist</button>') : ''}
    </div>
    ${done || new Date().getHours() >= 18 ? ratingRow(r) : ''}</div>`;
}

function bindTonight() {
  const p = state.plan.get(todayIso()); const r = p && state.recipes.get(p.recipe_id);
  if ($('tnPlan')) $('tnPlan').onclick = () => openSwap(todayIso());
  if ($('tnCook')) $('tnCook').onclick = () => openCook(r);
  if ($('tnEat')) $('tnEat').onclick = async () => {
    $('tnEat').disabled = true;
    // Madloggen sættes til i dag og denne person, så vanerne krydses af på det rigtige grundlag
    state.logDay = todayIso(); state.logPerson = eater();
    try {
      await loadLog();
      if (!state.log.some((x) => x.meal === 'aftensmad')) await logDinner(r);
      await loadTargetData();
    } catch (e) { toast(`Kunne ikke logge: ${e.message}`, 5000); }
    if (state.tab === 'week') renderWeek();
  };
  bindRating($('view'), r);
}

// ---------- Tommel op/ned ----------
const ratingRow = (r) => `<div class="rate"><span>Hvad synes I om retten?</span>
  <button type="button" data-rate="1" class="${r.rating === 1 ? 'on' : ''}" aria-pressed="${r.rating === 1}" aria-label="God, lav den igen">👍</button>
  <button type="button" data-rate="-1" class="${r.rating === -1 ? 'on' : ''}" aria-pressed="${r.rating === -1}" aria-label="Ikke igen">👎</button></div>`;

function bindRating(box, r, after) {
  if (!r) return;
  box.querySelectorAll('[data-rate]').forEach((b) => b.onclick = async () => {
    const v = Number(b.dataset.rate); const rating = r.rating === v ? null : v;
    const { error } = await sb.from('meal_recipes').update({ rating, updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast(`Kunne ikke gemme: ${error.message}`, 5000);
    r.rating = rating;
    box.querySelectorAll('[data-rate]').forEach((x) => { const on = Number(x.dataset.rate) === rating; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    toast(rating === 1 ? 'Claude foreslår gerne retten igen' : rating === -1 ? 'Claude foreslår ikke retten igen' : 'Bedømmelsen er fjernet');
    if (after) after();
  });
}

// ---------- Kort opstart om smag ----------
const LIKE_CHIPS = ['Pasta', 'Tacos', 'Frikadeller', 'Laks', 'Pizza', 'Kylling', 'Suppe', 'Wok', 'Burger', 'Gryderetter'];
const DISLIKE_CHIPS = ['Svampe', 'Stærk mad', 'Fisk', 'Oliven', 'Indmad', 'Løg', 'Skaldyr'];
const WISH_CHIPS = ['Fisk en gang om ugen', 'Fredag er hyggemad', 'En kødfri dag', 'Hurtig mad på hverdage'];
const noGoal = () => adults().filter((a) => !a.kcal && !a.protein);

function tasteCard() {
  const p = state.prefs;
  if (!(p.people || []).length || Number(ls.get('mad-smag-senere', 0)) > Date.now()) return '';
  const taste = !p.likes && !p.dislikes; const ng = noGoal();
  if (!taste && !ng.length) return '';
  const txt = taste ? 'Claude kender ikke jeres smag endnu. Det tager et minut.' : `${ng.map((a) => esc(a.name)).join(' og ')} mangler et dagsmål, så portionen ikke kan regnes ud.`;
  return `<div class="card pad ai"><b>Bedre forslag</b><div class="muted small" style="margin:.2rem 0 .5rem">${txt}</div>
    <div class="btn-row"><button class="btn" id="tasteGo" type="button">Kom i gang</button><button class="btn ghost" id="tasteLater" type="button">Senere</button></div></div>`;
}
function bindTaste() {
  if ($('tasteGo')) $('tasteGo').onclick = openTaste;
  if ($('tasteLater')) $('tasteLater').onclick = () => { ls.set('mad-smag-senere', Date.now() + 7 * 864e5); renderWeek(); };
}

function openTaste() {
  const p = state.prefs;
  const q = (id, label, val, chips, ph) => `<div class="field"><span>${label}</span><input class="input" id="${id}" value="${esc(val || '')}" placeholder="${ph}" maxlength="400">
    ${chips.length ? `<div class="chips" style="margin-top:.4rem">${chips.map((c) => `<button class="chip" data-add="${id}" type="button">${c}</button>`).join('')}</div>` : ''}</div>`;
  let goal = null;
  openSheet(`<div class="sheet-head"><h2>Hvad kan I lide?</h2><button class="xclose" id="tClose" type="button" aria-label="Luk">✕</button></div>
    <div class="muted small" style="margin-bottom:.7rem">Tryk på det, der passer, eller skriv selv. Lukker du arket, gemmes det.</div>
    ${q('tLikes', 'Livretter', p.likes, LIKE_CHIPS, 'Fx tacos, laks')}
    ${q('tDislikes', 'Det spiser vi ikke', p.dislikes, DISLIKE_CHIPS, 'Fx William: svampe')}
    ${q('tAllergies', 'Allergier', p.allergies, [], 'Ingen')}
    ${q('tWishes', 'Faste dage og ønsker', p.wishes, WISH_CHIPS, 'Fx fredag er hyggemad')}
    ${noGoal().map((a) => `<button class="btn soft" data-goal="${esc(a.name)}" type="button" style="margin-bottom:.5rem">🧮 Beregn dagsmål for ${esc(a.name)}</button>`).join('')}`, async () => {
    const part = { likes: val.tLikes, dislikes: val.tDislikes, allergies: val.tAllergies, wishes: val.tWishes };
    for (const k of Object.keys(part)) if (part[k] === String(state.prefs[k] || '')) delete part[k];
    if (Object.keys(part).length) await savePrefs(part);
    if (goal) { // beregneren bor under Familie, hvor målene også kan ses bagefter
      setTab('family');
      const row = [...document.querySelectorAll('#people .person')].find((x) => x.querySelector('[data-k="name"]').value.trim() === goal);
      if (row) openCalc(row);
    } else if (state.tab === 'week') renderWeek();
  });
  // Værdierne læses løbende, da arket er tømt, når det gemmes
  const ids = ['tLikes', 'tDislikes', 'tAllergies', 'tWishes'];
  const val = Object.fromEntries(ids.map((id) => [id, $(id).value.trim()]));
  const parts = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const sync = () => {
    ids.forEach((id) => { val[id] = $(id).value.trim(); });
    $('sheetBody').querySelectorAll('[data-add]').forEach((c) => c.classList.toggle('on', parts(val[c.dataset.add]).some((x) => x.toLowerCase() === c.textContent.toLowerCase())));
  };
  ids.forEach((id) => { $(id).oninput = sync; });
  $('sheetBody').querySelectorAll('[data-add]').forEach((c) => c.onclick = () => {
    const el = $(c.dataset.add); const xs = parts(el.value); const i = xs.findIndex((x) => x.toLowerCase() === c.textContent.toLowerCase());
    if (i >= 0) xs.splice(i, 1); else xs.push(c.textContent);
    el.value = xs.join(', '); sync();
  });
  $('sheetBody').querySelectorAll('[data-goal]').forEach((b) => b.onclick = () => { goal = b.dataset.goal; closeSheet(); });
  $('tClose').onclick = () => closeSheet();
  sync();
}
