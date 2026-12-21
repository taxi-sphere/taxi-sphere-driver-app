/**
 * @file: src/lib/referral.ts
 * @description:
 *   Чистые схемы и вспомогательные функции реферальной программы водителя
 *   (HQ-035B-driver, контракт backend `service v1.124.0`).
 *
 *   Модуль не импортирует react-native — безопасно используется в API, UI
 *   и unit-тестах Vitest.
 * @dependencies: zod, ./utils
 */

import { z } from 'zod';
import { DEFAULT_CURRENCY_SYMBOL, formatMoney } from './utils';

export const DEFAULT_REFERRAL_POSTER_PATH = 'driver/referral/poster';
export const REFERRAL_UNAVAILABLE_MESSAGE =
  'Программа приглашений пока недоступна на этом сервере';

const numField = (fallback = 0) =>
  z
    .number()
    .finite()
    .nullish()
    .transform((v) => (v == null ? fallback : v));

const boolField = (fallback = false) =>
  z
    .boolean()
    .nullish()
    .transform((v) => (v == null ? fallback : v));

const strField = (fallback = '') =>
  z
    .string()
    .nullish()
    .transform((v) => (v == null ? fallback : v));

export const driverToClientSettingsSchema = z
  .object({
    enabled: boolField(false),
    clientWelcomeDiscountType: z
      .enum(['fixed', 'percent'])
      .nullish()
      .catch('fixed')
      .transform((v) => v ?? 'fixed'),
    clientWelcomeDiscount: numField(0),
    driverOneTimeBonus: numField(0),
    driverPercentShare: numField(0),
    percentShareMonths: numField(0),
  })
  .nullish()
  .transform((v) => ({
    enabled: v?.enabled ?? false,
    clientWelcomeDiscountType: v?.clientWelcomeDiscountType ?? 'fixed',
    clientWelcomeDiscount: v?.clientWelcomeDiscount ?? 0,
    driverOneTimeBonus: v?.driverOneTimeBonus ?? 0,
    driverPercentShare: v?.driverPercentShare ?? 0,
    percentShareMonths: v?.percentShareMonths ?? 0,
  }));

export const driverToDriverSettingsSchema = z
  .object({
    enabled: boolField(false),
    requiredOrders: numField(0),
    referrerBonus: numField(0),
    newDriverBonus: numField(0),
    milestone2Orders: numField(0),
    milestone2Bonus: numField(0),
  })
  .nullish()
  .transform((v) => ({
    enabled: v?.enabled ?? false,
    requiredOrders: v?.requiredOrders ?? 0,
    referrerBonus: v?.referrerBonus ?? 0,
    newDriverBonus: v?.newDriverBonus ?? 0,
    milestone2Orders: v?.milestone2Orders ?? 0,
    milestone2Bonus: v?.milestone2Bonus ?? 0,
  }));

export const referralSettingsSchema = z
  .object({
    driverToClient: driverToClientSettingsSchema,
    driverToDriver: driverToDriverSettingsSchema,
    monthlyCapPerReferrer: numField(0),
    creditCommissionOnly: boolField(false),
  })
  .nullish()
  .transform((v) => ({
    driverToClient: v?.driverToClient ?? {
      enabled: false,
      clientWelcomeDiscountType: 'fixed' as const,
      clientWelcomeDiscount: 0,
      driverOneTimeBonus: 0,
      driverPercentShare: 0,
      percentShareMonths: 0,
    },
    driverToDriver: v?.driverToDriver ?? {
      enabled: false,
      requiredOrders: 0,
      referrerBonus: 0,
      newDriverBonus: 0,
      milestone2Orders: 0,
      milestone2Bonus: 0,
    },
    monthlyCapPerReferrer: v?.monthlyCapPerReferrer ?? 0,
    creditCommissionOnly: v?.creditCommissionOnly ?? false,
  }));

export const referralStatsSchema = z
  .object({
    clientsReferred: numField(0),
    driversReferred: numField(0),
    earnedThisMonth: numField(0),
    earnedTotal: numField(0),
    monthlyCap: numField(0),
  })
  .nullish()
  .transform((v) => ({
    clientsReferred: v?.clientsReferred ?? 0,
    driversReferred: v?.driversReferred ?? 0,
    earnedThisMonth: v?.earnedThisMonth ?? 0,
    earnedTotal: v?.earnedTotal ?? 0,
    monthlyCap: v?.monthlyCap ?? 0,
  }));

export const invitedDriverSchema = z.object({
  id: strField(''),
  name: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || 'Водитель'),
  completedTripsCount: numField(0),
  requiredOrders: numField(0),
  qualified: boolField(false),
  fraudFlag: boolField(false),
  createdAt: strField(''),
});

export const driverReferralSchema = z.object({
  code: z
    .string()
    .nullish()
    .transform((v) => v?.trim() ?? ''),
  referralUrl: z
    .string()
    .nullish()
    .transform((v) => v?.trim() ?? ''),
  posterUrl: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || '/api/v1/driver/referral/poster'),
  currencySymbol: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || DEFAULT_CURRENCY_SYMBOL),
  minorUnitDecimals: z.number().int().min(0).max(4).nullish().default(null),
  offerLabel: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || null),
  settings: referralSettingsSchema,
  stats: referralStatsSchema,
  invitedDrivers: z
    .array(invitedDriverSchema)
    .nullish()
    .transform((v) => (v ?? []).filter((item) => Boolean(item.id))),
});

export type DriverToClientSettings = z.infer<typeof driverToClientSettingsSchema>;
export type DriverToDriverSettings = z.infer<typeof driverToDriverSettingsSchema>;
export type ReferralSettings = z.infer<typeof referralSettingsSchema>;
export type ReferralStats = z.infer<typeof referralStatsSchema>;
export type InvitedDriver = z.infer<typeof invitedDriverSchema>;
export type DriverReferralSummary = z.infer<typeof driverReferralSchema>;

/** Ошибка для старых серверов (404 / 501), где реферальный API ещё не выкачен. */
export class ReferralUnavailableError extends Error {
  readonly status: number;

  constructor(status: number, message = REFERRAL_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'ReferralUnavailableError';
    this.status = status;
  }
}

export function isReferralUnavailableStatus(status: number | null | undefined): boolean {
  return status === 404 || status === 501;
}

export function extractHttpStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  if ('response' in err) {
    const response = (err as { response?: unknown }).response;
    if (typeof response === 'object' && response !== null && 'status' in response) {
      const status = (response as { status?: unknown }).status;
      if (typeof status === 'number' && Number.isFinite(status)) return status;
    }
  }
  return null;
}

export function isReferralUnavailableError(err: unknown): boolean {
  if (err instanceof ReferralUnavailableError) return true;
  return isReferralUnavailableStatus(extractHttpStatus(err));
}

export function computeProgressRatio(current: number, target: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) return 0;
  return Math.max(0, Math.min(1, current / target));
}

export function getMonthlyCapProgress(earnedThisMonth: number, monthlyCap: number): {
  hasCap: boolean;
  ratio: number;
  capped: boolean;
  remaining: number;
} {
  if (!Number.isFinite(monthlyCap) || monthlyCap <= 0) {
    return { hasCap: false, ratio: 0, capped: false, remaining: 0 };
  }
  const safeEarned = Number.isFinite(earnedThisMonth) ? Math.max(0, earnedThisMonth) : 0;
  const ratio = computeProgressRatio(safeEarned, monthlyCap);
  const remaining = Math.max(0, Math.round((monthlyCap - safeEarned) * 100) / 100);
  return {
    hasCap: true,
    ratio,
    capped: safeEarned >= monthlyCap,
    remaining,
  };
}

function ordersGenitiveWord(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return 'заказа';
  return 'заказов';
}

function ordersCountWord(count: number): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return 'заказ';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'заказа';
  return 'заказов';
}

export function formatOrdersGoalProgress(completed: number, required: number): string {
  const safeCompleted = Number.isFinite(completed) ? Math.max(0, Math.trunc(completed)) : 0;
  const safeRequired = Number.isFinite(required) ? Math.max(0, Math.trunc(required)) : 0;
  if (safeRequired <= 0) {
    return `Выполнено: ${safeCompleted} ${ordersCountWord(safeCompleted)}`;
  }
  return `${safeCompleted} из ${safeRequired} ${ordersGenitiveWord(safeRequired)}`;
}

export interface InvitedDriverView {
  label: string;
  tone: 'success' | 'warning' | 'neutral';
  progressText: string;
  ratio: number;
}

export function getInvitedDriverStatus(driver: InvitedDriver): InvitedDriverView {
  const progressText = formatOrdersGoalProgress(driver.completedTripsCount, driver.requiredOrders);
  const ratio = driver.qualified
    ? 1
    : computeProgressRatio(driver.completedTripsCount, driver.requiredOrders);

  if (driver.fraudFlag) {
    return { label: 'На проверке', tone: 'warning', progressText, ratio };
  }
  if (driver.qualified) {
    return { label: 'Премия начислена', tone: 'success', progressText, ratio };
  }
  return { label: 'Выполняет заказы', tone: 'neutral', progressText, ratio };
}

/** Короткий текст для отправки в MAX / Telegram / SMS без воды. */
export function buildReferralShareMessage(params: {
  code: string;
  referralUrl: string;
  offerLabel?: string | null;
}): string {
  const code = params.code.trim();
  const url = params.referralUrl.trim();
  const offer = params.offerLabel?.trim() ?? '';

  const lines: string[] = [];
  if (offer) {
    lines.push(`Заказывайте такси по моей ссылке: ${offer}.`);
  } else {
    lines.push('Присоединяйтесь к такси по моему приглашению.');
  }
  if (code) lines.push(`Код: ${code}`);
  if (url) lines.push(url);
  return lines.join('\n');
}

export interface ReferralConditionItem {
  id: 'driverToClient' | 'driverToDriver';
  title: string;
  lines: string[];
}

/** Возвращает только включённые направления реферальной программы. */
export function buildReferralConditionItems(
  settings: ReferralSettings,
  currencySymbol: string,
  minorUnitDecimals?: number | null,
): ReferralConditionItem[] {
  const items: ReferralConditionItem[] = [];
  const d2c = settings.driverToClient;
  const d2d = settings.driverToDriver;

  if (d2c.enabled) {
    const lines: string[] = [];
    if (d2c.clientWelcomeDiscount > 0) {
      const discount =
        d2c.clientWelcomeDiscountType === 'percent'
          ? `${d2c.clientWelcomeDiscount}%`
          : formatMoney(d2c.clientWelcomeDiscount, currencySymbol, minorUnitDecimals);
      lines.push(`Скидка клиенту на первую поездку: ${discount}`);
    }
    if (d2c.driverOneTimeBonus > 0) {
      lines.push(
        `Ваш разовый бонус: ${formatMoney(d2c.driverOneTimeBonus, currencySymbol, minorUnitDecimals)}`,
      );
    }
    if (d2c.driverPercentShare > 0) {
      const suffix = d2c.percentShareMonths > 0 ? ` (${d2c.percentShareMonths} мес.)` : '';
      lines.push(`Процент с поездок клиента: ${d2c.driverPercentShare}%${suffix}`);
    }
    items.push({
      id: 'driverToClient',
      title: 'Пригласить пассажира',
      lines: lines.length > 0 ? lines : ['Направление активно'],
    });
  }

  if (d2d.enabled) {
    const lines: string[] = [];
    if (d2d.requiredOrders > 0) {
      lines.push(
        `Нужно выполнить: ${d2d.requiredOrders} ${ordersCountWord(d2d.requiredOrders)}`,
      );
    }
    if (d2d.referrerBonus > 0) {
      lines.push(
        `Ваша премия: ${formatMoney(d2d.referrerBonus, currencySymbol, minorUnitDecimals)}`,
      );
    }
    if (d2d.newDriverBonus > 0) {
      lines.push(
        `Бонус новому водителю: ${formatMoney(d2d.newDriverBonus, currencySymbol, minorUnitDecimals)}`,
      );
    }
    if (d2d.milestone2Orders > 0 && d2d.milestone2Bonus > 0) {
      lines.push(
        `2-й этап (${d2d.milestone2Orders} ${ordersGenitiveWord(d2d.milestone2Orders)}): ${formatMoney(d2d.milestone2Bonus, currencySymbol, minorUnitDecimals)}`,
      );
    }
    items.push({
      id: 'driverToDriver',
      title: 'Пригласить водителя',
      lines: lines.length > 0 ? lines : ['Направление активно'],
    });
  }

  return items;
}

/**
 * Нормализует путь постера относительно `getApiBase()` (`/api/v1`).
 * Абсолютные URL намеренно не принимаем, чтобы Bearer-токен не ушёл
 * на сторонний хост.
 */
export function resolvePosterRequestPath(posterUrl: string | null | undefined): string {
  const raw = posterUrl?.trim() ?? '';
  if (!raw) return DEFAULT_REFERRAL_POSTER_PATH;
  if (/^https?:\/\//i.test(raw) || raw.startsWith('//')) {
    return DEFAULT_REFERRAL_POSTER_PATH;
  }
  const withoutApiPrefix = raw.replace(/^\/?api\/v1\/?/i, '');
  const normalized = withoutApiPrefix.replace(/^\/+/, '');
  return normalized || DEFAULT_REFERRAL_POSTER_PATH;
}

/** Безопасная часть имени файла (защита от path traversal). */
export function sanitizeFileNameSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned || 'code';
}

/** Проверка, что сервер вернул SVG, а не HTML-страницу ошибки. */
export function isValidSvgPayload(payload: string): boolean {
  const trimmed = payload.trim();
  return trimmed.length > 0 && /<svg[\s>]/i.test(trimmed);
}
