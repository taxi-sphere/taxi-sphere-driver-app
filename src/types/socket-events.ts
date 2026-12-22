/**
 * @file: src/types/socket-events.ts
 * @description:
 *   Типы Socket.IO событий для namespace /driver.
 *   Совпадают с socket-emitter.ts и socket-server.js на backend.
 * @dependencies: нет
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-12-22 (HQ-062A — order:offer_closed)
 */

import type { BiddingOrder, CurrentOrder, OrderStatus } from './order';
import type { OrderChatMessageDto } from './order-chat';

/** Событие order:new — новый заказ в радиусе */
export interface OrderNewEvent {
  orderId: string;
  orderNumber?: number;
  pickupAddress: string;
  pickupLat?: number;
  pickupLng?: number;
  dropoffAddress?: string;
  estimatedPrice?: number;
  estimatedKm?: number;
  tariffName?: string;
  serviceName?: string;
  distanceToPickup?: number;
  paymentMethod?: string;
  comment?: string;
  currency?: string;
  currencySymbol?: string;
  minorUnitDecimals?: number;
}

/**
 * Событие order:offer — заказ предложен ЭТОМУ водителю (сервер v1.100.13).
 *
 * Отдельно от `order:new`: тот значит «в списке свободных появился заказ»,
 * а это — «решите за `ttlSec` секунд, берёте ли вы его». Совпадает с
 * `DriverOrderOffer` в src/lib/socket-emitter.ts сервера.
 */
export interface OrderOfferEvent {
  orderId: string;
  /** Когда сервер снимет предложение, ISO — по часам сервера. */
  expiresAt: string;
  /** Часы сервера в момент отправки, ISO. Только для поправки на часы телефона. */
  serverTime: string;
  /** Полный срок предложения, с. */
  ttlSec: number;
  /** Кто предложил: авто-подбор или диспетчер вручную. */
  source: 'auto' | 'dispatcher';
  pickupAddress: string;
  estimatedPrice?: number;
  distanceToPickup?: number;
  currency?: string;
  currencySymbol?: string;
  minorUnitDecimals?: number;
}

/**
 * Событие order:offer_closed — сервер закрыл личное классическое предложение
 * заказа (HQ-062A, сервис v1.135.0+).
 *
 * Например, клиент перевёл заказ в торги через `/boost`, чтобы устаревшая
 * карточка фиксированного заказа мгновенно исчезла без звука отмены.
 * Совпадает с `notifyDriverOrderOfferClosed` в src/lib/socket-emitter.ts сервера.
 */
export interface OrderOfferClosedEvent {
  orderId: string;
  reason: 'boosted_to_bidding' | 'superseded' | 'canceled' | 'expired';
  serverTime: string;
}

/** Событие order:status — изменение статуса заказа */
export interface OrderStatusEvent {
  orderId: string;
  status: OrderStatus;
  driverInfo?: {
    driverUserId?: string;
    firstName?: string;
    lastName?: string;
    vehicleBrand?: string;
    vehicleModel?: string;
    vehicleColor?: string;
    vehiclePlate?: string;
    phone?: string;
  };
}

/** Событие order:canceled — заказ отменён */
export interface OrderCanceledEvent {
  orderId: string;
  reason?: string;
}

/**
 * Событие order:message — новое сообщение во встроенном чате заказа (HQ-017B).
 * Поддерживает оба формата бэкенда: плоский DTO и обёртку `{ orderId, message }`.
 */
export type OrderMessageSocketPayload =
  | (OrderChatMessageDto & { messageId?: string; authorRole?: string })
  | { orderId: string; message: OrderChatMessageDto };

/* -------------------------------------------------------------------------- */
/*  События торгов / «Своя цена» (HQ-025, namespace /driver)                  */
/* -------------------------------------------------------------------------- */

/** Событие bidding:order_new — новый лот в эфире торгов. */
export type BiddingOrderNewEvent =
  | (Partial<BiddingOrder> & { id: string; serverTime?: string })
  | { order: Partial<BiddingOrder> & { id: string }; serverTime?: string };

/** Событие bidding:order_price_updated — клиент поднял цену во время поиска. */
export interface BiddingOrderPriceUpdatedEvent {
  orderId: string;
  clientPrice?: number;
  clientOfferedPrice?: number;
  priceVersion: number;
  biddingExpiresAt?: string | null;
  serverTime?: string;
}

/** Событие bidding:order_closed — торги по заказу закрыты. */
export interface BiddingOrderClosedEvent {
  orderId: string;
  reason?: 'assigned' | 'canceled' | 'expired' | string;
  serverTime?: string;
}

/** Событие bidding:bid_accepted — клиент выбрал ставку этого водителя. */
export interface BiddingBidAcceptedEvent {
  orderId: string;
  bidId: string;
  agreedPrice: number;
  order?: CurrentOrder;
  currencySymbol?: string;
  minorUnitDecimals?: number;
  serverTime?: string;
}

/** Событие bidding:bid_rejected — ставка водителя отклонена (выбран другой / отмена). */
export interface BiddingBidRejectedEvent {
  orderId: string;
  bidId: string;
  reason?: 'another_bid_selected' | 'order_canceled' | string;
  serverTime?: string;
}

/** Событие bidding:bid_expired — срок действия ставки истёк. */
export interface BiddingBidExpiredEvent {
  orderId: string;
  bidId: string;
  status?: 'expired' | 'canceled_driver_busy' | string;
  serverTime?: string;
}

/** Событие bidding:bid_status — обновление статуса ставки (контракт 4.4). */
export interface BiddingBidStatusEvent {
  orderId: string;
  bidId: string;
  status: 'expired' | 'canceled_driver_busy' | string;
  serverTime?: string;
}
