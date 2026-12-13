// Fælles Face ID-login (passkeys) til familiens apps på *.bronimo.dk.
// Samme fil ligger i dashboardet, indkøb, træning, mad, todo, budget og cyklus. Ret den ens alle steder.
//
// Bygger på Supabase passkeys (eksperimentelt, kræver supabase-js ≥ 2.105 og
// createClient(..., { auth: { experimental: { passkey: true } } })).
// Passkeys registreres med RP ID "bronimo.dk", så én passkey pr. person virker i alle apps,
// og iCloud-nøgleringen deler den mellem iPhone, iPad og Mac.
//
// Brug:
//   BronimoPasskey.attachLogin(sb, { after: knap, msg: (t) => …, onSession: (session) => … })
//     sætter en "Log ind med Face ID"-knap ind under adgangskode-knappen.
//   BronimoPasskey.offer(sb)
//     kaldes efter login med adgangskode og tilbyder at slå Face ID til på denne enhed.
//   BronimoPasskey.enroll(sb) / BronimoPasskey.disable() / BronimoPasskey.state()
//     til knappen under Grundindstillinger (bronimo-settings.js).
(() => {
  'use strict';
  if (window.BronimoPasskey) return;

  // Gemmes pr. enhed (og pr. app-adresse). Serverens liste over passkeys siger ikke, hvilken enhed de ligger på,
  // så en passkey fra pc'en (Windows Hello) må ikke få telefonen til at springe tilbuddet over.
  const KEY = 'bronimo.passkey.device'; // { enrolled: true }, { snooze: tidspunkt } eller { off: true }
  const SNOOZE_DAYS = 30;
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };

  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const isMac = !isIOS && /Macintosh/.test(ua);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const label = isIOS ? 'Face ID' : isMac ? 'Touch ID' : /Windows/.test(ua) ? 'Windows Hello' : 'fingeraftryk';

  // Kun enheder med indbygget Face ID/Touch ID/fingeraftryk. Køkkenskærmen (Pi uden sensor) får intet.
  let supportedP = null;
  function supported() {
    if (supportedP) return supportedP;
    supportedP = (async () => {
      if (!window.isSecureContext || !window.PublicKeyCredential) return false;
      try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
    })();
    return supportedP;
  }
  const hasApi = (sb) => !!(sb && sb.auth && typeof sb.auth.signInWithPasskey === 'function' && typeof sb.auth.registerPasskey === 'function');

  const cancelled = (e) => {
    const s = `${e && (e.name || '')} ${e && (e.code || '')} ${e && (e.message || '')}`;
    return /NotAllowed|AbortError|CEREMONY_ABORTED|cancel|timed out/i.test(s);
  };
  function explain(e, what) {
    const code = (e && (e.code || e.error_code)) || '';
    const m = (e && e.message) || '';
    if (/session_missing|session_not_found|Auth session missing/i.test(code + m + ((e && e.name) || ''))) return 'Du er blevet logget ud. Log ind igen og prøv så igen.';
    if (/passkey_disabled/.test(code + m)) return `${cap(label)} er ikke slået til på serveren endnu.`;
    if (/credential_not_found/.test(code + m)) return `${cap(label)} er ikke slået til for den konto. Log ind med adgangskode og slå det til igen.`;
    if (/credential_exists|PREVIOUSLY_REGISTERED|InvalidStateError/.test(code + m + ((e && e.name) || ''))) return `${cap(label)} er allerede slået til på denne enhed.`;
    if (/challenge_expired/.test(code + m)) return 'Det tog for lang tid. Prøv igen.';
    if (/email_not_confirmed/.test(code + m)) return 'Kontoens e-mail er ikke bekræftet.';
    if (/banned/.test(code + m)) return 'Kontoen er spærret.';
    return `${what} med ${label} mislykkedes${m ? `: ${m}` : '.'}`;
  }

  // ---------- Udseende (indsprøjtes, så filen er ens i alle apps) ----------
  function style() {
    if (document.getElementById('bp-style')) return;
    const s = document.createElement('style');
    s.id = 'bp-style';
    s.textContent = `
      .bp-login{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:8px;padding:11px 14px;
        border-radius:12px;border:1px solid rgba(127,127,127,.35);background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}
      .bp-login:active{transform:scale(.98)}
      .bp-login svg{width:20px;height:20px;flex:none}
      .bp-offer{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:99999;
        width:min(420px,calc(100vw - 24px));box-sizing:border-box;padding:14px 16px;border-radius:16px;
        background:#1f2430;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.35);font:15px/1.35 -apple-system,system-ui,sans-serif}
      .bp-offer b{display:block;font-size:16px;margin-bottom:2px}
      .bp-offer p{margin:0 0 10px;opacity:.85}
      .bp-offer .bp-row{display:flex;gap:8px;justify-content:flex-end}
      .bp-offer button{border:0;border-radius:10px;padding:9px 14px;font:inherit;font-weight:600;cursor:pointer}
      .bp-offer .bp-yes{background:#3b82f6;color:#fff}
      .bp-offer .bp-no{background:rgba(255,255,255,.12);color:#fff}`;
    document.head.appendChild(s);
  }
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">'
    + '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/>'
    + '<path d="M9 9v1M15 9v1M12 9v4h-1M9 15.5c1.7 1.3 4.3 1.3 6 0"/></svg>';

  let justSignedIn = false; // lige logget ind med Face ID: spørg ikke om at slå det til i samme omgang

  // ---------- Log ind ----------
  async function attachLogin(sb, opts = {}) {
    const { after, msg = () => {}, onSession } = opts;
    if (!after || !hasApi(sb) || !(await supported())) return null;
    if (read().off) return null; // slået fra under Grundindstillinger på denne enhed
    style();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bp-login';
    btn.innerHTML = `${ICON}<span>Log ind med ${label}</span>`;
    after.insertAdjacentElement('afterend', btn);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      msg('');
      try {
        const { data, error } = await sb.auth.signInWithPasskey();
        if (error) throw error;
        justSignedIn = true;
        if (onSession && data && data.session) onSession(data.session);
      } catch (e) {
        if (!cancelled(e)) msg(explain(e, 'Login'));
        else if (!read().enrolled) {
          // Ingen passkey på denne enhed: iOS/Windows viser så en QR-kode til en anden enhed.
          write({});
          msg(`Fik du en QR-kode? Så er ${label} ikke slået til på denne enhed endnu. Log ind med adgangskoden, så tilbydes du at slå det til.`);
        }
      } finally {
        btn.disabled = false;
      }
    });
    return btn;
  }

  // ---------- Slå til efter login med adgangskode ----------
  async function enroll(sb) {
    if (!hasApi(sb)) throw new Error('Appen er ikke opdateret til Face ID.');
    const { data, error } = await sb.auth.registerPasskey();
    if (error) throw error;
    write({ enrolled: true });
    return data;
  }

  let offered = false;
  async function offer(sb, opts = {}) {
    if (offered || justSignedIn || !hasApi(sb) || !(await supported())) return;
    const st = read();
    if (st.enrolled || st.off) return;
    if (!opts.force && st.snooze && Date.now() - st.snooze < SNOOZE_DAYS * 864e5) return;
    // Spørg også selvom kontoen har passkeys på andre enheder. Findes den allerede her
    // (fx synket via iCloud), afviser enheden blot oprettelsen, og så huskes det.
    offered = true;
    style();
    const box = document.createElement('div');
    box.className = 'bp-offer';
    box.setAttribute('role', 'dialog');
    box.innerHTML = `<b>Log ind med ${label} næste gang?</b>`
      + `<p>Så slipper du for adgangskoden. Det virker i alle familiens apps.</p>`
      + `<div class="bp-row"><button type="button" class="bp-no">Ikke nu</button><button type="button" class="bp-yes">Slå ${label} til</button></div>`;
    document.body.appendChild(box);
    const close = () => box.remove();
    box.querySelector('.bp-no').addEventListener('click', () => { write({ snooze: Date.now() }); close(); });
    box.querySelector('.bp-yes').addEventListener('click', async () => {
      const p = box.querySelector('p');
      box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await enroll(sb);
        p.textContent = `${cap(label)} er slået til. Næste gang trykker du bare "Log ind med ${label}".`;
        box.querySelector('.bp-row').remove();
        setTimeout(close, 3500);
      } catch (e) {
        if (cancelled(e)) { close(); return; }
        if (/credential_exists|PREVIOUSLY_REGISTERED|InvalidStateError/.test(`${e.code || ''} ${e.name || ''} ${e.message || ''}`)) { write({ enrolled: true }); close(); return; }
        p.textContent = explain(e, 'Opsætning');
        if (/session_missing|session_not_found|Auth session missing/i.test(`${e.code || ''} ${e.name || ''} ${e.message || ''}`)) {
          try { await sb.auth.signOut({ scope: 'local' }); } catch {}
          setTimeout(() => location.reload(), 2500);
          return;
        }
        box.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    });
  }

  window.BronimoPasskey = {
    label, supported, attachLogin, offer, enroll, explain,
    state: () => ({ enrolled: !!read().enrolled, off: !!read().off }),
    markEnrolled() { write({ enrolled: true }); },
    // Fra på denne enhed: ingen Face ID-knap ved login og intet tilbud. Passkeyen bliver liggende, så "Slå til" virker igen.
    disable() { write({ off: true }); },
    forget() { try { localStorage.removeItem(KEY); } catch {} },
  };
})();
