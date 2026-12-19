/**
 * @file: src/lib/exchange.ts
 * @description:
 *   Чистые хелперы Биржи заказов (HQ-024 Этап 3) для `driver-app`:
 *   - нейтральная строка «Слепой биржи» (без названия чужой службы);
 *   - мультивалютный расчёт экономики и разбивки промо-доплаты через `formatMoney`;
 *   - личные фильтры водителя по заказам Биржи и сводка для экрана настроек;
 *   - обработка гонки 409 и безопасное построение цели защищённого звонка
 *     (`two_leg_sip_b2bua` / `did_pin`) без fallback на сырой номер клиента.
 *   Без импортов React Native — полностью покрывается unit-тестами в Vitest.
 * @dependencies: @/lib/utils, @/lib/order-action-error, @/types/order
 * @created: 2026-12-19
 */

import { classifyActionError } from '@/lib/order-action-error';
import { formatMoney, resolveCurrencyMeta } from '@/lib/utils';
import type { ExchangeCallBridgeResult } from '@/types/order';

export const EXCHANGE_ALREADY_TAKEN_MESSAGE = 'Заказ уже забрал другой водитель';
export const EXCHANGE_CALL_CONNECTING_MESSAGE =
  'Соединяем через защищённый номер службы… Ожидайте входящего звонка.';
export const EXCHANGE_CHAT_ONLY_MESSAGE = 'Связь доступна только в чате заказа';
export const EXCHANGE_HIDDEN_PHONE_LABEL = 'Скрыт политикой Биржи';

export type ExchangeFilterPaymentMethod = 'cash' | 'card' | 'bonus';

export interface ExchangeDriverFilters {
  enabled: boolean;
  /** Минимальный чек в валюте заказа/профиля; `null` — без ограничения. */
  minCheck: number | null;
  /** Максимальное расстояние до подачи (км); `null` — без ограничения. */
  maxPickupKm: number | null;
  /** Допустимые способы оплаты по заказам Биржи. */
  allowedPaymentMethods: ExchangeFilterPaymentMethod[];
}

export const ALL_EXCHANGE_PAYMENT_METHODS: readonly ExchangeFilterPaymentMethod[] = [
  'cash',
  'card',
  'bonus',
];

export const DEFAULT_EXCHANGE_FILTERS: ExchangeDriverFilters = {
  enabled: true,
  minCheck: null,
  maxPickupKm: null,
  allowedPaymentMethods: ['cash', 'card', 'bonus'],
};

const EXCHANGE_PAYMENT_TEXT: Record<ExchangeFilterPaymentMethod, string> = {
  cash: 'Наличные',
  card: 'Безнал Биржи',
  bonus: 'Бонусы Биржи',
};

const EXCHANGE_PAYMENT_SHORT: Record<ExchangeFilterPaymentMethod, string> = {
  cash: 'нал',
  card: 'безнал',
  bonus: 'бонусы',
};

export interface ExchangeOrderLike {
  isExchangeOrder?: boolean | null;
  exchangeBlindLabel?: string | null;
  exchangeSenderTrust?: number | null;
  exchangeBaseFare?: number | null;
  exchangeDriverSubsidy?: number | null;
  exchangeCashToCollect?: number | null;
  exchangeAgentFee?: number | null;
  exchangeNetPayout?: number | null;
  effectivePerKm?: number | null;
  exchangePaymentMethod?: string | null;
  paymentMethod?: 'cash' | 'card' | 'bonus' | null;
  estimatedPrice?: number | null;
  estimatedKm?: number | null;
  distanceToPickup?: number | null;
  agreedPrice?: number | null;
  finalPrice?: number | null;
  currency?: string | null;
  currencySymbol?: string | null;
  minorUnitDecimals?: number | null;
}

/** Привести сохранённые фильтры (например, из старого AsyncStorage) к валидному виду. */
export function normalizeExchangeFilters(
  raw: Partial<ExchangeDriverFilters> | null | undefined,
): ExchangeDriverFilters {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_EXCHANGE_FILTERS,
      allowedPaymentMethods: [...DEFAULT_EXCHANGE_FILTERS.allowedPaymentMethods],
    };
  }
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const minCheck =
    typeof raw.minCheck === 'number' && Number.isFinite(raw.minCheck) && raw.minCheck > 0
      ? raw.minCheck
      : null;
  const maxPickupKm =
    typeof raw.maxPickupKm === 'number' &&
    Number.isFinite(raw.maxPickupKm) &&
    raw.maxPickupKm > 0
      ? raw.maxPickupKm
      : null;
  const allowed = Array.isArray(raw.allowedPaymentMethods)
    ? Array.from(
        new Set(
          raw.allowedPaymentMethods.filter(
            (m): m is ExchangeFilterPaymentMethod =>
              m === 'cash' || m === 'card' || m === 'bonus',
          ),
        ),
      )
    : [...DEFAULT_EXCHANGE_FILTERS.allowedPaymentMethods];

  return { enabled, minCheck, maxPickupKm, allowedPaymentMethods: allowed };
}

/** Нормализованный способ оплаты заказа Биржи (`cash` | `card` | `bonus`). */
export function normalizeExchangePaymentKind(
  order: Pick<ExchangeOrderLike, 'exchangePaymentMethod' | 'paymentMethod'>,
): ExchangeFilterPaymentMethod | null {
  const ex = (order.exchangePaymentMethod ?? '').trim().toLowerCase();
  if (ex === 'card_sender' || ex === 'card') return 'card';
  if (ex === 'bonus_sender' || ex === 'bonus') return 'bonus';
  if (ex === 'cash') return 'cash';
  if (order.paymentMethod === 'card' || order.paymentMethod === 'bonus' || order.paymentMethod === 'cash') {
    return order.paymentMethod;
  }
  return null;
}

/** Подпись способа оплаты для карточки Биржи. */
export function exchangePaymentLabel(
  order: Pick<ExchangeOrderLike, 'exchangePaymentMethod' | 'paymentMethod'>,
): string | null {
  const kind = normalizeExchangePaymentKind(order);
  return kind ? EXCHANGE_PAYMENT_TEXT[kind] : null;
}

/** Цвет точки надёжности (6px) по стандарту §5A (без пастельных плашек). */
export function exchangeTrustDotColor(trustScore: number | null | undefined): string {
  if (trustScore == null || !Number.isFinite(trustScore)) return '#64748B';
  if (trustScore >= 90) return '#16A34A';
  if (trustScore >= 75) return '#64748B';
  if (trustScore >= 60) return '#D97706';
  return '#DC2626';
}

function formatTrustStars(trustScore: number | null | undefined): string | null {
  if (trustScore == null || !Number.isFinite(trustScore)) return null;
  const clamped = Math.max(0, Math.min(100, trustScore));
  return `★${(clamped / 20).toFixed(1)}`;
}

/**
 * Нейтральная строка «Слепой биржи» над адресом:
 * например `Биржа · ★4.9 · Наличные` или `Биржа · ★4.9 · Безнал Биржи`.
 * Никогда не использует `serviceName` или название чужой службы.
 */
export function formatExchangeBlindHeader(
  order: Pick<
    ExchangeOrderLike,
    'exchangeBlindLabel' | 'exchangeSenderTrust' | 'exchangePaymentMethod' | 'paymentMethod'
  >,
): string {
  const parts: string[] = [];
  const rawLabel = (order.exchangeBlindLabel ?? '').trim();

  if (rawLabel) {
    if (!/^биржа/i.test(rawLabel)) {
      parts.push('Биржа');
    }
    parts.push(rawLabel);
  } else {
    parts.push('Биржа');
    const stars = formatTrustStars(order.exchangeSenderTrust);
    if (stars) parts.push(stars);
  }

  const payLabel = exchangePaymentLabel(order);
  if (payLabel) {
    const joinedLower = parts.join(' ').toLowerCase();
    const alreadyHasPay =
      (payLabel === 'Наличные' && joinedLower.includes('налич')) ||
      (payLabel === 'Безнал Биржи' && joinedLower.includes('безнал')) ||
      (payLabel === 'Бонусы Биржи' && joinedLower.includes('бонус'));
    if (!alreadyHasPay) {
      parts.push(payLabel);
    }
  }

  return parts.join(' · ');
}

export interface ExchangeEconomicsView {
  currency: string;
  currencySymbol: string;
  minorUnitDecimals: number;
  baseFare: number | null;
  driverSubsidy: number;
  cashToCollect: number | null;
  agentFee: number;
  netPayout: number | null;
  effectivePerKm: number | null;
  /** Главная сумма к отображению (чистая выплата после агентских). */
  netPayoutText: string;
  /** Разбивка доплаты (`250 ₽ · 100 ₽ клиент + 150 ₽ доплата`), либо `null`. */
  subsidyBreakdownText: string | null;
  /** Подпись агентских / чистой выплаты и ставки за км (например `Агент -40 ₽ · 39.4 ₽/км`). */
  metaLineText: string | null;
  /** Отформатированная ставка за км (`39.4 ₽/км`), либо `null`. */
  perKmText: string | null;
}

/**
 * Рассчитать и отформатировать экономику заказа Биржи в валюте заказа через `formatMoney`.
 */
export function formatExchangeEconomics(
  order: ExchangeOrderLike,
  fallbackCurrencySymbol?: string | null,
  fallbackMinorUnitDecimals?: number | null,
): ExchangeEconomicsView {
  const meta = resolveCurrencyMeta({
    currency: order.currency,
    currencySymbol: order.currencySymbol ?? fallbackCurrencySymbol,
    minorUnitDecimals: order.minorUnitDecimals ?? fallbackMinorUnitDecimals,
  });
  const sym = meta.currencySymbol;
  const dec = meta.minorUnitDecimals;

  const baseFare =
    order.exchangeBaseFare != null && Number.isFinite(order.exchangeBaseFare)
      ? Math.max(0, order.exchangeBaseFare)
      : null;
  const driverSubsidy =
    order.exchangeDriverSubsidy != null && Number.isFinite(order.exchangeDriverSubsidy)
      ? Math.max(0, order.exchangeDriverSubsidy)
      : 0;
  const agentFee =
    order.exchangeAgentFee != null && Number.isFinite(order.exchangeAgentFee)
      ? Math.max(0, order.exchangeAgentFee)
      : 0;
  const cashToCollect =
    order.exchangeCashToCollect != null && Number.isFinite(order.exchangeCashToCollect)
      ? Math.max(0, order.exchangeCashToCollect)
      : baseFare != null && driverSubsidy > 0
        ? Math.max(0, Math.round((baseFare - driverSubsidy) * 100) / 100)
        : null;

  const netPayout =
    order.exchangeNetPayout != null && Number.isFinite(order.exchangeNetPayout)
      ? Math.max(0, order.exchangeNetPayout)
      : baseFare != null
        ? Math.max(0, Math.round((baseFare - agentFee) * 100) / 100)
        : (order.agreedPrice ?? order.finalPrice ?? order.estimatedPrice ?? null);

  const effectivePerKm =
    order.effectivePerKm != null &&
    Number.isFinite(order.effectivePerKm) &&
    order.effectivePerKm > 0
      ? Math.round(order.effectivePerKm * 10) / 10
      : baseFare != null && order.estimatedKm != null && order.estimatedKm > 0
        ? Math.round((baseFare / order.estimatedKm) * 10) / 10
        : null;

  const netPayoutText = formatMoney(netPayout, sym, dec);

  const subsidyBreakdownText =
    driverSubsidy > 0 && baseFare != null && cashToCollect != null
      ? `${formatMoney(baseFare, sym, dec)} · ${formatMoney(cashToCollect, sym, dec)} клиент + ${formatMoney(driverSubsidy, sym, dec)} доплата`
      : null;

  const perKmText =
    effectivePerKm != null
      ? `${formatMoney(effectivePerKm, sym, dec > 0 ? dec : Number.isInteger(effectivePerKm) ? 0 : 1)}/км`
      : null;

  const metaParts: string[] = [];
  if (agentFee > 0 && netPayout != null) {
    metaParts.push(`Чистыми ${netPayoutText} (агент -${formatMoney(agentFee, sym, dec)})`);
  }
  if (perKmText) {
    metaParts.push(perKmText);
  }

  return {
    currency: meta.currency,
    currencySymbol: sym,
    minorUnitDecimals: dec,
    baseFare,
    driverSubsidy,
    cashToCollect,
    agentFee,
    netPayout,
    effectivePerKm,
    netPayoutText,
    subsidyBreakdownText,
    metaLineText: metaParts.length > 0 ? metaParts.join(' · ') : null,
    perKmText,
  };
}

/**
 * Проверить, проходит ли заказ личные фильтры водителя по Бирже.
 * Обычные заказы своей службы всегда проходят (`true`).
 */
export function matchesExchangeFilters(
  order: ExchangeOrderLike,
  rawFilters: ExchangeDriverFilters,
): boolean {
  if (!order.isExchangeOrder) return true;
  const filters = normalizeExchangeFilters(rawFilters);
  if (!filters.enabled) return false;

  if (filters.minCheck != null) {
    const checkAmount =
      order.exchangeBaseFare ?? order.exchangeNetPayout ?? order.estimatedPrice ?? 0;
    if (!Number.isFinite(checkAmount) || checkAmount < filters.minCheck) {
      return false;
    }
  }

  if (
    filters.maxPickupKm != null &&
    order.distanceToPickup != null &&
    Number.isFinite(order.distanceToPickup) &&
    order.distanceToPickup > filters.maxPickupKm
  ) {
    return false;
  }

  if (filters.allowedPaymentMethods.length === 0) return false;
  const payKind = normalizeExchangePaymentKind(order);
  if (payKind && !filters.allowedPaymentMethods.includes(payKind)) {
    return false;
  }

  return true;
}

/** Краткая сводка текущих лимитов для строки `Биржа заказов` в `settings/index.tsx`. */
export function formatExchangeFiltersSummary(
  rawFilters: ExchangeDriverFilters,
  currencySymbol?: string | null,
): string {
  const filters = normalizeExchangeFilters(rawFilters);
  if (!filters.enabled) return 'Выкл';

  const parts: string[] = ['Вкл'];
  if (filters.minCheck != null) {
    parts.push(`от ${formatMoney(filters.minCheck, currencySymbol, 0)}`);
  }
  if (filters.maxPickupKm != null) {
    const radiusStr = Number.isInteger(filters.maxPickupKm)
      ? String(filters.maxPickupKm)
      : filters.maxPickupKm.toFixed(1).replace(/\.0$/, '');
    parts.push(`до ${radiusStr} км`);
  }
  if (filters.allowedPaymentMethods.length === 0) {
    parts.push('оплата не выбрана');
  } else if (filters.allowedPaymentMethods.length < ALL_EXCHANGE_PAYMENT_METHODS.length) {
    parts.push(
      filters.allowedPaymentMethods.map((m) => EXCHANGE_PAYMENT_SHORT[m]).join(', '),
    );
  }
  return parts.join(' · ');
}

/** Распознать гонку 409 при попытке принять заказ. */
export function isOrderTakenConflictError(error: unknown): boolean {
  return classifyActionError(error).kind === 'conflict';
}

/** Мгновенно убрать заказ из списка по `id`. */
export function filterOutOrderById<T extends { id: string }>(
  items: readonly T[] | undefined,
  orderId: string,
): T[] {
  if (!items) return [];
  return items.filter((item) => item.id !== orderId);
}

/** Разобрать положительное число из поля ввода настроек; пустая строка -> `null`. */
export function parsePositiveLimitInput(raw: string): number | null {
  const normalized = raw.replace(',', '.').replace(/[^0-9.]/g, '');
  if (!normalized) return null;
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 10) / 10;
}

export type ExchangeCallAction =
  | { kind: 'callback_connecting'; message: string }
  | { kind: 'dial_did_pin'; telUrl: string; virtualDid: string; pinCode: string }
  | { kind: 'chat_only'; message: string };

/**
 * Преобразовать ответ `POST /api/v1/driver/orders/[id]/exchange-call` в действие UI.
 * НИКОГДА не формирует `tel:` из реального номера клиента.
 */
export function buildExchangeCallTarget(
  bridge: ExchangeCallBridgeResult,
): ExchangeCallAction {
  if (bridge.mode === 'did_pin') {
    const rawDid = bridge.virtualDid ?? bridge.dialTarget ?? '';
    const did = rawDid.replace(/[^\d+]/g, '');
    const pin = (bridge.pinCode ?? '').replace(/\D/g, '');
    if (did && pin) {
      return {
        kind: 'dial_did_pin',
        telUrl: `tel:${did},${pin}#`,
        virtualDid: did,
        pinCode: pin,
      };
    }
    return {
      kind: 'chat_only',
      message: EXCHANGE_CHAT_ONLY_MESSAGE,
    };
  }

  return {
    kind: 'callback_connecting',
    message: EXCHANGE_CALL_CONNECTING_MESSAGE,
  };
}

/**
 * Выполнить защищённый звонок по заказу Биржи через callback-мост.
 * НИКОГДА не делает fallback на `tel:clientPhone`.
 */
export async function executeExchangeCall(
  orderId: string,
  deps: {
    requestBridge: (id: string) => Promise<ExchangeCallBridgeResult>;
    openUrl: (url: string) => Promise<unknown> | unknown;
  },
): Promise<ExchangeCallAction> {
  try {
    const bridge = await deps.requestBridge(orderId);
    const action = buildExchangeCallTarget(bridge);
    if (action.kind === 'dial_did_pin') {
      await deps.openUrl(action.telUrl);
    }
    return action;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isTechnical =
      !message.trim() ||
      /https?:\/\//i.test(message) ||
      /status code \d{3}/i.test(message) ||
      /Network request failed|Failed to fetch/i.test(message);
    return {
      kind: 'chat_only',
      message: isTechnical ? EXCHANGE_CHAT_ONLY_MESSAGE : message,
    };
  }
}
