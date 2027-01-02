/**
 * fetch.yml: Ein Börsenpreis von genau 0 ist ein Preis, kein fehlender Wert.
 * Führt die „Process Energy Charts“-Blöcke aller Länder wirklich aus.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const workflow = fs.readFileSync(
  path.join(__dirname, '../../.github/workflows/fetch.yml'),
  'utf8'
);
const blocks = [...workflow.matchAll(/node -e '\n([\s\S]*?)\n\s*'/g)]
  .map(match => match[1])
  .filter(code => code.includes('priceMap.set'))
  .map(code => [/public\/data\/(?:(\w\w)\/)?price_raw/.exec(code)[1] ?? '', code]);

test('findet die Blöcke aller sieben Länder', () => {
  expect(blocks.map(([country]) => country).sort()).toEqual(
    ['', 'at', 'be', 'ch', 'dk', 'fr', 'nl'].sort()
  );
});

test.each(blocks)('behält 0 als Wert (Land "%s")', (country, code) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'zero-price-'));
  try {
    const dir = path.join(cwd, 'public/data', country);
    fs.mkdirSync(dir, { recursive: true });
    const times = [1000, 1900, 2800];
    const write = (name, content) =>
      fs.writeFileSync(path.join(dir, name), JSON.stringify(content));
    write('price_raw.json', { unix_seconds: times.slice(0, 2), price: [0, 12] });
    write('renewable_raw.json', { unix_seconds: times, ren_share: [90, 0, 50] });

    execFileSync('node', ['-e', code], { cwd, stdio: 'ignore' });

    const result = fs
      .readdirSync(dir)
      .filter(name => !name.endsWith('_raw.json'))
      .map(name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')))[0];
    expect(result.data.map(d => [d.marketprice, d.renewable_share])).toEqual([
      [0, 90],
      [12, 0],
      [null, 50],
    ]);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
