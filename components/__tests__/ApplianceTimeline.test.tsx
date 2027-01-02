import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { ApplianceTimeline } from '../ApplianceTimeline';
import { LanguageProvider } from '../../context/LanguageContext';
import { SettingsProvider } from '../../context/SettingsContext';

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date(2027, 0, 2, 20, 15).getTime();
const washer = {
  id: 'washing',
  nameDE: 'Waschmaschine',
  nameEN: 'Washing Machine',
  kwh: 1,
  durationHours: 3,
  shortLabel: 'WM',
};

const renderTimeline = (pricesCt: number[]) =>
  render(
    <SettingsProvider>
      <LanguageProvider>
        <ApplianceTimeline
          appliances={[washer]}
          gridFees={0}
          priceData={pricesCt.map((ct, i) => ({
            start_timestamp: new Date(2027, 0, 2, 20).getTime() + i * HOUR_MS,
            marketprice: ct * 10,
          }))}
        />
      </LanguageProvider>
    </SettingsProvider>
  );

describe('ApplianceTimeline', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => jest.restoreAllMocks());

  it('names both days for a window across midnight (#594)', async () => {
    const { getByText } = renderTimeline([30, 30, 30, 10, 10, 10, 30, 30]);
    await waitFor(() => {
      expect(getByText(/^(Today|Heute) 23:00 – (Tomorrow|Morgen) 02:00$/)).toBeTruthy();
    });
  });

  it('does not name tomorrow for a window ending at midnight', async () => {
    const { getByText } = renderTimeline([30, 10, 10, 10, 30, 30]);
    await waitFor(() => {
      expect(getByText(/^(Today|Heute) 21:00 – 00:00$/)).toBeTruthy();
    });
  });

  it('makes no recommendation if too few hours are known', async () => {
    const { getByText, queryByText } = renderTimeline([30, 10]);
    await waitFor(() => expect(getByText('–')).toBeTruthy());
    expect(queryByText(/20:00/)).toBeNull();
  });
});
