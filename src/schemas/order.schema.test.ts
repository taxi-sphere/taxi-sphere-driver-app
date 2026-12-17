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
