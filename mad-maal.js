// Mad-mål: dagsmål, mål pr. måltid, aftensportion pr. voksen og forslag til næste måltid.
// Fælles fil – identisk i madappen (Bronimo25/mad) og dashboardet (Bronimo25/BronimoDashboard). Samme regler som
// edge-funktionen "madplan" (dinnerTargets), så Claudes forslag og appens portioner hænger sammen.
//
//   MadMaal.load(sb)                      -> data { log, people, sessions } (madlog 30 dage, træning 28 dage)
//   MadMaal.target(ctx, navn)             -> { K, P, other, trainDays, isTrain(day), day(day), dinner(day) }
//   MadMaal.portion(ctx, navn, day, ret)  -> 0,5-2 standardportioner (i kvarte) eller null
//   MadMaal.dayPlan(ctx, navn, day, log)  -> { g, meals[], recipe, portion }
//   MadMaal.ideas(ctx, navn, meal, need)  -> op til 3 forslag (egne favoritter først, når de passer)
// ctx = { people: meal_prefs.data.people, data: MadMaal.load(...), plan: Map(day -> meal_plan), recipes: Map(id -> ret), today: 'ÅÅÅÅ-MM-DD' }
//
// Regler: aftensmaden = dagsmålet minus det, man typisk spiser resten af dagen (madloggen, mindst 3 dage de sidste 14),
// ellers en tredjedel (holdt mellem 20 og 50 % af kcal og 20-60 % af protein). Træningsdag (en ugedag med mindst
// 2 træninger på 4 uger i træningsappen, eller en træning den dag) = +150 kcal og +10 g protein, lagt på aftensmaden.
(() => {
  'use strict';
  const TRAIN_EXTRA = { kcal: 150, protein: 10 };
  const MEALS = [['morgenmad', '🥣 Morgenmad'], ['frokost', '🥪 Frokost'], ['aftensmad', '🍽️ Aftensmad'], ['snack', '🍎 Snack']];
  const SHARE = { morgenmad: { k: 0.25, p: 0.25 }, frokost: { k: 0.3, p: 0.3 }, snack: { k: 0.1, p: 0.15 }, aftensmad: { k: 0.35, p: 0.3 } };
  const IDEAS = {
    morgenmad: [
      ['🥣', 'Skyr med müsli og bær', 350, 28], ['🍳', '2 rugbrød med æg og hytteost', 420, 30], ['🥣', 'Havregryn med mælk og skyr', 400, 25],
      ['🍳', 'Omelet med 3 æg og grønt', 300, 21], ['🥤', 'Proteinshake med banan', 280, 30], ['🍞', 'Rugbrød med æg og avocado', 380, 16],
    ],
    frokost: [
      ['🥗', 'Salat med kylling og kikærter', 480, 40], ['🥪', '3 rugbrød med kylling, æg og tun', 520, 38], ['🌯', 'Wrap med kylling og grønt', 450, 32],
      ['🍱', 'Rester fra aftensmaden', 550, 35], ['🥪', '2 rugbrød med leverpostej og agurk', 380, 14], ['🐟', 'Rugbrød med makrel og æg', 420, 28],
    ],
    snack: [
      ['🥛', 'Skyr naturel 200 g', 130, 22], ['🧀', 'Hytteost med gulerødder', 150, 17], ['🍫', 'Proteinbar', 200, 20], ['🍎', 'Æble og en håndfuld mandler', 200, 5],
      ['🥚', '2 hårdkogte æg', 150, 13], ['🍌', 'Banan', 100, 1], ['🥤', 'Proteinshake', 130, 25],
    ],
    aftensmad: [
      ['🍗', 'Kylling med ris og grønt', 650, 50], ['🐟', 'Laks med kartofler og broccoli', 650, 42], ['🥩', 'Hakkebøf med kartofler og salat', 700, 45],
    ],
  };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const shift = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
  const r10 = (v) => Math.round(v / 10) * 10; const r5 = (v) => Math.round(v / 5) * 5;
  const sum = (rows) => rows.reduce((a, r) => ({ kcal: a.kcal + (Number(r.kcal) || 0), protein: a.protein + (Number(r.protein) || 0), veg: a.veg + (Number(r.veg) || 0) }), { kcal: 0, protein: 0, veg: 0 });
  const todayOf = (ctx) => ctx.today || iso(new Date());

  async function load(sb) {
    const today = iso(new Date());
    const [fl, gp, gw] = await Promise.all([
      sb.from('food_log').select('person,day,meal,title,emoji,kcal,protein,veg,items,source').gte('day', shift(today, -30)).order('created_at', { ascending: false }).limit(1500),
      sb.from('goals_people').select('name,user_id'),
      sb.rpc('goals_workout', { p_since: shift(today, -28) }),
    ]);
    return { log: fl.data || [], people: gp.data || [], sessions: (gw.data && gw.data.sessions) || [] };
  }

  function target(ctx, name) {
    const a = (ctx.people || []).find((x) => x.adult && x.name === name) || {};
    const K = Number(a.kcal) || 0; const P = Number(a.protein) || 0;
    const data = ctx.data || { log: [], people: [], sessions: [] }; const today = todayOf(ctx);
    const since = shift(today, -14); const byDay = new Map();
    data.log.filter((r) => r.person === name && r.meal !== 'aftensmad' && r.day >= since && r.day < today).forEach((r) => {
      const x = byDay.get(r.day) || { k: 0, p: 0 }; x.k += Number(r.kcal) || 0; x.p += Number(r.protein) || 0; byDay.set(r.day, x);
    });
    let dK = K / 3; let dP = P / 3; let other = null;
    if (byDay.size >= 3) {
      const v = [...byDay.values()];
      other = { k: v.reduce((s, x) => s + x.k, 0) / v.length, p: v.reduce((s, x) => s + x.p, 0) / v.length, days: v.length };
      if (K) dK = Math.min(K * 0.5, Math.max(K * 0.2, K - other.k));
      if (P) dP = Math.min(P * 0.6, Math.max(P * 0.2, P - other.p));
    }
    const uid = (data.people.find((g) => g.name === name) || {}).user_id;
    const dates = new Set(); const count = [0, 0, 0, 0, 0, 0, 0];
    data.sessions.filter((s) => uid && s.user_id === uid).forEach((s) => { const d = iso(new Date(s.started_at)); if (!dates.has(d)) { dates.add(d); count[fromIso(d).getDay()]++; } });
    const trainDays = count.map((c, i) => (c >= 2 ? i : -1)).filter((i) => i >= 0);
    const isTrain = (day) => dates.has(day) || trainDays.includes(fromIso(day).getDay());
    return {
      K, P, other, trainDays, isTrain,
      day: (day) => { const t = isTrain(day); return { kcal: K ? K + (t ? TRAIN_EXTRA.kcal : 0) : 0, protein: P ? P + (t ? TRAIN_EXTRA.protein : 0) : 0, train: t }; },
      dinner: (day) => { const t = isTrain(day); return { kcal: K ? r10(dK + (t ? TRAIN_EXTRA.kcal : 0)) : 0, protein: P ? r5(dP + (t ? TRAIN_EXTRA.protein : 0)) : 0, train: t }; },
    };
  }

  function portion(ctx, name, day, r) {
    if (!r || !Number(r.kcal)) return null;
    const d = target(ctx, name).dinner(day);
    if (!d.kcal) return null;
    return Math.min(2, Math.max(0.5, Math.round((d.kcal / Number(r.kcal)) * 4) / 4));
  }
  const fmtPortion = (p) => { const w = Math.floor(p); const f = { 0: '', 0.25: '¼', 0.5: '½', 0.75: '¾' }[p - w]; return `${w || ''}${f}` || '0'; };

  function ideas(ctx, name, meal, need) {
    const fav = new Map();
    ((ctx.data && ctx.data.log) || []).filter((r) => r.person === name && r.meal === meal && r.source !== 'madplan').forEach((r) => {
      const k = String(r.title || '').toLowerCase();
      const x = fav.get(k) || { emoji: r.emoji, title: r.title, kcal: 0, protein: 0, veg: 0, n: 0, items: r.items };
      x.kcal += Number(r.kcal) || 0; x.protein += Number(r.protein) || 0; x.veg += Number(r.veg) || 0; x.n++; fav.set(k, x);
    });
    const favs = [...fav.values()].filter((x) => x.n >= 2).map((x) => ({ emoji: x.emoji, title: x.title, kcal: Math.round(x.kcal / x.n), protein: Math.round(x.protein / x.n), veg: Math.round((x.veg / x.n) * 2) / 2, items: x.items, fav: true }));
    const base = (IDEAS[meal] || []).map(([emoji, title, kcal, protein]) => ({ emoji, title, kcal, protein, veg: 0, items: [] }));
    const score = (x) => {
      const k = need.kcal > 0 ? Math.abs(x.kcal - need.kcal) / need.kcal : x.kcal / 300;
      const p = need.protein > 0 ? Math.max(0, need.protein - x.protein) / need.protein : 0;
      return k + p * 1.5 - (x.fav ? 0.25 : 0);
    };
    const seen = new Set();
    return [...favs, ...base].sort((a, b) => score(a) - score(b))
      .filter((x) => { const k = x.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
  }

  // Mål pr. måltid: aftensmaden fra madplanen ligger fast (portion × ret), resten fordeles på de måltider, der mangler
  function dayPlan(ctx, name, day, log) {
    const ti = target(ctx, name); const g = ti.day(day);
    const p = ctx.plan && ctx.plan.get(day); const recipe = p && ctx.recipes && ctx.recipes.get(p.recipe_id);
    const por = portion(ctx, name, day, recipe);
    const meals = MEALS.map(([key, label]) => { const rows = log.filter((r) => r.meal === key); return { key, label, rows, got: sum(rows), logged: rows.length > 0 }; });
    const dinner = meals.find((m) => m.key === 'aftensmad');
    if (!dinner.logged && recipe && por) dinner.fixed = { kcal: Math.round(por * recipe.kcal), protein: Math.round(por * (Number(recipe.protein) || 0)) };
    const used = meals.reduce((a, m) => ({ k: a.k + (m.logged ? m.got.kcal : m.fixed ? m.fixed.kcal : 0), p: a.p + (m.logged ? m.got.protein : m.fixed ? m.fixed.protein : 0) }), { k: 0, p: 0 });
    const open = meals.filter((m) => !m.logged && !m.fixed);
    const shK = open.reduce((s, m) => s + SHARE[m.key].k, 0) || 1; const shP = open.reduce((s, m) => s + SHARE[m.key].p, 0) || 1;
    const leftK = Math.max(0, g.kcal - used.k); const leftP = Math.max(0, g.protein - used.p);
    open.forEach((m) => { m.target = { kcal: r10(leftK * SHARE[m.key].k / shK), protein: r5(leftP * SHARE[m.key].p / shP) }; });
    meals.forEach((m) => { m.plan = { kcal: r10(g.kcal * SHARE[m.key].k), protein: r5(g.protein * SHARE[m.key].p) }; });
    return { g, ti, meals, recipe, portion: por, total: sum(log) };
  }

  // Næste måltid ud fra klokken: morgenmad før 10, frokost før 14, aftensmad 17-21, ellers snack
  const mealNow = (h = new Date().getHours()) => (h < 10 ? 'morgenmad' : h < 14 ? 'frokost' : h >= 17 && h < 21 ? 'aftensmad' : 'snack');

  window.MadMaal = { TRAIN_EXTRA, MEALS, load, target, portion, fmtPortion, ideas, dayPlan, mealNow, sum };
})();
