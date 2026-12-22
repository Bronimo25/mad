// Edge-funktionen "madplan", når iCloud fejler: koblingen til kalenderen må ikke gå tabt.
// Kræver Node 22.13 eller nyere (stripTypeScriptTypes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const ts = readFileSync(new URL('../supabase/functions/madplan/index.ts', import.meta.url), 'utf8').replace(/^import .*$/gm, '');
const code = stripTypeScriptTypes(ts);
class Anthropic { static AuthenticationError = class extends Error {}; static RateLimitError = class extends Error {}; static BadRequestError = class extends Error {}; static APIError = class extends Error {}; }

// row = dagens række i meal_plan; answer(body) = svaret fra kalender-funktionen
function setup(row, answer) {
  const db = { meal_plan: [{ ...row }], meal_recipes: [{ id: 'ny', name: 'Laks' }], meal_prefs: [{ id: 1, data: {} }] };
  const sent = [];
  const from = (t) => {
    const f = []; let op = 'select'; let val; let one = false;
    const q = {
      select: () => q, order: () => q, maybeSingle: () => { one = true; return q; },
      eq: (k, v) => { f.push((r) => r[k] === v); return q; }, in: (k, v) => { f.push((r) => v.includes(r[k])); return q; },
      gte: (k, v) => { f.push((r) => r[k] >= v); return q; }, lte: (k, v) => { f.push((r) => r[k] <= v); return q; },
      update: (v) => { op = 'update'; val = v; return q; }, upsert: (v) => { op = 'upsert'; val = v; return q; }, delete: () => { op = 'delete'; return q; },
      then: (ok, bad) => Promise.resolve().then(() => {
        const hit = db[t].filter((r) => f.every((x) => x(r)));
        if (op === 'update') hit.forEach((r) => Object.assign(r, val));
        if (op === 'upsert') db[t] = [...db[t].filter((r) => r.day !== val.day), val];
        if (op === 'delete') db[t] = db[t].filter((r) => !hit.includes(r));
        const data = hit.map((r) => ({ ...r, meal_recipes: { name: 'Gryde' } }));
        return { data: one ? data[0] ?? null : data, error: null };
      }).then(ok, bad),
    };
    return q;
  };
  let handler;
  const Deno = { env: { get: () => 'x' }, serve: (h) => { handler = h; } };
  const fetch = async (_u, o) => { const b = o.body ? JSON.parse(o.body) : { action: 'hent' }; sent.push(b.action); const r = answer(b); return { ok: !r.error, status: r.error ? 502 : 200, json: async () => r }; };
  new Function('Anthropic', 'createClient', 'Deno', 'fetch', code)(Anthropic, () => ({ from, rpc: async () => ({ data: true, error: null }) }), Deno, fetch);
  const call = async (body) => (await handler(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }))).json();
  return { db, sent, call };
}
const day = '2026-12-23';
const godkendt = { day, recipe_id: 'gl', status: 'godkendt', calendar_uid: 'u1' };
const down = () => ({ error: 'iCloud svarede ikke i tide' });
const missing = (b) => (b.action === 'create' ? { uid: 'u2' } : { error: 'Fandt ikke aftalen' });

test('fjern: kalenderfejl stopper, og retten bliver stående', async () => {
  const s = setup(godkendt, down); const r = await s.call({ action: 'clear', day });
  assert.match(r.error, /ikke fjernet/); assert.deepEqual(s.db.meal_plan, [godkendt]);
});
test('fjern: er begivenheden allerede væk, fjernes retten', async () => {
  const s = setup(godkendt, missing); assert.deepEqual(await s.call({ action: 'clear', day }), { ok: true }); assert.deepEqual(s.db.meal_plan, []);
});
test('byt: kalenderfejl stopper uden at ændre noget', async () => {
  const s = setup(godkendt, down); const r = await s.call({ action: 'set', day, recipe_id: 'ny' });
  assert.match(r.error, /ikke byttet/); assert.deepEqual(s.db.meal_plan, [godkendt]);
});
test('godkend: kalenderfejl giver ikke en ekstra begivenhed', async () => {
  const s = setup({ ...godkendt, status: 'forslag' }, down); const r = await s.call({ action: 'approve', days: [day] });
  assert.equal(r.errors.length, 1); assert.deepEqual(s.sent, ['update']); assert.equal(s.db.meal_plan[0].calendar_uid, 'u1');
});
test('godkend: er begivenheden slettet i iCloud, oprettes en ny', async () => {
  const s = setup({ ...godkendt, status: 'forslag' }, missing); await s.call({ action: 'approve', days: [day] });
  assert.deepEqual(s.sent, ['update', 'create']); assert.equal(s.db.meal_plan[0].calendar_uid, 'u2');
});

const egen = { title: 'Mormors gryde', start: day, end: '2026-12-24', allDay: true, calendar: 'Madplan', uid: 'mormor' };
const ok = (b) => (b.action === 'hent' ? { events: [egen, { ...egen, calendar: 'Familie', uid: 'x' }] } : { uid: 'u2' });
test('godkend: en ret, familien selv har skrevet i kalenderen, rettes i stedet for at give to', async () => {
  const s = setup({ day, recipe_id: 'gl', status: 'forslag', calendar_uid: null }, ok); await s.call({ action: 'approve', days: [day] });
  assert.deepEqual(s.sent, ['hent', 'update']); assert.equal(s.db.meal_plan[0].calendar_uid, 'mormor');
});
test('kalender: viser familiens egne retter, men ikke dem, appen selv har lagt ind', async () => {
  const fri = setup({ ...godkendt, day: '2026-12-22' }, ok); assert.deepEqual(await fri.call({ action: 'calendar', from: '2026-12-21', days: 7 }), { days: { [day]: 'Mormors gryde' } });
  const kendt = setup({ ...godkendt, calendar_uid: 'mormor' }, ok); assert.deepEqual(await kendt.call({ action: 'calendar', from: '2026-12-21', days: 7 }), { days: {} });
});
test('egen ret: interne og usikre links afvises', async () => {
  for (const url of ['https://localhost/x', 'https://127.0.0.1/', 'https://[::1]/', 'https://a.internal/', 'file:///etc/passwd', 'https://example.com:8080/']) {
    const r = await setup(godkendt, ok).call({ action: 'recipe', url }); assert.match(r.error, /almindelig hjemmeside/, url);
  }
});
