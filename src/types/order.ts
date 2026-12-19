/**
 * @file: src/types/order.ts
 * @description:
 *   Типы заказов: статусы, доступные заказы, текущий заказ, остановки.
 *   Контракты совпадают с /api/v1/driver/orders/* на backend.
 * @dependencies: нет
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-09-09 (1.5.51 — комментарии к точкам в списке)
 */

/** Статус заказа */
export type OrderStatus =
  | 'new'
  | 'searching'
  | 'assigned'
  | 'driver_arrived'
  | 'in_progress'
  | 'completed'
  | 'canceled';

/** Способ оплаты */
export type PaymentMethod = 'cash' | 'card' | 'bonus';

/** Промежуточная остановка */
export interface OrderStop {
  /**
   * Нужен, чтобы отметить точку пройденной. `null` у сборок сервера до
   * v1.100.2 — тогда отмечать нечем, и кнопка ведёт сразу к завершению.
   */
  id?: string | null;
  address: string;
  lat: number | null;
  lng: number | null;
  entrance: string | null;
  note: string | null;
  /** ISO-время отметки. `null`/отсутствует — точку ещё не проехали. */
  arrivedAt?: string | null;
}

/**
 * Показания счётчика по текущему заказу.
 *
 * Сумму считает СЕРВЕР по тарифу — приложение её только показывает.
 * Тариф на телефоне подставной, и число на экране водителя обязано
 * совпадать с тем, что спишется у клиента.
 */
export interface OrderMeter {
  distanceM: number;
  movingSec: number;
  waitingSec: number;
  waitingOn: boolean;
  chargeableWaitingSec: number;
  /** Начислено за ожидание, рубли. */
  waitingCost: number;
  /**
   * Условия ожидания из тарифа. Без них водитель видит только растущее
   * время и не может ответить клиенту, сколько ещё бесплатно и почём
   * пойдут деньги.
   */
  waitingFreeSec: number;
  waitingPerMinute: number;
  /**
   * Как пробег разложился по зонам (сервер v1.100.5+).
   *
   * `null` — считали по городским правилам: зон нет, трека ещё нет либо
   * сервер старше. Тогда чек показывает одну строку «Поездка», как раньше.
   */
  zones: {
    cityKm: number;
    settlementKm: number;
    intercityKm: number;
  } | null;
  total: number;
}

/**
 * Опция заказа (детское кресло, животное и т.п.) — сервер v1.99.64+.
 * Названия уже отфильтрованы сервером: скрытые от водителя не приходят,
 * обезличенные приходят как «Дополнительная опция».
 */
export interface OrderOption {
  id: string;
  name: string;
  /** Параметры опции одной строкой; нет — `null`/не пришло. */
  details?: string | null;
}

/** Статус торгов заказа (HQ-025). */
export type OrderBiddingStatus =
  | 'bidding_open'
  | 'bid_selected'
  | 'bidding_expired'
  | 'bidding_canceled';

/** Тип ставки водителя в торгах. */
export type OrderBidType = 'accept_client_price' | 'counter_offer';

/** Статус ставки водителя в торгах. */
export type OrderBidStatus =
  | 'active'
  | 'superseded'
  | 'accepted'
  | 'rejected_by_client'
  | 'withdrawn_by_driver'
  | 'expired'
  | 'canceled_order'
  | 'canceled_driver_busy';

/** Активная ставка водителя по заказу в торгах (Раздел 4.2 HQ-025). */
export interface DriverOrderBid {
  id: string;
  bidType: OrderBidType;
  price: number;
  revision: number;
  expiresAt: string;
  orderPriceVersion: number;
  etaMin?: number | null;
  status?: OrderBidStatus;
  createdAt?: string | null;
}

/** Заказ из ленты «Торги / Своя цена» (`GET /api/v1/driver/orders/bidding`). */
export interface BiddingOrder {
  id: string;
  orderNumber: number;
  isBidding: boolean;
  biddingStatus?: OrderBiddingStatus | null;
  tariffId?: string | null;
  tariffName: string | null;
  serviceName?: string | null;
  cityLabel?: string | null;
  pickupAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  pickupNote?: string | null;
  dropoffAddress: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  dropoffNote?: string | null;
  stopsCount: number;
  stops: OrderStop[];
  distanceToPickupKm: number | null;
  estimatedPickupMin: number | null;
  estimatedKm: number | null;
  estimatedMin: number | null;
  paymentMethod: PaymentMethod | null;
  comment: string | null;
  carOptions: string[];
  options: OrderOption[];
  /** Текущая предложенная цена клиента (контракт 4.2: clientPrice). */
  clientPrice: number;
  /** Алиас цены клиента для унифицированного доступа в UI/тестах. */
  clientOfferedPrice: number;
  tariffEstimatedPrice: number | null;
  agreedPrice?: number | null;
  currency: string;
  currencySymbol: string;
  minorUnitDecimals: number;
  priceVersion: number;
  biddingExpiresAt: string;
  /** Шаги встречной цены (контракт 4.2: counterStepPresets). */
  counterStepPresets: number[];
  /** Алиас шагов встречной цены. */
  counterSteps: number[];
  allowFreePriceInput: boolean;
  minCounterPrice: number | null;
  maxCounterPrice: number | null;
  /** Активная ставка этого водителя (контракт 4.2: myBid). */
  myBid: DriverOrderBid | null;
  /** Алиас активной ставки водителя. */
  myActiveBid: DriverOrderBid | null;
  createdAt?: string;
}

/** Ответ `GET /api/v1/driver/orders/bidding`. */
export interface BiddingOrdersResponse {
  serverTime: string;
  activeBidsCount: number;
  maxActiveBidsPerDriver: number;
  orders: BiddingOrder[];
}

/** Ответ `POST /api/v1/driver/orders/:id/bids`. */
export interface PlaceBidResponse {
  bid: DriverOrderBid;
  activeBidsCount: number;
  maxActiveBidsPerDriver: number;
  serverTime: string;
}

/** Ответ `DELETE /api/v1/driver/orders/:id/bids/:bidId`. */
export interface WithdrawBidResponse {
  bidId: string;
  status: string;
  activeBidsCount: number;
}

/** Способ оплаты в контракте Биржи заказов (HQ-024). */
export type ExchangePaymentMethod =
  | 'cash'
  | 'card_sender'
  | 'bonus_sender'
  | (string & {});

/** Ответ `POST /api/v1/driver/orders/[id]/exchange-call` (HQ-024). */
export interface ExchangeCallBridgeResult {
  mode: 'two_leg_sip_b2bua' | 'did_pin';
  bridgeId: string | null;
  virtualDid: string | null;
  dialTarget: string | null;
  pinCode: string | null;
  status: string;
}

/** Заказ из списка доступных (GET /driver/orders/available) */
export interface AvailableOrder {
  id: string;
  orderNumber: number;
  pickupAddress: string;
  /** Населённый пункт — только если он не свой (сервер v1.99.77). */
  cityLabel?: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  /** Комментарии диспетчера к точкам (сервер v1.100.7). */
  pickupNote?: string | null;
  dropoffNote?: string | null;
  estimatedPrice: number | null;
  estimatedKm: number | null;
  paymentMethod: PaymentMethod | null;
  comment: string | null;
  scheduledAt: string | null;
  createdAt?: string;
  serviceName: string | null;
  tariffName: string | null;
  stopsCount: number;
  stops: OrderStop[];
  distanceToPickup: number | null;
  options: OrderOption[];
  /**
   * «Горящий» — заказ, который авто-подбор раздать не смог (сервер
   * v1.99.69). Такие показываются в любом состоянии водителя, даже когда
   * взять их нельзя.
   */
  isHot: boolean;
  /**
   * Сервер попросил подтвердить предзаказ и ждёт ответа (v1.99.76).
   * Заполнено без `confirmedAt` — значит, ответа ещё нет.
   */
  confirmationRequestedAt?: string | null;
  confirmedAt?: string | null;
  /** Поля торгов и валюты (HQ-025, безопасный дефолт для старых серверов). */
  isBidding?: boolean;
  biddingStatus?: OrderBiddingStatus | null;
  clientOfferedPrice?: number | null;
  tariffEstimatedPrice?: number | null;
  agreedPrice?: number | null;
  finalPrice?: number | null;
  priceVersion?: number | null;
  biddingExpiresAt?: string | null;
  counterSteps?: number[];
  myActiveBid?: DriverOrderBid | null;
  currency?: string;
  currencySymbol?: string;
  minorUnitDecimals?: number;
  /** Поля Биржи заказов (HQ-024, аддитивные — обратная совместимость со старыми серверами). */
  isExchangeOrder?: boolean;
  exchangeOfferId?: string | null;
  exchangeBlindLabel?: string | null;
  exchangeSenderTrust?: number | null;
  exchangeBaseFare?: number | null;
  exchangeAgentFee?: number | null;
  exchangeDriverSubsidy?: number | null;
  exchangeNetPayout?: number | null;
  exchangeCashToCollect?: number | null;
  exchangeMaskedContact?: boolean;
  effectivePerKm?: number | null;
  exchangePaymentMethod?: ExchangePaymentMethod | null;
  isPriorityPool?: boolean;
  exchangeVehicleClass?: string | null;
}

/** Текущий активный заказ (GET /driver/orders/current) */
export interface CurrentOrder {
  id: string;
  orderNumber: number;
  status: OrderStatus;
  /** Может быть `null`, когда телефон клиента скрыт настройками торгов / Биржи. */
  clientPhone: string | null;
  clientName: string | null;
  pickupAddress: string;
  /** Населённый пункт — только если он не свой (сервер v1.99.77). */
  cityLabel?: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  pickupEntrance: string | null;
  pickupNote: string | null;
  dropoffAddress: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
  dropoffEntrance: string | null;
  dropoffNote: string | null;
  estimatedPrice: number | null;
  estimatedKm: number | null;
  estimatedMin: number | null;
  paymentMethod: PaymentMethod | null;
  comment: string | null;
  createdAt?: string;
  assignedAt: string | null;
  startedAt: string | null;
  /** Сколько минут до подачи обещал водитель при приёме заказа. */
  pickupEtaMin: number | null;
  /** Когда обещание зафиксировано — от него идёт обратный отсчёт. */
  pickupEtaConfirmedAt: string | null;
  serviceName: string | null;
  /** Телефон диспетчерской службы заказа. `null` — не заполнен в админке. */
  dispatcherPhone: string | null;
  tariffName: string | null;
  stops: OrderStop[];
  options: OrderOption[];
  /**
   * Счётчик. `null` у сборок сервера до v1.100.2 и у заказа без тарифа —
   * тогда строки «на счётчике» на экране просто нет.
   */
  meter?: OrderMeter | null;
  /** Поля торгов и валюты (HQ-025, безопасный дефолт для старых серверов). */
  isBidding?: boolean;
  biddingStatus?: OrderBiddingStatus | null;
  clientOfferedPrice?: number | null;
  tariffEstimatedPrice?: number | null;
  agreedPrice?: number | null;
  finalPrice?: number | null;
  priceVersion?: number | null;
  biddingExpiresAt?: string | null;
  counterSteps?: number[];
  myActiveBid?: DriverOrderBid | null;
  currency?: string;
  currencySymbol?: string;
  minorUnitDecimals?: number;
  /** Поля Биржи заказов (HQ-024, аддитивные — обратная совместимость со старыми серверами). */
  isExchangeOrder?: boolean;
  exchangeOfferId?: string | null;
  exchangeBlindLabel?: string | null;
  exchangeSenderTrust?: number | null;
  exchangeBaseFare?: number | null;
  exchangeAgentFee?: number | null;
  exchangeDriverSubsidy?: number | null;
  exchangeNetPayout?: number | null;
  exchangeCashToCollect?: number | null;
  exchangeMaskedContact?: boolean;
  effectivePerKm?: number | null;
  exchangePaymentMethod?: ExchangePaymentMethod | null;
  isPriorityPool?: boolean;
  exchangeVehicleClass?: string | null;
}

/**
 * Детали одного заказа (`GET /driver/orders/{id}`, сервер v1.99.76).
 *
 * Один тип на два случая: чужой свободный заказ и свой предзаказ. Их
 * различает `isMine`; у своего кнопки «Принять» нет вовсе, у чужого она
 * есть и гаснет с объяснением в `blockedMessage`.
 */
export interface OrderDetails {
  order: AvailableOrder;
  isMine: boolean;
  canAccept: boolean;
  blockedReason: string | null;
  blockedMessage: string | null;
}

/** Мета-информация из API доступных заказов */
export interface AvailableOrdersMeta {
  effectiveRadius?: number;
  showOrdersWithoutGps?: boolean;
  hasGps?: boolean;
  /**
   * Появилось на сервере в v1.99.58 вместе с правилом «один активный заказ
   * на водителя». Пустой список — это два разных случая: «заказов нет» и
   * «вам сейчас нельзя». Без этих полей приложение показывало обоим одно
   * и то же «Нет доступных заказов», и водитель на подаче считал, что
   * заказов в городе нет.
   */
  blockedReason?: string | null;
  blockedMessage?: string | null;
  /**
   * За сколько минут до подачи предзаказ считается текущим (сервер
   * v1.100.14). Нет — сервер старше; см. `@/lib/preorder-timing`.
   */
  preorderLeadMin?: number;
}

/**
 * Ответ списка свободных заказов.
 *
 * Отдельным типом — чтобы читать кэш React Query по имени, а не пересказывать
 * форму ответа в каждом месте, где она нужна (1.5.54).
 */
export interface AvailableOrdersResponse {
  items: AvailableOrder[];
  meta?: AvailableOrdersMeta;
  biddingOrders?: BiddingOrder[];
}

/** Ответ принятия заказа (POST /driver/orders/{id}/accept) */
export interface AcceptOrderResponse {
  success: true;
  message: string;
  orderId: string;
  orderNumber: string;
}

/** Ответ завершения заказа (POST /driver/orders/{id}/complete) */
export interface CompleteOrderResponse {
  success: true;
  message: string;
  orderId: string;
  orderNumber: string;
  finalPrice: number | null;
  agreedPrice?: number | null;
  isBidding?: boolean;
  currency?: string | null;
  currencySymbol?: string | null;
  minorUnitDecimals?: number | null;
  /** Директор включил оценку клиента водителем: после поездки показать звёзды. */
  canRateClient?: boolean;
}
