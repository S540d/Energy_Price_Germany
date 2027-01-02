/**
 * Tests für scripts/cleanup-history.js: 15-Minuten-Dateien verfallen nach
 * 90 Tagen, Stundenwerte bleiben dauerhaft.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cleanupHistory, writeDailyAverages } = require('../cleanup-history');

const NOW = new Date('2027-01-02T12:00:00Z');

let dir;

const write = (...names) => names.forEach(name => fs.writeFileSync(path.join(dir, name), '{}'));
const files = () => fs.readdirSync(dir).sort();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanup-history-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('löscht alte 15-Minuten-Dateien und behält die Stundenwerte', () => {
  write('2026-10-03.json', '2026-10-03-hourly.json', '2025-01-01-hourly.json');
  expect(cleanupHistory(dir, NOW)).toEqual(['2026-10-03.json']);
  expect(files()).toEqual(['2025-01-01-hourly.json', '2026-10-03-hourly.json']);
});

test('behält den 90. Tag', () => {
  write('2026-10-04.json', '2026-10-04-hourly.json');
  expect(cleanupHistory(dir, NOW)).toEqual([]);
  expect(files()).toHaveLength(2);
});

test('behält alte 15-Minuten-Dateien, wenn es für den Tag keine Stundenwerte gibt', () => {
  write('2026-09-01.json');
  expect(cleanupHistory(dir, NOW)).toEqual([]);
  expect(files()).toEqual(['2026-09-01.json']);
});

test('lässt fremde Dateien in Ruhe', () => {
  write('README.md', 'index.json');
  expect(cleanupHistory(dir, NOW)).toEqual([]);
  expect(files()).toHaveLength(2);
});

test('fehlender Ordner ist kein Fehler', () => {
  expect(cleanupHistory(path.join(dir, 'fehlt'), NOW)).toEqual([]);
});

const day = (price, share) => ({
  data: price.map((marketprice, i) => ({ marketprice, renewable_share: share[i] })),
});
const writeJson = (name, content) =>
  fs.writeFileSync(path.join(dir, name), JSON.stringify(content));

test('schreibt Tagesmittel aller Tage in daily.json', () => {
  writeJson('2025-01-01-hourly.json', day([100, 50, null], [40, 60, 80]));
  writeJson('2026-10-04.json', day([0, 0], [null, null]));
  writeJson('2026-10-05.json', day([7, 7], [7, 7]));
  writeJson('2026-10-05-hourly.json', day([10.123], [20.456]));
  writeDailyAverages(dir);
  writeDailyAverages(dir);
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'daily.json'), 'utf8'))).toEqual({
    days: [
      ['2025-01-01', 75, 60],
      ['2026-10-04', 0, null],
      ['2026-10-05', 10.12, 20.5],
    ],
  });
});

test('eine beschädigte Datei verhindert die Tagesliste nicht', () => {
  write('2026-10-04.json');
  fs.writeFileSync(path.join(dir, '2026-10-05.json'), '{kaputt');
  writeJson('2026-10-06.json', day([1], [2]));
  writeDailyAverages(dir);
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'daily.json'), 'utf8')).days).toEqual([
    ['2026-10-06', 1, 2],
  ]);
});

test('fetch.yml räumt history/ in allen Ländern nur über dieses Skript auf', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../../.github/workflows/fetch.yml'), 'utf8');
  const dirs = [...workflow.matchAll(/node scripts\/cleanup-history\.js (\S+)/g)].map(m => m[1]);
  expect(dirs.sort()).toEqual(
    ['', 'at/', 'be/', 'ch/', 'dk/', 'fr/', 'nl/'].map(c => `public/data/${c}history`).sort()
  );
  expect(workflow).not.toContain('HISTORY_DIR=');
});
