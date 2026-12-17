/**
 * @file: src/hooks/useBiddingOrders.ts
 * @description:
 *   React Query хук ленты торгов (`GET /api/v1/driver/orders/bidding`) и
 *   мутации ставок (поставить/обновить/отозвать) с немедленным обновлением кэша.
 * @dependencies: @tanstack/react-query, orders.api, driver.store, bidding.store
 * @created: 2026-12-17
 */

import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getBiddingOrders,
  placeOrUpdateBid,
  withdrawBid,
  type PlaceOrUpdateBidInput,
} from '@/api/orders.api';
import { ORDERS_POLL_INTERVAL_MS } from '@/lib/constants';
import { ACTION_MUTATION_RETRY } from '@/lib/order-action-error';
import {
  describeBiddingError,
  setBiddingOrderMyBidCache,
} from '@/lib/bidding';
import { useDriverStore } from '@/stores/driver.store';
import { useBiddingStore } from '@/stores/bidding.store';
import type { BiddingOrdersResponse } from '@/types/order';

export const biddingOrdersQueryKey = ['orders', 'bidding'] as const;

export function useBiddingOrders() {
  const status = useDriverStore((s) => s.status);
  const isActive = status !== 'offline';
  const setServerTime = useBiddingStore((s) => s.setServerTime);

  const query = useQuery({
    queryKey: biddingOrdersQueryKey,
    queryFn: () => getBiddingOrders(),
    enabled: isActive,
    staleTime: 10_000,
    refetchInterval: isActive ? ORDERS_POLL_INTERVAL_MS : false,
  });

  useEffect(() => {
    if (query.data?.serverTime) {
      setServerTime(query.data.serverTime);
    }
  }, [query.data?.serverTime, setServerTime]);

  return {
    ...query,
    orders: query.data?.orders ?? [],
    activeBidsCount: query.data?.activeBidsCount ?? 0,
    maxActiveBidsPerDriver: query.data?.maxActiveBidsPerDriver ?? 3,
    serverTime: query.data?.serverTime ?? null,
    isOffline: query.isPaused,
    isDriverOffline: !isActive,
  };
}

export function useBiddingActions() {
  const queryClient = useQueryClient();
  const setServerTime = useBiddingStore((s) => s.setServerTime);
  const clearPriceFlash = useBiddingStore((s) => s.clearPriceFlash);
  const showNotice = useBiddingStore((s) => s.showNotice);

  const placeBidMutation = useMutation({
    mutationKey: ['order', 'bid', 'place'],
    retry: ACTION_MUTATION_RETRY,
    mutationFn: ({
      orderId,
      input,
    }: {
      orderId: string;
      input: PlaceOrUpdateBidInput;
    }) => placeOrUpdateBid(orderId, input),
    onSuccess: (res, vars) => {
      setServerTime(res.serverTime);
      clearPriceFlash(vars.orderId);
      queryClient.setQueryData<BiddingOrdersResponse>(
        biddingOrdersQueryKey,
        (prev) =>
          setBiddingOrderMyBidCache(prev, vars.orderId, res.bid, {
            activeBidsCount: res.activeBidsCount,
            maxActiveBidsPerDriver: res.maxActiveBidsPerDriver,
            serverTime: res.serverTime,
          }),
      );
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    },
    onError: (err) => {
      showNotice('danger', describeBiddingError(err));
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    },
  });

  const withdrawBidMutation = useMutation({
    mutationKey: ['order', 'bid', 'withdraw'],
    retry: ACTION_MUTATION_RETRY,
    mutationFn: ({ orderId, bidId }: { orderId: string; bidId: string }) =>
      withdrawBid(orderId, bidId),
    onSuccess: (res, vars) => {
      queryClient.setQueryData<BiddingOrdersResponse>(
        biddingOrdersQueryKey,
        (prev) =>
          setBiddingOrderMyBidCache(prev, vars.orderId, null, {
            activeBidsCount: res.activeBidsCount,
          }),
      );
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    },
    onError: (err) => {
      showNotice('danger', describeBiddingError(err));
      void queryClient.invalidateQueries({ queryKey: biddingOrdersQueryKey });
    },
  });

  return {
    placeBid: placeBidMutation,
    withdrawBid: withdrawBidMutation,
  };
}
