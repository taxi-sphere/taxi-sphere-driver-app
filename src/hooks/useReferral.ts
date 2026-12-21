/**
 * @file: src/hooks/useReferral.ts
 * @description:
 *   React Query хук загрузки реферальной программы водителя.
 *   Не повторяет запросы на 404/501 (старые серверы без HQ-035A).
 * @dependencies: @tanstack/react-query, @/api/referral.api, @/lib/referral
 */

import { useQuery } from '@tanstack/react-query';
import { getDriverReferral } from '@/api/referral.api';
import { isReferralUnavailableError } from '@/lib/referral';

export const DRIVER_REFERRAL_QUERY_KEY = ['driver', 'referral'] as const;

export function useDriverReferral() {
  return useQuery({
    queryKey: DRIVER_REFERRAL_QUERY_KEY,
    queryFn: getDriverReferral,
    staleTime: 60_000,
    retry: (failureCount, err) => !isReferralUnavailableError(err) && failureCount < 2,
  });
}
