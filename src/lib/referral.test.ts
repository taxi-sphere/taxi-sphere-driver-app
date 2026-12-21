/**
 * @file: src/lib/referral.test.ts
 * @description:
 *   Unit-тесты чистых схем и хелперов реферальной программы водителя (HQ-035B-driver).
 * @dependencies: vitest, ./referral
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REFERRAL_POSTER_PATH,
  ReferralUnavailableError,
  buildReferralConditionItems,
  buildReferralShareMessage,
  computeProgressRatio,
  driverReferralSchema,
  formatOrdersGoalProgress,
  getInvitedDriverStatus,
  getMonthlyCapProgress,
  isReferralUnavailableError,
  isValidSvgPayload,
  resolvePosterRequestPath,
  sanitizeFileNameSegment,
} from '@/lib/referral';

describe('driverReferralSchema — мягкий парсинг ответа backend v1.124.0', () => {
  it('разбирает полный ответ сервера', () => {
    const parsed = driverReferralSchema.parse({
      code: 'D1042',
      referralUrl: 'https://example.org/app?ref=D1042',
      posterUrl: '/api/v1/driver/referral/poster',
      currencySymbol: '₸',
      offerLabel: 'Скидка 500 ₸ на первую поездку',
      settings: {
        driverToClient: {
          enabled: true,
          clientWelcomeDiscountType: 'fixed',
          clientWelcomeDiscount: 500,
          driverOneTimeBonus: 300,
          driverPercentShare: 5,
          percentShareMonths: 3,
        },
        driverToDriver: {
          enabled: true,
          requiredOrders: 10,
          referrerBonus: 2000,
          newDriverBonus: 700,
          milestone2Orders: 30,
          milestone2Bonus: 3000,
        },
        monthlyCapPerReferrer: 15000,
        creditCommissionOnly: true,
      },
      stats: {
        clientsReferred: 12,
        driversReferred: 3,
        earnedThisMonth: 4500,
        earnedTotal: 19200,
        monthlyCap: 15000,
      },
      invitedDrivers: [
        {
          id: 'attr-1',
          name: 'Иванов Иван (07)',
          completedTripsCount: 7,
          requiredOrders: 10,
          qualified: false,
          fraudFlag: false,
          createdAt: '2026-12-10T08:00:00.000Z',
        },
      ],
    });

    expect(parsed.code).toBe('D1042');
    expect(parsed.currencySymbol).toBe('₸');
    expect(parsed.settings.driverToClient.driverOneTimeBonus).toBe(300);
    expect(parsed.settings.driverToDriver.newDriverBonus).toBe(700);
    expect(parsed.settings.creditCommissionOnly).toBe(true);
    expect(parsed.stats.earnedThisMonth).toBe(4500);
    expect(parsed.invitedDrivers).toHaveLength(1);
  });

  it('безопасно подставляет значения по умолчанию для неполного ответа', () => {
    const parsed = driverReferralSchema.parse({
      code: 'D2001',
      offerLabel: null,
      settings: {
        driverToClient: {
          enabled: true,
          clientWelcomeDiscountType: 'unexpected_value',
        },
      },
      invitedDrivers: [
        { id: '', name: 'Без ID' },
        { id: 'attr-2', name: null, completedTripsCount: null, requiredOrders: null },
      ],
    });

    expect(parsed.code).toBe('D2001');
    expect(parsed.offerLabel).toBeNull();
    expect(parsed.posterUrl).toBe('/api/v1/driver/referral/poster');
    expect(parsed.currencySymbol).toBe('₽');
    expect(parsed.settings.driverToClient.clientWelcomeDiscountType).toBe('fixed');
    expect(parsed.settings.driverToDriver.enabled).toBe(false);
    expect(parsed.stats.clientsReferred).toBe(0);
    expect(parsed.invitedDrivers).toHaveLength(1);
    expect(parsed.invitedDrivers[0]?.name).toBe('Водитель');
  });

  it('отклоняет ответ, который не является объектом', () => {
    expect(driverReferralSchema.safeParse(null).success).toBe(false);
    expect(driverReferralSchema.safeParse('oops').success).toBe(false);
  });
});

describe('прогресс и статусы приглашённых водителей', () => {
  it('computeProgressRatio ограничивает значение диапазоном [0, 1]', () => {
    expect(computeProgressRatio(7, 10)).toBe(0.7);
    expect(computeProgressRatio(15, 10)).toBe(1);
    expect(computeProgressRatio(-2, 10)).toBe(0);
    expect(computeProgressRatio(5, 0)).toBe(0);
    expect(computeProgressRatio(Number.NaN, 10)).toBe(0);
  });

  it('getMonthlyCapProgress считает лимит и флаг превышения', () => {
    expect(getMonthlyCapProgress(500, 0)).toEqual({
      hasCap: false,
      ratio: 0,
      capped: false,
      remaining: 0,
    });
    expect(getMonthlyCapProgress(3000, 10000)).toEqual({
      hasCap: true,
      ratio: 0.3,
      capped: false,
      remaining: 7000,
    });
    expect(getMonthlyCapProgress(12000, 10000)).toEqual({
      hasCap: true,
      ratio: 1,
      capped: true,
      remaining: 0,
    });
  });

  it('formatOrdersGoalProgress корректно склоняет слово заказ', () => {
    expect(formatOrdersGoalProgress(7, 10)).toBe('7 из 10 заказов');
    expect(formatOrdersGoalProgress(1, 1)).toBe('1 из 1 заказа');
    expect(formatOrdersGoalProgress(4, 21)).toBe('4 из 21 заказа');
    expect(formatOrdersGoalProgress(3, 11)).toBe('3 из 11 заказов');
    expect(formatOrdersGoalProgress(5, 0)).toBe('Выполнено: 5 заказов');
  });

  it('getInvitedDriverStatus различает проверку, начисление и выполнение', () => {
    const base = {
      id: '1',
      name: 'Петров',
      completedTripsCount: 7,
      requiredOrders: 10,
      qualified: false,
      fraudFlag: false,
      createdAt: '2026-12-10T00:00:00.000Z',
    };

    expect(getInvitedDriverStatus(base)).toMatchObject({
      label: 'Выполняет заказы',
      tone: 'neutral',
      progressText: '7 из 10 заказов',
      ratio: 0.7,
    });
    expect(getInvitedDriverStatus({ ...base, qualified: true, completedTripsCount: 10 })).toMatchObject({
      label: 'Премия начислена',
      tone: 'success',
      ratio: 1,
    });
    expect(getInvitedDriverStatus({ ...base, qualified: true, fraudFlag: true })).toMatchObject({
      label: 'На проверке',
      tone: 'warning',
    });
  });
});

describe('текст рассылки и условия программы', () => {
  it('buildReferralShareMessage формирует короткое сообщение с оффером и без него', () => {
    expect(
      buildReferralShareMessage({
        code: 'D1042',
        referralUrl: 'https://example.org/app?ref=D1042',
        offerLabel: 'Скидка 10% на первую поездку',
      }),
    ).toBe(
      'Заказывайте такси по моей ссылке: Скидка 10% на первую поездку.\nКод: D1042\nhttps://example.org/app?ref=D1042',
    );

    expect(
      buildReferralShareMessage({
        code: 'D1042',
        referralUrl: 'https://example.org/app?ref=D1042',
        offerLabel: null,
      }),
    ).toBe(
      'Присоединяйтесь к такси по моему приглашению.\nКод: D1042\nhttps://example.org/app?ref=D1042',
    );
  });

  it('buildReferralConditionItems включает только активные направления с нужной валютой', () => {
    const bothDisabled = buildReferralConditionItems(
      {
        driverToClient: {
          enabled: false,
          clientWelcomeDiscountType: 'fixed',
          clientWelcomeDiscount: 100,
          driverOneTimeBonus: 200,
          driverPercentShare: 0,
          percentShareMonths: 0,
        },
        driverToDriver: {
          enabled: false,
          requiredOrders: 10,
          referrerBonus: 1500,
          newDriverBonus: 500,
          milestone2Orders: 0,
          milestone2Bonus: 0,
        },
        monthlyCapPerReferrer: 0,
        creditCommissionOnly: false,
      },
      '₸',
    );
    expect(bothDisabled).toEqual([]);

    const enabled = buildReferralConditionItems(
      {
        driverToClient: {
          enabled: true,
          clientWelcomeDiscountType: 'percent',
          clientWelcomeDiscount: 15,
          driverOneTimeBonus: 500,
          driverPercentShare: 3,
          percentShareMonths: 6,
        },
        driverToDriver: {
          enabled: true,
          requiredOrders: 10,
          referrerBonus: 2000,
          newDriverBonus: 700,
          milestone2Orders: 30,
          milestone2Bonus: 3500,
        },
        monthlyCapPerReferrer: 0,
        creditCommissionOnly: false,
      },
      '₸',
      0,
    );

    expect(enabled).toHaveLength(2);
    expect(enabled[0]?.lines).toEqual([
      'Скидка клиенту на первую поездку: 15%',
      'Ваш разовый бонус: 500 ₸',
      'Процент с поездок клиента: 3% (6 мес.)',
    ]);
    expect(enabled[1]?.lines).toEqual([
      'Нужно выполнить: 10 заказов',
      'Ваша премия: 2000 ₸',
      'Бонус новому водителю: 700 ₸',
      '2-й этап (30 заказов): 3500 ₸',
    ]);
  });
});

describe('постер и обработка ошибок 404/501', () => {
  it('resolvePosterRequestPath нормализует относительный путь и отклоняет внешние URL', () => {
    expect(resolvePosterRequestPath('/api/v1/driver/referral/poster')).toBe(
      'driver/referral/poster',
    );
    expect(resolvePosterRequestPath('driver/referral/poster')).toBe('driver/referral/poster');
    expect(resolvePosterRequestPath('')).toBe(DEFAULT_REFERRAL_POSTER_PATH);
    expect(resolvePosterRequestPath('https://evil.example/steal')).toBe(
      DEFAULT_REFERRAL_POSTER_PATH,
    );
    expect(resolvePosterRequestPath('//evil.example/steal')).toBe(DEFAULT_REFERRAL_POSTER_PATH);
  });

  it('sanitizeFileNameSegment убирает небезопасные символы', () => {
    expect(sanitizeFileNameSegment('../D1042/a')).toBe('D1042a');
    expect(sanitizeFileNameSegment('   ')).toBe('code');
  });

  it('isValidSvgPayload принимает SVG и отклоняет HTML', () => {
    expect(isValidSvgPayload('<?xml version="1.0"?><svg viewBox="0 0 10 10"></svg>')).toBe(true);
    expect(isValidSvgPayload('<html><body>404</body></html>')).toBe(false);
    expect(isValidSvgPayload('')).toBe(false);
  });

  it('isReferralUnavailableError определяет ReferralUnavailableError и HTTP 404/501', () => {
    expect(isReferralUnavailableError(new ReferralUnavailableError(404))).toBe(true);
    expect(isReferralUnavailableError({ response: { status: 404 } })).toBe(true);
    expect(isReferralUnavailableError({ response: { status: 501 } })).toBe(true);
    expect(isReferralUnavailableError({ response: { status: 500 } })).toBe(false);
    expect(isReferralUnavailableError(new Error('network'))).toBe(false);
  });
});
