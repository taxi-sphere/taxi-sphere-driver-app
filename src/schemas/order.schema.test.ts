/**
 * @file: src/schemas/order.schema.test.ts
 * @description:
 *   Тесты Zod-схем заказов и торгов (HQ-025):
 *   - контракт GET /api/v1/driver/orders/bidding (Раздел 4.2);
 *   - обратная совместимость со старыми серверами (без полей валюты/торгов);
 *   - приватность (отсутствие clientPhone / pickupEntrance в ленте торгов);
 *   - null clientPhone в CurrentOrder при маскировании (hideClientPhoneFromDriver).
 * @dependencies: vitest, @/schemas/order.schema
 */

import { describe, expect, it } from 'vitest';
import {
  availableOrderSchema,
  biddingOrdersResponseSchema,
  currentOrderSchema,
  exchangeCallResponseSchema,
  placeBidResponseSchema,
  withdrawBidResponseSchema,
} from './order.schema';

describe('biddingOrdersResponseSchema', () => {
  it('разбирает контракт Раздела 4.2 (data.orders, RUB/KZT/USD, myBid)', () => {
    const payload = {
      data: {
        serverTime: '2026-12-16T08:00:20.000Z',
        activeBidsCount: 1,
        maxActiveBidsPerDriver: 3,
        orders: [
          {
            id: 'ord-1',
            orderNumber: 10452,
            tariffId: 'tar-1',
            tariffName: 'Эконом',
            pickupAddress: 'ул. Ленина, 15',
            pickupLat: 55.751,
            pickupLng: 37.618,
            pickupEntrance: '2',
            clientPhone: '+79990001122',
            dropoffAddress: 'пр. Мира, 88',
            dropoffLat: 55.792,
            dropoffLng: 37.634,
            distanceToPickupKm: 1.2,
            estimatedPickupMin: 4,
            estimatedKm: 6.4,
            estimatedMin: 15,
            paymentMethod: 'cash',
            comment: 'Без сдачи с 1000',
            carOptions: ['Детское кресло'],
            clientPrice: 280,
            tariffEstimatedPrice: 340,
            currency: 'RUB',
            currencySymbol: '₽',
            minorUnitDecimals: 0,
            priceVersion: 1,
            biddingExpiresAt: '2026-12-16T08:03:00.000Z',
            counterStepPresets: [20, 50, 100],
            allowFreePriceInput: true,
            minCounterPrice: 240,
            maxCounterPrice: 1360,
            myBid: {
              id: 'bid-1',
              bidType: 'counter_offer',
              price: 330,
              revision: 2,
              expiresAt: '2026-12-16T08:01:35.000Z',
              orderPriceVersion: 1,
            },
          },
        ],
      },
    };

    const parsed = biddingOrdersResponseSchema.parse(payload);
    expect(parsed.activeBidsCount).toBe(1);
    expect(parsed.maxActiveBidsPerDriver).toBe(3);
    expect(parsed.orders).toHaveLength(1);

    const order = parsed.orders[0]!;
    expect(order.clientPrice).toBe(280);
    expect(order.clientOfferedPrice).toBe(280);
    expect(order.tariffEstimatedPrice).toBe(340);
    expect(order.counterStepPresets).toEqual([20, 50, 100]);
    expect(order.counterSteps).toEqual([20, 50, 100]);
    expect(order.myBid?.price).toBe(330);
    expect(order.myActiveBid?.id).toBe('bid-1');
    expect(order.currencySymbol).toBe('₽');
    expect(order.minorUnitDecimals).toBe(0);

    // ПДн не должны проникать в DTO ленты торгов
    expect('clientPhone' in order).toBe(false);
    expect('pickupEntrance' in order).toBe(false);
  });

  it('поддерживает алиасы полей и валюту USD без явных currencySymbol/decimals', () => {
    const parsed = biddingOrdersResponseSchema.parse({
      serverTime: '2026-12-16T08:00:20.000Z',
      activeBidsCount: 0,
      maxActiveBidsPerDriver: 4,
      orders: [
        {
          id: 'ord-usd',
          orderNumber: 201,
          tariffName: 'Comfort',
          pickupAddress: '100 Main St',
          pickupLat: 40.7,
          pickupLng: -74.0,
          dropoffAddress: '200 5th Ave',
          dropoffLat: 40.74,
          dropoffLng: -73.99,
          distanceToPickup: 0.8,
          estimatedKm: 4.5,
          paymentMethod: 'card',
          comment: null,
          clientOfferedPrice: 12.5,
          tariffEstimatedPrice: 15,
          currency: 'USD',
          priceVersion: 2,
          biddingExpiresAt: '2026-12-16T08:03:00.000Z',
          counterSteps: [2, 5, 10],
          myActiveBid: null,
        },
      ],
    });

    const order = parsed.orders[0]!;
    expect(order.clientPrice).toBe(12.5);
    expect(order.currencySymbol).toBe('$');
    expect(order.minorUnitDecimals).toBe(2);
    expect(order.distanceToPickupKm).toBe(0.8);
    expect(order.counterStepPresets).toEqual([2, 5, 10]);
  });
});

describe('availableOrderSchema & currentOrderSchema (обратная совместимость и торги)', () => {
  it('старый ответ AvailableOrder без полей валюты и торгов получает дефолты', () => {
    const order = availableOrderSchema.parse({
      id: 'old-1',
      orderNumber: 42,
      pickupAddress: 'ул. Мира, 1',
      pickupLat: 55.7,
      pickupLng: 37.6,
      dropoffAddress: 'ул. Гагарина, 10',
      dropoffLat: 55.8,
      dropoffLng: 37.7,
      estimatedPrice: 300,
      estimatedKm: 5,
      paymentMethod: 'cash',
      comment: null,
      scheduledAt: null,
      serviceName: 'Такси',
      tariffName: 'Эконом',
      stopsCount: 0,
      distanceToPickup: 1.5,
    });

    expect(order.isBidding).toBe(false);
    expect(order.currencySymbol).toBe('₽');
    expect(order.minorUnitDecimals).toBe(0);
    expect(order.agreedPrice).toBeNull();
    expect(order.counterSteps).toEqual([]);
  });

  it('CurrentOrder поддерживает isBidding, agreedPrice, finalPrice, KZT и скрытый clientPhone=null', () => {
    const order = currentOrderSchema.parse({
      id: 'cur-1',
      orderNumber: 555,
      status: 'in_progress',
      clientPhone: null,
      clientName: 'Иван',
      pickupAddress: 'ул. Абая, 10',
      pickupLat: 43.2,
      pickupLng: 76.9,
      pickupEntrance: null,
      pickupNote: null,
      dropoffAddress: 'пр. Достык, 50',
      dropoffLat: 43.25,
      dropoffLng: 76.95,
      dropoffEntrance: null,
      dropoffNote: null,
      estimatedPrice: 1500,
      agreedPrice: 1500,
      finalPrice: 1500,
      tariffEstimatedPrice: 1800,
      isBidding: true,
      biddingStatus: 'bid_selected',
      currency: 'KZT',
      currencySymbol: '₸',
      minorUnitDecimals: 0,
      estimatedKm: 7.2,
      estimatedMin: 18,
      paymentMethod: 'cash',
      comment: null,
      assignedAt: '2026-12-16T08:01:00.000Z',
      startedAt: '2026-12-16T08:05:00.000Z',
      serviceName: 'Алматы Такси',
      tariffName: 'Стандарт',
    });

    expect(order.clientPhone).toBeNull();
    expect(order.isBidding).toBe(true);
    expect(order.agreedPrice).toBe(1500);
    expect(order.finalPrice).toBe(1500);
    expect(order.currencySymbol).toBe('₸');
  });

  it('разбирает ответы placeBidResponseSchema и withdrawBidResponseSchema', () => {
    const placed = placeBidResponseSchema.parse({
      data: {
        bid: {
          id: 'b-1',
          bidType: 'accept_client_price',
          price: 280,
          revision: 1,
          expiresAt: '2026-12-16T08:02:00.000Z',
          orderPriceVersion: 1,
        },
        activeBidsCount: 1,
        maxActiveBidsPerDriver: 3,
        serverTime: '2026-12-16T08:00:45.000Z',
      },
    });
    expect(placed.bid.id).toBe('b-1');
    expect(placed.activeBidsCount).toBe(1);

    const withdrawn = withdrawBidResponseSchema.parse({
      data: {
        bidId: 'b-1',
        status: 'withdrawn_by_driver',
        activeBidsCount: 0,
      },
    });
    expect(withdrawn.status).toBe('withdrawn_by_driver');
    expect(withdrawn.activeBidsCount).toBe(0);
  });
});

describe('Биржа заказов HQ-024 (обратная совместимость и приватность)', () => {
  it('старый ответ AvailableOrder и CurrentOrder без полей Биржи парсится с безопасными дефолтами', () => {
    const avail = availableOrderSchema.parse({
      id: 'legacy-1',
      orderNumber: 77,
      pickupAddress: 'ул. Советская, 5',
      pickupLat: 55.7,
      pickupLng: 37.6,
      dropoffAddress: 'ул. Пушкина, 12',
      dropoffLat: 55.72,
      dropoffLng: 37.65,
      estimatedPrice: 300,
      estimatedKm: 4.5,
      paymentMethod: 'cash',
      comment: null,
      scheduledAt: null,
      serviceName: 'Своя служба',
      tariffName: 'Эконом',
      stopsCount: 0,
      distanceToPickup: 1.1,
    });

    expect(avail.isExchangeOrder).toBe(false);
    expect(avail.exchangeMaskedContact).toBe(false);
    expect(avail.exchangeBlindLabel).toBeNull();
    expect(avail.exchangeAgentFee).toBeNull();
    expect(avail.exchangeDriverSubsidy).toBeNull();
    expect(avail.exchangeNetPayout).toBeNull();
    expect(avail.exchangeCashToCollect).toBeNull();
    expect(avail.effectivePerKm).toBeNull();
    expect(avail.exchangePaymentMethod).toBeNull();
    expect(avail.serviceName).toBe('Своя служба');

    const cur = currentOrderSchema.parse({
      id: 'legacy-cur-1',
      orderNumber: 78,
      status: 'assigned',
      clientPhone: '+79991112233',
      clientName: 'Анна',
      pickupAddress: 'ул. Советская, 5',
      pickupLat: 55.7,
      pickupLng: 37.6,
      pickupEntrance: '1',
      pickupNote: null,
      dropoffAddress: 'ул. Пушкина, 12',
      dropoffLat: 55.72,
      dropoffLng: 37.65,
      dropoffEntrance: null,
      dropoffNote: null,
      estimatedPrice: 300,
      estimatedKm: 4.5,
      estimatedMin: 12,
      paymentMethod: 'cash',
      comment: null,
      assignedAt: '2026-12-19T08:00:00.000Z',
      startedAt: null,
      serviceName: 'Своя служба',
      tariffName: 'Эконом',
    });

    expect(cur.isExchangeOrder).toBe(false);
    expect(cur.exchangeMaskedContact).toBe(false);
    expect(cur.clientPhone).toBe('+79991112233');
  });

  it('разбирает payload Биржи с exchangeDriverSubsidy и защищает PII (clientPhone / serviceName)', () => {
    const avail = availableOrderSchema.parse({
      id: 'exch-offer-1',
      orderNumber: 901,
      pickupAddress: 'ул. Ленина, 1',
      pickupLat: 55.75,
      pickupLng: 37.61,
      dropoffAddress: 'Вокзал',
      dropoffLat: 55.77,
      dropoffLng: 37.66,
      estimatedPrice: 250,
      estimatedKm: 6,
      paymentMethod: 'cash',
      comment: null,
      scheduledAt: null,
      serviceName: 'Чужая служба (не должно пройти)',
      tariffName: null,
      stopsCount: 0,
      distanceToPickup: 1.4,
      isExchangeOrder: true,
      exchangeBlindLabel: '★4.9',
      exchangeAgentFee: 25,
      exchangeDriverSubsidy: 150,
      exchangeNetPayout: 225,
      exchangeCashToCollect: 100,
      exchangeMaskedContact: true,
      effectivePerKm: 41.7,
      exchangePaymentMethod: 'cash',
      currency: 'RUB',
    });

    expect(avail.isExchangeOrder).toBe(true);
    expect(avail.exchangeBlindLabel).toBe('★4.9');
    expect(avail.exchangeAgentFee).toBe(25);
    expect(avail.exchangeDriverSubsidy).toBe(150);
    expect(avail.exchangeNetPayout).toBe(225);
    expect(avail.exchangeCashToCollect).toBe(100);
    expect(avail.exchangeMaskedContact).toBe(true);
    expect(avail.effectivePerKm).toBe(41.7);
    expect(avail.exchangePaymentMethod).toBe('cash');
    expect(avail.serviceName).toBeNull();

    const cur = currentOrderSchema.parse({
      id: 'exch-cur-1',
      orderNumber: 902,
      status: 'assigned',
      clientPhone: '+79995554433',
      clientName: null,
      pickupAddress: 'ул. Ленина, 1',
      pickupLat: 55.75,
      pickupLng: 37.61,
      pickupEntrance: null,
      pickupNote: null,
      dropoffAddress: 'Вокзал',
      dropoffLat: 55.77,
      dropoffLng: 37.66,
      dropoffEntrance: null,
      dropoffNote: null,
      estimatedPrice: 250,
      estimatedKm: 6,
      estimatedMin: 15,
      paymentMethod: 'card',
      comment: null,
      assignedAt: '2026-12-19T08:00:00.000Z',
      startedAt: null,
      serviceName: 'Чужая служба',
      tariffName: null,
      isExchangeOrder: true,
      exchangeMaskedContact: true,
      exchangeBlindLabel: '★4.9',
      exchangePaymentMethod: 'card_sender',
    });

    expect(cur.clientPhone).toBeNull();
    expect(cur.serviceName).toBeNull();
    expect(cur.exchangeMaskedContact).toBe(true);
    expect(cur.exchangePaymentMethod).toBe('card_sender');
  });

  it('exchangeCallResponseSchema поддерживает both dialTarget и virtualDid', () => {
    const didPin = exchangeCallResponseSchema.parse({
      success: true,
      mode: 'did_pin',
      bridgeId: 'b-1',
      dialTarget: '+74950001122',
      pinCode: '5678',
      status: 'ready',
    });
    expect(didPin.virtualDid).toBe('+74950001122');
    expect(didPin.pinCode).toBe('5678');

    const sip = exchangeCallResponseSchema.parse({
      mode: 'two_leg_sip_b2bua',
      bridgeId: 'b-2',
      status: 'requested',
    });
    expect(sip.mode).toBe('two_leg_sip_b2bua');
    expect(sip.virtualDid).toBeNull();
  });
});
