// Fælles grundindstillinger til familiens apps på *.bronimo.dk.
// Samme fil ligger i dashboardet, træning, mad, todo, budget og cyklus. Ret den ens alle steder.
//
// Indhold: Tema (Lyst / Mørkt / Auto), Tekststørrelse (Lille / Normal / Stor),
// Face ID på denne enhed (via passkey.js) og Log ud (kun denne app).
//
// Temaet gemmes på brugeren i Supabase (tabellen user_settings), så det følger med i alle apps og på alle enheder.
// Tekststørrelsen gemmes kun på enheden, fordi telefon og 27"-skærm skal have hver sin.
//
// Brug:
//   <script src="bronimo-settings.js" data-default-theme="auto"></script>  ← i <head>, før CSS'en tegnes
//     Sætter <html data-theme="light|dark"> med det samme ud fra sidste valg (ingen blink).
//     data-default-theme bruges, indtil brugeren selv har valgt (auto/light/dark).
//     data-legacy-key="nøgle" overtager appens gamle lokale temavalg første gang.
//   BronimoSettings.init(sb)                  efter login: henter brugerens valg fra Supabase
//   BronimoSettings.mount(el, { sb, size, onLogout })
//     tegner panelet "Grundindstillinger" i el. size:false skjuler tekststørrelse (dashboardet har sin egen).
//   window.addEventListener('bronimo:theme', (e) => e.detail.dark …)  når temaet skifter
(() => {
  'use strict';
  if (window.BronimoSettings) return;

  const KEY = 'bronimo.settings'; // { theme, size }
  const root = document.documentElement;
  const script = document.currentScript;
  const DEFAULT_THEME = ['auto', 'light', 'dark'].includes(script && script.dataset.defaultTheme) ? script.dataset.defaultTheme : 'auto';
  const SIZES = { small: 0.9, normal: 1, large: 1.12 };
  const THEMES = [['light', 'Lyst'], ['dark', 'Mørkt'], ['auto', 'Auto']];
  const SIZE_LABELS = [['small', 'Lille'], ['normal', 'Normal'], ['large', 'Stor']];

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  let st = read();
  // Appens gamle temavalg (fx traening-theme) bruges, indtil man vælger under Grundindstillinger
  if (!st.theme && script && script.dataset.legacyKey) {
    try {
      let v = localStorage.getItem(script.dataset.legacyKey);
      try { v = JSON.parse(v); } catch {}
      v = v === 'system' ? 'auto' : v;
      if (['auto', 'light', 'dark'].includes(v)) { st = { ...st, theme: v }; write(st); }
    } catch {}
  }
  const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

  const theme = () => (['auto', 'light', 'dark'].includes(st.theme) ? st.theme : DEFAULT_THEME);
  const size = () => (SIZES[st.size] ? st.size : 'normal');
  const isDark = () => (theme() === 'auto' ? !!(mq && mq.matches) : theme() === 'dark');

  // theme-color: appens to <meta media=…> (lys/mørk) sættes begge til det valgte temas farve
  // Første kald sker, før metas er læst ind i <head>. En tom liste må derfor ikke gemmes.
  let metas = [];
  function syncMeta(dark) {
    if (!metas.length) {
      metas = [...document.querySelectorAll('meta[name="theme-color"][media]')];
      metas.forEach((m) => { m.dataset.bsOrig = m.getAttribute('content'); });
    }
    const pick = metas.find((m) => /dark/.test(m.media) === dark);
    if (pick) metas.forEach((m) => m.setAttribute('content', pick.dataset.bsOrig));
  }

  function applyTheme() {
    const dark = isDark();
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themeMode = theme();
    root.style.colorScheme = dark ? 'dark' : 'light';
    if (document.head) syncMeta(dark);
    window.dispatchEvent(new CustomEvent('bronimo:theme', { detail: { theme: theme(), dark } }));
  }

  let sizeOn = true;
  function applySize() {
    const f = sizeOn ? SIZES[size()] : 1;
    let s = document.getElementById('bs-size');
    if (f === 1) { if (s) s.remove(); return; }
    if (!s) { s = document.createElement('style'); s.id = 'bs-size'; (document.head || root).appendChild(s); }
    // Appsene bruger rem/em til tekst og knapper, så det hele skalerer med rodens størrelse
    s.textContent = `html{font-size:${16 * f}px!important}body{font-size:1rem!important}`;
  }

  applyTheme();
  applySize();
  if (mq) {
    const onSys = () => { if (theme() === 'auto') { applyTheme(); render(); } };
    if (mq.addEventListener) mq.addEventListener('change', onSys); else if (mq.addListener) mq.addListener(onSys);
  }
  // Metas står måske efter scriptet i <head>
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => syncMeta(isDark()));

  // ---------- Supabase (user_settings) ----------
  let client = null, uid = null;
  async function pull() {
    if (!client) return;
    try {
      if (!uid) { const { data } = await client.auth.getUser(); uid = data && data.user && data.user.id; }
      if (!uid) return;
      const { data, error } = await client.from('user_settings').select('theme').eq('user_id', uid).maybeSingle();
      if (error || !data || !data.theme || data.theme === st.theme) return;
      st = { ...st, theme: data.theme }; write(st); applyTheme(); render();
    } catch { /* tabellen findes ikke endnu, eller offline: brug det lokale valg */ }
  }
  async function push() {
    if (!client) return;
    try {
      if (!uid) { const { data } = await client.auth.getUser(); uid = data && data.user && data.user.id; }
      if (!uid) return;
      await client.from('user_settings').upsert({ user_id: uid, theme: theme(), updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    } catch { /* ignorer */ }
  }
  function init(sb) {
    if (!sb) return;
    const fresh = client !== sb;
    client = sb; uid = null;
    pull();
    if (fresh) {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });
      if (sb.auth && sb.auth.onAuthStateChange) sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN') { uid = null; pull(); } if (ev === 'SIGNED_OUT') uid = null; });
    }
  }

  function setTheme(t) {
    if (!['auto', 'light', 'dark'].includes(t)) return;
    st = { ...st, theme: t }; write(st); applyTheme(); render(); push();
  }
  function setSize(s) {
    if (!SIZES[s]) return;
    st = { ...st, size: s }; write(st); applySize(); render();
  }

  // ---------- Panelet ----------
  function style() {
    if (document.getElementById('bs-style')) return;
    const s = document.createElement('style');
    s.id = 'bs-style';
    s.textContent = `
      .bs{display:flex;flex-direction:column;gap:12px;font:inherit;color:inherit}
      .bs-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .bs-row>span{font-weight:600;flex:1 1 10rem;min-width:0}
      .bs-row.bs-col{flex-direction:column;align-items:stretch;gap:8px}
      .bs-row.bs-col>span{flex:none}
      .bs-row small{display:block;font-weight:400;opacity:.65;font-size:.82em;margin-top:1px}
      .bs-seg{display:flex;max-width:440px;padding:3px;border-radius:12px;background:rgba(127,127,127,.15);gap:2px}
      .bs-seg button{border:0;background:transparent;color:inherit;font:inherit;font-size:.9em;font-weight:600;flex:1;padding:.5em .95em;min-height:36px;border-radius:9px;cursor:pointer;opacity:.75}
      .bs-seg button.on{background:var(--bs-on-bg,#fff);color:var(--bs-on-fg,#1c2333);opacity:1;box-shadow:0 1px 3px rgba(0,0,0,.18)}
      :root[data-theme="dark"] .bs-seg button.on{background:rgba(255,255,255,.17);color:inherit;box-shadow:none}
      .bs-btn{flex:none;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;font:inherit;font-size:.9em;font-weight:600;padding:.5em 1em;min-height:36px;border-radius:10px;cursor:pointer}
      .bs-btn:disabled{opacity:.5}
      .bs-msg{font-size:.82em;opacity:.75;min-height:0}
      .bs-msg:empty{display:none}`;
    document.head.appendChild(s);
  }
  const seg = (name, list, cur) => `<div class="bs-seg" role="group" data-bs="${name}">`
    + list.map(([k, l]) => `<button type="button" data-v="${k}" class="${k === cur ? 'on' : ''}" aria-pressed="${k === cur}">${l}</button>`).join('') + '</div>';

  const mounts = [];
  async function faceIdRow(m) {
    const P = window.BronimoPasskey;
    const box = m.el.querySelector('[data-bs-face]');
    if (!box) return;
    if (!P || !(await P.supported())) { box.innerHTML = '<span>Face ID<small>Ikke muligt på denne enhed</small></span>'; return; }
    const on = P.state && P.state().enrolled;
    box.innerHTML = `<span>${P.label.charAt(0).toUpperCase() + P.label.slice(1)}<small>${on ? 'Slået til på denne enhed' : 'Slået fra på denne enhed'}</small></span>`
      + `<button type="button" class="bs-btn" data-bs-act="face">${on ? 'Slå fra' : 'Slå til'}</button>`;
  }
  function render() {
    mounts.forEach((m) => {
      m.el.querySelectorAll('.bs-seg').forEach((g) => {
        const cur = g.dataset.bs === 'theme' ? theme() : size();
        g.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.v === cur); b.setAttribute('aria-pressed', b.dataset.v === cur); });
      });
      const hint = m.el.querySelector('[data-bs-hint]');
      if (hint) hint.textContent = theme() === 'auto' ? `Følger enheden (${isDark() ? 'mørkt' : 'lyst'} lige nu)` : 'Gælder alle familiens apps';
    });
  }
  function mount(el, opts = {}) {
    if (!el) return;
    style();
    if (opts.sb) init(opts.sb);
    sizeOn = opts.size !== false; applySize();
    el.innerHTML = `<div class="bs">
      <div class="bs-row bs-col"><span>Tema<small data-bs-hint></small></span>${seg('theme', THEMES, theme())}</div>
      ${opts.size === false ? '' : `<div class="bs-row bs-col"><span>Tekststørrelse<small>Kun på denne enhed</small></span>${seg('size', SIZE_LABELS, size())}</div>`}
      <div class="bs-row" data-bs-face></div>
      ${opts.logout === false ? '' : `<div class="bs-row"><span>Log ud<small>Kun i denne app. Du er stadig logget ind i de andre.</small></span><button type="button" class="bs-btn" data-bs-act="logout">Log ud</button></div>`}
      <div class="bs-msg" data-bs-msg></div>
    </div>`;
    const m = { el, opts };
    for (let i = mounts.length - 1; i >= 0; i--) if (mounts[i].el === el || !mounts[i].el.isConnected) mounts.splice(i, 1);
    mounts.push(m);
    const msg = (t) => { const x = el.querySelector('[data-bs-msg]'); if (x) x.textContent = t || ''; };
    el.querySelector('.bs').addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const g = b.closest('.bs-seg');
      if (g) { (g.dataset.bs === 'theme' ? setTheme : setSize)(b.dataset.v); return; }
      const act = b.dataset.bsAct;
      if (act === 'logout') {
        b.disabled = true;
        if (opts.onLogout) { await opts.onLogout(); return; }
        try { if (client) await client.auth.signOut({ scope: 'local' }); } catch {}
        location.reload();
      } else if (act === 'face') {
        const P = window.BronimoPasskey;
        msg('');
        if (P.state().enrolled) { P.disable(); faceIdRow(m); msg(`${P.label.charAt(0).toUpperCase() + P.label.slice(1)} er slået fra her. Log ind med adgangskode næste gang.`); return; }
        b.disabled = true;
        try { await P.enroll(client || opts.sb); msg(`Slået til. Næste gang trykker du "Log ind med ${P.label}".`); }
        catch (err) {
          const s = `${err && (err.name || '')} ${err && (err.code || '')} ${err && (err.message || '')}`;
          if (/credential_exists|PREVIOUSLY_REGISTERED|InvalidStateError/.test(s)) { P.markEnrolled(); msg('Slået til igen på denne enhed.'); }
          else if (!/NotAllowed|AbortError|CEREMONY_ABORTED|cancel|timed out/i.test(s)) msg(P.explain ? P.explain(err, 'Opsætning') : (err.message || 'Det lykkedes ikke.'));
        }
        faceIdRow(m);
      }
    });
    render();
    faceIdRow(m);
  }

  window.BronimoSettings = {
    init, mount, setTheme, setSize,
    get theme() { return theme(); },
    get dark() { return isDark(); },
  };
})();
