/**
 * @file: src/schemas/payout.schema.ts
 * @description:
 *   Zod-схемы ответа `GET /api/v1/driver/payout` с поддержкой резерва вывода
 *   и бонусов на комиссию (`service v1.126.0+`) и 100% обратной совместимостью
 *   со старыми серверами.
 *
 *   Числовые поля `PayoutRequest` (`amount`, `commission`, `netAmount`)
 *   принимают как JSON-число, так и строку (Prisma `Decimal`).
 * @dependencies: zod
 */

import { z } from 'zod';

const decimalNumberSchema = z
  .union([z.number(), z.string().refine((s) => s.trim().length > 0)])
  .transform((v) => Number(v))
  .refine((v) => Number.isFinite(v), { message: 'Expected finite number' });

export const payoutMethodSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  description: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  minAmount: decimalNumberSchema,
  maxAmount: decimalNumberSchema,
  commission: decimalNumberSchema,
});

export const payoutRequestSchema = z.object({
  id: z.string(),
  amount: decimalNumberSchema,
  commission: decimalNumberSchema,
  netAmount: decimalNumberSchema,
  status: z.string(),
  requisites: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  createdAt: z.string(),
  payoutMethod: z.object({ name: z.string() }),
});

export const payoutDataSchema = z.object({
  balance: z.number().finite(),
  /** Доступно к выводу прямо сейчас (service v1.126.0+, `nullish` для старых серверов). */
  withdrawableBalance: z.number().finite().nullish(),
  /** Бонусы, доступные только на оплату комиссии (service v1.126.0+). */
  commissionOnlyBonus: z.number().finite().nullish(),
  /** Сумма активных заявок на вывод в обработке (service v1.126.0+). */
  pendingPayoutsAmount: z.number().finite().nullish(),
  currency: z.string().nullish(),
  currencySymbol: z.string().nullish(),
  minorUnitDecimals: z.number().int().min(0).max(4).nullish(),
  methods: z.array(payoutMethodSchema).default([]),
  requests: z.array(payoutRequestSchema).default([]),
});

export type PayoutMethod = z.infer<typeof payoutMethodSchema>;
export type PayoutRequest = z.infer<typeof payoutRequestSchema>;
export type PayoutData = z.infer<typeof payoutDataSchema>;
