/**
 * @file: src/api/discovery.api.ts
 * @description:
 *   Публичный HTTP-клиент каталога служб Discovery (`GET /api/v1/discovery`).
 *   Не использует авторизацию и базовый URL конкретной службы.
 * @dependencies: @/lib/service-discovery
 */

import {
  DEFAULT_DISCOVERY_URL,
  DISCOVERY_TIMEOUT_MS,
  parseDiscoveryResponse,
  type DiscoveryCatalog,
} from '@/lib/service-discovery';

export interface DiscoveryQueryParams {
  country?: string;
  city?: string;
  code?: string;
}

export function getDiscoveryUrl(params?: DiscoveryQueryParams): string {
  // Статический доступ к EXPO_PUBLIC_DISCOVERY_URL, чтобы сборщик подставил значение.
  const baseRaw =
    process.env.EXPO_PUBLIC_DISCOVERY_URL?.trim() || DEFAULT_DISCOVERY_URL;
  const base = baseRaw.replace(/\/+$/, '');

  const search = new URLSearchParams();
  if (params?.country?.trim()) search.set('country', params.country.trim().toUpperCase());
  if (params?.city?.trim()) search.set('city', params.city.trim());
  if (params?.code?.trim()) search.set('code', params.code.trim());

  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

/**
 * Загрузить публичный каталог служб Taxi Sphere (таймаут ~8 с).
 */
export async function fetchDiscoveryCatalog(
  params?: DiscoveryQueryParams,
  options?: { signal?: AbortSignal },
): Promise<DiscoveryCatalog> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DISCOVERY_TIMEOUT_MS);

  const forwardAbort = () => controller.abort();
  options?.signal?.addEventListener('abort', forwardAbort);

  try {
    if (options?.signal?.aborted) {
      throw new Error('Запрос каталога отменён');
    }

    const res = await fetch(getDiscoveryUrl(params), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Каталог временно недоступен (HTTP ${res.status})`);
    }

    const data: unknown = await res.json();
    return parseDiscoveryResponse(data);
  } catch (err) {
    if (timedOut) {
      throw new Error('Сервер каталога не ответил вовремя. Проверьте интернет.');
    }
    if (err instanceof TypeError) {
      throw new Error('Нет связи с каталогом служб. Проверьте подключение к интернету.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Не удалось загрузить список служб');
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', forwardAbort);
  }
}
