/**
 * @file: src/hooks/useShiftToggle.ts
 * @description:
 *   Одно решение водителя — «беру работу / не беру» — и одно правило для
 *   всех мест, где его принимают.
 *
 *   ЗАЧЕМ ОТДЕЛЬНЫМ ХУКОМ (1.5.61). Правило жило прямо в шапке (`TopBar`):
 *   у водителя ДВА признака — `status` (смена) и `acceptingOrders`
 *   («предлагайте / не предлагайте»), и нажатие обязано привести в
 *   согласованное состояние оба (см. 1.5.51 в шапке `TopBar`). Появилось
 *   второе место — кнопка «Выйти на линию» на пустом списке заказов. Копия
 *   правила там лечила бы только половину, как лечила до 1.5.51 шапка.
 *
 * @dependencies: useDriverStatus, useAcceptingOrders
 * @created: 2026-09-13 (1.5.61)
 */

import { useCallback, useRef, useState } from 'react';
import { useDriverStatus } from '@/hooks/useDriverStatus';
import { useAcceptingOrders } from '@/hooks/useAcceptingOrders';
import type { DriverStatus } from '@/types/driver';

export type ShiftToggleOutcome =
  | 'updated'
  | 'noop'
  | 'status_failed'
  | 'accepting_failed';

export interface ExecuteShiftToggleInput {
  onOrder: boolean;
  status: DriverStatus;
  effectiveStatus: DriverStatus;
  accepting: boolean;
  setStatus: (next: Exclude<DriverStatus, 'on_order'>) => Promise<unknown>;
  setAcceptingOrders: (next: boolean) => Promise<unknown>;
}

/**
 * Выполнить переключение смены и флага `acceptingOrders` строго по порядку:
 * сначала подтверждается `status` на сервере (`await setStatus`), и только
 * после успеха меняется `acceptingOrders`. При ошибке `go-online` (например,
 * не привязан автомобиль) `setAcceptingOrders(true)` не вызывается.
 */
export async function executeShiftToggle(
  input: ExecuteShiftToggleInput,
): Promise<ShiftToggleOutcome> {
  // На заказе — только готовность взять встречный: `status` там значит
  // «везёт клиента», и сервер его на заказе не примет.
  if (input.onOrder) {
    try {
      await input.setAcceptingOrders(!input.accepting);
      return 'updated';
    } catch {
      return 'accepting_failed';
    }
  }

  // Вне заказа — сначала статус смены, затем отметка `acceptingOrders`.
  const goingFree = input.effectiveStatus !== 'online';
  const target: Exclude<DriverStatus, 'on_order'> = goingFree ? 'online' : 'busy';
  let changed = false;

  if (input.status !== target) {
    try {
      await input.setStatus(target);
      changed = true;
    } catch {
      return 'status_failed';
    }
  }

  if (input.accepting !== goingFree) {
    try {
      await input.setAcceptingOrders(goingFree);
      changed = true;
    } catch {
      return 'accepting_failed';
    }
  }

  return changed ? 'updated' : 'noop';
}

export interface ShiftToggle {
  /** Статус смены, как его хранит сервер. */
  status: DriverStatus;
  /**
   * Что показывать водителю: «занят», если верно ЛЮБОЕ из двух — статус
   * «занят» или отметка «не предлагайте». Экран не имеет права говорить
   * «свободен», когда сервер заказов не шлёт.
   */
  effectiveStatus: DriverStatus;
  /** Водитель на заказе — нажатие переключает готовность взять встречный. */
  onOrder: boolean;
  /** Берёт ли водитель новые заказы (на заказе — встречные). */
  accepting: boolean;
  /** Переключить: свободен ↔ занят, с линии — на линию. */
  toggle: () => void;
  /** Идёт запрос — повторное нажатие ничего не сделает. */
  isBusy: boolean;
}

export function useShiftToggle(): ShiftToggle {
  const { status, setStatusToAsync, isUpdating } = useDriverStatus();
  const {
    accepting: isAccepting,
    isPending: isAcceptingPending,
    setAcceptingTo,
  } = useAcceptingOrders();
  const [isTransitioning, setIsTransitioning] = useState(false);
  const inFlightRef = useRef(false);

  const onOrder = status === 'on_order';
  const effectiveStatus: DriverStatus =
    !onOrder && status === 'online' && !isAccepting ? 'busy' : status;
  const isBusy =
    isTransitioning || (onOrder ? isAcceptingPending : isUpdating || isAcceptingPending);

  const toggle = useCallback(() => {
    if (inFlightRef.current || isBusy) return;
    inFlightRef.current = true;
    setIsTransitioning(true);
    void executeShiftToggle({
      onOrder,
      status,
      effectiveStatus,
      accepting: isAccepting,
      setStatus: setStatusToAsync,
      setAcceptingOrders: setAcceptingTo,
    }).finally(() => {
      inFlightRef.current = false;
      setIsTransitioning(false);
    });
  }, [
    isBusy,
    onOrder,
    status,
    effectiveStatus,
    isAccepting,
    setStatusToAsync,
    setAcceptingTo,
  ]);

  return {
    status,
    effectiveStatus,
    onOrder,
    accepting: isAccepting,
    toggle,
    isBusy,
  };
}
