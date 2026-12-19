/**
 * @file: src/api/orders.api.ts
 * @description:
 *   API-вызовы заказов: доступные, текущий, принять, прибыл, начать, завершить.
 * @dependencies: api/client, schemas/order.schema
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-13 (1.5.61 — changeOrderAddress, смена адреса в поездке)
 */

import { apiDelete, apiGet, apiPost } from './client';
import type { RoutePointRef } from '@/lib/route-edit';
import type { AddressSuggestion } from '@/types/address';
import {
  activeOrdersResponseSchema,
  orderDetailsResponseSchema,
  availableOrdersResponseSchema,
  biddingOrdersResponseSchema,
  currentOrderResponseSchema,
  exchangeCallResponseSchema,
  placeBidResponseSchema,
  scheduledOrdersResponseSchema,
  withdrawBidResponseSchema,
} from '@/schemas/order.schema';
import { driverLogger } from '@/services/logger.service';
import { humanApiError } from '@/lib/utils';
import type {
  AvailableOrder,
  AvailableOrdersResponse,
  BiddingOrdersResponse,
  CurrentOrder,
  ExchangeCallBridgeResult,
  OrderBidType,
  OrderDetails,
  AcceptOrderResponse,
  CompleteOrderResponse,
  PlaceBidResponse,
  WithdrawBidResponse,
} from '@/types/order';

/** Получить доступные заказы в радиусе */
export async function getAvailableOrders(params?: {
  radiusKm?: number;
  limit?: number;
}): Promise<AvailableOrdersResponse> {
  const searchParams: Record<string, string> = {};
  if (params?.radiusKm) searchParams.radiusKm = String(params.radiusKm);
  if (params?.limit) searchParams.limit = String(params.limit);

  const res = await apiGet('driver/orders/available', { searchParams });
  const parsed = availableOrdersResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: available orders', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_available_orders',
      extra: { issues: parsed.error?.issues },
    });
    // Возвращаем пустой список, не роняя приложение
    return { items: [] };
  }
  return parsed.data;
}

/**
 * Предзаказы, назначенные на этого водителя.
 *
 * Отдельный эндпоинт, а не фильтр по доступным: предзаказ уже закреплён за
 * водителем, и в списке свободных заказов ему делать нечего.
 */
export async function getScheduledOrders(): Promise<AvailableOrder[]> {
  let res: unknown;
  try {
    res = await apiGet('driver/orders/scheduled');
  } catch {
    // Сервер старше приложения — эндпоинт появился в v1.99.59. Пустой
    // список честнее ошибки: предзаказов у водителя действительно нет,
    // просто потому что сервер о них ещё не умеет рассказывать.
    // Приложение обновляется независимо от сервера, так что это штатное
    // сочетание версий, а не сбой.
    return [];
  }

  const parsed = scheduledOrdersResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: scheduled orders', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_scheduled_orders',
      extra: { issues: parsed.error?.issues },
    });
    return [];
  }
  return parsed.data.items;
}

/** Получить текущий активный заказ */
export async function getCurrentOrder(): Promise<CurrentOrder | null> {
  const res = await apiGet('driver/orders/current');
  const parsed = currentOrderResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: current order', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_current_order',
      extra: { issues: parsed.error?.issues },
    });
    // Не роняем экран, возвращаем null (будет показан «нет заказа»)
    return null;
  }
  return parsed.data.order;
}

/**
 * ВСЕ активные заказы водителя: обычно один, при встречном — два.
 *
 * ЕСТЬ ЗАПАСНОЙ ПУТЬ. Эндпоинт появился на сервере в v1.99.59, а
 * приложение обновляется независимо и вполне может оказаться новее
 * сервера. Если `/orders/active` недоступен — берём одиночный
 * `/orders/current` и оборачиваем в массив: встречный заказ при этом не
 * покажется, но приложение продолжит работать, а не встретит водителя
 * пустым экраном.
 */
export async function getActiveOrders(): Promise<CurrentOrder[]> {
  try {
    const res = await apiGet('driver/orders/active');
    const parsed = activeOrdersResponseSchema.safeParse(res);
    if (parsed.success) return parsed.data.items;

    driverLogger.error('Schema validation failed: active orders', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_active_orders',
      extra: { issues: parsed.error?.issues },
    });
  } catch {
    // Старый сервер: молча уходим на /current. Логировать нечего — это
    // штатная работа со сборкой сервера, где эндпоинта ещё нет.
  }

  const current = await getCurrentOrder();
  return current ? [current] : [];
}

/**
 * Детали одного заказа: свободного или своего предзаказа.
 *
 * ПОЧЕМУ ОТДЕЛЬНЫЙ ЗАПРОС, А НЕ ПОИСК ПО СПИСКУ. Экран деталей раньше
 * запрашивал весь `/orders/available` и искал нужный по `id`. Свой
 * предзаказ так не находился никогда — своих заказов в `available` нет по
 * определению, — и экран был недостижим. Сервер отдаёт заказ по
 * идентификатору с v1.99.76.
 */
export async function getOrderDetails(orderId: string): Promise<OrderDetails> {
  const res = await apiGet(`driver/orders/${orderId}`);
  const parsed = orderDetailsResponseSchema.safeParse(res);

  if (!parsed.success) {
    driverLogger.error('Schema validation failed: order details', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_order_details',
      extra: { issues: parsed.error?.issues, orderId },
    });
    throw new Error('Не удалось прочитать ответ сервера');
  }

  return parsed.data;
}

/**
 * Подтвердить готовность выполнить предзаказ (DISPATCH-V5).
 *
 * Сервер за N минут до подачи спрашивает водителя, поедет ли он, и ждёт
 * ответа `graceMin` минут. Не дождался — возвращает заказ в общий пул и
 * ищет другого. До 1.5.23 приложение этот эндпоинт не вызывало ни разу.
 *
 * Различаем два отказа: `already_confirmed` — водитель нажал дважды, это не
 * ошибка; `already_expired` — заказ уже ушёл, и об этом надо сказать прямо.
 */
export async function confirmScheduledOrder(
  orderId: string,
): Promise<{ ok: true } | { ok: false; reason: 'expired' | 'unknown'; message: string }> {
  try {
    await apiPost(`driver/orders/${orderId}/confirm-scheduled`, {});
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ошибка соединения';
    const expired = /expired|истек|передан/i.test(message);

    driverLogger.error('Не удалось подтвердить предзаказ', {
      stack: message,
      screen: 'orders.api',
      action: 'confirm_scheduled',
      extra: { orderId },
    });

    return {
      ok: false,
      reason: expired ? 'expired' : 'unknown',
      message: humanApiError(message, 'Сервер не ответил. Попробуйте ещё раз.'),
    };
  }
}

/**
 * Отказаться от УЖЕ ВЗЯТОГО заказа — он вернётся в поиск.
 *
 * Не `decline`: тот отклоняет предложение, которое ещё висит, и на
 * назначенном заказе отвечает 404. Сервер сам решает, попал ли отказ в окно
 * без штрафа, и говорит об этом в `penalised` — приложение это не считает.
 */
export async function releaseOrder(
  orderId: string,
): Promise<
  { ok: true; penalised: boolean; message: string } | { ok: false; message: string }
> {
  try {
    const res = await apiPost<{ penalised?: boolean; message?: string }>(
      `driver/orders/${orderId}/release`,
      {},
    );
    return {
      ok: true,
      penalised: Boolean(res?.penalised),
      message: res?.message ?? 'Заказ передан в поиск.',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ошибка соединения';
    driverLogger.error('Не удалось отказаться от заказа', {
      stack: message,
      screen: 'orders.api',
      action: 'release',
      extra: { orderId },
    });
    return {
      ok: false,
      message: humanApiError(
        message,
        'Сервер не принял отказ. Попробуйте ещё раз или свяжитесь с диспетчером.',
      ),
    };
  }
}

/**
 * Отказаться от ПРЕДЛОЖЕННОГО заказа (1.5.59).
 *
 * Не `releaseOrder`: тот отдаёт уже взятый заказ. Сервер v1.100.13 после
 * отказа сразу предлагает заказ следующему водителю — поэтому отказ стоит
 * отправить, а не просто закрыть окно и ждать, пока предложение истечёт.
 *
 * Ошибку водителю не показываем: 404 значит, что предложение уже истекло
 * или заказ забрали, — отказываться не от чего, а окно и так закрыто.
 */
export async function declineOffer(orderId: string): Promise<void> {
  try {
    await apiPost(`driver/orders/${orderId}/decline`, {});
  } catch (error) {
    driverLogger.warn('Отказ от предложения не принят сервером', {
      stack: error instanceof Error ? error.message : String(error),
      screen: 'orders.api',
      action: 'decline_offer',
      extra: { orderId },
    });
  }
}

/** Принять заказ с указанием времени подачи в минутах */
export async function acceptOrder(
  orderId: string,
  pickupEtaMin?: number,
): Promise<AcceptOrderResponse> {
  return apiPost<AcceptOrderResponse>(
    `driver/orders/${orderId}/accept`,
    pickupEtaMin != null ? { pickupEtaMin } : undefined,
  );
}

/** Рекомендуемое время подачи (минуты) до точки подачи заказа. */
export interface EtaEstimateResponse {
  etaMin: number;
  distanceKm: number | null;
  provider: '2gis' | 'yandex' | 'haversine';
  usedFallback: boolean;
  /**
   * Время посчитано ЧЕРЕЗ высадку текущего клиента (сервер v1.99.76).
   *
   * Так бывает у встречного заказа: до новой подачи водитель поедет только
   * после того, как высадит первого. Без объяснения рекомендация выглядит
   * завышенной — «тут же десять минут ехать» — и водитель занижает её
   * вручную, обещая второму клиенту то, чего не выполнит.
   */
  viaCurrentTrip?: boolean;
  /**
   * Кнопки быстрого выбора под эту рекомендацию (сервер v1.100.11).
   *
   * Ближнюю лестницу задаёт админ в настройках службы, и телефон о ней
   * иначе не узнает. Поле необязательное: старый сервер его не пришлёт, и
   * тогда набор считает `pickupEtaPresets` в приложении.
   */
  presets?: number[];
}

/** Получить рекомендуемое время подачи для заказа (через выбранного провайдера). */
export async function getOrderEtaEstimate(
  orderId: string,
): Promise<EtaEstimateResponse> {
  return apiGet<EtaEstimateResponse>(`driver/orders/${orderId}/eta-estimate`);
}

/** Отметить «прибыл на место» */
export async function arriveOrder(
  orderId: string,
): Promise<{ success: true; message: string }> {
  return apiPost(`driver/orders/${orderId}/arrive`);
}

/** Начать поездку */
export async function startOrder(
  orderId: string,
): Promise<{ success: true; message: string }> {
  return apiPost(`driver/orders/${orderId}/start`);
}

/**
 * Показания счётчика — накопленной суммой, а не приращением.
 *
 * Пакет может потеряться или прийти дважды; с приращениями пробег тогда
 * либо пропадёт, либо задвоится. Сервер берёт большее из своего и
 * присланного, поэтому запоздавший пакет счётчик не откручивает.
 */
export async function sendMeter(
  orderId: string,
  reading: { distanceM: number; movingSec: number },
): Promise<{ success: true; data: { distanceM: number; movingSec: number } }> {
  return apiPost(`driver/orders/${orderId}/meter`, reading);
}

/** Включить или выключить платное ожидание. */
export async function setWaiting(
  orderId: string,
  on: boolean,
): Promise<{ success: true; data: { on: boolean; waitingSec: number } }> {
  return apiPost(`driver/orders/${orderId}/waiting`, { on });
}

/** Отметить промежуточную точку пройденной. */
export async function arriveStop(
  orderId: string,
  stopId: string,
): Promise<{ success: true; data: { stopId: string; arrivedAt: string } }> {
  return apiPost(`driver/orders/${orderId}/stops/${stopId}/arrive`);
}

/**
 * Что сервер записал после смены адреса.
 *
 * Предварительной цены здесь нет: сервер пересчитывает её после ответа и
 * присылает обновлённый заказ событием `order:updated` — маршрутизатор
 * бывает медленным, а ждать его с клиентом в машине незачем.
 */
export interface ChangeAddressResult {
  /** «Куда», «Точка 2». */
  label: string;
  address: string;
  entrance: string | null;
  lat: number;
  lng: number;
}

/**
 * Поменять адрес в поездке — клиент назвал другую точку (сервер v1.100.15).
 *
 * Строку адреса сервер собирает сам, тем же правилом, что пульт: сюда уходит
 * выбранная подсказка как есть и подъезд из поля. Отказ приходит с текстом
 * для водителя («Эта точка уже пройдена») — его и показывать.
 */
export async function changeOrderAddress(
  orderId: string,
  body: {
    point: RoutePointRef;
    suggestion: Pick<AddressSuggestion, 'name' | 'address' | 'city' | 'region' | 'lat' | 'lng'>;
    entrance: string;
  },
): Promise<ChangeAddressResult> {
  const res = await apiPost<{ success: true; data: ChangeAddressResult }>(
    `driver/orders/${orderId}/change-address`,
    body,
  );
  return res.data;
}

/** Оценить клиента после завершённой поездки (звёзды 1–5); работает, только если директор включил оценку. */
export async function rateClient(orderId: string, stars: number): Promise<{ success: true }> {
  return apiPost<{ success: true }>(`driver/orders/${orderId}/rate-client`, { stars });
}

/** Завершить поездку */
export async function completeOrder(
  orderId: string,
  finalPrice?: number,
): Promise<CompleteOrderResponse> {
  return apiPost<CompleteOrderResponse>(
    `driver/orders/${orderId}/complete`,
    finalPrice != null ? { finalPrice } : undefined,
  );
}

/* -------------------------------------------------------------------------- */
/*  Торги / Своя цена (HQ-025)                                                 */
/* -------------------------------------------------------------------------- */

/** Параметры отправки или обновления ставки водителя. */
export interface PlaceOrUpdateBidInput {
  proposedPrice?: number;
  price?: number;
  bidType?: OrderBidType;
  etaMin?: number;
  expectedPriceVersion?: number;
  lat?: number;
  lng?: number;
  idempotencyKey?: string;
}

/**
 * Получить открытые заказы в режиме торгов в радиусе водителя
 * (`GET /api/v1/driver/orders/bidding`).
 */
export async function getBiddingOrders(params?: {
  lat?: number;
  lng?: number;
}): Promise<BiddingOrdersResponse> {
  const searchParams: Record<string, string> = {};
  if (params?.lat != null && Number.isFinite(params.lat)) {
    searchParams.lat = String(params.lat);
  }
  if (params?.lng != null && Number.isFinite(params.lng)) {
    searchParams.lng = String(params.lng);
  }

  const res = await apiGet('driver/orders/bidding', {
    searchParams: Object.keys(searchParams).length > 0 ? searchParams : undefined,
  });
  const parsed = biddingOrdersResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: bidding orders', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_bidding_orders',
      extra: { issues: parsed.error?.issues },
    });
    return {
      serverTime: new Date().toISOString(),
      activeBidsCount: 0,
      maxActiveBidsPerDriver: 3,
      orders: [],
    };
  }
  return parsed.data;
}

/**
 * Поставить или обновить ставку водителя по заказу в торгах
 * (`POST /api/v1/driver/orders/:id/bids`).
 */
export async function placeOrUpdateBid(
  orderId: string,
  input: PlaceOrUpdateBidInput,
): Promise<PlaceBidResponse> {
  const resolvedPrice = input.proposedPrice ?? input.price;
  const body: Record<string, unknown> = {
    bidType: input.bidType ?? 'counter_offer',
  };
  if (resolvedPrice !== undefined) {
    if (!Number.isFinite(resolvedPrice) || resolvedPrice <= 0) {
      throw new Error('Укажите корректную сумму ставки');
    }
    body.price = resolvedPrice;
  }
  if (input.etaMin !== undefined && Number.isFinite(input.etaMin)) {
    body.etaMin = Math.max(0, Math.round(input.etaMin));
  }
  if (input.expectedPriceVersion !== undefined) {
    body.expectedPriceVersion = input.expectedPriceVersion;
  }
  if (input.lat !== undefined && Number.isFinite(input.lat)) {
    body.lat = input.lat;
  }
  if (input.lng !== undefined && Number.isFinite(input.lng)) {
    body.lng = input.lng;
  }
  if (input.idempotencyKey !== undefined) {
    body.idempotencyKey = input.idempotencyKey;
  }

  const res = await apiPost(`driver/orders/${orderId}/bids`, body);
  const parsed = placeBidResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: place bid', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_place_bid',
      extra: { issues: parsed.error?.issues, orderId },
    });
    throw new Error('Не удалось прочитать ответ сервера');
  }
  return parsed.data;
}

/**
 * Отозвать активную ставку водителя
 * (`DELETE /api/v1/driver/orders/:id/bids/:bidId`).
 */
export async function withdrawBid(
  orderId: string,
  bidId: string,
): Promise<WithdrawBidResponse> {
  const res = await apiDelete(`driver/orders/${orderId}/bids/${bidId}`);
  const parsed = withdrawBidResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: withdraw bid', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_withdraw_bid',
      extra: { issues: parsed.error?.issues, orderId, bidId },
    });
    throw new Error('Не удалось прочитать ответ сервера');
  }
  return parsed.data;
}

/* -------------------------------------------------------------------------- */
/*  Биржа заказов (HQ-024): защищённый звонок без раскрытия номера клиента     */
/* -------------------------------------------------------------------------- */

/**
 * Инициировать защищённый голосовой мост по заказу Биржи
 * (`POST /api/v1/driver/orders/[id]/exchange-call`).
 * НИКОГДА не возвращает реальный телефон клиента.
 */
export async function requestExchangeCall(
  orderId: string,
): Promise<ExchangeCallBridgeResult> {
  const res = await apiPost(
    `driver/orders/${orderId}/exchange-call`,
    {},
    { retry: 0 },
  );
  const parsed = exchangeCallResponseSchema.safeParse(res);
  if (!parsed.success) {
    driverLogger.error('Schema validation failed: exchange call', {
      stack: String(parsed.error?.message ?? parsed.error),
      screen: 'orders.api',
      action: 'parse_exchange_call',
      extra: { issues: parsed.error?.issues, orderId },
    });
    throw new Error('Связь доступна только в чате заказа');
  }
  return parsed.data;
}
