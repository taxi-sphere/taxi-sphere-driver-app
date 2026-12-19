/**
 * @file: src/lib/exchange.test.ts
 * @description:
 *   Unit-тесты логики Биржи заказов (HQ-024 Этап 3) для `driver-app`:
 *   - нейтральная строка «Слепой биржи» без раскрытия чужой службы;
 *   - мультивалютный расчёт экономики и разбивки доплаты (`exchangeDriverSubsidy`);
 *   - распознавание гонки 409 и мгновенное удаление карточки из списка;
 *   - маршрутизация защищённого звонка (`two_leg_sip_b2bua` / `did_pin`) без
 *     fallback на сырой номер телефона клиента;
 *   - личные фильтры водителя по Бирже и краткая сводка для настроек.
 * @dependencies: vitest, ./exchange
 * @created: 2026-12-19
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXCHANGE_FILTERS,
  EXCHANGE_ALREADY_TAKEN_MESSAGE,
  EXCHANGE_CALL_CONNECTING_MESSAGE,
  EXCHANGE_CHAT_ONLY_MESSAGE,
  buildExchangeCallTarget,
  executeExchangeCall,
  filterOutOrderById,
  formatExchangeBlindHeader,
  formatExchangeEconomics,
  formatExchangeFiltersSummary,
  isOrderTakenConflictError,
  matchesExchangeFilters,
  normalizeExchangeFilters,
  parsePositiveLimitInput,
} from './exchange';

describe('formatExchangeBlindHeader', () => {
  it('формирует нейтральную строку для наличных и безнала без имени чужой службы', () => {
    expect(
      formatExchangeBlindHeader({
        exchangeBlindLabel: '★4.9',
        paymentMethod: 'cash',
      }),
    ).toBe('Биржа · ★4.9 · Наличные');

    expect(
      formatExchangeBlindHeader({
        exchangeBlindLabel: '★4.9',
        exchangePaymentMethod: 'card_sender',
        paymentMethod: 'card',
      }),
    ).toBe('Биржа · ★4.9 · Безнал Биржи');
  });

  it('не дублирует префикс и оплату, если они уже присутствуют в blindLabel', () => {
    expect(
      formatExchangeBlindHeader({
        exchangeBlindLabel: 'Биржа · Надёжный партнёр · ★4.8 · Безнал Биржи',
        exchangePaymentMethod: 'card_sender',
      }),
    ).toBe('Биржа · Надёжный партнёр · ★4.8 · Безнал Биржи');
  });

  it('использует рейтинг надёжности как fallback, если blindLabel пуст', () => {
    expect(
      formatExchangeBlindHeader({
        exchangeBlindLabel: null,
        exchangeSenderTrust: 96,
        paymentMethod: 'bonus',
      }),
    ).toBe('Биржа · ★4.8 · Бонусы Биржи');
  });
});

describe('formatExchangeEconomics', () => {
  it('показывает прозрачную разбивку промо-доплаты (RUB)', () => {
    const econ = formatExchangeEconomics({
      isExchangeOrder: true,
      exchangeBaseFare: 250,
      exchangeCashToCollect: 100,
      exchangeDriverSubsidy: 150,
      exchangeAgentFee: 0,
      exchangeNetPayout: 250,
      effectivePerKm: 41.7,
      currency: 'RUB',
    });

    expect(econ.netPayoutText).toBe('250 ₽');
    expect(econ.subsidyBreakdownText).toBe('250 ₽ · 100 ₽ клиент + 150 ₽ доплата');
    expect(econ.perKmText).toBe('41.7 ₽/км');
    expect(econ.metaLineText).toBe('41.7 ₽/км');
  });

  it('показывает чистую выплату после агентских и ₽/км (RUB)', () => {
    const econ = formatExchangeEconomics({
      isExchangeOrder: true,
      exchangeBaseFare: 400,
      exchangeCashToCollect: 400,
      exchangeDriverSubsidy: 0,
      exchangeAgentFee: 40,
      exchangeNetPayout: 360,
      effectivePerKm: 39.4,
      currency: 'RUB',
    });

    expect(econ.netPayoutText).toBe('360 ₽');
    expect(econ.subsidyBreakdownText).toBeNull();
    expect(econ.metaLineText).toBe('Чистыми 360 ₽ (агент -40 ₽) · 39.4 ₽/км');
  });

  it('корректно форматирует суммы в USD и KZT через formatMoney', () => {
    const usd = formatExchangeEconomics({
      isExchangeOrder: true,
      exchangeBaseFare: 12.5,
      exchangeCashToCollect: 5,
      exchangeDriverSubsidy: 7.5,
      exchangeAgentFee: 1.25,
      exchangeNetPayout: 11.25,
      effectivePerKm: 2.5,
      currency: 'USD',
    });
    expect(usd.netPayoutText).toBe('11.25 $');
    expect(usd.subsidyBreakdownText).toBe('12.50 $ · 5.00 $ клиент + 7.50 $ доплата');
    expect(usd.metaLineText).toBe('Чистыми 11.25 $ (агент -1.25 $) · 2.50 $/км');

    const kzt = formatExchangeEconomics({
      isExchangeOrder: true,
      exchangeBaseFare: 2000,
      exchangeCashToCollect: 1200,
      exchangeDriverSubsidy: 800,
      exchangeAgentFee: 200,
      exchangeNetPayout: 1800,
      effectivePerKm: 250,
      currency: 'KZT',
    });
    expect(kzt.netPayoutText).toBe('1800 ₸');
    expect(kzt.subsidyBreakdownText).toBe('2000 ₸ · 1200 ₸ клиент + 800 ₸ доплата');
    expect(kzt.perKmText).toBe('250 ₸/км');
  });
});

describe('обработка гонки 409', () => {
  it('распознаёт HTTPError 409 и мгновенно удаляет карточку из списка', () => {
    const err409 = { name: 'HTTPError', message: 'Лот уже занят', response: { status: 409 } };
    const err500 = { name: 'HTTPError', message: 'Ошибка', response: { status: 500 } };

    expect(isOrderTakenConflictError(err409)).toBe(true);
    expect(isOrderTakenConflictError(err500)).toBe(false);
    expect(EXCHANGE_ALREADY_TAKEN_MESSAGE).toBe('Заказ уже забрал другой водитель');

    const remaining = filterOutOrderById(
      [{ id: 'offer-1' }, { id: 'local-2' }, { id: 'offer-3' }],
      'offer-1',
    );
    expect(remaining).toEqual([{ id: 'local-2' }, { id: 'offer-3' }]);
  });
});

describe('защищённый звонок Биржи (без fallback на tel:clientPhone)', () => {
  it('two_leg_sip_b2bua возвращает статус соединения без вызова openUrl', async () => {
    const openUrl = vi.fn();
    const requestBridge = vi.fn().mockResolvedValue({
      mode: 'two_leg_sip_b2bua',
      bridgeId: 'br-1',
      virtualDid: null,
      dialTarget: null,
      pinCode: null,
      status: 'requested',
    });

    const result = await executeExchangeCall('ord-ex-1', { requestBridge, openUrl });

    expect(requestBridge).toHaveBeenCalledWith('ord-ex-1');
    expect(openUrl).not.toHaveBeenCalled();
    expect(result).toEqual({
      kind: 'callback_connecting',
      message: EXCHANGE_CALL_CONNECTING_MESSAGE,
    });
  });

  it('did_pin открывает tel:${virtualDid},${pinCode}# (поддерживает virtualDid и dialTarget)', async () => {
    const openUrl = vi.fn();
    const requestBridge = vi.fn().mockResolvedValue({
      mode: 'did_pin',
      bridgeId: 'br-2',
      virtualDid: '+7 (495) 000-11-22',
      dialTarget: null,
      pinCode: '4829',
      status: 'ready',
    });

    const result = await executeExchangeCall('ord-ex-2', { requestBridge, openUrl });

    expect(openUrl).toHaveBeenCalledWith('tel:+74950001122,4829#');
    expect(result.kind).toBe('dial_did_pin');

    const aliasTarget = buildExchangeCallTarget({
      mode: 'did_pin',
      bridgeId: 'br-3',
      virtualDid: null,
      dialTarget: '+74959998877',
      pinCode: '1234',
      status: 'ready',
    });
    expect(aliasTarget).toEqual({
      kind: 'dial_did_pin',
      telUrl: 'tel:+74959998877,1234#',
      virtualDid: '+74959998877',
      pinCode: '1234',
    });
  });

  it('при ошибке моста или отсутствии PIN возвращает chat_only и не вызывает openUrl', async () => {
    const openUrl = vi.fn();
    const requestBridge = vi
      .fn()
      .mockRejectedValue(new Error('Request failed with status code 503: https://api.example/x'));

    const result = await executeExchangeCall('ord-ex-3', { requestBridge, openUrl });
    expect(openUrl).not.toHaveBeenCalled();
    expect(result).toEqual({
      kind: 'chat_only',
      message: EXCHANGE_CHAT_ONLY_MESSAGE,
    });

    const missingPin = buildExchangeCallTarget({
      mode: 'did_pin',
      bridgeId: 'br-4',
      virtualDid: '+74950001122',
      dialTarget: null,
      pinCode: null,
      status: 'ready',
    });
    expect(missingPin).toEqual({
      kind: 'chat_only',
      message: EXCHANGE_CHAT_ONLY_MESSAGE,
    });
  });
});

describe('личные фильтры Биржи водителя', () => {
  const localOrder = {
    isExchangeOrder: false,
    estimatedPrice: 120,
    distanceToPickup: 15,
    paymentMethod: 'cash' as const,
  };
  const exchangeOrder = {
    isExchangeOrder: true,
    exchangeBaseFare: 250,
    exchangeNetPayout: 225,
    distanceToPickup: 3.2,
    exchangePaymentMethod: 'card_sender',
    paymentMethod: 'card' as const,
  };

  it('не скрывает обычные заказы своей службы даже при выключенной Бирже', () => {
    expect(matchesExchangeFilters(localOrder, { ...DEFAULT_EXCHANGE_FILTERS, enabled: false })).toBe(
      true,
    );
    expect(
      matchesExchangeFilters(exchangeOrder, { ...DEFAULT_EXCHANGE_FILTERS, enabled: false }),
    ).toBe(false);
  });

  it('фильтрует по минимальному чеку, максимальному радиусу подачи и способу оплаты', () => {
    expect(matchesExchangeFilters(exchangeOrder, DEFAULT_EXCHANGE_FILTERS)).toBe(true);
    expect(
      matchesExchangeFilters(exchangeOrder, {
        ...DEFAULT_EXCHANGE_FILTERS,
        minCheck: 300,
      }),
    ).toBe(false);
    expect(
      matchesExchangeFilters(exchangeOrder, {
        ...DEFAULT_EXCHANGE_FILTERS,
        maxPickupKm: 2.5,
      }),
    ).toBe(false);
    expect(
      matchesExchangeFilters(exchangeOrder, {
        ...DEFAULT_EXCHANGE_FILTERS,
        allowedPaymentMethods: ['cash'],
      }),
    ).toBe(false);
    expect(
      matchesExchangeFilters(exchangeOrder, {
        ...DEFAULT_EXCHANGE_FILTERS,
        minCheck: 250,
        maxPickupKm: 5,
        allowedPaymentMethods: ['cash', 'card'],
      }),
    ).toBe(true);
  });

  it('нормализует неполные/некорректные значения и формирует краткую сводку', () => {
    expect(normalizeExchangeFilters({ minCheck: -10, maxPickupKm: Number.NaN })).toEqual({
      enabled: true,
      minCheck: null,
      maxPickupKm: null,
      allowedPaymentMethods: ['cash', 'card', 'bonus'],
    });
    expect(parsePositiveLimitInput('')).toBeNull();
    expect(parsePositiveLimitInput('5,5')).toBe(5.5);
    expect(parsePositiveLimitInput('0')).toBeNull();

    expect(
      formatExchangeFiltersSummary(
        {
          enabled: true,
          minCheck: 200,
          maxPickupKm: 5,
          allowedPaymentMethods: ['cash', 'card', 'bonus'],
        },
        '₽',
      ),
    ).toBe('Вкл · от 200 ₽ · до 5 км');

    expect(
      formatExchangeFiltersSummary(
        { ...DEFAULT_EXCHANGE_FILTERS, enabled: false },
        '₽',
      ),
    ).toBe('Выкл');

    expect(
      formatExchangeFiltersSummary(
        {
          enabled: true,
          minCheck: 1500,
          maxPickupKm: null,
          allowedPaymentMethods: ['cash'],
        },
        '₸',
      ),
    ).toBe('Вкл · от 1500 ₸ · нал');
  });
});
