/**
 * @file: src/lib/bidding.test.ts
 * @description:
 *   Тесты чистой логики торгов (HQ-025): таймеры с серверным сдвигом,
 *   шаги валют, валидация пользовательской цены, сообщения об ошибках и
 *   редьюсеры кэша для realtime Socket.IO обновлений.
 * @dependencies: vitest, @/lib/bidding
 */

import { describe, expect, it } from 'vitest';
import {
  biddingRemainingSec,
  clearBiddingOrderBidByIdCache,
  computeServerClockOffsetMs,
  defaultCounterSteps,
  describeBiddingError,
  removeBiddingOrderCache,
  resolveCounterSteps,
  setBiddingOrderMyBidCache,
  updateBiddingOrderPriceCache,
  upsertBiddingOrderCache,
  validateCustomBidPrice,
} from './bidding';
import type { BiddingOrder, BiddingOrdersResponse, DriverOrderBid } from '@/types/order';

function makeOrder(overrides: Partial<BiddingOrder> = {}): BiddingOrder {
  return {
    id: 'ord-1',
    orderNumber: 1001,
    isBidding: true,
    biddingStatus: 'bidding_open',
    tariffId: 't1',
    tariffName: 'Эконом',
    serviceName: 'Служба',
    cityLabel: null,
    pickupAddress: 'ул. Ленина, 15',
    pickupLat: 55.75,
    pickupLng: 37.61,
    pickupNote: null,
    dropoffAddress: 'пр. Мира, 88',
    dropoffLat: 55.79,
    dropoffLng: 37.63,
    dropoffNote: null,
    stopsCount: 0,
    stops: [],
    distanceToPickupKm: 1.2,
    estimatedPickupMin: 4,
    estimatedKm: 6.4,
    estimatedMin: 15,
    paymentMethod: 'cash',
    comment: null,
    carOptions: [],
    options: [],
    clientPrice: 280,
    clientOfferedPrice: 280,
    tariffEstimatedPrice: 340,
    agreedPrice: null,
    currency: 'RUB',
    currencySymbol: '₽',
    minorUnitDecimals: 0,
    priceVersion: 1,
    biddingExpiresAt: '2026-12-17T10:02:00.000Z',
    counterStepPresets: [20, 50, 100],
    counterSteps: [20, 50, 100],
    allowFreePriceInput: true,
    minCounterPrice: 240,
    maxCounterPrice: 1360,
    myBid: null,
    myActiveBid: null,
    ...overrides,
  };
}

function makeBid(overrides: Partial<DriverOrderBid> = {}): DriverOrderBid {
  return {
    id: 'bid-1',
    bidType: 'counter_offer',
    price: 330,
    revision: 1,
    expiresAt: '2026-12-17T10:01:15.000Z',
    orderPriceVersion: 1,
    etaMin: 4,
    status: 'active',
    createdAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

describe('таймеры торгов с учётом серверного времени', () => {
  it('учитывает сдвиг часов телефона относительно сервера', () => {
    const phoneNow = Date.parse('2026-12-17T09:50:00.000Z'); // телефон отстаёт на 10 мин
    const serverTime = '2026-12-17T10:00:00.000Z';
    const offset = computeServerClockOffsetMs(serverTime, phoneNow);
    expect(offset).toBe(600_000);

    // До истечения в 10:02:00 на сервере осталось ровно 120 секунд
    expect(biddingRemainingSec('2026-12-17T10:02:00.000Z', phoneNow, offset)).toBe(120);
  });

  it('не уходит в минус после истечения срока и при невалидной дате', () => {
    const now = Date.parse('2026-12-17T10:05:00.000Z');
    expect(biddingRemainingSec('2026-12-17T10:02:00.000Z', now, 0)).toBe(0);
    expect(biddingRemainingSec('broken', now, 0)).toBe(0);
  });
});

describe('шаги встречной цены и валидация своей цены', () => {
  it('подбирает дефолтные шаги под RUB / KZT / USD', () => {
    expect(defaultCounterSteps('RUB', 0)).toEqual([20, 50, 100]);
    expect(defaultCounterSteps('KZT', 0)).toEqual([200, 500, 1000]);
    expect(defaultCounterSteps('USD', 2)).toEqual([2, 5, 10]);
  });

  it('использует шаги заказа, а при пустых — дефолтные для валюты', () => {
    expect(
      resolveCounterSteps(
        makeOrder({ counterSteps: [30, 60, 120], counterStepPresets: [30, 60, 120] }),
      ),
    ).toEqual([30, 60, 120]);
    expect(
      resolveCounterSteps(
        makeOrder({
          currency: 'KZT',
          currencySymbol: '₸',
          counterSteps: [],
          counterStepPresets: [],
        }),
      ),
    ).toEqual([200, 500, 1000]);
  });

  it('проверяет ввод своей цены с учётом minorUnitDecimals и границ', () => {
    const rubOrder = makeOrder();
    expect(validateCustomBidPrice('350', rubOrder)).toEqual({ ok: true, price: 350 });
    expect(validateCustomBidPrice('350.5', rubOrder).ok).toBe(false);
    expect(validateCustomBidPrice('200', rubOrder)).toEqual({
      ok: false,
      message: 'Минимум 240 ₽',
    });
    expect(validateCustomBidPrice('2000', rubOrder)).toEqual({
      ok: false,
      message: 'Максимум 1360 ₽',
    });

    const usdOrder = makeOrder({
      currency: 'USD',
      currencySymbol: '$',
      minorUnitDecimals: 2,
      minCounterPrice: 5,
      maxCounterPrice: 100,
    });
    expect(validateCustomBidPrice('14,75', usdOrder)).toEqual({ ok: true, price: 14.75 });
    expect(validateCustomBidPrice('14.755', usdOrder).ok).toBe(false);
  });
});

describe('describeBiddingError', () => {
  it('распознаёт коды конфликтов торгов', () => {
    expect(describeBiddingError({ code: 'MAX_ACTIVE_BIDS_REACHED' })).toContain(
      'лимит активных ставок',
    );
    expect(describeBiddingError({ code: 'ORDER_NOT_SEARCHING' })).toContain(
      'уже закрыт',
    );
    expect(describeBiddingError({ code: 'PRICE_VERSION_CHANGED' })).toContain(
      'обновил цену',
    );
    expect(describeBiddingError({ code: 'DRIVER_BUSY' })).toContain('активный заказ');
    expect(describeBiddingError({ code: 'BID_RATE_LIMITED' })).toContain('Слишком частые');
  });
});

describe('редьюсеры кэша торгов для Socket.IO', () => {
  const initial: BiddingOrdersResponse = {
    serverTime: '2026-12-17T10:00:00.000Z',
    activeBidsCount: 1,
    maxActiveBidsPerDriver: 3,
    orders: [makeOrder({ id: 'ord-1', myBid: makeBid(), myActiveBid: makeBid() })],
  };

  it('добавляет новый лот в начало и обновляет существующий', () => {
    const added = upsertBiddingOrderCache(
      initial,
      makeOrder({ id: 'ord-2', orderNumber: 1002 }),
      '2026-12-17T10:00:10.000Z',
    );
    expect(added.orders.map((o) => o.id)).toEqual(['ord-2', 'ord-1']);
    expect(added.activeBidsCount).toBe(1);
  });

  it('обновляет цену клиента и возвращает предыдущую цену', () => {
    const { next, previousPrice } = updateBiddingOrderPriceCache(initial, {
      orderId: 'ord-1',
      clientPrice: 310,
      priceVersion: 2,
      biddingExpiresAt: '2026-12-17T10:04:00.000Z',
    });
    expect(previousPrice).toBe(280);
    expect(next?.orders[0]?.clientPrice).toBe(310);
    expect(next?.orders[0]?.priceVersion).toBe(2);
  });

  it('удаляет закрытый заказ и пересчитывает activeBidsCount', () => {
    const next = removeBiddingOrderCache(initial, 'ord-1');
    expect(next?.orders).toHaveLength(0);
    expect(next?.activeBidsCount).toBe(0);
  });

  it('устанавливает и снимает ставку водителя по orderId / bidId', () => {
    const noBidCache: BiddingOrdersResponse = {
      ...initial,
      activeBidsCount: 0,
      orders: [makeOrder({ id: 'ord-1' })],
    };
    const withBid = setBiddingOrderMyBidCache(noBidCache, 'ord-1', makeBid());
    expect(withBid?.activeBidsCount).toBe(1);
    expect(withBid?.orders[0]?.myActiveBid?.id).toBe('bid-1');

    const cleared = clearBiddingOrderBidByIdCache(withBid, 'ord-1', 'bid-1');
    expect(cleared?.activeBidsCount).toBe(0);
    expect(cleared?.orders[0]?.myBid).toBeNull();
  });
});
