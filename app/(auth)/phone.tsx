/**
 * @file: app/(auth)/phone.tsx
 * @description:
 *   Экран входа: телефон + пароль.
 *   Единственный экран авторизации для водительского приложения.
 *
 *   v1.5.12: номер нормализуется перед отправкой. Бэкенд ищет пользователя
 *   ТОЧНЫМ совпадением строки (`where: { phone }` в /api/v1/auth/login, без
 *   нормализации на своей стороне), а его zod-схема пропускает и
 *   «79230189196» — то есть запрос уходит и возвращается «Неверный номер или
 *   пароль» при верном пароле. Свои же десять цифр отсекались ещё раньше,
 *   на клиенте, проверкой длины. Теперь принимается любой из привычных
 *   вариантов (10 цифр, через 8, через +7, вставка из контактов), а на сервер
 *   всегда уходит «+7XXXXXXXXXX».
 *
 *   Форматирование по мере ввода сознательно НЕ делается — см. комментарий
 *   у самого поля.
 *   v1.5.17: экран переделан. Это первое, что видит водитель — форма вынесена
 *   карточкой на подложке, поля крупные.
 *   v1.7.1: убрана градиентная шапка с шаблонной иконкой; вместо неё —
 *   компактный фирменный знак Taxi Sphere и контрастность >= 4.5:1 во всех полях.
 *   Логика входа и разбор номера не менялись.
 *
 * @dependencies: useAuth, expo-router, react-native-svg, @/lib/utils, @/lib/theme, @/components/ui
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-12-21 (v1.7.1 — фирменная шапка без градиента)
 */

import { useState } from 'react';
import {
  View,
  TextInput,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import Svg, { Circle, Rect } from 'react-native-svg';
import { useLogin } from '@/hooks/useAuth';
import { useSettingsStore } from '@/stores/settings.store';
import { formatPhoneInput, isPhoneComplete, normalizePhone } from '@/lib/utils';
import { formatServiceLabel, hasConfiguredService } from '@/lib/service-discovery';
import { haptics } from '@/lib/haptics';
import {
  icon as iconTokens,
  radius,
  spacing,
  text,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';
import { AppText, Button, FadeIn, Screen, Surface, useNotify } from '@/components/ui';
import { ServicePickerModal } from '@/components/ServicePickerModal';

const BRAND_GRAPHITE = '#0F172A';
const BRAND_YELLOW = '#FACC15';
const BRAND_EDGE = '#334155';

/** Фирменный геометрический знак Taxi Sphere (сфера + шашки), единый для обеих тем. */
function TaxiSphereMark({ size = 44 }: { size?: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Rect
        x={0.75}
        y={0.75}
        width={46.5}
        height={46.5}
        rx={12}
        fill={BRAND_GRAPHITE}
        stroke={BRAND_EDGE}
        strokeWidth={1.5}
      />
      <Circle cx={24} cy={24} r={14.5} stroke={BRAND_YELLOW} strokeWidth={2.6} fill="none" />
      <Rect x={15.6} y={18.6} width={4.8} height={4.8} rx={1} fill={BRAND_YELLOW} />
      <Rect x={21.6} y={18.6} width={4.8} height={4.8} rx={1} fill={BRAND_YELLOW} />
      <Rect x={27.6} y={18.6} width={4.8} height={4.8} rx={1} fill={BRAND_YELLOW} />
      <Rect x={18.6} y={24.6} width={4.8} height={4.8} rx={1} fill={BRAND_YELLOW} />
      <Rect x={24.6} y={24.6} width={4.8} height={4.8} rx={1} fill={BRAND_YELLOW} />
    </Svg>
  );
}

export default function LoginScreen() {
  const notify = useNotify();
  const { colors, isDark } = useTheme();
  const styles = useThemedStyles(createStyles);
  const placeholderColor = isDark ? colors.textMuted : colors.textSecondary;
  const { serverUrl, serviceName, serviceCity, lastPhone } = useSettingsStore();
  const [phone, setPhone] = useState(() => formatPhoneInput(lastPhone));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerInitialMode, setPickerInitialMode] = useState<'catalog' | 'manual'>('catalog');
  const login = useLogin();

  const serviceConfigured = hasConfiguredService(serverUrl);
  const serviceLabel = formatServiceLabel(serviceName, serviceCity, serverUrl);

  const openPicker = (mode: 'catalog' | 'manual' = 'catalog') => {
    haptics.tap();
    setPickerInitialMode(mode);
    setPickerVisible(true);
  };

  const handleLogin = () => {
    if (!serviceConfigured) {
      openPicker('catalog');
      return;
    }
    if (!isPhoneComplete(phone)) {
      void notify(
        'Проверьте номер',
        'Нужны все 10 цифр номера после +7. Например: +7 923 018 91 96',
      );
      return;
    }
    if (!password.trim()) {
      void notify('Введите пароль', 'Пароль выдаёт администратор службы.');
      return;
    }

    login.mutate(
      { phone: normalizePhone(phone), password },
      {
        onError: (err) => {
          const message =
            err instanceof Error ? err.message : 'Неверный телефон или пароль';
          void notify('Не удалось войти', message);
        },
      },
    );
  };

  return (
    <Screen>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          <FadeIn>
            <View style={styles.brandHeader}>
              <TaxiSphereMark size={44} />
              <View style={styles.brandText}>
                <AppText variant="title" style={styles.brandTitle}>
                  Такси Сфера
                </AppText>
                <AppText variant="label" tone="secondary">
                  Для водителей
                </AppText>
              </View>
            </View>
          </FadeIn>

          <FadeIn delay={90}>
            <Surface level={1} style={styles.form}>
              <View style={styles.field}>
                <AppText variant="label" tone="secondary">
                  Служба такси
                </AppText>
                <Pressable
                  onPress={() => openPicker('catalog')}
                  style={({ pressed }) => [
                    styles.serviceRow,
                    !serviceConfigured && styles.serviceRowEmpty,
                    pressed && styles.serviceRowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    serviceConfigured && serviceLabel
                      ? `Служба такси: ${serviceLabel}. Нажмите, чтобы сменить`
                      : 'Выбрать службу такси из списка'
                  }
                >
                  <Ionicons
                    name="business-outline"
                    size={iconTokens.md}
                    color={colors.textSecondary}
                  />
                  <AppText
                    variant={serviceConfigured ? 'labelStrong' : 'bodyStrong'}
                    style={styles.serviceText}
                    numberOfLines={1}
                  >
                    {serviceConfigured && serviceLabel ? serviceLabel : 'Выбрать из списка'}
                  </AppText>
                  {serviceConfigured && serviceLabel ? (
                    <AppText variant="labelStrong" tone="secondary">
                      Сменить
                    </AppText>
                  ) : (
                    <Ionicons
                      name="chevron-forward"
                      size={iconTokens.md}
                      color={colors.textSecondary}
                    />
                  )}
                </Pressable>
              </View>

              <View style={styles.field}>
                <AppText variant="label" tone="secondary">
                  Номер телефона
                </AppText>
                <TextInput
                  style={styles.input}
                  value={phone}
                  // Во время набора значение НЕ переформатируется.
                  //
                  // Пробовали маску (v1.5.12, проверено на эмуляторе): контролируемое
                  // поле на Android не переносит курсор в конец при смене value —
                  // он остаётся на прежнем смещении, и каждый следующий символ
                  // вставляется в середину. Набор «9 2 3 0 1» с паузами по две
                  // секунды давал «+7 013 279 79 6». Группировка цифр — косметика,
                  // а ломала она главное, поэтому её здесь нет: поле ведёт себя
                  // нативно, а номер приводится к единому виду при отправке.
                  onChangeText={setPhone}
                  placeholder="+7 900 000 00 00"
                  placeholderTextColor={placeholderColor}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  textContentType="telephoneNumber"
                  maxLength={20}
                  autoFocus={serviceConfigured}
                  editable={!login.isPending}
                  accessibilityLabel="Номер телефона"
                />
              </View>

              <View style={styles.field}>
                <AppText variant="label" tone="secondary">
                  Пароль
                </AppText>
                <View style={styles.passwordRow}>
                  <TextInput
                    style={[styles.input, styles.passwordInput]}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Введите пароль"
                    placeholderTextColor={placeholderColor}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="password"
                    textContentType="password"
                    editable={!login.isPending}
                    onSubmitEditing={handleLogin}
                    returnKeyType="go"
                    accessibilityLabel="Пароль"
                  />
                  <Pressable
                    style={styles.eyeButton}
                    onPress={() => setShowPassword(!showPassword)}
                    hitSlop={spacing.sm}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={iconTokens.lg}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                </View>
              </View>

              <Button
                onPress={() => {
                  haptics.tap();
                  handleLogin();
                }}
                variant="brand"
                size="lg"
                fullWidth
                loading={login.isPending}
              >
                Войти
              </Button>

              <AppText variant="caption" tone="muted" center>
                Пароль выдаётся администратором службы
              </AppText>
            </Surface>
          </FadeIn>

          <FadeIn delay={180} style={styles.footer}>
            <Button
              onPress={() => openPicker('manual')}
              variant="ghost"
              size="sm"
              icon="key-outline"
            >
              Подключиться по коду или адресу
            </Button>

            <AppText variant="caption" tone="secondary" center>
              v{Constants.expoConfig?.version ?? '?'}
            </AppText>
          </FadeIn>
        </ScrollView>
      </KeyboardAvoidingView>

      <ServicePickerModal
        visible={pickerVisible}
        initialMode={pickerInitialMode}
        onClose={() => setPickerVisible(false)}
      />
    </Screen>
  );
}

const createStyles = (t: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    scrollContent: {
      flexGrow: 1,
      justifyContent: 'center',
      padding: spacing.xl,
      gap: spacing.lg,
    },

    brandHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.xs,
    },
    brandText: {
      gap: 2,
    },
    brandTitle: {
      letterSpacing: -0.3,
    },

    form: { gap: spacing.lg },
    serviceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 54,
      paddingHorizontal: spacing.lg,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceSunken,
    },
    serviceRowEmpty: {
      borderColor: t.colors.borderStrong,
    },
    serviceRowPressed: {
      opacity: 0.78,
    },
    serviceText: {
      flex: 1,
    },
    field: { gap: spacing.sm },
    input: {
      height: 54,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.lg,
      fontSize: text.subheading.fontSize,
      color: t.colors.textPrimary,
      backgroundColor: t.colors.surfaceSunken,
    },
    passwordRow: { justifyContent: 'center' },
    // Место под кнопку-глаз, чтобы текст пароля под неё не заезжал.
    passwordInput: { paddingRight: 52 },
    eyeButton: {
      position: 'absolute',
      right: spacing.md,
      height: 44,
      width: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },

    footer: { gap: spacing.md, alignItems: 'center' },
  });
