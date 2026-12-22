// Kør: cd tests && node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const html = read('index.html');
const scripts = [...html.matchAll(/<script\b[^>]*?\bsrc="([^"]+)"/g)].map((m) => m[1].split('?')[0]).filter((u) => !/^https?:/.test(u));

// Fangede ikke, da bronimo-settings.js røg ud af index.html, og Grundindstillinger blev tom
test('alle js-filer i roden hentes af index.html og ligger i offline-cachen', () => {
  const files = readdirSync(root).filter((f) => f.endsWith('.js') && f !== 'sw.js');
  assert.deepEqual(files.filter((f) => !scripts.includes(f)), []);
  assert.deepEqual(files.filter((f) => !read('sw.js').includes(`'./${f}'`)), []);
  assert.deepEqual(scripts.filter((f) => !existsSync(new URL(f, root))), []);
});

test('basisvarer matcher kun hele ord', () => {
  const src = read('app.js').match(/function isPantry[\s\S]*?\n}\n/)[0];
  const isPantry = new Function(`${src}; return isPantry;`)();
  const words = ['salt', 'peber', 'olie', 'smør', 'sukker', 'hvidløg', 'bouillon', 'soja sauce'];
  for (const n of ['Peber', 'Friskkværnet peber', 'Salt, groft', 'Hvidløg', 'Hvidløgsfed', 'Bouillonterning', 'Bouillonterninger', 'Mørk soja sauce']) assert.ok(isPantry(n, words), n);
  for (const n of ['Peberfrugt', 'Rød peberfrugt', 'Sukkerærter', 'Peanutsmør', 'Pebermynte', 'Saltkød']) assert.ok(!isPantry(n, words), n);
});
