/**
 * @file: app/(main)/settings/exchange.tsx
 * @description:
 *   Личные фильтры водителя по заказам Биржи (HQ-024 §7.3):
 *   - включение / выключение показа Биржи;
 *   - минимальный чек и максимальный радиус подачи;
 *   - допустимые способы оплаты.
 *   Сохраняются локально в Zustand + AsyncStorage и мгновенно фильтруют
 *   входящую ленту заказов (только заказы Биржи, не затрагивая локальные).
 * @dependencies: @/components/settings, @/stores/settings.store, @/lib/exchange
 * @created: 2026-12-19
 */

import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Stack } from 'expo-router';
import { useDriverProfile } from '@/hooks/useDriverProfile';
import { useSettingsStore } from '@/stores/settings.store';
import {
  ALL_EXCHANGE_PAYMENT_METHODS,
  DEFAULT_EXCHANGE_FILTERS,
  parsePositiveLimitInput,
  type ExchangeFilterPaymentMethod,
} from '@/lib/exchange';
import { radius, spacing, useTheme, useThemedStyles, type Theme } from '@/lib/theme';
import { AppText, Button, Divider, Screen } from '@/components/ui';
import {
  Section,
  SectionHint,
  SettingSwitch,
  createSettingsStyles,
} from '@/components/settings';

const PAYMENT_OPTIONS: readonly {
  method: ExchangeFilterPaymentMethod;
  label: string;
}[] = [
  { method: 'cash', label: 'Наличные' },
  { method: 'card', label: 'Безнал Биржи' },
  { method: 'bonus', label: 'Бонусы Биржи' },
];

export default function ExchangeSettingsScreen() {
  const { colors } = useTheme();
  const settingsStyles = useThemedStyles(createSettingsStyles);
  const styles = useThemedStyles(createLocalStyles);
  const { data: profile } = useDriverProfile();

  const exchangeFilters = useSettingsStore((s) => s.exchangeFilters);
  const updateExchangeFilters = useSettingsStore((s) => s.updateExchangeFilters);
  const resetExchangeFilters = useSettingsStore((s) => s.resetExchangeFilters);

  const currencySymbol = profile?.currencySymbol ?? '₽';

  const [minCheckText, setMinCheckText] = useState(
    exchangeFilters.minCheck != null ? String(exchangeFilters.minCheck) : '',
  );
  const [maxPickupText, setMaxPickupText] = useState(
    exchangeFilters.maxPickupKm != null ? String(exchangeFilters.maxPickupKm) : '',
  );

  const handleMinCheckChange = (raw: string) => {
    const cleaned = raw.replace(/[^0-9.,]/g, '');
    setMinCheckText(cleaned);
    updateExchangeFilters({ minCheck: parsePositiveLimitInput(cleaned) });
  };

  const handleMaxPickupChange = (raw: string) => {
    const cleaned = raw.replace(/[^0-9.,]/g, '');
    setMaxPickupText(cleaned);
    updateExchangeFilters({ maxPickupKm: parsePositiveLimitInput(cleaned) });
  };

  const togglePayment = (method: ExchangeFilterPaymentMethod, enabled: boolean) => {
    const current = new Set(exchangeFilters.allowedPaymentMethods);
    if (enabled) current.add(method);
    else current.delete(method);
    updateExchangeFilters({
      allowedPaymentMethods: ALL_EXCHANGE_PAYMENT_METHODS.filter((m) => current.has(m)),
    });
  };

  const isModified =
    !exchangeFilters.enabled ||
    exchangeFilters.minCheck !== DEFAULT_EXCHANGE_FILTERS.minCheck ||
    exchangeFilters.maxPickupKm !== DEFAULT_EXCHANGE_FILTERS.maxPickupKm ||
    exchangeFilters.allowedPaymentMethods.length !==
      DEFAULT_EXCHANGE_FILTERS.allowedPaymentMethods.length;

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, headerTitle: 'Биржа заказов' }} />

      <ScrollView contentContainerStyle={settingsStyles.content} keyboardShouldPersistTaps="handled">
        <Section>
          <SettingSwitch
            label="Показывать заказы Биржи"
            hint="Партнёрские заказы в ленте и на вкладке «Биржа»"
            value={exchangeFilters.enabled}
            onValueChange={(enabled) => updateExchangeFilters({ enabled })}
          />
        </Section>

        {exchangeFilters.enabled ? (
          <>
            <Section title="Лимиты отбора">
              <View style={styles.inputRow}>
                <AppText variant="body" style={styles.inputLabel}>
                  Мин. чек, {currencySymbol}
                </AppText>
                <TextInput
                  testID="exchange-min-check-input"
                  style={styles.numberInput}
                  value={minCheckText}
                  onChangeText={handleMinCheckChange}
                  keyboardType="number-pad"
                  placeholder="Без лимита"
                  placeholderTextColor={colors.textMuted}
                  accessibilityLabel={`Минимальный чек в ${currencySymbol}`}
                />
              </View>
              <Divider />
              <View style={styles.inputRow}>
                <AppText variant="body" style={styles.inputLabel}>
                  Макс. подача, км
                </AppText>
                <TextInput
                  testID="exchange-max-pickup-input"
                  style={styles.numberInput}
                  value={maxPickupText}
                  onChangeText={handleMaxPickupChange}
                  keyboardType="decimal-pad"
                  placeholder="Без лимита"
                  placeholderTextColor={colors.textMuted}
                  accessibilityLabel="Максимальный радиус подачи в километрах"
                />
              </View>
              <SectionHint>
                Личные лимиты работают строже порогов службы. Пустое поле снимает ограничение.
              </SectionHint>
            </Section>

            <Section title="Способы оплаты">
              {PAYMENT_OPTIONS.map((item, idx) => (
                <View key={item.method}>
                  {idx > 0 && <Divider />}
                  <SettingSwitch
                    label={item.label}
                    value={exchangeFilters.allowedPaymentMethods.includes(item.method)}
                    onValueChange={(checked) => togglePayment(item.method, checked)}
                  />
                </View>
              ))}
              {exchangeFilters.allowedPaymentMethods.length === 0 ? (
                <AppText variant="caption" tone="danger" style={styles.emptyPayWarning}>
                  Выберите хотя бы один способ оплаты, иначе заказы Биржи будут скрыты.
                </AppText>
              ) : null}
            </Section>
          </>
        ) : null}

        {isModified ? (
          <Button
            variant="secondary"
            fullWidth
            onPress={() => {
              resetExchangeFilters();
              setMinCheckText('');
              setMaxPickupText('');
            }}
          >
            Сбросить фильтры
          </Button>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const createLocalStyles = (t: Theme) =>
  StyleSheet.create({
    inputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      minHeight: 56,
    },
    inputLabel: { flex: 1 },
    numberInput: {
      minWidth: 124,
      height: 44,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.md,
      fontSize: 16,
      fontWeight: '600',
      textAlign: 'right',
      color: t.colors.textPrimary,
      backgroundColor: t.colors.surfaceSunken,
    },
    emptyPayWarning: {
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.md,
    },
  });
