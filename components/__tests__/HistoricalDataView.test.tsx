import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { HistoricalDataView } from '../HistoricalDataView';
import { LanguageProvider } from '../../context/LanguageContext';
import { SettingsProvider } from '../../context/SettingsContext';
import { dayStringFromTimestamp } from '../../services/historicalDataStore';
import type { EnergyData } from '../../utils/metrics';

const mockStore = { getDay: jest.fn(), listDays: jest.fn(), getRange: jest.fn() };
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
