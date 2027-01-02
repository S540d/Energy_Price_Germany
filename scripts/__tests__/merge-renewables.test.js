/**
 * Bereits veröffentlichte Erneuerbaren-Werte dürfen nicht durch null aus einem
 * späteren Lauf überschrieben werden (aWATTar-Fallback bzw. ausgefallener
 * ren_share_forecast).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const HOUR = 60 * 60 * 1000;
const QUARTER = HOUR / 4;
const T0 = Math.floor(Date.now() / HOUR) * HOUR;

const point = (offset, marketprice, renewable_share) => ({
  start_timestamp: T0 + offset * QUARTER,
  end_timestamp: T0 + (offset + 1) * QUARTER,
  marketprice,
  renewable_share,
  unit: 'Eur/MWh',
});

describe('Merge erhält bekannte Erneuerbaren-Werte', () => {
  let root;
  let dataDir;

  const write = (name, json) => fs.writeFileSync(path.join(dataDir, name), JSON.stringify(json));
  const runScript = (script, ...args) => {
    execFileSync(process.execPath, [path.join(SCRIPTS, script), ...args], {
      cwd: root,
      stdio: 'pipe',
    });
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'marketdata_new.json'), 'utf8'));
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-renewables-'));
    dataDir = path.join(root, 'public', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('DE: aWATTar-Fallback aktualisiert Preise, behält aber Erneuerbare', () => {
    write('marketdata.json', {
      source: 'energy-charts',
      data: [point(0, 50, 40), point(1, 51, 0), point(2, 52, null)],
    });
    write('marketdata_raw.json', {
      data: [
        {
          start_timestamp: T0,
          end_timestamp: T0 + HOUR,
          marketprice: 99,
          unit: 'Eur/MWh',
        },
      ],
    });

    const result = runScript('merge-market-data.js');

    expect(result.source).toBe('awattar');
    expect(result.data.map((d) => d.marketprice)).toEqual([99, 99, 99, 99]);
    // 0 ist ein gültiger Wert und muss ebenfalls überleben
    expect(result.data.map((d) => d.renewable_share)).toEqual([40, 0, null, null]);
  });

  it('andere Länder: fehlende Prognose löscht nichts, neue Werte gewinnen', () => {
    write('marketdata.json', {
      source: 'energy-charts',
      data: [point(0, 50, 40), point(1, 51, 41)],
    });
    write('marketdata_new.json', {
      source: 'energy-charts',
      data: [point(0, 60, null), point(1, 61, 70)],
    });

    const result = runScript('merge-history.js', dataDir);

    expect(result.data.map((d) => d.marketprice)).toEqual([60, 61]);
    expect(result.data.map((d) => d.renewable_share)).toEqual([40, 70]);
  });
});
