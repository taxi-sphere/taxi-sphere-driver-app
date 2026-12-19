/**
 * @file: src/schemas/order.schema.ts
 * @description:
 *   Zod-схемы для валидации ответов orders API.
 * @dependencies: zod
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-09 (1.5.51 — комментарии к точкам в списке)
 */

import { z } from 'zod';
import { resolveCurrencyMeta } from '@/lib/utils';

export const orderBiddingStatusSchema = z.enum([
  'bidding_open',
  'bid_selected',
  'bidding_expired',
  'bidding_canceled',
]);

export const orderBidTypeSchema = z.enum(['accept_client_price', 'counter_offer']);

export const orderBidStatusSchema = z.enum([
  'active',
  'superseded',
  'accepted',
  'rejected_by_client',
  'withdrawn_by_driver',
  'expired',
  'canceled_order',
  'canceled_driver_busy',
]);

export const driverOrderBidSchema = z
  .object({
    id: z.string(),
    bidType: orderBidTypeSchema.default('counter_offer'),
    price: z.number().optional(),
    proposedPrice: z.number().optional(),
    revision: z.number().int().min(1).default(1),
    expiresAt: z.string(),
    orderPriceVersion: z.number().int().min(1).default(1),
    etaMin: z.number().nullish().default(null),
    status: orderBidStatusSchema.optional().default('active'),
    createdAt: z.string().nullish().default(null),
  })
  .transform((raw) => ({
    id: raw.id,
    bidType: raw.bidType,
    price: raw.price ?? raw.proposedPrice ?? 0,
    revision: raw.revision,
    expiresAt: raw.expiresAt,
    orderPriceVersion: raw.orderPriceVersion,
    etaMin: raw.etaMin ?? null,
    status: raw.status,
    createdAt: raw.createdAt ?? null,
  }));

const paymentMethodSchema = z.enum(['cash', 'card', 'bonus']).nullable();

const orderStopSchema = z.object({
  /**
   * Идентификатор точки и отметка о прохождении — сервер v1.100.2+.
   *
   * `nullish` + default: сборки приложения живут дольше сервера, и на
   * старом этих полей нет. Без них приложение просто не ведёт по точкам —
   * кнопка сразу предлагает завершить поездку, как было раньше.
   */
  id: z.string().nullish().default(null),
  address: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  entrance: z.string().nullable(),
  note: z.string().nullable(),
  arrivedAt: z.string().nullish().default(null),
});

/**
 * Показания счётчика — сервер v1.100.2+.
 *
 * Сумму считает СЕРВЕР по тарифу: тариф на телефоне подставной, и число,
 * посчитанное здесь, разошлось бы с тем, что спишется у клиента.
 */
const orderMeterSchema = z.object({
  distanceM: z.number(),
  movingSec: z.number(),
  waitingSec: z.number(),
  waitingOn: z.boolean(),
  chargeableWaitingSec: z.number(),
  // Условия ожидания и начисленное за него. `nullish` + default: у сервера
  // старше v1.100.3 этих полей нет, и строгое поле отбраковало бы весь ответ.
  // `transform`, а не `default`: `default` подставляет значение только
  // вместо `undefined`, а `null` пропускает дальше — и тип поля остаётся
  // `number | null`, из-за чего на экране пришлось бы городить проверки на
  // каждое обращение. Здесь оба случая схлопываются в ноль сразу.
  waitingCost: z.number().nullish().transform((v) => v ?? 0),
  waitingFreeSec: z.number().nullish().transform((v) => v ?? 0),
  waitingPerMinute: z.number().nullish().transform((v) => v ?? 0),
  /**
   * Как пробег разложился по зонам — сервер v1.100.5+.
   *
   * `nullish` + default: на сервере старше поля нет, и строгая схема
   * отбраковала бы весь ответ вместе со счётчиком.
   */
  zones: z
    .object({
      cityKm: z.number(),
      settlementKm: z.number(),
      intercityKm: z.number(),
    })
    .nullish()
    .default(null),
  total: z.number(),
});

/**
 * Опции заказа (детское кресло, животное и т.п.) — сервер v1.99.64+.
 *
 * `default([])` обязателен: сборки приложения живут дольше сервера и
 * наоборот. Названия уже отфильтрованы сервером — скрытые от водителя
 * опции сюда не попадают, а обезличенные приходят как «Дополнительная
 * опция».
 */
export const orderOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * Заполненные параметры одной строкой («Ребёнок 1: 3 · Ребёнок 2: 7»), сервер v1.100.173. `.nullish()` — на старом
   * сервере поля нет, а при скрытом названии опции оно `null`: тогда показываем одно название.
   */
  details: z.string().nullish(),
});

export const availableOrderSchema = z.object({
  id: z.string(),
  orderNumber: z.number(),
  pickupAddress: z.string(),
  pickupLat: z.number().nullable(),
  pickupLng: z.number().nullable(),
  dropoffAddress: z.string().nullable(),
  dropoffLat: z.number().nullable(),
  dropoffLng: z.number().nullable(),
  /**
   * Комментарии к точкам — сервер v1.100.7. : сборка живёт
   * дольше сервера, и на старом их просто нет.
   */
  pickupNote: z.string().nullable().optional(),
  dropoffNote: z.string().nullable().optional(),
  estimatedPrice: z.number().nullable(),
  estimatedKm: z.number().nullable(),
  paymentMethod: paymentMethodSchema,
  comment: z.string().nullable(),
  scheduledAt: z.string().nullable(),
  createdAt: z.string().optional(),
  serviceName: z.string().nullable(),
  tariffName: z.string().nullable(),
  stopsCount: z.number(),
  stops: z.array(orderStopSchema).default([]),
  distanceToPickup: z.number().nullable(),
  options: z.array(orderOptionSchema).default([]),
  /**
   * Населённый пункт заказа — приходит ТОЛЬКО когда он не свой (сервер
   * v1.99.77). `.optional()` — на старом сервере поля нет, и подписи просто
   * не будет; это верно, там и расчёта нет.
   */
  cityLabel: z.string().nullable().optional(),
  /** «Горящий» заказ — сервер v1.99.69. `default(false)` для старых серверов. */
  isHot: z.boolean().default(false),
  /**
   * Состояние подтверждения предзаказа (сервер v1.99.76).
   *
   * Приходит только в `/orders/scheduled`; в списке свободных заказов их не
   * бывает, поэтому поля необязательные. `confirmationRequestedAt` без
   * `confirmedAt` означает, что сервер ждёт ответа водителя прямо сейчас.
   */
  confirmationRequestedAt: z.string().nullish().default(null),
  confirmedAt: z.string().nullish().default(null),
  isBidding: z.boolean().nullish().default(false),
  biddingStatus: orderBiddingStatusSchema.nullish().default(null),
  clientOfferedPrice: z.number().nullish().default(null),
  clientPrice: z.number().nullish().default(null),
  tariffEstimatedPrice: z.number().nullish().default(null),
  agreedPrice: z.number().nullish().default(null),
  finalPrice: z.number().nullish().default(null),
  priceVersion: z.number().int().min(1).nullish().default(null),
  biddingExpiresAt: z.string().nullish().default(null),
  counterSteps: z.array(z.number()).nullish().default(null),
  counterStepPresets: z.array(z.number()).nullish().default(null),
  myActiveBid: driverOrderBidSchema.nullish().default(null),
  myBid: driverOrderBidSchema.nullish().default(null),
  currency: z.string().nullish().default(null),
  currencySymbol: z.string().nullish().default(null),
  minorUnitDecimals: z.number().int().min(0).max(4).nullish().default(null),
  // Аддитивные поля Биржи заказов (HQ-024): `.nullish()` сохраняет совместимость со старыми серверами.
  isExchangeOrder: z.boolean().nullish().default(false),
  exchangeOfferId: z.string().nullish().default(null),
  exchangeBlindLabel: z.string().nullish().default(null),
  exchangeSenderTrust: z.number().nullish().default(null),
  exchangeBaseFare: z.number().nullish().default(null),
  exchangeAgentFee: z.number().nullish().default(null),
  exchangeDriverSubsidy: z.number().nullish().default(null),
  exchangeNetPayout: z.number().nullish().default(null),
  exchangeCashToCollect: z.number().nullish().default(null),
  exchangeMaskedContact: z.boolean().nullish().default(false),
  effectivePerKm: z.number().nullish().default(null),
  exchangePaymentMethod: z.string().nullish().default(null),
  isPriorityPool: z.boolean().nullish().default(false),
  exchangeVehicleClass: z.string().nullish().default(null),
})
  .transform((raw) => {
    const currencyMeta = resolveCurrencyMeta({
      currency: raw.currency,
      currencySymbol: raw.currencySymbol,
      minorUnitDecimals: raw.minorUnitDecimals,
    });
    const isExchangeOrder = Boolean(raw.isExchangeOrder);
    const {
      clientPrice: rawClientPrice,
      counterStepPresets: rawStepPresets,
      myBid: rawMyBid,
      ...rest
    } = raw;
    return {
      ...rest,
      // Защита от утечки названия чужой службы на клиенте («Слепая биржа»).
      serviceName: isExchangeOrder ? null : rest.serviceName,
      isBidding: Boolean(raw.isBidding),
      clientOfferedPrice: raw.clientOfferedPrice ?? rawClientPrice ?? null,
      counterSteps: raw.counterSteps ?? rawStepPresets ?? [],
      myActiveBid: raw.myActiveBid ?? rawMyBid ?? null,
      currency: currencyMeta.currency,
      currencySymbol: currencyMeta.currencySymbol,
      minorUnitDecimals: currencyMeta.minorUnitDecimals,
      isExchangeOrder,
      exchangeMaskedContact: Boolean(raw.exchangeMaskedContact) || isExchangeOrder,
      isPriorityPool: Boolean(raw.isPriorityPool),
    };
  });

export const biddingOrderSchema = z
  .object({
    id: z.string(),
    orderNumber: z.number(),
    isBidding: z.boolean().optional().default(true),
    biddingStatus: orderBiddingStatusSchema.nullish().default('bidding_open'),
    tariffId: z.string().nullish().default(null),
    tariffName: z.string().nullable().default(null),
    serviceName: z.string().nullish().default(null),
    cityLabel: z.string().nullish().default(null),
    pickupAddress: z.string(),
    pickupLat: z.number().nullable().default(null),
    pickupLng: z.number().nullable().default(null),
    pickupNote: z.string().nullish().default(null),
    dropoffAddress: z.string().nullable().default(null),
    dropoffLat: z.number().nullable().default(null),
    dropoffLng: z.number().nullable().default(null),
    dropoffNote: z.string().nullish().default(null),
    stopsCount: z.number().optional().default(0),
    stops: z.array(orderStopSchema).optional().default([]),
    distanceToPickupKm: z.number().nullish().default(null),
    distanceToPickup: z.number().nullish().default(null),
    estimatedPickupMin: z.number().nullish().default(null),
    estimatedKm: z.number().nullable().default(null),
    estimatedMin: z.number().nullish().default(null),
    paymentMethod: paymentMethodSchema.optional().default(null),
    comment: z.string().nullable().default(null),
    carOptions: z.array(z.string()).nullish().default(null),
    options: z.array(orderOptionSchema).optional().default([]),
    clientPrice: z.number().nullish().default(null),
    clientOfferedPrice: z.number().nullish().default(null),
    estimatedPrice: z.number().nullish().default(null),
    tariffEstimatedPrice: z.number().nullish().default(null),
    agreedPrice: z.number().nullish().default(null),
    currency: z.string().nullish().default(null),
    currencySymbol: z.string().nullish().default(null),
    minorUnitDecimals: z.number().int().min(0).max(4).nullish().default(null),
    priceVersion: z.number().int().min(1).optional().default(1),
    biddingExpiresAt: z.string(),
    counterStepPresets: z.array(z.number()).nullish().default(null),
    counterSteps: z.array(z.number()).nullish().default(null),
    allowFreePriceInput: z.boolean().optional().default(true),
    minCounterPrice: z.number().nullish().default(null),
    maxCounterPrice: z.number().nullish().default(null),
    myBid: driverOrderBidSchema.nullish().default(null),
    myActiveBid: driverOrderBidSchema.nullish().default(null),
    createdAt: z.string().optional(),
  })
  .transform((raw) => {
    const currencyMeta = resolveCurrencyMeta({
      currency: raw.currency,
      currencySymbol: raw.currencySymbol,
      minorUnitDecimals: raw.minorUnitDecimals,
    });
    const resolvedClientPrice =
      raw.clientOfferedPrice ?? raw.clientPrice ?? raw.estimatedPrice ?? 0;
    const resolvedSteps = raw.counterSteps ?? raw.counterStepPresets ?? [];
    const resolvedBid = raw.myActiveBid ?? raw.myBid ?? null;
    const resolvedDistanceToPickup =
      raw.distanceToPickupKm ?? raw.distanceToPickup ?? null;
    const resolvedCarOptions =
      raw.carOptions ??
      (raw.options.length > 0
        ? raw.options.map((o) => (o.details ? `${o.name}: ${o.details}` : o.name))
        : []);

    // Явно собираем только разрешённые поля (без clientPhone / pickupEntrance).
    return {
      id: raw.id,
      orderNumber: raw.orderNumber,
      isBidding: raw.isBidding,
      biddingStatus: raw.biddingStatus ?? 'bidding_open',
      tariffId: raw.tariffId ?? null,
      tariffName: raw.tariffName,
      serviceName: raw.serviceName ?? null,
      cityLabel: raw.cityLabel ?? null,
      pickupAddress: raw.pickupAddress,
      pickupLat: raw.pickupLat,
      pickupLng: raw.pickupLng,
      pickupNote: raw.pickupNote ?? null,
      dropoffAddress: raw.dropoffAddress,
      dropoffLat: raw.dropoffLat,
      dropoffLng: raw.dropoffLng,
      dropoffNote: raw.dropoffNote ?? null,
      stopsCount: raw.stopsCount,
      stops: raw.stops,
      distanceToPickupKm: resolvedDistanceToPickup,
      estimatedPickupMin: raw.estimatedPickupMin ?? null,
      estimatedKm: raw.estimatedKm,
      estimatedMin: raw.estimatedMin ?? null,
      paymentMethod: raw.paymentMethod,
      comment: raw.comment,
      carOptions: resolvedCarOptions,
      options: raw.options,
      clientPrice: resolvedClientPrice,
      clientOfferedPrice: resolvedClientPrice,
      tariffEstimatedPrice: raw.tariffEstimatedPrice ?? null,
      agreedPrice: raw.agreedPrice ?? null,
      currency: currencyMeta.currency,
      currencySymbol: currencyMeta.currencySymbol,
      minorUnitDecimals: currencyMeta.minorUnitDecimals,
      priceVersion: raw.priceVersion,
      biddingExpiresAt: raw.biddingExpiresAt,
      counterStepPresets: resolvedSteps,
      counterSteps: resolvedSteps,
      allowFreePriceInput: raw.allowFreePriceInput,
      minCounterPrice: raw.minCounterPrice ?? null,
      maxCounterPrice: raw.maxCounterPrice ?? null,
      myBid: resolvedBid,
      myActiveBid: resolvedBid,
      createdAt: raw.createdAt,
    };
  });

const biddingOrdersPayloadSchema = z
  .object({
    serverTime: z.string().optional(),
    activeBidsCount: z.number().int().min(0).optional().default(0),
    maxActiveBidsPerDriver: z.number().int().min(1).optional().default(3),
    orders: z.array(biddingOrderSchema).optional(),
    items: z.array(biddingOrderSchema).optional(),
  })
  .refine((raw) => raw.orders !== undefined || raw.items !== undefined, {
    message: 'Ожидается массив orders или items',
  })
  .transform((raw) => ({
    serverTime: raw.serverTime ?? new Date().toISOString(),
    activeBidsCount: raw.activeBidsCount,
    maxActiveBidsPerDriver: raw.maxActiveBidsPerDriver,
    orders: raw.orders ?? raw.items ?? [],
  }));

export const biddingOrdersResponseSchema = z
  .union([
    z.object({ data: biddingOrdersPayloadSchema }).transform((r) => r.data),
    biddingOrdersPayloadSchema,
  ]);

const placeBidPayloadSchema = z.object({
  bid: driverOrderBidSchema,
  activeBidsCount: z.number().int().min(0).optional().default(0),
  maxActiveBidsPerDriver: z.number().int().min(1).optional().default(3),
  serverTime: z.string().optional().default(() => new Date().toISOString()),
});

export const placeBidResponseSchema = z.union([
  z.object({ data: placeBidPayloadSchema }).transform((r) => r.data),
  placeBidPayloadSchema,
]);

const withdrawBidPayloadSchema = z.object({
  bidId: z.string(),
  status: z.string().optional().default('withdrawn_by_driver'),
  activeBidsCount: z.number().int().min(0).optional().default(0),
});

export const withdrawBidResponseSchema = z.union([
  z.object({ data: withdrawBidPayloadSchema }).transform((r) => r.data),
  withdrawBidPayloadSchema,
]);

/**
 * Мета доступных заказов.
 *
 * Все поля НЕОБЯЗАТЕЛЬНЫЕ намеренно. Строгая схема уже стоила нам живого
 * дефекта: сервер в ветке «водитель занят» присылал только причину отказа,
 * без `effectiveRadius`/`hasGps`, и разбор валил ВЕСЬ ответ — вместе с той
 * самой причиной. Сервер починен (v1.99.59), но приложение обязано
 * переживать неполную мету, а не терять из-за неё всё сообщение.
 */
const availableOrdersMetaSchema = z.object({
  effectiveRadius: z.number().optional(),
  showOrdersWithoutGps: z.boolean().optional(),
  hasGps: z.boolean().optional(),
  /**
   * v1.99.58 на сервере: почему список пуст, если водитель уже занят.
   * Поля необязательные — приложение старше сервера их не увидит, и
   * наоборот, приложение новее сервера не должно из-за них падать.
   */
  blockedReason: z.string().nullish(),
  blockedMessage: z.string().nullish(),
  /**
   * Сервер v1.100.14: за сколько минут до подачи предзаказ считается
   * текущим — та же цифра, по которой сервер начинает его раздавать.
   */
  preorderLeadMin: z.number().optional(),
});

export const availableOrdersResponseSchema = z.object({
  items: z.array(availableOrderSchema),
  meta: availableOrdersMetaSchema.optional(),
  biddingOrders: z.array(biddingOrderSchema).optional(),
});

/**
 * Список предзаказов водителя.
 *
 * Форма та же, что у доступных заказов: предзаказ — обычный заказ, у
 * которого заполнено `scheduledAt`. Отдельной схемы он не заслуживает,
 * а расхождение двух схем на одинаковых данных пришлось бы поддерживать.
 */
export const scheduledOrdersResponseSchema = z.object({
  items: z.array(availableOrderSchema),
});

/**
 * Ответ `/orders/{id}` — детали одного заказа (сервер v1.99.76).
 *
 * `isMine` отличает свой предзаказ от чужого свободного: у первого нет
 * кнопки «Принять», а у второго она есть и может быть погашена с
 * объяснением из `blockedMessage`.
 */
export const orderDetailsResponseSchema = z.object({
  order: availableOrderSchema,
  isMine: z.boolean(),
  canAccept: z.boolean(),
  blockedReason: z.string().nullish().default(null),
  blockedMessage: z.string().nullish().default(null),
});

export const currentOrderSchema = z.object({
  id: z.string(),
  orderNumber: z.number(),
  status: z.enum([
    'new',
    'searching',
    'assigned',
    'driver_arrived',
    'in_progress',
    'completed',
    'canceled',
  ]),
  clientPhone: z.string().nullish().default(null),
  clientName: z.string().nullable(),
  pickupAddress: z.string(),
  pickupLat: z.number().nullable(),
  pickupLng: z.number().nullable(),
  pickupEntrance: z.string().nullable(),
  pickupNote: z.string().nullable(),
  dropoffAddress: z.string().nullable(),
  dropoffLat: z.number().nullable(),
  dropoffLng: z.number().nullable(),
  dropoffEntrance: z.string().nullable(),
  dropoffNote: z.string().nullable(),
  estimatedPrice: z.number().nullable(),
  estimatedKm: z.number().nullable(),
  estimatedMin: z.number().nullable(),
  paymentMethod: paymentMethodSchema,
  comment: z.string().nullable(),
  createdAt: z.string().optional(),
  assignedAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  /**
   * Время подачи, которое водитель назвал сам при приёме — сервер
   * v1.100.9+. `nullish` + default: на старом сервере полей нет, и
   * обратный отсчёт просто не показывается, как было до 1.5.53.
   */
  pickupEtaMin: z.number().nullish().default(null),
  pickupEtaConfirmedAt: z.string().nullish().default(null),
  serviceName: z.string().nullable(),
  /**
   * Населённый пункт заказа — приходит ТОЛЬКО когда он не свой (сервер
   * v1.99.77). `.optional()` — на старом сервере поля нет, и подписи просто
   * не будет; это верно, там и расчёта нет.
   */
  cityLabel: z.string().nullable().optional(),
  // Телефон диспетчерской службы, которая ведёт заказ (сервер v1.99.76).
  // `nullish` + default: на сервере старше приложения поля просто нет, и
  // весь ответ не должен из-за этого отбраковываться разбором.
  dispatcherPhone: z.string().nullish().default(null),
  tariffName: z.string().nullable(),
  // default([]) — защита от отсутствия поля в ответе сервера
  stops: z.array(orderStopSchema).default([]),
  options: z.array(orderOptionSchema).default([]),
  // Счётчик: `nullish` — у сервера старше v1.100.2 его нет, и строка «на
  // счётчике» на экране просто не появляется.
  meter: orderMeterSchema.nullish().default(null),
  isBidding: z.boolean().nullish().default(false),
  biddingStatus: orderBiddingStatusSchema.nullish().default(null),
  clientOfferedPrice: z.number().nullish().default(null),
  clientPrice: z.number().nullish().default(null),
  tariffEstimatedPrice: z.number().nullish().default(null),
  agreedPrice: z.number().nullish().default(null),
  finalPrice: z.number().nullish().default(null),
  priceVersion: z.number().int().min(1).nullish().default(null),
  biddingExpiresAt: z.string().nullish().default(null),
  counterSteps: z.array(z.number()).nullish().default(null),
  counterStepPresets: z.array(z.number()).nullish().default(null),
  myActiveBid: driverOrderBidSchema.nullish().default(null),
  myBid: driverOrderBidSchema.nullish().default(null),
  currency: z.string().nullish().default(null),
  currencySymbol: z.string().nullish().default(null),
  minorUnitDecimals: z.number().int().min(0).max(4).nullish().default(null),
  // Аддитивные поля Биржи заказов (HQ-024): `.nullish()` сохраняет совместимость со старыми серверами.
  isExchangeOrder: z.boolean().nullish().default(false),
  exchangeOfferId: z.string().nullish().default(null),
  exchangeBlindLabel: z.string().nullish().default(null),
  exchangeSenderTrust: z.number().nullish().default(null),
  exchangeBaseFare: z.number().nullish().default(null),
  exchangeAgentFee: z.number().nullish().default(null),
  exchangeDriverSubsidy: z.number().nullish().default(null),
  exchangeNetPayout: z.number().nullish().default(null),
  exchangeCashToCollect: z.number().nullish().default(null),
  exchangeMaskedContact: z.boolean().nullish().default(false),
  effectivePerKm: z.number().nullish().default(null),
  exchangePaymentMethod: z.string().nullish().default(null),
  isPriorityPool: z.boolean().nullish().default(false),
  exchangeVehicleClass: z.string().nullish().default(null),
})
  .transform((raw) => {
    const currencyMeta = resolveCurrencyMeta({
      currency: raw.currency,
      currencySymbol: raw.currencySymbol,
      minorUnitDecimals: raw.minorUnitDecimals,
    });
    const isExchangeOrder = Boolean(raw.isExchangeOrder);
    const exchangeMaskedContact = Boolean(raw.exchangeMaskedContact) || isExchangeOrder;
    const {
      clientPrice: rawClientPrice,
      counterStepPresets: rawStepPresets,
      myBid: rawMyBid,
      ...rest
    } = raw;
    return {
      ...rest,
      // При маскировании контакта Биржи сырой телефон и название чужой службы не попадают в UI.
      clientPhone: exchangeMaskedContact ? null : (raw.clientPhone ?? null),
      serviceName: isExchangeOrder ? null : rest.serviceName,
      isBidding: Boolean(raw.isBidding),
      clientOfferedPrice: raw.clientOfferedPrice ?? rawClientPrice ?? null,
      counterSteps: raw.counterSteps ?? rawStepPresets ?? [],
      myActiveBid: raw.myActiveBid ?? rawMyBid ?? null,
      currency: currencyMeta.currency,
      currencySymbol: currencyMeta.currencySymbol,
      minorUnitDecimals: currencyMeta.minorUnitDecimals,
      isExchangeOrder,
      exchangeMaskedContact,
      isPriorityPool: Boolean(raw.isPriorityPool),
    };
  });

/** Ответ защищённого звонка по заказу Биржи (`POST /driver/orders/[id]/exchange-call`). */
export const exchangeCallResponseSchema = z
  .object({
    success: z.boolean().optional(),
    mode: z.enum(['two_leg_sip_b2bua', 'did_pin']),
    bridgeId: z.string().nullish().default(null),
    virtualDid: z.string().nullish().default(null),
    dialTarget: z.string().nullish().default(null),
    pinCode: z.string().nullish().default(null),
    status: z.string().nullish().default('requested'),
  })
  .transform((raw) => ({
    mode: raw.mode,
    bridgeId: raw.bridgeId ?? null,
    virtualDid: raw.virtualDid ?? raw.dialTarget ?? null,
    dialTarget: raw.dialTarget ?? raw.virtualDid ?? null,
    pinCode: raw.pinCode ?? null,
    status: raw.status ?? 'requested',
  }));

/**
 * Все активные заказы водителя (`GET /driver/orders/active`, сервер
 * v1.99.59+). Обычно один; два — когда взят встречный заказ.
 */
export const activeOrdersResponseSchema = z.object({
  items: z.array(currentOrderSchema),
});

export const currentOrderResponseSchema = z.object({
  order: currentOrderSchema.nullable(),
});
