/**
 * @file: src/api/payout.api.ts
 * @description: API для вывода средств.
 */

import { apiGet, apiPost } from './client';
import {
  payoutDataSchema,
  type PayoutData,
  type PayoutMethod,
  type PayoutRequest,
} from '@/schemas/payout.schema';

export type { PayoutData, PayoutMethod, PayoutRequest };

export async function getPayoutData(): Promise<PayoutData> {
  const res = await apiGet<{ data: unknown }>('driver/payout');
  return payoutDataSchema.parse(res.data);
}

export async function createPayoutRequest(data: {
  payoutMethodId: string;
  amount: number;
  requisites: string;
  comment?: string;
}): Promise<{ success: boolean }> {
  return apiPost<{ success: boolean }>('driver/payout', data);
}
