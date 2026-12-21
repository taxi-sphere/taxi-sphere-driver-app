/**
 * @file: src/schemas/balance.schema.ts
 * @description:
 *   Zod-схемы ответа `GET /api/v1/driver/balance-transactions` и чистая
 *   функция расчёта разбивки баланса (резерв заявок на вывод и бонусы
 *   только на комиссию, контракт `service v1.126.0`).
 *
 *   Модуль намеренно не импортирует react-native — безопасно используется
 *   в API, UI и unit-тестах Vitest.
 * @dependencies: zod
 */

import { z } from 'zod';

export const balanceTransactionTypeSchema = z.enum([
  'manual_deposit',
  'manual_withdrawal',
  'order_deduction',
  'shift_fee',
  'bonus',
  'penalty',
  'refund',
]);

export const balanceTransactionSchema = z.object({
  id: z.string(),
  type: balanceTransactionTypeSchema,
  amount: z.number().finite(),
  balanceBefore: z.number().finite(),
  balanceAfter: z.number().finite(),
  description: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  orderId: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  orderNumber: z
    .number()
    .nullish()
    .transform((v) => v ?? null),
  createdAt: z.string(),
});

export const balanceTransactionsResponseSchema = z.object({
  currentBalance: z.number().finite(),
  /** Доступно к выводу прямо сейчас (service v1.126.0+, `nullish` для старых серверов). */
  withdrawableBalance: z.number().finite().nullish(),
  /** Бонусы, доступные только на оплату комиссии (service v1.126.0+). */
  commissionOnlyBonus: z.number().finite().nullish(),
  /** Сумма активных заявок на вывод в обработке (service v1.126.0+). */
  pendingPayoutsAmount: z.number().finite().nullish(),
  currency: z.string().nullish(),
  currencySymbol: z.string().nullish(),
  minorUnitDecimals: z.number().int().min(0).max(4).nullish(),
  items: z.array(balanceTransactionSchema),
  hasMore: z.boolean(),
  nextCursor: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
});

export interface BalanceBreakdown {
  balance: number;
  withdrawableBalance: number;
  pendingPayoutsAmount: number;
  commissionOnlyBonus: number;
  hasBreakdown: boolean;
}

/**
 * Свести общий баланс и опциональные поля резерва к единому виду.
 * На старых серверах (без `withdrawableBalance`) возвращает исходный `balance`.
 */
export function resolveBalanceBreakdown(params: {
  balance: number;
  withdrawableBalance?: number | null;
  commissionOnlyBonus?: number | null;
  pendingPayoutsAmount?: number | null;
}): BalanceBreakdown {
  const balance = Number.isFinite(params.balance) ? params.balance : 0;
  const commissionOnlyBonus =
    typeof params.commissionOnlyBonus === 'number' &&
    Number.isFinite(params.commissionOnlyBonus) &&
    params.commissionOnlyBonus > 0
      ? params.commissionOnlyBonus
      : 0;
  const pendingPayoutsAmount =
    typeof params.pendingPayoutsAmount === 'number' &&
    Number.isFinite(params.pendingPayoutsAmount) &&
    params.pendingPayoutsAmount > 0
      ? params.pendingPayoutsAmount
      : 0;
  const withdrawableBalance =
    typeof params.withdrawableBalance === 'number' &&
    Number.isFinite(params.withdrawableBalance)
      ? Math.max(0, params.withdrawableBalance)
      : balance;

  return {
    balance,
    withdrawableBalance,
    pendingPayoutsAmount,
    commissionOnlyBonus,
    hasBreakdown: commissionOnlyBonus > 0 || pendingPayoutsAmount > 0,
  };
}
