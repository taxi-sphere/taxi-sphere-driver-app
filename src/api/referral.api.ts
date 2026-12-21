/**
 * @file: src/api/referral.api.ts
 * @description:
 *   API-клиент реферальной программы водителя:
 *   - `GET /api/v1/driver/referral`
 *   - `GET /api/v1/driver/referral/poster` (image/svg+xml)
 * @dependencies: ./client, @/lib/referral, @/services/logger.service
 */

import { apiGet, apiGetText } from './client';
import {
  ReferralUnavailableError,
  driverReferralSchema,
  extractHttpStatus,
  isReferralUnavailableStatus,
  isValidSvgPayload,
  resolvePosterRequestPath,
  type DriverReferralSummary,
} from '@/lib/referral';
import { driverLogger } from '@/services/logger.service';

/** Получить сводку реферальной программы водителя. */
export async function getDriverReferral(): Promise<DriverReferralSummary> {
  let raw: unknown;
  try {
    raw = await apiGet<unknown>('driver/referral', { retry: 0 });
  } catch (err) {
    const status = extractHttpStatus(err);
    if (isReferralUnavailableStatus(status)) {
      throw new ReferralUnavailableError(status as number);
    }
    throw err;
  }

  const parsed = driverReferralSchema.safeParse(raw);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: driver referral', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'referral.api',
      action: 'parse_referral',
      extra: { issues: parsed.error?.issues },
    });
    throw new Error('Не удалось прочитать данные программы приглашений');
  }

  return parsed.data;
}

/**
 * Загрузить печатную QR-табличку A6 в формате SVG с авторизацией.
 * Запрос идёт через общий `apiGetText` (Bearer-токен, refresh при 401, X-App-Version).
 */
export async function getDriverReferralPosterSvg(
  posterUrl?: string | null,
): Promise<string> {
  const path = resolvePosterRequestPath(posterUrl);

  let svg: string;
  try {
    svg = await apiGetText(path, {
      retry: 0,
      headers: { Accept: 'image/svg+xml' },
    });
  } catch (err) {
    const status = extractHttpStatus(err);
    if (isReferralUnavailableStatus(status)) {
      throw new ReferralUnavailableError(status as number);
    }
    throw err;
  }

  if (!isValidSvgPayload(svg)) {
    driverLogger.error('Invalid SVG payload for referral poster', {
      screen: 'referral.api',
      action: 'parse_poster',
      extra: { length: svg.length },
    });
    throw new Error('Сервер вернул некорректную QR-табличку');
  }

  return svg;
}
