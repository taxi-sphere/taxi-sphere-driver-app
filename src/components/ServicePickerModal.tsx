/**
 * @file: src/components/ServicePickerModal.tsx
 * @description:
 *   Модальный выбор службы такси: «Страна → Город → Служба» с автовыбором
 *   единственной страны, поиском города (> 5 городов) и запасным подключением
 *   по короткому коду или адресу сервера (HQ-037B).
 * @dependencies: @/api/discovery.api, @/lib/service-discovery, @/lib/constants,
 *                @/stores/settings.store, @/lib/theme, @/lib/haptics, @/components/ui
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { fetchDiscoveryCatalog } from '@/api/discovery.api';
import { resetSocketUrlCache } from '@/lib/constants';
import { haptics } from '@/lib/haptics';
import {
  CITY_SEARCH_THRESHOLD,
  DISCOVERY_ERROR_FALLBACK,
  DISCOVERY_ERROR_TITLE,
  EMPTY_CATALOG_MESSAGE,
  EMPTY_CATALOG_TITLE,
  filterCities,
  getCitiesForCountry,
  getCityDisplayLabel,
  getCountryName,
  getServicesForSelection,
  pluralizeRu,
  resolveInitialCountry,
  resolveManualServerInput,
  resolveServicePickerStep,
  type DiscoveryCatalog,
  type DiscoveryCountryOption,
  type DiscoveryServiceItem,
} from '@/lib/service-discovery';
import { useSettingsStore } from '@/stores/settings.store';
import {
  icon as iconTokens,
  radius,
  spacing,
  text,
  touch,
  useTheme,
  useThemedStyles,
  type Theme,
} from '@/lib/theme';
import { AppText, Button, Divider, IconButton, Surface } from '@/components/ui';

export interface SelectedServicePayload {
  serverUrl: string;
  serviceName: string | null;
  serviceCity: string | null;
}

export interface ServicePickerModalProps {
  visible: boolean;
  initialMode?: 'catalog' | 'manual';
  onClose: () => void;
  onSelected?: (selection: SelectedServicePayload) => void;
}

export function ServicePickerModal({
  visible,
  initialMode = 'catalog',
  onClose,
  onSelected,
}: ServicePickerModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const currentServerUrl = useSettingsStore((s) => s.serverUrl);
  const setService = useSettingsStore((s) => s.setService);
  const setServerUrl = useSettingsStore((s) => s.setServerUrl);

  const [catalog, setCatalog] = useState<DiscoveryCatalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [manualMode, setManualMode] = useState(initialMode === 'manual');
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [selectedCity, setSelectedCity] = useState<string | null>(null);
  const [cityQuery, setCityQuery] = useState('');

  const [manualInput, setManualInput] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    setErrorMessage(null);

    try {
      const data = await fetchDiscoveryCatalog(undefined, { signal: controller.signal });
      if (seq !== requestSeqRef.current) return;

      setCatalog(data);
      const initialCountry = resolveInitialCountry(data.availableCountries);
      setSelectedCountry(initialCountry);
      setSelectedCity(null);
      setCityQuery('');
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const message =
        err instanceof Error ? err.message : 'Не удалось загрузить список служб';
      setErrorMessage(message);
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      abortRef.current?.abort();
      return;
    }

    setManualMode(initialMode === 'manual');
    setSelectedCity(null);
    setCityQuery('');
    setManualInput('');
    setManualError(null);

    if (initialMode === 'catalog') {
      void loadCatalog();
    } else {
      setErrorMessage(null);
      setLoading(false);
    }

    return () => {
      abortRef.current?.abort();
    };
  }, [visible, initialMode, loadCatalog]);

  const countries = useMemo(
    () => catalog?.availableCountries ?? [],
    [catalog],
  );
  const hasMultipleCountries = countries.length > 1;

  const countryCities = useMemo(() => {
    if (!catalog) return [];
    return getCitiesForCountry(catalog.services, selectedCountry);
  }, [catalog, selectedCountry]);

  const filteredCities = useMemo(
    () => filterCities(countryCities, cityQuery),
    [countryCities, cityQuery],
  );

  const cityServiceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!catalog) return counts;
    for (const city of countryCities) {
      counts.set(city, getServicesForSelection(catalog.services, selectedCountry, city).length);
    }
    return counts;
  }, [catalog, countryCities, selectedCountry]);

  const servicesForCity = useMemo(() => {
    if (!catalog || !selectedCity) return [];
    return getServicesForSelection(catalog.services, selectedCountry, selectedCity);
  }, [catalog, selectedCountry, selectedCity]);

  const step = resolveServicePickerStep({
    manualMode,
    loading,
    errorMessage,
    catalog,
    selectedCountry,
    selectedCity,
  });

  const canGoBack =
    (step === 'manual' && Boolean(catalog && catalog.services.length > 0)) ||
    step === 'service' ||
    (step === 'city' && hasMultipleCountries);

  const handleBack = () => {
    haptics.tap();
    if (step === 'manual') {
      setManualMode(false);
      setManualError(null);
      return;
    }
    if (step === 'service') {
      setSelectedCity(null);
      return;
    }
    if (step === 'city' && hasMultipleCountries) {
      setSelectedCountry(null);
      setCityQuery('');
    }
  };

  const handleSelectCountry = (country: DiscoveryCountryOption) => {
    haptics.tap();
    setSelectedCountry(country.code);
    setSelectedCity(null);
    setCityQuery('');
  };

  const handleSelectCity = (cityKey: string) => {
    haptics.tap();
    setSelectedCity(cityKey);
  };

  const handleSelectService = (service: DiscoveryServiceItem) => {
    haptics.tap();
    const payload: SelectedServicePayload = {
      serverUrl: service.apiBaseUrl,
      serviceName: service.name,
      serviceCity: service.city,
    };
    setService(payload);
    resetSocketUrlCache();
    onSelected?.(payload);
    onClose();
  };

  const handleConnectManual = () => {
    const resolved = resolveManualServerInput(manualInput);
    if (!resolved.ok) {
      setManualError(resolved.error);
      return;
    }

    haptics.tap();
    setManualError(null);
    setServerUrl(resolved.url);
    resetSocketUrlCache();
    onSelected?.({
      serverUrl: resolved.url,
      serviceName: null,
      serviceCity: null,
    });
    onClose();
  };

  const handleOpenManual = () => {
    haptics.tap();
    setManualError(null);
    setManualMode(true);
  };

  const handleOpenCatalogFromManual = () => {
    haptics.tap();
    setManualMode(false);
    setManualError(null);
    if (!catalog || errorMessage) {
      void loadCatalog();
    }
  };

  const headerTitle =
    step === 'manual'
      ? 'Код или адрес сервера'
      : step === 'country'
        ? 'Выберите страну'
        : step === 'city'
          ? 'Выберите город'
          : step === 'service'
            ? 'Выберите службу'
            : 'Выбор службы такси';

  const headerSubtitle =
    step === 'city' && selectedCountry && hasMultipleCountries
      ? getCountryName(selectedCountry)
      : step === 'service' && selectedCity
        ? hasMultipleCountries && selectedCountry
          ? `${getCountryName(selectedCountry)} · ${getCityDisplayLabel(selectedCity)}`
          : getCityDisplayLabel(selectedCity)
        : null;

  const renderManualForm = () => (
    <View style={styles.manualBlock}>
      <AppText variant="label" tone="secondary">
        Код службы или адрес сервера
      </AppText>
      <TextInput
        style={styles.input}
        value={manualInput}
        onChangeText={(value) => {
          setManualInput(value);
          if (manualError) setManualError(null);
        }}
        placeholder="201002 или taxi-city.ru"
        placeholderTextColor={colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={step === 'manual'}
        keyboardType="url"
        returnKeyType="go"
        onSubmitEditing={handleConnectManual}
        accessibilityLabel="Код службы или адрес сервера"
      />
      {manualError ? (
        <AppText variant="caption" tone="danger">
          {manualError}
        </AppText>
      ) : (
        <AppText variant="caption" tone="muted">
          Введите код службы (например, 201002) или адрес сервера (например, taxi-city.ru).
        </AppText>
      )}
      <Button onPress={handleConnectManual} size="md" fullWidth>
        Подключить
      </Button>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      statusBarTranslucent
      onRequestClose={canGoBack ? handleBack : onClose}
    >
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.header}>
            <View style={styles.headerSide}>
              {canGoBack ? (
                <IconButton
                  icon="chevron-back"
                  onPress={handleBack}
                  accessibilityLabel="Назад"
                  size={40}
                />
              ) : null}
            </View>

            <View style={styles.headerCenter}>
              <AppText variant="subheading" numberOfLines={1} center>
                {headerTitle}
              </AppText>
              {headerSubtitle ? (
                <AppText variant="caption" tone="muted" numberOfLines={1} center>
                  {headerSubtitle}
                </AppText>
              ) : null}
            </View>

            <View style={[styles.headerSide, styles.headerRight]}>
              <IconButton
                icon="close"
                onPress={onClose}
                accessibilityLabel="Закрыть"
                size={40}
              />
            </View>
          </View>

          <Divider />

          <View style={styles.body}>
            {step === 'loading' ? (
              <View style={styles.centered}>
                <ActivityIndicator size="large" color={colors.primary} />
                <AppText variant="body" tone="muted">
                  Загрузка списка служб…
                </AppText>
              </View>
            ) : null}

            {step === 'empty' ? (
              <ScrollView
                contentContainerStyle={styles.stateScroll}
                keyboardShouldPersistTaps="handled"
              >
                <Surface level={1} style={styles.stateCard}>
                  <View style={styles.stateIconCircle}>
                    <Ionicons
                      name="business-outline"
                      size={iconTokens.xl}
                      color={colors.textSecondary}
                    />
                  </View>
                  <AppText variant="subheading" center>
                    {EMPTY_CATALOG_TITLE}
                  </AppText>
                  <AppText variant="body" tone="secondary" center>
                    {EMPTY_CATALOG_MESSAGE}
                  </AppText>
                  <Button
                    onPress={handleOpenManual}
                    variant="primary"
                    icon="key-outline"
                    fullWidth
                  >
                    Ввести код службы
                  </Button>
                  <Button
                    onPress={() => void loadCatalog()}
                    variant="ghost"
                    icon="refresh"
                    loading={loading}
                    fullWidth
                  >
                    Обновить каталог
                  </Button>
                </Surface>
              </ScrollView>
            ) : null}

            {step === 'error' ? (
              <ScrollView
                contentContainerStyle={styles.stateScroll}
                keyboardShouldPersistTaps="handled"
              >
                <Surface level={1} style={styles.stateCard}>
                  <View style={styles.stateIconCircle}>
                    <Ionicons
                      name="cloud-offline-outline"
                      size={iconTokens.xl}
                      color={colors.textSecondary}
                    />
                  </View>
                  <AppText variant="subheading" center>
                    {DISCOVERY_ERROR_TITLE}
                  </AppText>
                  <AppText variant="body" tone="secondary" center>
                    {errorMessage ?? DISCOVERY_ERROR_FALLBACK}
                  </AppText>
                  <Button
                    onPress={() => void loadCatalog()}
                    variant="primary"
                    icon="refresh"
                    loading={loading}
                    fullWidth
                  >
                    Повторить
                  </Button>
                  <Button
                    onPress={handleOpenManual}
                    variant="secondary"
                    icon="key-outline"
                    fullWidth
                  >
                    Ввести код службы вручную
                  </Button>
                </Surface>
              </ScrollView>
            ) : null}

            {step === 'manual' ? (
              <ScrollView
                contentContainerStyle={styles.manualScroll}
                keyboardShouldPersistTaps="handled"
              >
                <Surface level={1} style={styles.manualCard}>
                  {renderManualForm()}
                </Surface>
                {!catalog || catalog.services.length === 0 ? (
                  <Button
                    onPress={handleOpenCatalogFromManual}
                    variant="ghost"
                    icon="list-outline"
                  >
                    Открыть каталог служб
                  </Button>
                ) : null}
              </ScrollView>
            ) : null}

            {step === 'country' ? (
              <FlatList
                data={countries}
                keyExtractor={(item) => item.code}
                contentContainerStyle={styles.listContent}
                ItemSeparatorComponent={() => <Divider style={styles.listSeparator} />}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <Pressable
                    style={({ pressed }) => [
                      styles.row,
                      pressed && { backgroundColor: colors.surfaceSunken },
                    ]}
                    onPress={() => handleSelectCountry(item)}
                    accessibilityRole="button"
                    accessibilityLabel={item.name}
                  >
                    <View style={styles.rowText}>
                      <AppText variant="bodyStrong">{item.name}</AppText>
                      <AppText variant="caption" tone="muted">
                        {item.citiesCount}{' '}
                        {pluralizeRu(item.citiesCount, 'город', 'города', 'городов')} ·{' '}
                        {item.servicesCount}{' '}
                        {pluralizeRu(item.servicesCount, 'служба', 'службы', 'служб')}
                      </AppText>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={iconTokens.md}
                      color={colors.textMuted}
                    />
                  </Pressable>
                )}
              />
            ) : null}

            {step === 'city' ? (
              <View style={styles.flex}>
                {hasMultipleCountries && selectedCountry ? (
                  <View style={styles.countrySwitchBar}>
                    <AppText variant="caption" tone="muted" numberOfLines={1} style={styles.flex}>
                      Страна: {getCountryName(selectedCountry)}
                    </AppText>
                    <Pressable
                      onPress={handleBack}
                      hitSlop={spacing.sm}
                      accessibilityRole="button"
                      accessibilityLabel="Сменить страну"
                    >
                      <AppText variant="label" tone="brand">
                        Сменить
                      </AppText>
                    </Pressable>
                  </View>
                ) : null}

                {countryCities.length > CITY_SEARCH_THRESHOLD ? (
                  <View style={styles.searchWrap}>
                    <View style={styles.searchField}>
                      <Ionicons
                        name="search-outline"
                        size={iconTokens.md}
                        color={colors.textMuted}
                      />
                      <TextInput
                        style={styles.searchInput}
                        value={cityQuery}
                        onChangeText={setCityQuery}
                        placeholder="Поиск города"
                        placeholderTextColor={colors.textMuted}
                        autoCapitalize="words"
                        autoCorrect={false}
                        returnKeyType="search"
                        accessibilityLabel="Поиск города"
                      />
                      {cityQuery ? (
                        <Pressable
                          onPress={() => setCityQuery('')}
                          hitSlop={spacing.sm}
                          accessibilityRole="button"
                          accessibilityLabel="Очистить поиск"
                        >
                          <Ionicons
                            name="close-circle"
                            size={iconTokens.md}
                            color={colors.textMuted}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                <FlatList
                  data={filteredCities}
                  keyExtractor={(item) => item}
                  contentContainerStyle={styles.listContent}
                  ItemSeparatorComponent={() => <Divider style={styles.listSeparator} />}
                  keyboardShouldPersistTaps="handled"
                  ListEmptyComponent={
                    <View style={styles.emptyList}>
                      <AppText variant="body" tone="muted" center>
                        Город не найден
                      </AppText>
                    </View>
                  }
                  renderItem={({ item }) => {
                    const count = cityServiceCounts.get(item) ?? 0;
                    const label = getCityDisplayLabel(item);
                    return (
                      <Pressable
                        style={({ pressed }) => [
                          styles.row,
                          pressed && { backgroundColor: colors.surfaceSunken },
                        ]}
                        onPress={() => handleSelectCity(item)}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                      >
                        <View style={styles.rowText}>
                          <AppText variant="bodyStrong">{label}</AppText>
                          <AppText variant="caption" tone="muted">
                            {count} {pluralizeRu(count, 'служба', 'службы', 'служб')}
                          </AppText>
                        </View>
                        <Ionicons
                          name="chevron-forward"
                          size={iconTokens.md}
                          color={colors.textMuted}
                        />
                      </Pressable>
                    );
                  }}
                />
              </View>
            ) : null}

            {step === 'service' ? (
              <FlatList
                data={servicesForCity}
                keyExtractor={(item) => item.serviceId}
                contentContainerStyle={styles.listContent}
                ItemSeparatorComponent={() => <Divider style={styles.listSeparator} />}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  <View style={styles.emptyList}>
                    <AppText variant="body" tone="muted" center>
                      В этом городе нет доступных служб
                    </AppText>
                  </View>
                }
                renderItem={({ item }) => {
                  const isActive =
                    currentServerUrl.trim().replace(/\/+$/, '') === item.apiBaseUrl;
                  return (
                    <Pressable
                      style={({ pressed }) => [
                        styles.row,
                        pressed && { backgroundColor: colors.surfaceSunken },
                      ]}
                      onPress={() => handleSelectService(item)}
                      accessibilityRole="button"
                      accessibilityLabel={item.name}
                    >
                      <View
                        style={[
                          styles.brandDot,
                          { backgroundColor: item.brandColor },
                        ]}
                      />
                      <View style={styles.rowText}>
                        <AppText variant="bodyStrong" numberOfLines={1}>
                          {item.name}
                        </AppText>
                        <AppText variant="caption" tone="muted" numberOfLines={1}>
                          {item.city ?? item.apiBaseUrl.replace(/^https?:\/\//, '')}
                        </AppText>
                      </View>
                      <Ionicons
                        name={isActive ? 'checkmark-circle' : 'chevron-forward'}
                        size={iconTokens.md}
                        color={isActive ? colors.primary : colors.textMuted}
                      />
                    </Pressable>
                  );
                }}
              />
            ) : null}
          </View>

          {step !== 'manual' && step !== 'error' && step !== 'empty' ? (
            <View style={styles.footer}>
              <Divider />
              <View style={styles.footerInner}>
                <Button
                  onPress={handleOpenManual}
                  variant="ghost"
                  size="md"
                  icon="key-outline"
                  fullWidth
                >
                  Подключиться по коду или адресу
                </Button>
              </View>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const createStyles = (t: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    root: {
      flex: 1,
      backgroundColor: t.colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      minHeight: touch.primary,
      backgroundColor: t.colors.surface,
    },
    headerSide: {
      width: 48,
      alignItems: 'flex-start',
      justifyContent: 'center',
    },
    headerRight: {
      alignItems: 'flex-end',
    },
    headerCenter: {
      flex: 1,
      gap: 2,
      paddingHorizontal: spacing.xs,
    },
    body: {
      flex: 1,
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.md,
      padding: spacing.xl,
    },
    countrySwitchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      backgroundColor: t.colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: t.colors.border,
    },
    searchWrap: {
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      backgroundColor: t.colors.background,
    },
    searchField: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      height: touch.min,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surface,
    },
    searchInput: {
      flex: 1,
      fontSize: text.body.fontSize,
      color: t.colors.textPrimary,
      paddingVertical: 0,
    },
    listContent: {
      paddingVertical: spacing.sm,
    },
    listSeparator: {
      marginLeft: spacing.lg,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: touch.primary,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      backgroundColor: t.colors.surface,
    },
    rowText: {
      flex: 1,
      gap: 2,
    },
    brandDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: t.colors.border,
    },
    emptyList: {
      padding: spacing.xxl,
    },
    stateScroll: {
      padding: spacing.lg,
      gap: spacing.lg,
    },
    stateCard: {
      alignItems: 'center',
      gap: spacing.md,
    },
    stateIconCircle: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.colors.surfaceSunken,
    },
    manualScroll: {
      padding: spacing.lg,
      gap: spacing.md,
    },
    manualCard: {
      gap: spacing.md,
    },
    manualBlock: {
      gap: spacing.md,
    },
    input: {
      height: 52,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: radius.md,
      paddingHorizontal: spacing.lg,
      fontSize: text.body.fontSize,
      color: t.colors.textPrimary,
      backgroundColor: t.colors.surfaceSunken,
    },
    footer: {
      backgroundColor: t.colors.surface,
    },
    footerInner: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
  });
