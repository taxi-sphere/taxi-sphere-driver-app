/**
 * @file: src/schemas/balance.schema.test.ts
 * @description:
 *   Unit-тесты Zod-схем баланса и вывода средств (`withdrawableBalance`,
 *   `commissionOnlyBonus`, `pendingPayoutsAmount`), включая обратную
 *   совместимость со старыми серверами без этих полей.
 * @dependencies: vitest, ./balance.schema, ./payout.schema
 */

import { describe, expect, it } from 'vitest';
import {
  balanceTransactionsResponseSchema,
  resolveBalanceBreakdown,
} from '@/schemas/balance.schema';
import { payoutDataSchema } from '@/schemas/payout.schema';

describe('balanceTransactionsResponseSchema', () => {
  const baseTx = {
    id: 'tx-1',
    type: 'bonus',
    amount: 300,
    balanceBefore: 1000,
    balanceAfter: 1300,
    description: 'Реферальный бонус',
    orderId: null,
    orderNumber: null,
    createdAt: '2026-12-21T05:00:00.000Z',
  };

  it('парсит ответ нового сервера с резервом вывода и бонусами на комиссию', () => {
    const parsed = balanceTransactionsResponseSchema.parse({
      currentBalance: 1500,
      withdrawableBalance: 800,
      commissionOnlyBonus: 300,
      pendingPayoutsAmount: 400,
      currency: 'RUB',
      currencySymbol: '₽',
      minorUnitDecimals: 0,
      items: [baseTx],
      hasMore: false,
      nextCursor: null,
    });

    expect(parsed.currentBalance).toBe(1500);
    expect(parsed.withdrawableBalance).toBe(800);
    expect(parsed.commissionOnlyBonus).toBe(300);
    expect(parsed.pendingPayoutsAmount).toBe(400);
    expect(parsed.items).toHaveLength(1);
  });

  it('сохраняет обратную совместимость со старым сервером (поля отсутствуют или null)', () => {
    const legacy = balanceTransactionsResponseSchema.parse({
      currentBalance: 950,
      items: [
        {
          id: 'tx-legacy',
          type: 'order_deduction',
          amount: -50,
          balanceBefore: 1000,
          balanceAfter: 950,
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      hasMore: false,
    });

    expect(legacy.currentBalance).toBe(950);
    expect(legacy.withdrawableBalance).toBeUndefined();
    expect(legacy.commissionOnlyBonus).toBeUndefined();
    expect(legacy.pendingPayoutsAmount).toBeUndefined();
    expect(legacy.nextCursor).toBeNull();
    expect(legacy.items[0]?.description).toBeNull();

    const nullable = balanceTransactionsResponseSchema.parse({
      currentBalance: 950,
      withdrawableBalance: null,
      commissionOnlyBonus: null,
      pendingPayoutsAmount: null,
      items: [],
      hasMore: false,
      nextCursor: null,
    });

    expect(nullable.withdrawableBalance).toBeNull();
    expect(nullable.commissionOnlyBonus).toBeNull();
    expect(nullable.pendingPayoutsAmount).toBeNull();
  });

  it('отклоняет невалидные значения резерва (NaN / строка / Infinity)', () => {
    const bad = balanceTransactionsResponseSchema.safeParse({
      currentBalance: 1000,
      withdrawableBalance: '800',
      commissionOnlyBonus: Number.NaN,
      pendingPayoutsAmount: Number.POSITIVE_INFINITY,
      items: [],
      hasMore: false,
      nextCursor: null,
    });

    expect(bad.success).toBe(false);
  });
});

describe('payoutDataSchema', () => {
  const method = {
    id: 'm-1',
    name: 'СБП',
    type: 'card',
    description: 'По номеру телефона',
    minAmount: 100,
    maxAmount: 50000,
    commission: 0,
  };

  it('парсит ответ нового сервера и Prisma Decimal строки в заявках', () => {
    const parsed = payoutDataSchema.parse({
      balance: 2000,
      withdrawableBalance: 1200,
      commissionOnlyBonus: 500,
      pendingPayoutsAmount: 300,
      methods: [method],
      requests: [
        {
          id: 'r-1',
          amount: '300.00',
          commission: '15.00',
          netAmount: '285.00',
          status: 'pending',
          requisites: '+79001234567',
          createdAt: '2026-12-21T04:00:00.000Z',
          payoutMethod: { name: 'СБП' },
        },
      ],
    });

    expect(parsed.withdrawableBalance).toBe(1200);
    expect(parsed.commissionOnlyBonus).toBe(500);
    expect(parsed.pendingPayoutsAmount).toBe(300);
    expect(parsed.requests[0]?.amount).toBe(300);
    expect(parsed.requests[0]?.commission).toBe(15);
    expect(parsed.requests[0]?.netAmount).toBe(285);
  });

  it('парсит ответ старого сервера без новых полей', () => {
    const parsed = payoutDataSchema.parse({
      balance: 700,
      methods: [method],
      requests: [],
    });

    expect(parsed.balance).toBe(700);
    expect(parsed.withdrawableBalance).toBeUndefined();
    expect(parsed.commissionOnlyBonus).toBeUndefined();
    expect(parsed.pendingPayoutsAmount).toBeUndefined();
  });

  it('допускает null в новых полях', () => {
    const parsed = payoutDataSchema.parse({
      balance: 700,
      withdrawableBalance: null,
      commissionOnlyBonus: null,
      pendingPayoutsAmount: null,
      methods: [],
      requests: [],
    });

    expect(parsed.withdrawableBalance).toBeNull();
    expect(parsed.commissionOnlyBonus).toBeNull();
    expect(parsed.pendingPayoutsAmount).toBeNull();
  });

  it('отклоняет невалидную пустую строку Decimal в заявке', () => {
    const bad = payoutDataSchema.safeParse({
      balance: 700,
      methods: [method],
      requests: [
        {
          id: 'r-bad',
          amount: '   ',
          commission: 0,
          netAmount: 0,
          status: 'pending',
          createdAt: '2026-12-21T04:00:00.000Z',
          payoutMethod: { name: 'СБП' },
        },
      ],
    });

    expect(bad.success).toBe(false);
  });
});

describe('resolveBalanceBreakdown', () => {
  it('на старом сервере возвращает баланс без разбивки (в том числе отрицательный)', () => {
    expect(resolveBalanceBreakdown({ balance: 1200 })).toEqual({
      balance: 1200,
      withdrawableBalance: 1200,
      pendingPayoutsAmount: 0,
      commissionOnlyBonus: 0,
      hasBreakdown: false,
    });

    expect(
      resolveBalanceBreakdown({
        balance: -150,
        withdrawableBalance: null,
        commissionOnlyBonus: null,
        pendingPayoutsAmount: null,
      }),
    ).toEqual({
      balance: -150,
      withdrawableBalance: -150,
      pendingPayoutsAmount: 0,
      commissionOnlyBonus: 0,
      hasBreakdown: false,
    });
  });

  it('не показывает разбивку, если резерв и бонусы равны нулю', () => {
    expect(
      resolveBalanceBreakdown({
        balance: 1000,
        withdrawableBalance: 1000,
        commissionOnlyBonus: 0,
        pendingPayoutsAmount: 0,
      }),
    ).toEqual({
      balance: 1000,
      withdrawableBalance: 1000,
      pendingPayoutsAmount: 0,
      commissionOnlyBonus: 0,
      hasBreakdown: false,
    });
  });

  it('включает разбивку при pendingPayoutsAmount > 0 и/или commissionOnlyBonus > 0', () => {
    expect(
      resolveBalanceBreakdown({
        balance: 1500,
        withdrawableBalance: 800,
        commissionOnlyBonus: 300,
        pendingPayoutsAmount: 400,
      }),
    ).toEqual({
      balance: 1500,
      withdrawableBalance: 800,
      pendingPayoutsAmount: 400,
      commissionOnlyBonus: 300,
      hasBreakdown: true,
    });

    expect(
      resolveBalanceBreakdown({
        balance: 500,
        withdrawableBalance: 0,
        commissionOnlyBonus: 0,
        pendingPayoutsAmount: 500,
      }),
    ).toEqual({
      balance: 500,
      withdrawableBalance: 0,
      pendingPayoutsAmount: 500,
      commissionOnlyBonus: 0,
      hasBreakdown: true,
    });
  });
});
