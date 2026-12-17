/**
 * @file: src/lib/bidding.ts
 * @description:
 *   Чистые функции для режима «Торги / Своя цена» (HQ-025):
 *   синхронизация серверного таймера, шаги встречной цены, валидация
 *   пользовательской цены, человекочитаемые ошибки ставок и чистые
 *   редьюсеры кэша React Query.
 * @dependencies: @/lib/utils, @/types/order, @/lib/order-action-error
 * @created: 2026-12-17
 */

import { formatMoney, humanApiError } from '@/lib/utils';
import { classifyActionError } from '@/lib/order-action-error';
import type {
  BiddingOrder,
  BiddingOrdersResponse,
  DriverOrderBid,
} from '@/types/order';

/**
 * Сдвиг часов сервера относительно телефона (мс).
 * Прибавляется к `Date.now()`, чтобы обратный отсчёт шёл по серверному времени.
 */
export function computeServerClockOffsetMs(
  serverTimeIso: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!serverTimeIso) return 0;
  const parsed = Date.parse(serverTimeIso);
  if (!Number.isFinite(parsed)) return 0;
  return parsed - nowMs;
}

/** Сколько целых секунд осталось до `expiresAtIso` по серверному времени. */
export function biddingRemainingSec(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
  clockOffsetMs: number = 0,
): number {
  if (!expiresAtIso) return 0;
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) return 0;
  return Math.max(0, Math.ceil((expiresMs - (nowMs + clockOffsetMs)) / 1000));
}

/** Дефолтные шаги встречной цены по валюте (если сервер не прислал пресеты). */
export function defaultCounterSteps(
  currency?: string | null,
  minorUnitDecimals?: number | null,
): number[] {
  const code = (currency ?? 'RUB').trim().toUpperCase();
  if (code === 'KZT' || code === 'UZS') return [200, 500, 1000];
  if (
    code === 'USD' ||
    code === 'EUR' ||
    code === 'BYN' ||
    code === 'KGS' ||
    (typeof minorUnitDecimals === 'number' && minorUnitDecimals >= 2)
  ) {
    return [2, 5, 10];
  }
  return [20, 50, 100];
}

/** Вернуть до 3 положительных шагов встречной цены для карточки торга. */
export function resolveCounterSteps(
  order: Pick<
    BiddingOrder,
    'counterSteps' | 'counterStepPresets' | 'currency' | 'minorUnitDecimals'
  >,
): number[] {
  const raw =
    order.counterSteps?.length > 0
      ? order.counterSteps
      : order.counterStepPresets ?? [];
  const valid = raw.filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);
  const source =
    valid.length > 0
      ? valid
      : defaultCounterSteps(order.currency, order.minorUnitDecimals);
  return source.slice(0, 3);
}

/** Проверить и разобрать свободную сумму встречной ставки водителя. */
export function validateCustomBidPrice(
  rawInput: string,
  order: Pick<
    BiddingOrder,
    'minCounterPrice' | 'maxCounterPrice' | 'currencySymbol' | 'minorUnitDecimals'
  >,
): { ok: true; price: number } | { ok: false; message: string } {
  const normalized = rawInput.trim().replace(/\s+/g, '').replace(',', '.');
  if (!normalized || !/^\d+(?:\.\d+)?$/.test(normalized)) {
    return { ok: false, message: 'Укажите корректную сумму' };
  }

  const decimals = Math.max(0, Math.min(4, Math.floor(order.minorUnitDecimals ?? 0)));
  const dotIdx = normalized.indexOf('.');
  if (dotIdx !== -1) {
    const fracLen = normalized.length - dotIdx - 1;
    if (decimals === 0) {
      return { ok: false, message: 'Укажите целую сумму без копеек' };
    }
    if (fracLen > decimals) {
      return {
        ok: false,
        message: `Максимум ${decimals} знака после запятой`,
      };
    }
  }

  const factor = 10 ** decimals;
  const numeric = Math.round((Number(normalized) + Number.EPSILON) * factor) / factor;
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { ok: false, message: 'Сумма должна быть больше нуля' };
  }

  if (order.minCounterPrice != null && numeric < order.minCounterPrice) {
    return {
      ok: false,
      message: `Минимум ${formatMoney(order.minCounterPrice, order.currencySymbol, decimals)}`,
    };
  }
  if (order.maxCounterPrice != null && numeric > order.maxCounterPrice) {
    return {
      ok: false,
      message: `Максимум ${formatMoney(order.maxCounterPrice, order.currencySymbol, decimals)}`,
    };
  }

  return { ok: true, price: numeric };
}

/** Преобразовать ошибку API ставок в понятный водителю текст. */
export function describeBiddingError(error: unknown): string {
  const obj =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown; response?: { status?: unknown } })
      : null;
  const code = typeof obj?.code === 'string' ? obj.code.trim().toUpperCase() : '';
  const serverMessage =
    typeof obj?.message === 'string' && obj.message.trim()
      ? humanApiError(obj.message.trim(), '')
      : '';

  switch (code) {
    case 'MAX_ACTIVE_BIDS_REACHED':
      return 'Достигнут лимит активных ставок. Отзовите одну из текущих.';
    case 'ORDER_NOT_SEARCHING':
    case 'BIDDING_EXPIRED':
      return 'Заказ уже закрыт или ушёл другому водителю.';
    case 'PRICE_VERSION_CHANGED':
      return 'Клиент обновил цену — проверьте новую сумму и повторите.';
    case 'DRIVER_BUSY':
      return 'Сейчас нельзя ставить ставку: завершите активный заказ.';
    case 'BID_RATE_LIMITED':
      return 'Слишком частые ставки. Подождите несколько секунд.';
    case 'BID_BELOW_MIN_FLOOR':
    case 'BID_ABOVE_MAX_LIMIT':
      return serverMessage || 'Указанная цена выходит за допустимые границы.';
    case 'BID_NOT_FOUND':
    case 'BID_WITHDRAWN':
    case 'BID_EXPIRED':
      return 'Ставка уже неактивна.';
    default:
      break;
  }

  const classified = classifyActionError(error);
  if (classified.kind === 'network') {
    return 'Нет связи с сервером. Проверьте интернет и повторите.';
  }
  if (classified.kind === 'timeout') {
    return 'Сервер не ответил вовремя. Попробуйте ещё раз.';
  }
  if (classified.kind === 'rate_limited') {
    return 'Слишком частые запросы. Подождите немного.';
  }
  if (classified.kind === 'not_found') {
    return 'Заказ уже закрыт или недоступен.';
  }
  if (classified.kind === 'conflict') {
    return serverMessage || 'Условия заказа изменились. Обновите список.';
  }
  if (serverMessage) return serverMessage;
  return 'Не удалось выполнить действие. Попробуйте ещё раз.';
}

/* -------------------------------------------------------------------------- */
/*  Чистые редьюсеры кэша для Socket.IO                                       */
/* -------------------------------------------------------------------------- */

function countActiveBids(orders: readonly BiddingOrder[]): number {
  return orders.filter((o) => (o.myBid ?? o.myActiveBid) != null).length;
}

export function upsertBiddingOrderCache(
  prev: BiddingOrdersResponse | undefined,
  incoming: BiddingOrder,
  serverTime?: string,
): BiddingOrdersResponse {
  const base: BiddingOrdersResponse = prev ?? {
    serverTime: serverTime ?? new Date().toISOString(),
    activeBidsCount: 0,
    maxActiveBidsPerDriver: 3,
    orders: [],
  };

  const exists = base.orders.some((o) => o.id === incoming.id);
  const nextOrders = exists
    ? base.orders.map((o) => (o.id === incoming.id ? incoming : o))
    : [incoming, ...base.orders];

  return {
    ...base,
    serverTime: serverTime ?? base.serverTime,
    orders: nextOrders,
    activeBidsCount: Math.max(base.activeBidsCount, countActiveBids(nextOrders)),
  };
}

export function updateBiddingOrderPriceCache(
  prev: BiddingOrdersResponse | undefined,
  patch: {
    orderId: string;
    clientPrice: number;
    priceVersion: number;
    biddingExpiresAt?: string | null;
    serverTime?: string;
  },
): { next: BiddingOrdersResponse | undefined; previousPrice: number | null } {
  if (!prev) return { next: prev, previousPrice: null };
  let previousPrice: number | null = null;
  let changed = false;

  const nextOrders = prev.orders.map((order) => {
    if (order.id !== patch.orderId) return order;
    changed = true;
    previousPrice = order.clientPrice;
    return {
      ...order,
      clientPrice: patch.clientPrice,
      clientOfferedPrice: patch.clientPrice,
      priceVersion: patch.priceVersion,
      biddingExpiresAt: patch.biddingExpiresAt ?? order.biddingExpiresAt,
    };
  });

  if (!changed) return { next: prev, previousPrice: null };

  return {
    next: {
      ...prev,
      serverTime: patch.serverTime ?? prev.serverTime,
      orders: nextOrders,
    },
    previousPrice,
  };
}

export function removeBiddingOrderCache(
  prev: BiddingOrdersResponse | undefined,
  orderId: string,
  serverTime?: string,
): BiddingOrdersResponse | undefined {
  if (!prev) return prev;
  const removed = prev.orders.find((o) => o.id === orderId);
  if (!removed) return prev;
  const nextOrders = prev.orders.filter((o) => o.id !== orderId);
  const hadBid = (removed.myBid ?? removed.myActiveBid) != null;
  return {
    ...prev,
    serverTime: serverTime ?? prev.serverTime,
    orders: nextOrders,
    activeBidsCount: hadBid
      ? Math.max(0, prev.activeBidsCount - 1)
      : prev.activeBidsCount,
  };
}

export function setBiddingOrderMyBidCache(
  prev: BiddingOrdersResponse | undefined,
  orderId: string,
  bid: DriverOrderBid | null,
  counts?: { activeBidsCount?: number; maxActiveBidsPerDriver?: number; serverTime?: string },
): BiddingOrdersResponse | undefined {
  if (!prev) return prev;
  let hadBid = false;
  let found = false;

  const nextOrders = prev.orders.map((order) => {
    if (order.id !== orderId) return order;
    found = true;
    hadBid = (order.myBid ?? order.myActiveBid) != null;
    return {
      ...order,
      myBid: bid,
      myActiveBid: bid,
    };
  });

  if (!found && counts?.activeBidsCount == null) return prev;

  const computedActiveCount =
    counts?.activeBidsCount ??
    (bid != null
      ? hadBid
        ? prev.activeBidsCount
        : prev.activeBidsCount + 1
      : hadBid
        ? Math.max(0, prev.activeBidsCount - 1)
        : prev.activeBidsCount);

  return {
    ...prev,
    serverTime: counts?.serverTime ?? prev.serverTime,
    activeBidsCount: computedActiveCount,
    maxActiveBidsPerDriver:
      counts?.maxActiveBidsPerDriver ?? prev.maxActiveBidsPerDriver,
    orders: nextOrders,
  };
}

export function clearBiddingOrderBidByIdCache(
  prev: BiddingOrdersResponse | undefined,
  orderId: string,
  bidId: string,
  serverTime?: string,
): BiddingOrdersResponse | undefined {
  if (!prev) return prev;
  let cleared = false;

  const nextOrders = prev.orders.map((order) => {
    if (order.id !== orderId) return order;
    const currentBid = order.myBid ?? order.myActiveBid;
    if (!currentBid || (bidId && currentBid.id !== bidId)) return order;
    cleared = true;
    return {
      ...order,
      myBid: null,
      myActiveBid: null,
    };
  });

  if (!cleared) return prev;

  return {
    ...prev,
    serverTime: serverTime ?? prev.serverTime,
    activeBidsCount: Math.max(0, prev.activeBidsCount - 1),
    orders: nextOrders,
  };
}
