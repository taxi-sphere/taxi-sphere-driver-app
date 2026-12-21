/**
 * @file: src/api/client.test.ts
 * @description:
 *   Проверка извлечения понятного сообщения сервера в `beforeError` клиента API
 *   (например, при 400/422 на `POST /driver/status` при выходе на линию).
 * @dependencies: vitest, ky, ./client
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loggerErrorMock = vi.fn();

vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '1.7.1' } },
}));

vi.mock('@/lib/constants', () => ({
  getApiBase: () => 'https://service.example.com/api/v1',
  API_TIMEOUT_MS: 5_000,
  API_RETRY_COUNT: 0,
}));

vi.mock('@/stores/auth.store', () => ({
  useAuthStore: {
    getState: () => ({
      accessToken: 'test-token',
      updateAccessToken: vi.fn(),
      logout: vi.fn(),
    }),
  },
}));

vi.mock('@/services/token.service', () => ({
  getRefreshToken: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/services/logger.service', () => ({
  driverLogger: {
    error: (...args: unknown[]) => loggerErrorMock(...args),
    warn: vi.fn(),
  },
}));

// eslint-disable-next-line import/first
import { apiPost } from '@/api/client';
// eslint-disable-next-line import/first
import { formatDriverStatusError, isNonRetryableHttpError } from '@/lib/utils';

describe('api client — ошибки выхода на линию', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    loggerErrorMock.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([400, 422])(
    'при HTTP %i сохраняет русское сообщение сервера и отключает retry',
    async (status) => {
      const serverMessage = 'Нельзя выйти на линию без автомобиля. Обратитесь к диспетчеру.';
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: serverMessage, code: 'no_vehicle' }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      let caught: unknown;
      try {
        await apiPost('driver/status', { status: 'online' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe(serverMessage);
      expect(formatDriverStatusError(caught)).toBe(serverMessage);
      expect(isNonRetryableHttpError(caught)).toBe(true);
      expect((caught as { code?: string }).code).toBe('no_vehicle');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('при пустом поле error использует message из JSON-ответа', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: '  ', message: 'Нельзя выйти на линию без автомобиля' }),
        {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );

    await expect(apiPost('driver/status', { status: 'online' })).rejects.toThrow(
      'Нельзя выйти на линию без автомобиля',
    );
  });
});
