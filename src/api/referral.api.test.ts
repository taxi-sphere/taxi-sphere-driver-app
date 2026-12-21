/**
 * @file: src/api/referral.api.test.ts
 * @description:
 *   Unit-тесты API-клиента реферальной программы (`src/api/referral.api.ts`).
 * @dependencies: vitest, ./referral.api
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGetMock = vi.fn();
const apiGetTextMock = vi.fn();
const loggerErrorMock = vi.fn();

vi.mock('./client', () => ({
  apiGet: (...args: unknown[]) => apiGetMock(...args),
  apiGetText: (...args: unknown[]) => apiGetTextMock(...args),
}));

vi.mock('@/services/logger.service', () => ({
  driverLogger: {
    error: (...args: unknown[]) => loggerErrorMock(...args),
    warn: vi.fn(),
  },
}));

// eslint-disable-next-line import/first
import { getDriverReferral, getDriverReferralPosterSvg } from '@/api/referral.api';
// eslint-disable-next-line import/first
import { REFERRAL_UNAVAILABLE_MESSAGE, ReferralUnavailableError } from '@/lib/referral';

describe('referral.api', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiGetTextMock.mockReset();
    loggerErrorMock.mockReset();
  });

  it('getDriverReferral запрашивает driver/referral и мягко разбирает ответ', async () => {
    apiGetMock.mockResolvedValue({
      code: 'D1042',
      referralUrl: 'https://example.org/app?ref=D1042',
      posterUrl: '/api/v1/driver/referral/poster',
      currencySymbol: '₽',
      offerLabel: 'Скидка 100 ₽ на первую поездку',
      settings: {
        driverToClient: { enabled: true, clientWelcomeDiscount: 100 },
        driverToDriver: { enabled: false },
      },
      stats: { earnedThisMonth: 250, earnedTotal: 500 },
      invitedDrivers: [],
    });

    const res = await getDriverReferral();

    expect(apiGetMock).toHaveBeenCalledWith('driver/referral', { retry: 0 });
    expect(res.code).toBe('D1042');
    expect(res.stats.earnedThisMonth).toBe(250);
    expect(res.stats.monthlyCap).toBe(0);
    expect(res.settings.driverToClient.enabled).toBe(true);
  });

  it('getDriverReferral преобразует 404 и 501 в ReferralUnavailableError', async () => {
    apiGetMock.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(getDriverReferral()).rejects.toMatchObject({
      name: 'ReferralUnavailableError',
      message: REFERRAL_UNAVAILABLE_MESSAGE,
      status: 404,
    });

    apiGetMock.mockRejectedValueOnce({ response: { status: 501 } });
    await expect(getDriverReferral()).rejects.toBeInstanceOf(ReferralUnavailableError);
  });

  it('getDriverReferral пробрасывает сетевые и 5xx ошибки', async () => {
    const netErr = new Error('Network offline');
    apiGetMock.mockRejectedValueOnce(netErr);
    await expect(getDriverReferral()).rejects.toBe(netErr);
  });

  it('getDriverReferral логирует и кидает понятную ошибку при невалидном типе ответа', async () => {
    apiGetMock.mockResolvedValue('not-json-object');
    await expect(getDriverReferral()).rejects.toThrow(
      'Не удалось прочитать данные программы приглашений',
    );
    expect(loggerErrorMock).toHaveBeenCalledOnce();
  });

  it('getDriverReferralPosterSvg нормализует путь и возвращает SVG', async () => {
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>';
    apiGetTextMock.mockResolvedValue(svg);

    const res = await getDriverReferralPosterSvg('/api/v1/driver/referral/poster');

    expect(apiGetTextMock).toHaveBeenCalledWith('driver/referral/poster', {
      retry: 0,
      headers: { Accept: 'image/svg+xml' },
    });
    expect(res).toBe(svg);
  });

  it('getDriverReferralPosterSvg отклоняет не-SVG ответ и маппит 404', async () => {
    apiGetTextMock.mockResolvedValueOnce('<html><body>error</body></html>');
    await expect(getDriverReferralPosterSvg('/api/v1/driver/referral/poster')).rejects.toThrow(
      'Сервер вернул некорректную QR-табличку',
    );
    expect(loggerErrorMock).toHaveBeenCalledOnce();

    apiGetTextMock.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(getDriverReferralPosterSvg('/api/v1/driver/referral/poster')).rejects.toBeInstanceOf(
      ReferralUnavailableError,
    );
  });
});
