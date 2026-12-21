/**
 * @file: src/api/discovery.api.test.ts
 * @description:
 *   Unit-тесты HTTP-клиента каталога служб (`src/api/discovery.api.ts`).
 * @dependencies: vitest, ./discovery.api
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchDiscoveryCatalog, getDiscoveryUrl } from '@/api/discovery.api';
import { DEFAULT_DISCOVERY_URL } from '@/lib/service-discovery';

describe('discovery.api', () => {
  const originalEnv = process.env.EXPO_PUBLIC_DISCOVERY_URL;
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_DISCOVERY_URL;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.EXPO_PUBLIC_DISCOVERY_URL;
    } else {
      process.env.EXPO_PUBLIC_DISCOVERY_URL = originalEnv;
    }
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('getDiscoveryUrl строит URL по умолчанию и с query-параметрами', () => {
    expect(DEFAULT_DISCOVERY_URL).toBe('https://owner.taxi-sphere.com/api/v1/discovery');
    expect(getDiscoveryUrl()).toBe('https://owner.taxi-sphere.com/api/v1/discovery');
    expect(getDiscoveryUrl({ country: 'kz', city: 'Алматы', code: '301001' })).toBe(
      `${DEFAULT_DISCOVERY_URL}?country=KZ&city=${encodeURIComponent('Алматы')}&code=301001`,
    );

    process.env.EXPO_PUBLIC_DISCOVERY_URL = 'https://discovery.example.com/api/v1/discovery/';
    expect(getDiscoveryUrl({ country: 'ru' })).toBe(
      'https://discovery.example.com/api/v1/discovery?country=RU',
    );
  });

  it('fetchDiscoveryCatalog возвращает пустой каталог на ответ 200 без служб', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        services: [],
        availableCities: [],
        availableCountries: [],
      }),
    } as Response);

    const catalog = await fetchDiscoveryCatalog();
    expect(catalog).toEqual({
      services: [],
      availableCities: [],
      availableCountries: [],
    });
  });

  it('fetchDiscoveryCatalog загружает и разбирает каталог служб', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        services: [
          {
            serviceId: 'srv-1',
            name: 'Север',
            city: 'Томск',
            brandColor: '#4f46e5',
            apiBaseUrl: 'https://201002.taxi-sphere.com',
          },
        ],
        availableCities: ['Томск'],
      }),
    } as Response);

    const catalog = await fetchDiscoveryCatalog({ country: 'RU' });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${DEFAULT_DISCOVERY_URL}?country=RU`);
    expect(catalog.services).toHaveLength(1);
    expect(catalog.availableCountries).toEqual([
      { code: 'RU', name: 'Россия', citiesCount: 1, servicesCount: 1 },
    ]);
  });

  it('fetchDiscoveryCatalog возвращает понятные ошибки при HTTP-сбое и офлайне', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
    } as Response);
    await expect(fetchDiscoveryCatalog()).rejects.toThrow(
      'Каталог временно недоступен (HTTP 503)',
    );

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(fetchDiscoveryCatalog()).rejects.toThrow(
      'Нет связи с каталогом служб. Проверьте подключение к интернету.',
    );
  });

  it('fetchDiscoveryCatalog завершает запрос по таймауту 8 секунд', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    const promise = fetchDiscoveryCatalog();
    const expectation = expect(promise).rejects.toThrow(
      'Сервер каталога не ответил вовремя. Проверьте интернет.',
    );
    await vi.advanceTimersByTimeAsync(8_000);
    await expectation;
  });
});
