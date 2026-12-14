// Fælles gemmemåde for familiens apps på *.bronimo.dk: "luk = gem".
// Samme fil ligger i dashboardet, træning, mad, todo, budget og cyklus. Ret den ens alle steder.
//
// Reglen (Runes valg 13. dec):
//   • Ændringer i et ark gemmes, når arket lukkes: træk ned, tryk udenfor eller ✕. Ingen Gem-knapper ved redigering.
//   • Bagefter vises "Gemt ✓" med Fortryd i 5 sekunder.
//   • Nye ting får knappen "Tilføj". Et tomt ark tilføjer ingenting.
//   • Slet er rød og spørger først.
//
// Brug:
//   BronimoSheet.drag(arkElement, () => luk())        træk ned i toppen (eller i håndtaget) for at lukke
//   BronimoSheet.saved(() => fortryd(), 'Gemt ✓')     viser "Gemt ✓ Fortryd" i 5 sekunder
//   BronimoSheet.toast('Tekst')                       kort besked uden Fortryd
//   BronimoSheet.same(a, b)                           sammenligner to værdier (til "er der ændret noget?")
(() => {
  'use strict';
  if (window.BronimoSheet) return;
  const UNDO_MS = 5000;

  function style() {
    if (document.getElementById('bsh-style')) return;
    const s = document.createElement('style');
    s.id = 'bsh-style';
    s.textContent = `
      .bsh-toast{position:fixed;left:50%;bottom:calc(150px + env(safe-area-inset-bottom));transform:translate(-50%,20px);opacity:0;pointer-events:none;
        z-index:100000;display:flex;align-items:center;gap:14px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:10px 10px 10px 18px;border-radius:14px;
        background:#1f2430;color:#fff;box-shadow:0 8px 26px rgba(0,0,0,.3);font:600 15px/1.3 -apple-system,system-ui,sans-serif;transition:opacity .18s,transform .18s}
      .bsh-toast.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
      .bsh-toast span{padding:6px 0}
      .bsh-toast button{border:0;border-radius:10px;background:rgba(255,255,255,.14);color:#fff;font:inherit;padding:9px 14px;min-height:40px;cursor:pointer}
      .bsh-toast button:active{transform:scale(.97)}
      .bsh-toast button[hidden]{display:none}
      .bsh-dragging{transition:none!important}`;
    document.head.appendChild(s);
  }

  let el = null, timer = null, undoFn = null;
  function ensure() {
    style();
    if (el && el.isConnected) return el;
    el = document.createElement('div');
    el.className = 'bsh-toast';
    el.setAttribute('role', 'status');
    el.innerHTML = '<span></span><button type="button" hidden>Fortryd</button>';
    el.querySelector('button').addEventListener('click', async () => {
      const f = undoFn; undoFn = null;
      hide();
      if (f) { try { await f(); show('Fortrudt', null, 1800); } catch (e) { show('Kunne ikke fortryde', null, 3000); } }
    });
    document.body.appendChild(el);
    return el;
  }
  function hide() { if (el) el.classList.remove('show'); clearTimeout(timer); }
  function show(text, undo, ms) {
    const t = ensure();
    t.querySelector('span').textContent = text;
    undoFn = undo || null;
    t.querySelector('button').hidden = !undo;
    t.classList.add('show');
    clearTimeout(timer);
    timer = setTimeout(() => { hide(); undoFn = null; }, ms);
  }

  // Træk ned for at lukke. Starter kun i arkets top (håndtag/overskrift) eller når arket er rullet helt op,
  // så almindelig rulning inde i arket ikke lukker det.
  function drag(sheet, onClose, opts = {}) {
    if (!sheet || sheet.dataset.bshDrag) return;
    sheet.dataset.bshDrag = '1';
    const zone = opts.zone || 64; // px fra toppen, hvor man altid kan gribe
    let y0 = null, x0 = 0, dy = 0, active = false, scroller = null;
    const scrollTop = () => (scroller ? scroller.scrollTop : sheet.scrollTop);
    sheet.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0], r = sheet.getBoundingClientRect();
      scroller = opts.scroller ? sheet.querySelector(opts.scroller) : null;
      const inTop = t.clientY - r.top < zone;
      const tag = (e.target.tagName || '').toLowerCase();
      if (!inTop && (scrollTop() > 0 || ['input', 'textarea', 'select'].includes(tag))) return;
      y0 = t.clientY; x0 = t.clientX; dy = 0; active = false;
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (y0 == null) return;
      const t = e.touches[0];
      dy = t.clientY - y0;
      if (!active) {
        if (dy < 8 || Math.abs(t.clientX - x0) > Math.abs(dy)) { if (dy < -4) y0 = null; return; }
        active = true;
        sheet.classList.add('bsh-dragging');
      }
      if (e.cancelable) e.preventDefault();
      sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
    }, { passive: false });
    const end = () => {
      if (y0 == null) return;
      const close = active && dy > 90;
      y0 = null;
      if (!active) return;
      active = false;
      sheet.classList.remove('bsh-dragging');
      sheet.style.transform = '';
      if (close) onClose();
    };
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
  }

  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  window.BronimoSheet = {
    drag, same, hide,
    saved(undo, text = 'Gemt ✓') { show(text, typeof undo === 'function' ? undo : null, UNDO_MS); },
    toast(text, ms = 2500) { show(text, null, ms); },
  };
})();
