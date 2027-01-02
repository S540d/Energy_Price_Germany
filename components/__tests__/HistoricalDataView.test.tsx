import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { HistoricalDataView } from '../HistoricalDataView';
import { LanguageProvider } from '../../context/LanguageContext';
import { SettingsProvider } from '../../context/SettingsContext';
import { dayStringFromTimestamp } from '../../services/historicalDataStore';
import { correlationPoints } from '../../utils/correlation';
import type { EnergyData } from '../../utils/metrics';

const mockStore = {
  getDay: jest.fn(),
  listDays: jest.fn(),
  getRange: jest.fn(),
  getDailyAverages: jest.fn(),
};
jest.mock('../../services/historicalDataStore', () => ({
  ...jest.requireActual('../../services/historicalDataStore'),
  historicalDataStoreForCountry: () => mockStore,
}));
const mockChart = jest.fn();
jest.mock('../charts/PriceBarChart', () => ({
  PriceBarChart: (props: unknown) => {
    mockChart(props);
    return null;
  },
}));
const mockScatter = jest.fn();
jest.mock('../charts/CorrelationScatterChart', () => ({
  CorrelationScatterChart: (props: unknown) => {
    mockScatter(props);
    return null;
  },
}));
jest.mock('../charts/RenewableBarChart', () => ({ RenewableBarChart: () => null }));

const NOW = Date.parse('2027-01-02T12:00:00+01:00');
const point = (iso: string, price: number): EnergyData => ({
  timestamp: Date.parse(iso),
  marketPrice: price,
  renewableShare: 50,
});
const shownDays = () => {
  const { data } = mockChart.mock.calls[mockChart.mock.calls.length - 1][0];
  return [...new Set(data.map((d: EnergyData) => dayStringFromTimestamp(d.timestamp)))];
};

const liveData = [point('2027-01-01T20:00:00+01:00', 1), point('2027-01-02T20:00:00+01:00', 2)];
const renderView = () =>
  render(
    <SettingsProvider>
      <LanguageProvider>
        <HistoricalDataView
          visible
          onClose={jest.fn()}
          liveData={liveData}
          gridFees={0}
          country="de"
        />
      </LanguageProvider>
    </SettingsProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  mockStore.getDay.mockImplementation(async (day: string) => [point(`${day}T10:00:00Z`, 50)]);
  mockStore.listDays.mockResolvedValue(['2026-11-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  mockStore.getRange.mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

it('opens with today and shows nothing of other days', async () => {
  const view = renderView();
  await waitFor(() => expect(mockChart).toHaveBeenCalled());
  expect(view.getByText(/January 2, 2027/)).toBeTruthy();
  expect(shownDays()).toEqual(['2027-01-02']);
  expect(view.getByLabelText('Next day').props.accessibilityState.disabled).toBe(true);
});

it('jumps to the previous day and compares it with the day before', async () => {
  const view = renderView();
  await waitFor(() => expect(mockChart).toHaveBeenCalled());
  fireEvent.press(view.getByLabelText('Previous day'));
  await waitFor(() => expect(shownDays()).toEqual(['2027-01-01']));
  expect(mockStore.getDay).toHaveBeenLastCalledWith('2026-12-31');
  expect(view.getAllByText('vs. previous day').length).toBeGreaterThan(0);
});

it('jumps to any day with data through the calendar', async () => {
  const view = renderView();
  await waitFor(() => expect(mockChart).toHaveBeenCalled());
  fireEvent.press(view.getByText(/January 2, 2027/));
  fireEvent.press(view.getByLabelText('Previous month'));
  fireEvent.press(view.getByLabelText('Previous month'));
  expect(view.getByLabelText(/November 29, 2026/).props.accessibilityState.disabled).toBe(true);
  fireEvent.press(view.getByLabelText(/November 30, 2026/));
  await waitFor(() => expect(shownDays()).toEqual(['2026-11-30']));
  expect(view.queryByLabelText('Previous month')).toBeNull();
});

it('says so when a day has no data', async () => {
  const view = renderView();
  await waitFor(() => expect(mockChart).toHaveBeenCalled());
  mockStore.getDay.mockResolvedValue([]);
  fireEvent.press(view.getByLabelText('Previous day'));
  fireEvent.press(view.getByLabelText('Previous day'));
  await waitFor(() => expect(view.getByText(/No data available for this day/)).toBeTruthy());
});

describe('long periods', () => {
  const DAY = 24 * 60 * 60 * 1000;
  /** One day every 24 h before NOW; 10 points more renewables = 2 ct less. */
  const daily = (count: number): EnergyData[] =>
    Array.from({ length: count }, (_, i) => {
      const renewableShare = 30 + (i % 7) * 10;
      return {
        timestamp: NOW - (count - i) * DAY,
        renewableShare,
        marketPrice: 200 - 2 * renewableShare,
      };
    });
  const lastScatter = () => mockScatter.mock.calls[mockScatter.mock.calls.length - 1][0];

  it('shows a year as weekly bars and daily correlation points', async () => {
    mockStore.getDailyAverages.mockResolvedValue(daily(400));
    const view = renderView();
    fireEvent.press(view.getByText('1 year'));
    await waitFor(() => expect(mockScatter).toHaveBeenCalled());

    expect(lastScatter().data).toHaveLength(365);
    expect(lastScatter().colorBy).toBe('age');
    expect(lastScatter().insightText).toMatch(/10 percentage points.*2\.0 ¢\/kWh less/);
    expect(mockChart.mock.calls[mockChart.mock.calls.length - 1][0].data.length).toBeLessThan(55);
    expect(mockStore.getRange).not.toHaveBeenCalled();
  });

  it('compares with the previous period only if that is nearly complete', async () => {
    mockStore.getDailyAverages.mockResolvedValue(daily(180));
    const view = renderView();
    fireEvent.press(view.getByText('90 days'));
    await waitFor(() => expect(view.getAllByText('vs. previous period')).toHaveLength(2));
    fireEvent.press(view.getByText('1 year'));
    await waitFor(() => expect(view.queryByText('vs. previous period')).toBeNull());
  });

  it('claims no effect when there is none', async () => {
    mockStore.getDailyAverages.mockResolvedValue(
      daily(91).map((d, i) => ({ ...d, marketPrice: i % 2 ? 90 : 100 }))
    );
    const view = renderView();
    fireEvent.press(view.getByText('90 days'));
    await waitFor(() => expect(mockScatter).toHaveBeenCalled());
    expect(lastScatter().insightText).toMatch(/No clear link/);
  });

  it('shows no correlation for a single day', async () => {
    renderView();
    await waitFor(() => expect(mockChart).toHaveBeenCalled());
    expect(mockScatter).not.toHaveBeenCalled();
  });

  it('keeps days whose quarter-hour prices were split from hourly ones', async () => {
    mockStore.getRange.mockImplementation(async (from: number) =>
      daily(20)
        .filter(d => d.timestamp >= from)
        .map(d => ({ ...d, isMarketPriceInterpolated: true }))
    );
    const view = renderView();
    fireEvent.press(view.getByText('30 days'));
    await waitFor(() => expect(mockScatter).toHaveBeenCalled());
    expect(correlationPoints(lastScatter().data).length).toBeGreaterThanOrEqual(20);
  });
});
