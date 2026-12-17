/**
 * @file: src/stores/bidding.store.ts
 * @description:
 *   Локальное состояние для UI торгов (HQ-025):
 *   - сдвиг серверных часов (`clockOffsetMs`) для точных таймеров;
 *   - отметки о повышении цены клиентом для подсветки карточек;
 *   - неблокирующие уведомления (тосты) по событиям ставок.
 * @dependencies: zustand, @/lib/bidding
 * @created: 2026-12-17
 */

import { create } from 'zustand';
import { computeServerClockOffsetMs } from '@/lib/bidding';

export interface BiddingPriceFlash {
  previousPrice: number;
  newPrice: number;
  updatedAt: number;
}

export interface BiddingNotice {
  id: number;
  tone: 'info' | 'danger';
  text: string;
}

interface BiddingUiState {
  clockOffsetMs: number;
  priceFlashes: Record<string, BiddingPriceFlash>;
  notice: BiddingNotice | null;
  setServerTime: (serverTimeIso: string | null | undefined) => void;
  markPriceUpdated: (orderId: string, previousPrice: number, newPrice: number) => void;
  clearPriceFlash: (orderId: string) => void;
  showNotice: (tone: 'info' | 'danger', text: string) => void;
  dismissNotice: (id?: number) => void;
  reset: () => void;
}

let noticeSeq = 1;

export const useBiddingStore = create<BiddingUiState>((set) => ({
  clockOffsetMs: 0,
  priceFlashes: {},
  notice: null,

  setServerTime: (serverTimeIso) => {
    if (!serverTimeIso) return;
    const offset = computeServerClockOffsetMs(serverTimeIso);
    set({ clockOffsetMs: offset });
  },

  markPriceUpdated: (orderId, previousPrice, newPrice) =>
    set((state) => ({
      priceFlashes: {
        ...state.priceFlashes,
        [orderId]: { previousPrice, newPrice, updatedAt: Date.now() },
      },
    })),

  clearPriceFlash: (orderId) =>
    set((state) => {
      if (!state.priceFlashes[orderId]) return state;
      const next = { ...state.priceFlashes };
      delete next[orderId];
      return { priceFlashes: next };
    }),

  showNotice: (tone, text) =>
    set({
      notice: { id: noticeSeq++, tone, text },
    }),

  dismissNotice: (id) =>
    set((state) => {
      if (!state.notice) return state;
      if (id != null && state.notice.id !== id) return state;
      return { notice: null };
    }),

  reset: () => set({ clockOffsetMs: 0, priceFlashes: {}, notice: null }),
}));
