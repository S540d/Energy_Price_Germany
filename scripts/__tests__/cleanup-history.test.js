/**
 * Tests für scripts/cleanup-history.js: 15-Minuten-Dateien verfallen nach
 * 90 Tagen, Stundenwerte bleiben dauerhaft.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cleanupHistory, writeDayIndex } = require('../cleanup-history');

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

test('schreibt eine Liste aller Tage, zu denen es Daten gibt', () => {
  write('2026-10-04.json', '2026-10-04-hourly.json', '2025-01-01-hourly.json', 'README.md');
  writeDayIndex(dir);
  writeDayIndex(dir);
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'days.json'), 'utf8'))).toEqual({
    days: ['2025-01-01', '2026-10-04'],
  });
});

test('fetch.yml räumt history/ in allen Ländern nur über dieses Skript auf', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '../../.github/workflows/fetch.yml'), 'utf8');
  const dirs = [...workflow.matchAll(/node scripts\/cleanup-history\.js (\S+)/g)].map(m => m[1]);
  expect(dirs.sort()).toEqual(
    ['', 'at/', 'be/', 'ch/', 'dk/', 'fr/', 'nl/'].map(c => `public/data/${c}history`).sort()
  );
  expect(workflow).not.toContain('HISTORY_DIR=');
});
