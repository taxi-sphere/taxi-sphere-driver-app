/**
 * @file: src/api/orders.api.test.ts
 * @description:
 *   Unit-тесты API-методов торгов в orders.api:
 *   - getBiddingOrders -> GET /api/v1/driver/orders/bidding
 *   - placeOrUpdateBid -> POST /api/v1/driver/orders/:id/bids
 *   - withdrawBid -> DELETE /api/v1/driver/orders/:id/bids/:bidId
 * @dependencies: vitest, ./orders.api
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
const apiDeleteMock = vi.fn();
const loggerErrorMock = vi.fn();

vi.mock('./client', () => ({
  apiGet: (...args: unknown[]) => apiGetMock(...args),
  apiPost: (...args: unknown[]) => apiPostMock(...args),
  apiDelete: (...args: unknown[]) => apiDeleteMock(...args),
}));

vi.mock('@/services/logger.service', () => ({
  driverLogger: {
    error: (...args: unknown[]) => loggerErrorMock(...args),
    warn: vi.fn(),
  },
}));

// eslint-disable-next-line import/first
import {
  getBiddingOrders,
  placeOrUpdateBid,
  requestExchangeCall,
  withdrawBid,
} from '@/api/orders.api';

describe('orders.api — торги (HQ-025)', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    apiDeleteMock.mockReset();
    loggerErrorMock.mockReset();
  });

  it('getBiddingOrders запрашивает GET driver/orders/bidding и разбирает ответ 4.2', async () => {
    apiGetMock.mockResolvedValue({
      data: {
        serverTime: '2026-12-17T08:00:20.000Z',
        activeBidsCount: 1,
        maxActiveBidsPerDriver: 3,
        orders: [
          {
            id: 'ord-1',
            orderNumber: 10452,
            tariffName: 'Эконом',
            pickupAddress: 'ул. Ленина, 15',
            pickupLat: 55.751,
            pickupLng: 37.618,
            dropoffAddress: 'пр. Мира, 88',
            dropoffLat: 55.792,
            dropoffLng: 37.634,
            distanceToPickupKm: 1.2,
            estimatedPickupMin: 4,
            estimatedKm: 6.4,
            estimatedMin: 15,
            paymentMethod: 'cash',
            comment: null,
            carOptions: [],
            clientPrice: 280,
            tariffEstimatedPrice: 340,
            currency: 'KZT',
            currencySymbol: '₸',
            minorUnitDecimals: 0,
            priceVersion: 1,
            biddingExpiresAt: '2026-12-17T08:03:00.000Z',
            counterStepPresets: [200, 500, 1000],
            allowFreePriceInput: true,
            minCounterPrice: 200,
            maxCounterPrice: 5000,
            myBid: null,
          },
        ],
      },
    });

    const res = await getBiddingOrders({ lat: 55.75, lng: 37.61 });

    expect(apiGetMock).toHaveBeenCalledWith('driver/orders/bidding', {
      searchParams: { lat: '55.75', lng: '37.61' },
    });
    expect(res.activeBidsCount).toBe(1);
    expect(res.orders).toHaveLength(1);
    expect(res.orders[0]?.currencySymbol).toBe('₸');
  });

  it('getBiddingOrders при невалидном ответе логирует и безопасно возвращает пустой список', async () => {
    apiGetMock.mockResolvedValue({ data: { orders: 'invalid' } });

    const res = await getBiddingOrders();
    expect(res.orders).toEqual([]);
    expect(loggerErrorMock).toHaveBeenCalledOnce();
  });

  it('placeOrUpdateBid отправляет POST driver/orders/:id/bids с price и etaMin', async () => {
    apiPostMock.mockResolvedValue({
      data: {
        bid: {
          id: 'bid-1',
          bidType: 'counter_offer',
          price: 330,
          revision: 1,
          expiresAt: '2026-12-17T08:01:35.000Z',
          orderPriceVersion: 1,
        },
        activeBidsCount: 1,
        maxActiveBidsPerDriver: 3,
        serverTime: '2026-12-17T08:00:25.000Z',
      },
    });

    const res = await placeOrUpdateBid('ord-1', {
      proposedPrice: 330,
      etaMin: 4,
      expectedPriceVersion: 1,
    });

    expect(apiPostMock).toHaveBeenCalledWith('driver/orders/ord-1/bids', {
      bidType: 'counter_offer',
      price: 330,
      etaMin: 4,
      expectedPriceVersion: 1,
    });
    expect(res.bid.price).toBe(330);
    expect(res.activeBidsCount).toBe(1);
  });

  it('placeOrUpdateBid поддерживает accept_client_price и отклоняет некорректную сумму до сети', async () => {
    await expect(placeOrUpdateBid('ord-1', { proposedPrice: 0 })).rejects.toThrow();
    expect(apiPostMock).not.toHaveBeenCalled();

    apiPostMock.mockResolvedValue({
      data: {
        bid: {
          id: 'bid-2',
          bidType: 'accept_client_price',
          price: 280,
          revision: 1,
          expiresAt: '2026-12-17T08:01:35.000Z',
          orderPriceVersion: 1,
        },
        activeBidsCount: 1,
        maxActiveBidsPerDriver: 3,
        serverTime: '2026-12-17T08:00:25.000Z',
      },
    });

    const res = await placeOrUpdateBid('ord-1', {
      bidType: 'accept_client_price',
      proposedPrice: 280,
    });
    expect(apiPostMock).toHaveBeenCalledWith('driver/orders/ord-1/bids', {
      bidType: 'accept_client_price',
      price: 280,
    });
    expect(res.bid.bidType).toBe('accept_client_price');
  });

  it('withdrawBid отправляет DELETE driver/orders/:id/bids/:bidId', async () => {
    apiDeleteMock.mockResolvedValue({
      data: {
        bidId: 'bid-1',
        status: 'withdrawn_by_driver',
        activeBidsCount: 0,
      },
    });

    const res = await withdrawBid('ord-1', 'bid-1');
    expect(apiDeleteMock).toHaveBeenCalledWith('driver/orders/ord-1/bids/bid-1');
    expect(res.bidId).toBe('bid-1');
    expect(res.activeBidsCount).toBe(0);
  });
});

describe('orders.api — Биржа заказов (HQ-024)', () => {
  beforeEach(() => {
    apiPostMock.mockReset();
    loggerErrorMock.mockReset();
  });

  it('requestExchangeCall вызывает POST driver/orders/:id/exchange-call с retry=0', async () => {
    apiPostMock.mockResolvedValue({
      success: true,
      mode: 'did_pin',
      bridgeId: 'br-10',
      virtualDid: '+74951112233',
      pinCode: '9042',
      status: 'ready',
    });

    const res = await requestExchangeCall('exch-ord-1');

    expect(apiPostMock).toHaveBeenCalledWith(
      'driver/orders/exch-ord-1/exchange-call',
      {},
      { retry: 0 },
    );
    expect(res.mode).toBe('did_pin');
    expect(res.virtualDid).toBe('+74951112233');
    expect(res.pinCode).toBe('9042');
  });

  it('requestExchangeCall отклоняет невалидный ответ без fallback на телефон', async () => {
    apiPostMock.mockResolvedValue({ mode: 'unknown_mode' });

    await expect(requestExchangeCall('exch-ord-2')).rejects.toThrow(
      'Связь доступна только в чате заказа',
    );
    expect(loggerErrorMock).toHaveBeenCalledOnce();
  });
});
