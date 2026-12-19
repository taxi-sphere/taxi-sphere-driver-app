/**
 * @file: src/components/IncomingOrderModal.tsx
 * @description:
 *   Полноэкранная модалка «Входящий заказ» — подтверждение взятия заказа
 *   или приём офера от автораспределения.
 *
 *   Режимы:
 *   - 'confirm': водитель сам тапнул заказ в списке (таймер 30 сек).
 *   - 'offer':   заказ предложил сервер (таймер из пропа `timerSec`). Режим
 *     был написан давно, но включать его было нечем — сервер не присылал
 *     предложение отдельным событием. С 1.5.59 его показывает
 *     `OrderOfferWatcher`.
 *
 *   Особенности:
 *   - Селектор времени подачи: пресеты под рекомендацию сервера, шаг
 *     соразмерный значению, удержание кнопок для быстрого набора и ручной
 *     ввод по тапу на число (v1.5.12).
 *   - Круговой таймер по периметру кнопки «Принять» (react-native-svg).
 *   - Пульсирующее кольцо вокруг кнопки (Animated).
 *   - Авто-закрытие по таймауту.
 *
 *   Адреса (v1.5.12): показываются в две строки, общий для всех точек заказа
 *   город снимается — на ширине 320 px однострочный адрес обрезался ровно на
 *   доме, то есть на том, ради чего водитель в него и смотрит. Снятие города
 *   переехало на сервер в v1.99.78.
 *
 *   ПОДЪЕЗДА ЗДЕСЬ НЕТ, и это намеренно: в момент предложения водитель решает
 *   «брать или нет» по адресу и цене, а подъезд нужен уже когда подъехал —
 *   там он и написан, на экране заказа. (Прежняя редакция этой шапки обещала
 *   чип с подъездом, которого в коде никогда не было.)
 *
 *   v1.5.17: модалка перешла на общую тему приложения. До этого у неё была
 *   СВОЯ палитра — синий #137fec, фон #192633, серо-голубой текст #92adc9 —
 *   не совпадающая ни с одним другим экраном. Модалка выглядела частью
 *   другого продукта, а в светлой теме оставалась тёмной. Логика (таймер,
 *   селектор подачи, автоповтор удержания) не менялась.
 *
 * @dependencies:
 *   - react-native-svg
 *   - @/lib/theme, @/lib/haptics
 *   - @/types/order
 *   - @/lib/utils (splitAddressEntrance, stripSharedCityPrefix,
 *     pickupEtaStep, pickupEtaPresets)
 *   - react-native-safe-area-context (отступ под системной панелью)
 * @updated: 2026-09-13 (1.5.59 — onTimeout, окно больше не закрывается само после истёкшего таймера)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Pressable,
  Animated,
  Easing,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AvailableOrder } from '@/types/order';
import {
  pickupEtaPresets,
  balancedRows,
  formatDistance,
  formatMoney,
  pickupEtaStep,
  stripSharedCityPrefix,
} from '@/lib/utils';
import {
  exchangePaymentLabel,
  exchangeTrustDotColor,
  formatExchangeBlindHeader,
  formatExchangeEconomics,
} from '@/lib/exchange';
import { haptics } from '@/lib/haptics';
import { playNewOrderSound } from '@/services/sound.service';
import {
  radius,
  spacing,
  text,
  touch,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';

/** Режим модалки */
export type IncomingOrderMode = 'confirm' | 'offer';

export interface IncomingOrderModalProps {
  visible: boolean;
  order: AvailableOrder | null;
  mode: IncomingOrderMode;
  /** Рекомендуемое начальное время подачи в минутах (от сервера). */
  initialEtaMin?: number;
  /**
   * Рекомендация посчитана через высадку текущего клиента — встречный заказ.
   * Показываем это прямо под селектором: иначе водитель видит непривычно
   * большое число и правит его вниз, обещая второму клиенту невыполнимое.
   */
  etaViaCurrentTrip?: boolean;
  /** Загружается ли ETA с сервера — показывает спиннер вместо значения. */
  etaLoading?: boolean;
  /**
   * Сколько ехать до подачи, км (сервер считает вместе с временем).
   *
   * ЗАЧЕМ РЯДОМ С МИНУТАМИ (1.5.56). Минуты — это оценка по пробкам, и
   * водитель по ним не понимает, что стоит за числом: восемнадцать минут
   * бывают и через три километра в час пик, и через пятнадцать по
   * свободной трассе. Решение «брать или нет» он принимает по обоим
   * числам сразу, а расстояние сервер уже считал и просто выбрасывал.
   *
   * `null` — провайдер расстояния не дал; тогда показываем одни минуты,
   * а не прочерк рядом с ними.
   */
  etaDistanceKm?: number | null;
  /**
   * Кнопки быстрого выбора, присланные сервером (v1.100.11 / 1.5.55).
   *
   * Ближнюю лестницу задаёт админ службы: в большом городе три минуты
   * обещать нельзя, а в посёлке пятнадцать — уже опоздание. Пусто —
   * старый сервер, считаем сами.
   */
  etaPresets?: number[];
  /**
   * Сколько секунд на решение. Для `confirm` — 30; для `offer` — сколько
   * осталось у предложения на сервере в момент открытия окна.
   */
  timerSec: number;
  /** Идёт ли сетевой запрос acceptOrder. */
  accepting?: boolean;
  onAccept: (pickupEtaMin: number) => void;
  /** Водитель закрыл окно сам: крестик или «назад». */
  onDismiss: () => void;
  /**
   * Время вышло (1.5.59). Отдельно от `onDismiss`, потому что для
   * предложения это разные ответы серверу: крестик — отказ, который сервер
   * сразу передаёт следующему, а истечение сервер отработает сам, и слать
   * отказ вдогонку значило бы получить штраф за молчание. Не задан — вызов
   * уходит в `onDismiss`, как было.
   */
  onTimeout?: () => void;
}

/**
 * Сколько кнопок времени подачи влезает в ряд.
 *
 * Три, потому что кнопка выросла до 64 pt (1.5.54) и на 360-точечном
 * экране четыре уже жмутся. Не «сколько поместится», а фиксированное
 * число: ряды должны быть одинаковыми на любом телефоне, иначе один и
 * тот же экран у двух водителей выглядит по-разному.
 */
const PRESETS_PER_ROW = 3;

const MIN_ETA = 1;
const MAX_ETA = 1440;

/** Пауза перед автоповтором — чтобы обычный тап не превращался в разгон. */
const HOLD_START_DELAY_MS = 400;
/** Первый интервал автоповтора после срабатывания удержания. */
const HOLD_FIRST_INTERVAL_MS = 260;
/** Во сколько раз укорачивается интервал на каждом шаге удержания. */
const HOLD_ACCELERATION = 0.75;
/** Быстрее этого не разгоняемся — иначе значение не поймать глазом. */
const HOLD_MIN_INTERVAL_MS = 60;

/* -------------------------------------------------------------------------- */
/*  Строка главного действия                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Высота строки главного действия.
 *
 * 64, а не 56 как у обычной главной кнопки: сюда жмут не глядя, за секунды,
 * и промах стоит заказа. По ней же берётся сторона квадратной «Пропустить» —
 * одинаковая высота держит строку ровной без подгонок.
 */
const CTA_HEIGHT = 64;

/* -------------------------------------------------------------------------- */
/*  Селектор времени подачи                                                    */
/* -------------------------------------------------------------------------- */

function EtaSelector({
  value,
  onChange,
  presets,
  disabled,
  viaCurrentTrip,
}: {
  value: number;
  onChange: (v: number) => void;
  /** Набор быстрых значений — считается от рекомендации сервера. */
  presets: number[];
  disabled?: boolean;
  /** Рекомендация посчитана через высадку текущего клиента. */
  viaCurrentTrip?: boolean;
}) {
  const { colors } = useTheme();
  const etaStyles = useThemedStyles(createEtaStyles);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  /** Активный автоповтор удержания. */
  const repeatRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Текущее значение для колбэков автоповтора. Через ref, а не через
   * замыкание: пересоздавать таймер на каждое изменение значения означало бы
   * терять разгон на каждом шаге.
   */
  const valueRef = useRef(value);
  valueRef.current = value;

  const clamp = (v: number) => Math.max(MIN_ETA, Math.min(MAX_ETA, v));

  const stopRepeat = useCallback(() => {
    if (repeatRef.current) {
      clearTimeout(repeatRef.current);
      repeatRef.current = null;
    }
  }, []);

  // Гасим автоповтор при размонтировании: иначе таймер продолжает тикать
  // после закрытия модалки и дёргает состояние мёртвого компонента.
  useEffect(() => stopRepeat, [stopRepeat]);

  /** Один шаг. Возвращает false, если упёрлись в границу диапазона. */
  const stepOnce = useCallback(
    (direction: 1 | -1): boolean => {
      const current = valueRef.current;
      const next = clamp(current + direction * pickupEtaStep(current));
      if (next === current) return false;
      onChange(next);
      return true;
    },
    [onChange],
  );

  /**
   * Нажатие: сразу один шаг, затем — если палец удерживают — автоповтор с
   * ускорением. От 5 минут до часа доезжает примерно за секунду вместо
   * 55 отдельных нажатий.
   */
  const startRepeat = useCallback(
    (direction: 1 | -1) => {
      stopRepeat();
      stepOnce(direction);

      let interval = HOLD_FIRST_INTERVAL_MS;
      const tick = () => {
        if (!stepOnce(direction)) {
          stopRepeat();
          return;
        }
        interval = Math.max(HOLD_MIN_INTERVAL_MS, interval * HOLD_ACCELERATION);
        repeatRef.current = setTimeout(tick, interval);
      };

      repeatRef.current = setTimeout(tick, HOLD_START_DELAY_MS);
    },
    [stepOnce, stopRepeat],
  );

  const beginEdit = useCallback(() => {
    if (disabled) return;
    stopRepeat();
    setDraft(String(valueRef.current));
    setEditing(true);
  }, [disabled, stopRepeat]);

  /**
   * Пустой или неразобранный ввод не показывает ошибку, а молча возвращает
   * прежнее значение: водитель под таймером, диалог с ошибкой здесь только
   * отнимет время.
   */
  const commitEdit = useCallback(() => {
    const parsed = Number.parseInt(draft.replace(/\D/g, ''), 10);
    if (Number.isFinite(parsed) && parsed > 0) onChange(clamp(parsed));
    setEditing(false);
  }, [draft, onChange]);

  const step = pickupEtaStep(value);

  return (
    <View style={etaStyles.wrap}>
      <Text style={etaStyles.label}>Время подачи</Text>

      {/* Встречный заказ: объясняем, откуда взялось время. Иначе водитель
          видит непривычно большое число, считает его ошибкой и правит вниз —
          а второму клиенту уходит обещание, которое не выполнить. */}
      {viaCurrentTrip ? (
        <Text style={etaStyles.hint}>
          С учётом времени до высадки текущего клиента
        </Text>
      ) : null}

      <View style={etaStyles.stepper}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Уменьшить на ${step} мин, удержание — быстрее`}
          style={[etaStyles.stepBtn, disabled && etaStyles.stepBtnDisabled]}
          onPressIn={() => startRepeat(-1)}
          onPressOut={stopRepeat}
          disabled={disabled || editing || value <= MIN_ETA}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="remove" size={24} color={colors.textPrimary} />
        </TouchableOpacity>

        {editing ? (
          <View style={etaStyles.valueBox}>
            <TextInput
              style={etaStyles.valueInput}
              value={draft}
              onChangeText={(text) => setDraft(text.replace(/\D/g, '').slice(0, 4))}
              keyboardType="number-pad"
              returnKeyType="done"
              maxLength={4}
              autoFocus
              selectTextOnFocus
              onBlur={commitEdit}
              onSubmitEditing={commitEdit}
              accessibilityLabel="Время подачи в минутах"
            />
            <Text style={etaStyles.valueUnit}>мин</Text>
          </View>
        ) : (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Время подачи ${value} мин. Нажмите, чтобы ввести вручную`}
            style={etaStyles.valueBox}
            onPress={beginEdit}
            disabled={disabled}
          >
            <Text style={etaStyles.valueText}>{value}</Text>
            <Text style={etaStyles.valueUnit}>мин</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Увеличить на ${step} мин, удержание — быстрее`}
          style={[etaStyles.stepBtn, disabled && etaStyles.stepBtnDisabled]}
          onPressIn={() => startRepeat(1)}
          onPressOut={stopRepeat}
          disabled={disabled || editing || value >= MAX_ETA}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="add" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <View style={etaStyles.presetRows}>
        {balancedRows(presets, PRESETS_PER_ROW).map((row, rowIndex) => (
          <View key={rowIndex} style={etaStyles.presets}>
            {row.map((p) => (
              <TouchableOpacity
                key={p}
                accessibilityRole="button"
                accessibilityLabel={`Установить ${p} минут`}
                onPress={() => onChange(p)}
                disabled={disabled}
                style={[etaStyles.preset, value === p && etaStyles.presetActive]}
              >
                <Text
                  style={[
                    etaStyles.presetText,
                    value === p && etaStyles.presetTextActive,
                  ]}
                >
                  {p}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/*  Основной компонент                                                         */
/* -------------------------------------------------------------------------- */

export function IncomingOrderModal({
  visible,
  order,
  mode,
  initialEtaMin,
  etaLoading,
  etaDistanceKm,
  etaPresets,
  etaViaCurrentTrip,
  timerSec,
  accepting,
  onAccept,
  onDismiss,
  onTimeout,
}: IncomingOrderModalProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets();
  const [etaMin, setEtaMin] = useState<number>(initialEtaMin ?? 5);
  /**
   * Обратный отсчёт и признак «взведён для этого открытия» — одним
   * состоянием (1.5.59).
   *
   * ЧТО БЫЛО СЛОМАНО. Отсчёт сбрасывался эффектом при открытии, а проверка
   * «время вышло» шла в том же проходе эффектов — со СТАРЫМ значением. Окно,
   * однажды закрытое по таймеру, хранило ноль, и при следующем открытии
   * проверка видела этот ноль раньше сброса и тут же закрывала окно: водитель
   * нажимал на заказ, и ничего не происходило. Взведённым отсчёт становится
   * только вместе со своим сбросом, поэтому устаревший ноль не сработает.
   */
  const [countdown, setCountdown] = useState({ remaining: timerSec, armed: false });
  const remaining = countdown.remaining;
  const pulse = useRef(new Animated.Value(0)).current;

  /**
   * Пресеты считаются от РЕКОМЕНДАЦИИ сервера, а не от текущего значения:
   * иначе набор кнопок менялся бы под пальцем, пока водитель крутит стрелки.
   *
   * С 1.5.55 набор обычно приходит ГОТОВЫМ (`etaPresets`): ближнюю
   * лестницу задаёт админ службы, и знать о ней может только сервер.
   * Свой расчёт остаётся запасным — на старый сервер.
   */
  const presets = useMemo(
    () =>
      etaPresets && etaPresets.length > 0
        ? etaPresets
        : pickupEtaPresets(initialEtaMin ?? 5),
    [etaPresets, initialEtaMin],
  );

  /**
   * Адреса заказа с одним общим городом, снятым у всех точек сразу.
   * Порядок: подача, промежуточные остановки, назначение — тот же, в котором
   * они и рисуются ниже.
   */
  const addresses = useMemo(() => {
    const raw = [
      order?.pickupAddress ?? '',
      ...(order?.stops ?? []).map((s) => s.address),
      order?.dropoffAddress ?? '',
    ];
    const short = stripSharedCityPrefix(raw);
    return {
      pickup: short[0] ?? '',
      stops: short.slice(1, short.length - 1),
      dropoff: short[short.length - 1] ?? '',
    };
  }, [order]);

  // Сброс при каждом открытии; при закрытии — разоружить до следующего.
  useEffect(() => {
    setCountdown(visible ? { remaining: timerSec, armed: true } : (c) => ({ ...c, armed: false }));
  }, [visible, timerSec]);

  /**
   * Вибрация при заказе от диспетчера (`offer`). Телефон водителя часто
   * лежит в держателе экраном в сторону — предложение легко пропустить, а
   * на него даётся 15 секунд. Для режима `confirm` вибрации нет: там
   * водитель сам только что нажал на заказ и смотрит в экран.
   */
  useEffect(() => {
    if (!visible || mode !== 'offer') return;
    haptics.incoming();
    /**
     * Звук — вместе с вибрацией и по тем же причинам (1.5.53). Телефон в
     * держателе на ходу трясётся сам, и вибрацию водитель не различает;
     * звук пробивается. Играет один раз: повтор каждые несколько секунд
     * превратил бы кабину в сигнализацию, а предложение и так висит на
     * экране.
     *
     * Молчит, если водитель выключил звук в настройках, — проверку делает
     * сама служба.
     */
    void playNewOrderSound();
    return () => haptics.stop();
  }, [visible, mode]);

  // Обновление eta при загрузке рекомендации с сервера
  useEffect(() => {
    if (initialEtaMin != null) {
      setEtaMin(initialEtaMin);
    }
  }, [initialEtaMin]);

  // Обратный отсчёт таймера
  useEffect(() => {
    if (!visible || !countdown.armed) return;
    if (countdown.remaining <= 0) {
      (onTimeout ?? onDismiss)();
      return;
    }
    const id = setInterval(() => {
      setCountdown((c) => ({ ...c, remaining: c.remaining > 0 ? c.remaining - 1 : 0 }));
    }, 1000);
    return () => clearInterval(id);
  }, [visible, countdown, onDismiss, onTimeout]);

  // Pulse-animation
  useEffect(() => {
    if (!visible) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1500,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [visible, pulse]);

  const pulseScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.4],
  });
  const pulseOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [0.5, 0],
  });

  const isExchange = Boolean(order?.isExchangeOrder);
  const exchangeHeader = useMemo(
    () => (order?.isExchangeOrder ? formatExchangeBlindHeader(order) : null),
    [order],
  );
  const exchangeEcon = useMemo(
    () => (order?.isExchangeOrder ? formatExchangeEconomics(order) : null),
    [order],
  );

  const paymentLabel = useMemo(() => {
    if (order?.isExchangeOrder) {
      const label = exchangePaymentLabel(order);
      switch (order.paymentMethod) {
        case 'cash':
          return { icon: 'cash-outline' as const, text: label ?? 'Наличные' };
        case 'card':
          return { icon: 'card-outline' as const, text: label ?? 'Безнал Биржи' };
        case 'bonus':
          return { icon: 'gift-outline' as const, text: label ?? 'Бонусы Биржи' };
        default:
          return { icon: 'help-circle-outline' as const, text: label ?? '—' };
      }
    }
    switch (order?.paymentMethod) {
      case 'cash':
        return { icon: 'cash-outline' as const, text: 'Наличные' };
      case 'card':
        return { icon: 'card-outline' as const, text: 'Карта' };
      case 'bonus':
        return { icon: 'gift-outline' as const, text: 'Бонусы' };
      default:
        return { icon: 'help-circle-outline' as const, text: '—' };
    }
  }, [order]);

  if (!order) return null;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      statusBarTranslucent
      onRequestClose={onDismiss}
    >
      {/* Отступ снизу — по реальной высоте системной панели.
          Без него кнопки Android («назад», «домой», «обзор») ложились
          поверх «Принять»: у модалки был фиксированный отступ 16 px, а
          панель на телефоне владельца выше вдвое. На жестовой навигации
          вставка почти нулевая, так что лишнего места не появится. */}
      <View style={[styles.backdrop, { paddingBottom: spacing.lg + insets.bottom }]}>
        <View style={styles.card}>
          {/* Шапка */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.radarIcon}>
                <Ionicons name="radio" size={20} color={colors.primary} />
              </View>
              <View>
                <Text style={styles.headerTitle}>
                  {mode === 'offer' ? 'Входящий заказ' : 'Новый заказ'}
                </Text>
                <Text style={styles.headerSubtitle}>
                  {isExchange
                    ? 'Заказ с Биржи'
                    : mode === 'offer'
                      ? 'Предложение от диспетчера'
                      : 'Подтвердите взятие'}
                </Text>
              </View>
            </View>
            <View style={styles.headerRight}>
              {order.tariffName && (
                <View style={styles.tariffBadge}>
                  <Text style={styles.tariffText}>{order.tariffName}</Text>
                </View>
              )}
              <View style={styles.paymentRow}>
                <Ionicons name={paymentLabel.icon} size={14} color={colors.textMuted} />
                <Text style={styles.paymentText}>{paymentLabel.text}</Text>
              </View>
            </View>
          </View>

          {/* Слепая биржа (HQ-024): нейтральная строка над маршрутом без названия чужой службы */}
          {exchangeHeader ? (
            <View style={styles.exchangeHeaderRow} testID="incoming-exchange-blind-label">
              <View
                style={[
                  styles.exchangeHeaderDot,
                  { backgroundColor: exchangeTrustDotColor(order.exchangeSenderTrust) },
                ]}
              />
              <Text style={styles.exchangeHeaderText} numberOfLines={1}>
                {exchangeHeader}
              </Text>
            </View>
          ) : null}

          {/* Маршрут */}
          <View style={styles.routeRow}>
            <View style={styles.routeDots}>
              <View style={styles.dotPickup} />
              <View style={styles.routeLine} />
              {(order.stops ?? []).map((_, i) => (
                <React.Fragment key={i}>
                  <View style={styles.dotStop} />
                  <View style={styles.routeLine} />
                </React.Fragment>
              ))}
              <View style={styles.dotDropoff} />
            </View>
            <View style={styles.routeInfo}>
              <View>
                <View style={styles.routeLabelRow}>
                  <Text style={styles.routeLabel}>ОТКУДА</Text>
                  {etaLoading ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    // «подача» в подписи обязательна: рядом с адресом голое
                    // «~N мин» читается как время поездки, а это время подачи.
                    // Километры — там же и тем же цветом: это одна мысль
                    // «сколько до подачи», а не две отдельные цифры (1.5.56).
                    <Text style={styles.routeEta} numberOfLines={1}>
                      подача{etaDistanceKm != null ? ` ${formatDistance(etaDistanceKm)} ·` : ''}{' '}
                      ~{etaMin} мин
                    </Text>
                  )}
                </View>
                <Text style={styles.routeAddress} numberOfLines={2}>
                  {addresses.pickup}
                </Text>
              </View>
              {(order.stops ?? []).map((stop, i) => (
                <View key={i}>
                  <Text style={styles.routeLabel}>ОСТАНОВКА {i + 1}</Text>
                  <Text style={styles.routeAddressStop} numberOfLines={2}>
                    {addresses.stops[i] ?? stop.address}
                  </Text>
                </View>
              ))}
              <View>
                <Text style={styles.routeLabel}>КУДА</Text>
                <Text style={styles.routeAddress} numberOfLines={2}>
                  {addresses.dropoff || 'По городу'}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.divider} />

          {/* Цена + рейтинг */}
          <View style={styles.priceRow}>
            <View style={styles.priceLeft}>
              <Text style={styles.priceLabel}>
                {exchangeEcon && exchangeEcon.agentFee > 0 ? 'Чистая выплата' : 'Стоимость'}
              </Text>
              <Text style={styles.priceValue}>
                {exchangeEcon
                  ? exchangeEcon.netPayoutText
                  : formatMoney(
                      order.agreedPrice ?? order.finalPrice ?? order.estimatedPrice,
                      order.currencySymbol,
                      order.minorUnitDecimals,
                    )}
              </Text>
            </View>
            <View style={styles.distance}>
              <Text style={styles.priceLabel}>Маршрут</Text>
              <Text style={styles.distanceValue}>
                {order.estimatedKm != null ? `${order.estimatedKm} км` : '—'}
              </Text>
            </View>
          </View>

          {exchangeEcon && (exchangeEcon.subsidyBreakdownText || exchangeEcon.metaLineText) ? (
            <View style={styles.exchangeEconBlock} testID="incoming-exchange-economics">
              {exchangeEcon.subsidyBreakdownText ? (
                <Text style={styles.exchangeSubsidyText}>
                  {exchangeEcon.subsidyBreakdownText}
                </Text>
              ) : null}
              {exchangeEcon.metaLineText ? (
                <Text style={styles.exchangeMetaText}>{exchangeEcon.metaLineText}</Text>
              ) : null}
            </View>
          ) : null}

          {/* Селектор времени подачи */}
          <EtaSelector
            value={etaMin}
            onChange={setEtaMin}
            presets={presets}
            disabled={accepting || etaLoading}
            viaCurrentTrip={etaViaCurrentTrip}
          />

          {/* Принять / пропустить — одной строкой.
              Круг 140 pt с таймером по периметру занимал вместе с подписью
              около 200 pt высоты ради одного действия, а «Пропустить» при
              этом оставалась мелкой надписью. Теперь обе кнопки одной высоты
              в 64 pt, и главная забирает всю оставшуюся ширину.
              Таймер стал полосой по низу кнопки: круг был выразительнее, но
              стоил той самой высоты, из-за которой всё и переделано. */}
          <View style={styles.ctaRow}>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.pulseGlow,
                { transform: [{ scale: pulseScale }], opacity: pulseOpacity },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Принять заказ с временем подачи ${etaMin} минут`}
              onPress={() => {
                haptics.confirm();
                onAccept(etaMin);
              }}
              disabled={accepting}
              style={({ pressed }) => [
                styles.acceptBtn,
                pressed && styles.acceptBtnPressed,
                accepting && styles.acceptBtnDisabled,
              ]}
            >
              {accepting ? (
                <ActivityIndicator color={colors.textInverse} size="large" />
              ) : (
                <Text style={styles.acceptBtnText}>Принять · {remaining} с</Text>
              )}
              {/* Полоса убывает слева направо, как песок в часах. Лежит
                  внутри кнопки, поэтому не занимает ни пикселя сверх неё. */}
              <View pointerEvents="none" style={styles.timerTrack}>
                <View
                  style={[
                    styles.timerFill,
                    { width: `${Math.max(0, Math.min(1, remaining / timerSec)) * 100}%` },
                  ]}
                />
              </View>
            </Pressable>

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Пропустить заказ"
              onPress={() => {
                haptics.stop();
                onDismiss();
              }}
              disabled={accepting}
              style={styles.skipBtn}
            >
              <Ionicons name="close" size={26} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/*  Стили                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Стили модалки.
 *
 * Собраны фабрикой от темы: прежняя версия жила на собственной тёмной
 * палитре и в светлой теме оставалась тёмной, а рядом с остальными
 * экранами читалась как чужая. Размеры подписей подняты с 10-11px до 12px —
 * решение о заказе принимается за 15 секунд, и мелкий текст здесь дороже
 * всего.
 */
const createStyles = (t: Theme) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: t.colors.scrim,
      justifyContent: 'flex-end',
      padding: spacing.lg,
    },
    card: {
      backgroundColor: t.colors.surface,
      borderRadius: radius.xl,
      padding: spacing.xl,
      borderWidth: 1,
      borderColor: t.colors.border,
      shadowColor: t.colors.shadow,
      shadowOffset: { width: 0, height: -6 },
      shadowOpacity: t.isDark ? 0.5 : 0.18,
      shadowRadius: 24,
      elevation: 20,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: spacing.lg,
    },
    headerLeft: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', flex: 1 },
    radarIcon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: t.colors.primarySoft,
      justifyContent: 'center',
      alignItems: 'center',
    },
    headerTitle: { color: t.colors.textPrimary, ...text.heading },
    headerSubtitle: { color: t.colors.textMuted, ...text.caption, marginTop: 1 },
    headerRight: { alignItems: 'flex-end', gap: spacing.xs },
    tariffBadge: {
      backgroundColor: t.colors.surfaceSunken,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderRadius: radius.sm,
    },
    tariffText: {
      color: t.colors.textSecondary,
      ...text.caption,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    paymentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    paymentText: { color: t.colors.textMuted, ...text.caption },
    exchangeHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginBottom: spacing.md,
    },
    exchangeHeaderDot: { width: 6, height: 6, borderRadius: 3 },
    exchangeHeaderText: { color: t.colors.textSecondary, ...text.caption, fontWeight: '600', flex: 1 },

    routeRow: { flexDirection: 'row', gap: spacing.lg, marginBottom: spacing.lg },
    routeDots: { alignItems: 'center', paddingTop: 6, width: 12 },
    dotPickup: {
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: t.colors.pointPickup,
      backgroundColor: t.colors.surface,
    },
    routeLine: { flex: 1, width: 2, backgroundColor: t.colors.border, marginVertical: spacing.xs },
    dotStop: {
      width: 8,
      height: 8,
      backgroundColor: t.colors.pointStop,
      transform: [{ rotate: '45deg' }],
    },
    dotDropoff: {
      width: 10,
      height: 10,
      backgroundColor: t.colors.pointDropoff,
      transform: [{ rotate: '45deg' }],
    },
    routeInfo: { flex: 1, gap: spacing.md },
    routeLabelRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      marginBottom: 2,
    },
    routeLabel: { color: t.colors.textMuted, ...text.overline },
    routeEta: { color: t.colors.primary, ...text.caption, fontWeight: '700' },
    routeAddress: { color: t.colors.textPrimary, ...text.subheading },
    routeAddressStop: { color: t.colors.textSecondary, ...text.body, fontWeight: '600' },

    divider: { height: 1, backgroundColor: t.colors.border, marginBottom: spacing.lg },

    priceRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.sm,
    },
    priceLeft: { flex: 1, paddingRight: spacing.md },
    exchangeEconBlock: { gap: 2, marginBottom: spacing.lg },
    exchangeSubsidyText: { color: t.colors.textSecondary, ...text.caption, fontWeight: '600' },
    exchangeMetaText: { color: t.colors.textMuted, ...text.caption },
    priceLabel: { color: t.colors.textMuted, ...text.caption, marginBottom: 2 },
    priceValue: {
      color: t.colors.success,
      ...text.display,
      fontWeight: '800',
      letterSpacing: -0.5,
    },
    distance: { alignItems: 'flex-end' },
    distanceValue: { color: t.colors.textPrimary, ...text.heading },

    ctaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginTop: spacing.xs,
    },
    // Свечение под главной кнопкой вместо прежнего пульсирующего кольца:
    // урочность осталась, круга больше нет.
    pulseGlow: {
      position: 'absolute',
      left: 0,
      right: CTA_HEIGHT + spacing.sm,
      top: 0,
      height: CTA_HEIGHT,
      borderRadius: radius.lg,
      backgroundColor: t.colors.primarySoft,
    },
    acceptBtn: {
      flex: 1,
      height: CTA_HEIGHT,
      borderRadius: radius.lg,
      backgroundColor: t.colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
      overflow: 'hidden',
      shadowColor: t.colors.primary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.4,
      shadowRadius: 12,
      elevation: 8,
    },
    acceptBtnPressed: { transform: [{ scale: 0.98 }], backgroundColor: t.colors.primaryDark },
    acceptBtnDisabled: { opacity: 0.7 },
    acceptBtnText: {
      color: t.colors.textInverse,
      ...text.heading,
      fontWeight: '800',
      letterSpacing: 0.5,
    },
    timerTrack: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 4,
      backgroundColor: 'rgba(255, 255, 255, 0.25)',
    },
    timerFill: { height: 4, backgroundColor: t.colors.textInverse },
    // Квадрат по высоте главной кнопки: на ходу в него попадают, а в прежнюю
    // мелкую надпись — нет.
    skipBtn: {
      width: CTA_HEIGHT,
      height: CTA_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surface,
    },
  });

const createEtaStyles = (t: Theme) =>
  StyleSheet.create({
    wrap: {
      backgroundColor: t.colors.surfaceSunken,
      borderRadius: radius.md,
      padding: spacing.md,
      marginBottom: spacing.lg,
    },
    label: {
      color: t.colors.textMuted,
      ...text.overline,
      marginBottom: spacing.sm,
      textAlign: 'center',
    },
    hint: {
      color: t.colors.warning,
      ...text.caption,
      marginTop: -spacing.xs,
      marginBottom: spacing.sm,
      textAlign: 'center',
    },
    stepper: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      gap: spacing.lg,
      marginBottom: spacing.sm,
    },
    // 44 вместо прежних 36: кнопки шага жмут пальцем в движении, и
    // промахнуться по ним стоило водителю неверного времени подачи.
    stepBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
      justifyContent: 'center',
      alignItems: 'center',
    },
    stepBtnDisabled: { opacity: 0.4 },
    valueBox: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: spacing.xs,
      minWidth: 80,
      justifyContent: 'center',
    },
    valueText: { color: t.colors.textPrimary, fontSize: 32, fontWeight: '800' },
    // Поле ручного ввода держит те же метрики, что и текст значения, — иначе
    // при тапе стоящий рядом блок пресетов подпрыгивает.
    valueInput: {
      color: t.colors.textPrimary,
      fontSize: 32,
      fontWeight: '800',
      minWidth: 56,
      paddingVertical: 0,
      textAlign: 'center',
      borderBottomWidth: 2,
      borderBottomColor: t.colors.primary,
    },
    valueUnit: { color: t.colors.textMuted, ...text.label, fontWeight: '600' },
    /*
     * РЯДЫ РАВНОЙ ДЛИНЫ, А НЕ ОБЫЧНЫЙ ПЕРЕНОС (1.5.54).
     *
     * Кнопки стали крупнее, и пять штук в ряд на узком экране уже не
     * помещаются. Обычный `flexWrap` уложил бы их как «четыре и одна»:
     * одинокая кнопка внизу читается как особенная, хотя она такая же.
     * Ряды считает `balancedRows` — пять становятся «три и два».
     */
    presetRows: { gap: spacing.sm },
    presets: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing.sm,
    },
    /*
     * РАЗМЕР ПАЛЬЦА, А НЕ РАЗМЕР ЦИФРЫ (1.5.51, увеличено в 1.5.54).
     *
     * Было в самом начале: отступы 12/8 вокруг текста в 14 pt — кнопка
     * выходила около 36 pt в высоту и 34 в ширину, при рекомендованном
     * минимуме 44 и при том, что водитель жмёт её на ходу, одной рукой,
     * за 20 секунд до автоотказа. Промах здесь стоит заказа.
     *
     * 1.5.54: с `touch.min` (48) до `touch.large` (64) и цифра крупнее.
     * Минимум — это порог «попасть можно», а не «удобно на ходу»: сюда
     * целятся, не глядя, в трясущейся машине, и запас важнее плотности.
     */
    preset: {
      minWidth: touch.large,
      height: touch.large,
      flex: 1,
      maxWidth: 110,
      paddingHorizontal: spacing.md,
      justifyContent: 'center',
      alignItems: 'center',
      borderRadius: radius.lg,
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border,
    },
    presetActive: { backgroundColor: t.colors.primary, borderColor: t.colors.primary },
    presetText: { color: t.colors.textSecondary, ...text.title },
    presetTextActive: { color: t.colors.textInverse },
  });
