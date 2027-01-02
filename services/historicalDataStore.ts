import { Platform } from 'react-native';
import { Storage } from '../utils/platform';
import type { EnergyData } from '../utils/metrics';
import {
  validateMarketDataResponse,
  fetchWithTimeout,
  type MarketDataItem,
} from '../utils/apiValidation';
import type { CountryCode } from '../utils/countries';
import { COUNTRIES, DEFAULT_COUNTRY } from '../utils/countries';
import { aggregateEnergyData } from '../utils/dataAggregation';
import { addDays } from '../utils/calendarDays';

/**
 * Historical Data Store
 *
 * Persistiert Energiedaten tagesweise auf dem Gerät (localStorage/AsyncStorage),
 * damit historische Werte bei Bedarf wieder angezeigt werden können (Issue #307).
 *
 * Layout (versioniert wie energy_regional_cache_v1):
 *   energy_history_v1_<country>:<YYYY-MM-DD>  -> HistoryDayEntry (JSON)
 *   energy_history_index_v1_<country>          -> HistoryIndex (JSON)
 *
 * Der Index hält Datum + Größe pro Tag vor, damit Bereichs- und
 * Speicher-Abfragen ohne Laden aller Tage funktionieren. Tag-Schlüssel
 * verwenden die Zeitzone des jeweiligen Landes (für DE+NL identisch CET/CEST).
 */

const HISTORY_DAY_KEY_PREFIX = 'energy_history_v1_';
const HISTORY_INDEX_KEY_PREFIX = 'energy_history_index_v1_';
const HISTORY_INDEX_VERSION = 1;

const HOUR_MS = 60 * 60 * 1000;
/** 15-min points of a complete day; 92 is the short day when DST starts. */
const COMPLETE_DAY_POINTS = 92;
/** [date, EUR/MWh, renewable share in %] – a row of history/daily.json. */
type DailyRow = [string, number | null, number | null];
/** Days offered while the server does not publish a day list yet. */
const FALLBACK_DAYS = 90;

/** Default-Obergrenze, falls kein Nutzer-Limit übergeben wird (10 MB). */
export const DEFAULT_HISTORY_LIMIT_BYTES = 10 * 1024 * 1024;

/**
 * Tages-Eintrag im persistenten Speicher.
 */
export interface HistoryDayEntry {
  date: string; // YYYY-MM-DD (lokal)
  data: EnergyData[]; // nach timestamp aufsteigend sortiert
  bytes: number; // geschätzte serialisierte Größe
  updatedAt: number;
}

/**
 * Index-Eintrag pro Tag (ohne die eigentlichen Datenpunkte).
 */
interface HistoryIndexDay {
  date: string;
  bytes: number;
  updatedAt: number;
}

interface HistoryIndex {
  version: number;
  days: HistoryIndexDay[];
}

export interface HistoryStorageInfo {
  dayCount: number;
  totalBytes: number;
  oldestDate: string | null;
  newestDate: string | null;
}

/**
 * Auflösung für den Server-Fallback-Download eines Tages (Issue #334).
 * 'hourly' lädt die vorab-aggregierte, deutlich kleinere `<date>-hourly.json`
 * Variante (falls für den Tag/Land vorhanden) statt der vollen 15-Min-Auflösung –
 * relevant für lange Zeiträume (z.B. 30-Tage-Ansicht), wo die App die Daten
 * ohnehin clientseitig weiter aggregiert (siehe dataAggregation.ts).
 */
export type HistoryResolution = 'raw' | 'hourly';

/**
 * Liefert YYYY-MM-DD in der angegebenen Zeitzone für einen Timestamp (ms).
 *
 * Default: 'Europe/Berlin'. NL nutzt 'Europe/Amsterdam' = identisches
 * CET/CEST, daher kein Verhaltensunterschied – aber sauber parametrisiert.
 * Ohne feste Zeitzone würden Punkte um Mitternacht auf Geräten in anderen
 * Zeitzonen unter einem abweichenden Tag landen und Cache/Range/Server-
 * Fallback gegeneinander verschieben.
 */
const formatterCache = new Map<string, Intl.DateTimeFormat | null>();

function getFormatter(timezone: string): Intl.DateTimeFormat | null {
  if (formatterCache.has(timezone)) return formatterCache.get(timezone) ?? null;
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timezone, fmt);
    return fmt;
  } catch {
    formatterCache.set(timezone, null);
    return null;
  }
}

export function dayStringFromTimestamp(ts: number, timezone: string = 'Europe/Berlin'): string {
  const formatter = getFormatter(timezone);
  if (formatter) {
    try {
      const parts = formatter.formatToParts(new Date(ts));
      const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
      const year = get('year');
      const month = get('month');
      const day = get('day');
      if (year && month && day) return `${year}-${month}-${day}`;
    } catch {
      // Fällt unten auf lokale Zeit zurück
    }
  }
  // Fallback (sollte praktisch nie greifen): lokale Zeit
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function toEnergyData(items: MarketDataItem[]): EnergyData[] {
  return items.map(item => ({
    timestamp: item.start_timestamp,
    marketPrice: item.marketprice ?? null,
    renewableShare: item.renewable_share ?? null,
    isMarketPriceInterpolated: item.interpolated || false,
    isRenewableShareInterpolated: false,
  }));
}

export class HistoricalDataStore {
  private serverFetchAttempted = new Set<string>();
  /** Server files getDay() has already received or found missing (404). */
  private dayFilesSettled = new Set<string>();
  private dailyRows: { loadedOn: string; rows: DailyRow[] } | null = null;
  private readonly country: CountryCode;

  constructor(country: CountryCode = DEFAULT_COUNTRY) {
    this.country = country;
  }

  private get indexKey(): string {
    return `${HISTORY_INDEX_KEY_PREFIX}${this.country}`;
  }

  private dayKey(date: string): string {
    return `${HISTORY_DAY_KEY_PREFIX}${this.country}:${date}`;
  }

  /**
   * URL der serverseitigen Tages-History – Pfad aus der Länder-Registry.
   * `resolution: 'hourly'` zeigt auf die kleinere, vorab-aggregierte Variante (#334).
   */
  private historyDayUrl(date: string, resolution: HistoryResolution = 'raw'): string {
    return this.historyFileUrl(resolution === 'hourly' ? `${date}-hourly.json` : `${date}.json`);
  }

  private historyFileUrl(suffix: string): string {
    const prefix = COUNTRIES[this.country].historyPathPrefix;
    return Platform.OS === 'web'
      ? `./${prefix}${suffix}`
      : `https://s540d.github.io/Energy_Price_Germany/${prefix}${suffix}`;
  }

  private dayString(ts: number): string {
    return dayStringFromTimestamp(ts, COUNTRIES[this.country].timezone);
  }

  /**
   * Lädt den Index oder liefert einen leeren Index.
   */
  private async loadIndex(): Promise<HistoryIndex> {
    try {
      const raw = await Storage.getItem(this.indexKey);
      if (!raw) return { version: HISTORY_INDEX_VERSION, days: [] };
      const parsed = JSON.parse(raw) as HistoryIndex;
      if (!parsed || !Array.isArray(parsed.days)) {
        return { version: HISTORY_INDEX_VERSION, days: [] };
      }
      return parsed;
    } catch {
      return { version: HISTORY_INDEX_VERSION, days: [] };
    }
  }

  private async saveIndex(index: HistoryIndex): Promise<void> {
    // Index nach Datum aufsteigend halten – vereinfacht Range/Eviction.
    index.days.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    await Storage.setItem(this.indexKey, JSON.stringify(index));
  }

  /**
   * Lädt einen einzelnen Tages-Eintrag.
   */
  private async loadDay(date: string): Promise<HistoryDayEntry | null> {
    try {
      const raw = await Storage.getItem(this.dayKey(date));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as HistoryDayEntry;
      if (!parsed || !Array.isArray(parsed.data)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Nimmt einen aktuellen Datensatz entgegen, gruppiert ihn nach lokalem Tag
   * und merged die Punkte in die vorhandenen Tages-Einträge (neue Werte
   * überschreiben vorhandene desselben Timestamps – z.B. Forecast → Aktual).
   *
   * Fire-and-forget gedacht: Fehler werden geschluckt.
   *
   * @param data       Aktuelle EnergyData-Punkte (nationale Daten)
   * @param limitBytes Optionales Speicher-Limit; danach wird enforceLimit aufgerufen
   */
  async recordSnapshot(
    data: EnergyData[],
    limitBytes: number = DEFAULT_HISTORY_LIMIT_BYTES
  ): Promise<void> {
    try {
      if (!data || data.length === 0) return;

      // Punkte nach Tag gruppieren
      const byDay = new Map<string, EnergyData[]>();
      for (const point of data) {
        if (typeof point.timestamp !== 'number') continue;
        const day = this.dayString(point.timestamp);
        const list = byDay.get(day);
        if (list) {
          list.push(point);
        } else {
          byDay.set(day, [point]);
        }
      }
      if (byDay.size === 0) return;

      const index = await this.loadIndex();
      // Tage sind unabhängig (eigener Storage-Key); saveIndex sortiert den Index.
      await Promise.all(
        Array.from(byDay, ([day, points]) => this.mergeAndWriteDay(day, points, index))
      );
      await this.saveIndex(index);
      await this.enforceLimit(limitBytes);
    } catch {
      // Non-blocking
    }
  }

  /**
   * Merged neue Punkte in den Tages-Eintrag (neue Werte gewinnen per Timestamp),
   * schreibt ihn in den Storage und aktualisiert den übergebenen Index in-place.
   * Speichert den Index NICHT (Aufrufer sammelt mehrere Tage und ruft saveIndex).
   */
  private async mergeAndWriteDay(
    day: string,
    points: EnergyData[],
    index: HistoryIndex
  ): Promise<void> {
    const existing = await this.loadDay(day);

    const merged = new Map<number, EnergyData>();
    if (existing) {
      for (const p of existing.data) merged.set(p.timestamp, p);
    }
    for (const p of points) merged.set(p.timestamp, p);

    const sorted = Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp);

    const updatedAt = Date.now();
    const dataBytes = JSON.stringify(sorted).length;
    const entry: HistoryDayEntry = { date: day, data: sorted, bytes: dataBytes, updatedAt };
    const serialized = JSON.stringify(entry);
    await Storage.setItem(this.dayKey(day), serialized);

    const idxEntry: HistoryIndexDay = { date: day, bytes: serialized.length, updatedAt };
    const pos = index.days.findIndex(d => d.date === day);
    if (pos >= 0) {
      index.days[pos] = idxEntry;
    } else {
      index.days.push(idxEntry);
    }
  }

  /**
   * Liefert alle Tag-Strings (YYYY-MM-DD) zwischen fromDay und toDay inklusive.
   * Reine Kalenderdatums-Iteration über UTC (Mittag), damit das Ergebnis
   * unabhängig von der Geräte-Zeitzone stabil bleibt.
   */
  private enumerateDays(fromDay: string, toDay: string): string[] {
    const days: string[] = [];
    const cursor = new Date(`${fromDay}T12:00:00Z`);
    const end = new Date(`${toDay}T12:00:00Z`);
    // Sicherheitsgrenze gegen Endlosschleifen
    let guard = 0;
    while (cursor.getTime() <= end.getTime() && guard < 400) {
      const year = cursor.getUTCFullYear();
      const month = String(cursor.getUTCMonth() + 1).padStart(2, '0');
      const day = String(cursor.getUTCDate()).padStart(2, '0');
      days.push(`${year}-${month}-${day}`);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      guard++;
    }
    return days;
  }

  /**
   * Lädt eine serverseitige Tages-History und schreibt sie in den Store.
   * 404/Fehler werden still ignoriert. Markiert den Tag als angefragt.
   *
   * Bei `resolution: 'hourly'` wird zunächst die kleinere `-hourly.json`
   * Variante versucht; existiert sie (noch) nicht für diesen Tag/Land, wird
   * transparent auf die volle Auflösung zurückgefallen (#334).
   */
  private async loadServerDayIntoStore(
    date: string,
    index: HistoryIndex,
    resolution: HistoryResolution = 'raw'
  ): Promise<void> {
    this.serverFetchAttempted.add(date);
    try {
      let response = await fetchWithTimeout(
        `${this.historyDayUrl(date, resolution)}?v=${Date.now()}`,
        {},
        10000
      );
      if (!response.ok && resolution === 'hourly') {
        response = await fetchWithTimeout(
          `${this.historyDayUrl(date, 'raw')}?v=${Date.now()}`,
          {},
          10000
        );
      }
      if (!response.ok) return;

      const json = await response.json();
      const validated = validateMarketDataResponse(json);
      if (!validated.data.length) return;

      const points = toEnergyData(validated.data);

      await this.mergeAndWriteDay(date, points, index);
    } catch {
      // Non-blocking – Tag bleibt einfach leer
    }
  }

  /**
   * Liefert alle gespeicherten Datenpunkte im Zeitbereich [fromTs, toTs]
   * (inklusive), aufsteigend nach Timestamp sortiert.
   *
   * Standardmäßig werden fehlende vergangene Tage aus der serverseitigen
   * History (public/data/history/) nachgeladen und in den Cache geschrieben
   * (Issue #307 – Gerätecache primär, Server als Fallback).
   *
   * @param allowServerFallback Server-Fallback deaktivieren (z.B. offline-only)
   * @param resolution Auflösung für neu nachgeladene Tage; 'hourly' reduziert das
   *   Downloadvolumen für lange Zeiträume (z.B. 30-Tage-Ansicht) deutlich, da die
   *   App solche Bereiche ohnehin clientseitig weiter aggregiert (#334). Bereits
   *   gecachte Tage (z.B. aus Live-Snapshots) werden nicht erneut nachgeladen und
   *   behalten ihre vorhandene Auflösung.
   */
  async getRange(
    fromTs: number,
    toTs: number,
    allowServerFallback: boolean = true,
    resolution: HistoryResolution = 'raw'
  ): Promise<EnergyData[]> {
    try {
      if (fromTs > toTs) return [];
      let index = await this.loadIndex();
      const fromDay = this.dayString(fromTs);
      const toDay = this.dayString(toTs);
      const today = this.dayString(Date.now());

      // Fehlende vergangene Tage vom Server nachladen (nicht heute/Zukunft).
      if (allowServerFallback) {
        const cachedDays = new Set(index.days.map(d => d.date));
        const missing = this.enumerateDays(fromDay, toDay).filter(
          d => d < today && !cachedDays.has(d) && !this.serverFetchAttempted.has(d)
        );
        if (missing.length) {
          await Promise.all(missing.map(d => this.loadServerDayIntoStore(d, index, resolution)));
          await this.saveIndex(index);
          index = await this.loadIndex();
        }
      }

      const relevantDays = index.days.filter(d => d.date >= fromDay && d.date <= toDay);

      const result: EnergyData[] = [];
      const entries = await Promise.all(relevantDays.map(d => this.loadDay(d.date)));
      for (const entry of entries) {
        if (!entry) continue;
        for (const point of entry.data) {
          if (point.timestamp >= fromTs && point.timestamp <= toTs) {
            result.push(point);
          }
        }
      }

      result.sort((a, b) => a.timestamp - b.timestamp);
      return result;
    } catch {
      return [];
    }
  }

  /**
   * Liefert einen vollständigen Kalendertag in der Zeitzone des Landes.
   *
   * Die Server-Dateien sind nach UTC-Tagen geschnitten, ein lokaler Tag braucht
   * deshalb die Dateien von Vortag und Tag. Nachgeladen wird, solange der Tag im
   * Cache unvollständig ist (z.B. nur stündlich aus der 30-Tage-Ansicht). Gibt es
   * keine 15-Minuten-Werte mehr (älter als 90 Tage), kommen Stundenwerte zurück.
   */
  async getDay(day: string): Promise<EnergyData[]> {
    try {
      const fileDates = [addDays(day, -1), day];
      let points = await this.loadLocalDay(day, fileDates);

      if (points.length < COMPLETE_DAY_POINTS) {
        const todayUtc = new Date(Date.now()).toISOString().slice(0, 10);
        const files = await Promise.all(
          fileDates
            .filter(date => date < todayUtc && !this.dayFilesSettled.has(date))
            .map(async date => ({ date, points: await this.fetchDayFile(date) }))
        );
        // Index erst nach den Downloads laden, sonst überschriebe er
        // zwischenzeitliche Snapshots.
        const index = await this.loadIndex();
        for (const file of files) {
          if (file.points.length) await this.mergeAndWriteDay(file.date, file.points, index);
        }
        await this.saveIndex(index);
        points = await this.loadLocalDay(day, fileDates);
      }

      const isPast = day < this.dayString(Date.now());
      return isPast && points.length < COMPLETE_DAY_POINTS
        ? aggregateEnergyData(points, HOUR_MS)
        : points;
    } catch {
      return [];
    }
  }

  private async loadLocalDay(day: string, fileDates: string[]): Promise<EnergyData[]> {
    const entries = await Promise.all(fileDates.map(date => this.loadDay(date)));
    const points = new Map<number, EnergyData>();
    for (const point of entries.flatMap(entry => entry?.data ?? [])) {
      if (this.dayString(point.timestamp) === day) points.set(point.timestamp, point);
    }
    return Array.from(points.values()).sort((a, b) => a.timestamp - b.timestamp);
  }

  /** 15-Minuten-Datei, sonst Stundendatei. Netzfehler bleiben wiederholbar. */
  private async fetchDayFile(date: string): Promise<EnergyData[]> {
    try {
      for (const resolution of ['raw', 'hourly'] as const) {
        const response = await fetchWithTimeout(this.historyDayUrl(date, resolution), {}, 10000);
        if (response.ok) {
          const { data } = validateMarketDataResponse(await response.json());
          this.dayFilesSettled.add(date);
          return toEnergyData(data);
        }
        if (response.status !== 404) return [];
      }
      this.dayFilesSettled.add(date);
      return [];
    } catch {
      return [];
    }
  }

  /** Zeilen aus daily.json, einmal pro Tag geladen; null = Datei gibt es (noch) nicht. */
  private async loadDailyRows(): Promise<DailyRow[] | null> {
    const today = this.dayString(Date.now());
    if (this.dailyRows?.loadedOn === today) return this.dailyRows.rows;
    const url = `${this.historyFileUrl('daily.json')}?v=${Date.now()}`;
    const response = await fetchWithTimeout(url, {}, 10000);
    if (!response.ok) return null;
    const rows = (await response.json())?.days;
    if (!Array.isArray(rows)) return null;
    this.dailyRows = { loadedOn: today, rows };
    return rows;
  }

  /**
   * Tagesmittel aller Tage auf dem Server, aufsteigend – für lange Zeiträume
   * eine Datei statt einer pro Tag. Zeitstempel 12 Uhr UTC, damit er in jeder
   * europäischen Zeitzone auf dem richtigen Tag liegt. Offline leer.
   */
  async getDailyAverages(): Promise<EnergyData[]> {
    try {
      return ((await this.loadDailyRows()) ?? []).map(([date, marketPrice, renewableShare]) => ({
        timestamp: Date.parse(`${date}T12:00:00Z`),
        marketPrice,
        renewableShare,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Tage mit Daten bis einschließlich heute, aufsteigend: Liste vom Server plus
   * Gerätecache. Ohne Verbindung nur der Cache.
   */
  async listDays(): Promise<string[]> {
    const today = this.dayString(Date.now());
    const index = await this.loadIndex();
    const days = new Set([today, ...index.days.map(d => d.date)]);
    try {
      const rows = await this.loadDailyRows();
      (rows
        ? rows.map(([date]) => date)
        : this.enumerateDays(addDays(today, 1 - FALLBACK_DAYS), today)
      ).forEach(day => days.add(day));
    } catch {
      // Offline: nur der Gerätecache
    }
    return Array.from(days)
      .filter(day => day <= today)
      .sort();
  }

  /**
   * Liefert Übersicht über belegten Speicher (aus dem Index).
   */
  async getStorageInfo(): Promise<HistoryStorageInfo> {
    const index = await this.loadIndex();
    if (index.days.length === 0) {
      return { dayCount: 0, totalBytes: 0, oldestDate: null, newestDate: null };
    }
    const totalBytes = index.days.reduce((sum, d) => sum + (d.bytes || 0), 0);
    // index.days ist nach Datum sortiert
    return {
      dayCount: index.days.length,
      totalBytes,
      oldestDate: index.days[0].date,
      newestDate: index.days[index.days.length - 1].date,
    };
  }

  /**
   * Entfernt die ältesten Tage, bis der belegte Speicher unter limitBytes liegt.
   * Mindestens ein Tag bleibt immer erhalten.
   */
  async enforceLimit(limitBytes: number = DEFAULT_HISTORY_LIMIT_BYTES): Promise<void> {
    try {
      const index = await this.loadIndex();
      if (index.days.length <= 1) return;

      let total = index.days.reduce((sum, d) => sum + (d.bytes || 0), 0);
      // index.days ist nach Datum aufsteigend sortiert -> ältester zuerst
      while (total > limitBytes && index.days.length > 1) {
        const oldest = index.days.shift();
        if (!oldest) break;
        await Storage.removeItem(this.dayKey(oldest.date));
        total -= oldest.bytes || 0;
      }

      await this.saveIndex(index);
    } catch {
      // Non-blocking
    }
  }

  /**
   * Löscht die gesamte gespeicherte Historie (alle Tage + Index).
   */
  async clear(): Promise<void> {
    try {
      const index = await this.loadIndex();
      for (const d of index.days) {
        await Storage.removeItem(this.dayKey(d.date));
      }
      await Storage.removeItem(this.indexKey);
    } catch {
      // Non-blocking
    }
  }
}

/**
 * Gibt die HistoricalDataStore-Instanz für ein Land zurück (gecacht).
 * Jede Instanz hat eigene Storage-Keys und eigene Session-Fallback-Marks.
 */
const storeCache = new Map<CountryCode, HistoricalDataStore>();

export function historicalDataStoreForCountry(country: CountryCode): HistoricalDataStore {
  let store = storeCache.get(country);
  if (!store) {
    store = new HistoricalDataStore(country);
    storeCache.set(country, store);
  }
  return store;
}

/** DE-Singleton für Stellen, die den Ländercode nicht kennen (HistoryCacheSection, HistoricalDataView – MVP DE-only). */
export const historicalDataStore = historicalDataStoreForCountry(DEFAULT_COUNTRY);
