/**
 * Tests für die Customize-Sections PriceDisplayMode, Country, PriceAlert und
 * HistoryCache (#546). Die Contexts sind gemockt, damit Zustand und Callbacks
 * gezielt geprüft werden können; Texte kommen aus den echten DE-Übersetzungen.
 */
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { translations } from '../../../utils/translations';
import { PriceDisplayModeSection } from '../PriceDisplayModeSection';
import { CountrySection } from '../CountrySection';
import { PriceAlertSection } from '../PriceAlertSection';
import { HistoryCacheSection } from '../HistoryCacheSection';
import { requestAlertNotificationPermission } from '../../../hooks/usePriceAlertNotification';
import { historicalDataStore } from '../../../services/historicalDataStore';

const t = translations.de;

const mockSettings: Record<string, unknown> = {};
const mockCountry: { country: string; setCountry: jest.Mock } = {
  country: 'de',
  setCountry: jest.fn(),
};

jest.mock('../../../context/LanguageContext', () => ({
  useLanguageContext: () => ({
    t: jest.requireActual('../../../utils/translations').translations.de,
    language: 'de',
  }),
}));
jest.mock('../../../context/SettingsContext', () => ({
  useSettingsContext: () => mockSettings,
}));
jest.mock('../../../context/CountryContext', () => ({
  useCountryContext: () => mockCountry,
}));
jest.mock('../../../utils/theme', () => ({
  getThemeColors: jest.fn(() => ({
    text: '#000',
    textSecondary: '#666',
    textTertiary: '#999',
    primary: '#007AFF',
    gridLine: '#E0E0E0',
    surface: '#F5F5F5',
    success: '#16A34A',
    error: '#DC2626',
  })),
}));
jest.mock('../../../hooks/usePriceAlertNotification', () => ({
  requestAlertNotificationPermission: jest.fn(),
}));
jest.mock('../../../services/historicalDataStore', () => ({
  historicalDataStore: {
    getStorageInfo: jest.fn(),
    clear: jest.fn(),
  },
}));

const mockGetStorageInfo = historicalDataStore.getStorageInfo as jest.Mock;
const mockClear = historicalDataStore.clear as jest.Mock;

function flatten(style: unknown): Record<string, unknown> {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten));
  return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

/** Hintergrundfarbe des Toggle-Buttons, in dem der Text steht. */
function buttonBg(textNode: unknown): unknown {
  let node = textNode as { props: { style?: unknown }; parent: unknown } | null;
  while (node) {
    const bg = flatten(node.props.style).backgroundColor;
    if (bg !== undefined) return bg;
    node = node.parent as typeof node;
  }
  return undefined;
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const k of Object.keys(mockSettings)) delete mockSettings[k];
  Object.assign(mockSettings, {
    theme: 'light',
    priceDisplayMode: 'marketOnly',
    setPriceDisplayMode: jest.fn(),
    priceAlertLow: null,
    priceAlertHigh: null,
    setPriceAlertLow: jest.fn(),
    setPriceAlertHigh: jest.fn(),
    historyCacheLimitMb: 10,
    setHistoryCacheLimitMb: jest.fn(),
  });
  mockCountry.country = 'de';
});

describe('PriceDisplayModeSection', () => {
  it('markiert den aktiven Modus und wechselt per Tap', () => {
    const { getByText } = render(<PriceDisplayModeSection />);
    expect(getByText(t.priceDisplayMode)).toBeTruthy();
    expect(buttonBg(getByText(t.priceDisplayMarketOnly))).toBe('#007AFF');
    expect(buttonBg(getByText(t.priceDisplayWithFees))).toBe('#E0E0E0');

    fireEvent.press(getByText(t.priceDisplayWithFees));
    expect(mockSettings.setPriceDisplayMode).toHaveBeenCalledWith('withGridFees');
  });
});

describe('CountrySection', () => {
  it('listet alle Länder, markiert BETA und das aktive Land', () => {
    const { getByText, getAllByText, UNSAFE_getAllByProps } = render(<CountrySection />);
    expect(getByText(t.country)).toBeTruthy();
    expect(getByText(t.countryGermany)).toBeTruthy();
    expect(getByText(t.countryAustria, { exact: false })).toBeTruthy();
    expect(getAllByText(t.countryBeta, { exact: false }).length).toBeGreaterThan(0);

    const radios = UNSAFE_getAllByProps({ accessibilityRole: 'radio' });
    const selected = radios.filter(r => r.props.accessibilityState?.selected);
    expect(selected).toHaveLength(1);
    expect(getAllByText('✓')).toHaveLength(1);
  });

  it('setzt das Land per Tap', () => {
    const { getByText } = render(<CountrySection />);
    fireEvent.press(getByText(t.countryAustria, { exact: false }));
    expect(mockCountry.setCountry).toHaveBeenCalledWith('at');
  });
});

describe('PriceAlertSection', () => {
  it('ohne Schwellen: kein Reset-Link, keine Konfliktwarnung', () => {
    const { queryByText } = render(<PriceAlertSection />);
    expect(queryByText(t.priceAlertReset)).toBeNull();
    expect(queryByText(t.priceAlertConflict)).toBeNull();
  });

  it('parst Eingaben (Komma → Punkt) und fragt die Notification-Berechtigung an', () => {
    const { getByPlaceholderText } = render(<PriceAlertSection />);
    fireEvent.changeText(getByPlaceholderText(t.priceAlertLowPlaceholder), '12,5');
    expect(mockSettings.setPriceAlertLow).toHaveBeenCalledWith(12.5);
    expect(requestAlertNotificationPermission).toHaveBeenCalledTimes(1);

    fireEvent.changeText(getByPlaceholderText(t.priceAlertHighPlaceholder), 'abc');
    expect(mockSettings.setPriceAlertHigh).toHaveBeenCalledWith(null);
    expect(requestAlertNotificationPermission).toHaveBeenCalledTimes(1);
  });

  it('zeigt Werte, Konfliktwarnung bei low >= high und setzt per Reset zurück', () => {
    Object.assign(mockSettings, { priceAlertLow: 30, priceAlertHigh: 20 });
    const { getByText, getByDisplayValue } = render(<PriceAlertSection />);
    expect(getByDisplayValue('30')).toBeTruthy();
    expect(getByDisplayValue('20')).toBeTruthy();
    expect(getByText(t.priceAlertConflict)).toBeTruthy();

    fireEvent.press(getByText(t.priceAlertReset));
    expect(mockSettings.setPriceAlertLow).toHaveBeenCalledWith(null);
    expect(mockSettings.setPriceAlertHigh).toHaveBeenCalledWith(null);
  });

  it('übernimmt von außen geänderte Werte in die Eingabefelder', () => {
    const { getByPlaceholderText, rerender } = render(<PriceAlertSection />);
    expect(getByPlaceholderText(t.priceAlertLowPlaceholder).props.value).toBe('');

    Object.assign(mockSettings, { priceAlertLow: 15 });
    rerender(<PriceAlertSection />);
    expect(getByPlaceholderText(t.priceAlertLowPlaceholder).props.value).toBe('15');
  });
});

describe('HistoryCacheSection', () => {
  it('zeigt belegten Speicher in KB/MB und die Tage', async () => {
    mockGetStorageInfo.mockResolvedValueOnce({ totalBytes: 512 * 1024, dayCount: 1 });
    const { findByText, unmount } = render(<HistoryCacheSection />);
    expect(await findByText(`${t.historyCacheUsed}: 0.5 MB · 1 ${t.historyCacheDay}`)).toBeTruthy();
    unmount();

    mockGetStorageInfo.mockResolvedValueOnce({ totalBytes: 20 * 1024, dayCount: 3 });
    const second = render(<HistoryCacheSection />);
    expect(
      await second.findByText(`${t.historyCacheUsed}: 20 KB · 3 ${t.historyCacheDays}`)
    ).toBeTruthy();
  });

  it('wechselt das Limit per Tap und markiert das aktive', async () => {
    mockGetStorageInfo.mockResolvedValue({ totalBytes: 0, dayCount: 0 });
    const { getByText } = render(<HistoryCacheSection />);
    await waitFor(() => expect(mockGetStorageInfo).toHaveBeenCalled());
    expect(buttonBg(getByText('10 MB'))).toBe('#007AFF');
    fireEvent.press(getByText('25 MB'));
    expect(mockSettings.setHistoryCacheLimitMb).toHaveBeenCalledWith(25);
  });

  it('leert den Cache und lädt die Anzeige neu', async () => {
    mockGetStorageInfo
      .mockResolvedValueOnce({ totalBytes: 2 * 1024 * 1024, dayCount: 4 })
      .mockResolvedValueOnce({ totalBytes: 0, dayCount: 0 });
    mockClear.mockResolvedValue(undefined);

    const { findByText, getByText } = render(<HistoryCacheSection />);
    await findByText(`${t.historyCacheUsed}: 2.0 MB · 4 ${t.historyCacheDays}`);

    await act(async () => {
      fireEvent.press(getByText(t.historyCacheClear));
    });
    expect(mockClear).toHaveBeenCalledTimes(1);
    expect(await findByText(`${t.historyCacheUsed}: 0 KB · 0 ${t.historyCacheDays}`)).toBeTruthy();
  });
});
