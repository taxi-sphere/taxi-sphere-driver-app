/**
 * @file: src/lib/service-discovery.ts
 * @description:
 *   Чистая логика каталога служб Discovery («Страна → Город → Служба»),
 *   ручного подключения по коду/адресу и разбора deep-link
 *   `taxisphere-driver://connect?server=...` (HQ-037B).
 *
 *   Модуль не импортирует react-native — безопасно используется в API, UI
 *   и unit-тестах Vitest.
 * @dependencies: zod
 */

import { z } from 'zod';

export const DEFAULT_DISCOVERY_URL = 'https://owner.taxi-sphere.com/api/v1/discovery';
export const DISCOVERY_TIMEOUT_MS = 8_000;
export const DEFAULT_COUNTRY_CODE = 'RU';
export const DEFAULT_SERVICES_DOMAIN = 'taxi-sphere.com';
export const DEFAULT_BRAND_COLOR = '#4f46e5';
export const CITY_SEARCH_THRESHOLD = 5;
export const OTHER_CITY_KEY = '__other__';
export const OTHER_CITY_LABEL = 'Другой город';
export const EMPTY_CATALOG_TITLE = 'Каталог пока пуст';
export const EMPTY_CATALOG_MESSAGE =
  'В каталоге пока нет опубликованных служб — введите код службы вручную';
export const DISCOVERY_ERROR_TITLE = 'Не удалось загрузить каталог';
export const DISCOVERY_ERROR_FALLBACK =
  'Проверьте подключение к интернету и попробуйте ещё раз.';

const MAX_URL_LENGTH = 500;
const MAX_LABEL_LENGTH = 120;
const SERVICE_CODE_RE = /^\d{4,10}$/;
const COUNTRY_CODE_RE = /^[A-Z]{2}$/;
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;
const DISALLOWED_SCHEME_PREFIX_RE =
  /^(?:javascript|file|data|vbscript|about|blob|mailto|tel|ftp|ws|wss):/i;
const CONNECT_SCHEMES = new Set(['taxisphere-driver:', 'taxi-sphere-driver:']);

const COUNTRY_NAMES_RU: Record<string, string> = {
  RU: 'Россия',
  KZ: 'Казахстан',
  BY: 'Беларусь',
  KG: 'Киргизия',
  UZ: 'Узбекистан',
  TJ: 'Таджикистан',
  AM: 'Армения',
  AZ: 'Азербайджан',
  GE: 'Грузия',
  MD: 'Молдова',
  UA: 'Украина',
  TR: 'Турция',
};

export interface DiscoveryServiceItem {
  serviceId: string;
  name: string;
  city: string | null;
  countryCode: string;
  serviceCode: string | null;
  logoUrl: string | null;
  brandColor: string;
  apiBaseUrl: string;
}

export interface DiscoveryCountryOption {
  code: string;
  name: string;
  citiesCount: number;
  servicesCount: number;
}

export interface DiscoveryCatalog {
  services: DiscoveryServiceItem[];
  availableCities: string[];
  availableCountries: DiscoveryCountryOption[];
}

export type ResolveServerResult =
  | { ok: true; url: string; kind: 'code' | 'url'; code?: string }
  | { ok: false; error: string };

export interface ParsedDriverConnect {
  serverUrl: string;
  serviceName: string | null;
  serviceCity: string | null;
}

export type ServicePickerStep =
  | 'loading'
  | 'empty'
  | 'error'
  | 'country'
  | 'city'
  | 'service'
  | 'manual';

export interface ResolveServicePickerStepInput {
  manualMode: boolean;
  loading: boolean;
  errorMessage: string | null;
  catalog: DiscoveryCatalog | null;
  selectedCountry: string | null;
  selectedCity: string | null;
}

/**
 * Определить текущий экран модалки выбора службы.
 * Пустой каталог (`services: []` после ответа 200) — спокойное состояние
 * `'empty'`, а не ошибка `'error'`. Если повторная загрузка из пустого
 * каталога упала с ошибкой сети, показываем `'error'`.
 */
export function resolveServicePickerStep(
  input: ResolveServicePickerStepInput,
): ServicePickerStep {
  if (input.manualMode) return 'manual';
  if (input.loading && !input.catalog) return 'loading';
  if (input.errorMessage && (!input.catalog || input.catalog.services.length === 0)) {
    return 'error';
  }
  if (!input.catalog) return 'loading';
  if (input.catalog.services.length === 0) return 'empty';
  if (input.selectedCountry && input.selectedCity) return 'service';
  if (input.selectedCountry) return 'city';
  if (input.catalog.availableCountries.length > 1) return 'country';
  return 'city';
}

const rawServiceSchema = z.object({
  serviceId: z.string().min(1),
  name: z.string().min(1),
  city: z.string().nullish(),
  countryCode: z.string().nullish(),
  serviceCode: z.string().nullish(),
  logoUrl: z.string().nullish(),
  brandColor: z.string().nullish(),
  apiBaseUrl: z.string().min(1),
});

const rawCountrySchema = z.object({
  code: z.string().min(1),
  name: z.string().nullish(),
  citiesCount: z.number().finite().nonnegative().nullish(),
  servicesCount: z.number().finite().nonnegative().nullish(),
});

const rawDiscoveryEnvelopeSchema = z.object({
  services: z.array(z.unknown()),
  availableCities: z.array(z.unknown()).optional(),
  availableCountries: z.array(z.unknown()).optional(),
});

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeOptionalText(value: unknown, maxLength = MAX_LABEL_LENGTH): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || hasControlChars(trimmed)) return null;
  return trimmed.slice(0, maxLength);
}

function normalizeCountryCode(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_COUNTRY_CODE;
  const upper = value.trim().toUpperCase();
  return COUNTRY_CODE_RE.test(upper) ? upper : DEFAULT_COUNTRY_CODE;
}

export function getCountryName(code: string): string {
  const normalized = normalizeCountryCode(code);
  return COUNTRY_NAMES_RU[normalized] ?? normalized;
}

function isLocalDebugHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local')) return true;
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (octets.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = octets;
  // Loopback и RFC1918 диапазоны для эмулятора и локальной отладки.
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isValidPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (!host.includes('.') || host.length > 253) return false;
  const labels = host.split('.');
  if (labels.some((label) => !label || label.length > 63)) return false;
  if (
    labels.some(
      (label) => !/^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(label),
    )
  ) {
    return false;
  }
  const tld = labels[labels.length - 1];
  return /^(?:\p{L}{2,63}|xn--[a-z0-9-]{2,59})$/u.test(tld);
}

/**
 * Строгая валидация абсолютного URL сервера (`https://` или локальный `http://` для отладки).
 */
export function validateServerUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Введите адрес сервера' };
  }
  if (trimmed.length > MAX_URL_LENGTH || /\s/.test(trimmed) || hasControlChars(trimmed)) {
    return { ok: false, error: 'Некорректный адрес сервера' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Некорректный адрес сервера' };
  }

  const isLocal = isLocalDebugHost(parsed.hostname);
  if (parsed.protocol === 'http:' && !isLocal) {
    return { ok: false, error: 'Для подключения используйте защищённый адрес https://' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Поддерживаются только адреса https:// (или локальный http://)' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Логин и пароль в адресе сервера не допускаются' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'Адрес сервера не должен содержать параметры запроса' };
  }
  if (!parsed.hostname || (!isLocal && !isValidPublicHostname(parsed.hostname))) {
    return { ok: false, error: 'Проверьте доменное имя сервера' };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${parsed.protocol}//${parsed.host}${cleanPath}` };
}

function sanitizeLogoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /\s/.test(trimmed) || hasControlChars(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function sanitizeBrandColor(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_BRAND_COLOR;
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : DEFAULT_BRAND_COLOR;
}

function deriveCountriesFromServices(services: DiscoveryServiceItem[]): DiscoveryCountryOption[] {
  const byCode = new Map<string, { cities: Set<string>; servicesCount: number }>();

  for (const item of services) {
    const code = item.countryCode;
    let bucket = byCode.get(code);
    if (!bucket) {
      bucket = { cities: new Set<string>(), servicesCount: 0 };
      byCode.set(code, bucket);
    }
    bucket.servicesCount += 1;
    if (item.city) {
      bucket.cities.add(item.city);
    }
  }

  return Array.from(byCode.entries())
    .map(([code, bucket]) => ({
      code,
      name: getCountryName(code),
      citiesCount: bucket.cities.size,
      servicesCount: bucket.servicesCount,
    }))
    .sort((a, b) => {
      if (b.servicesCount !== a.servicesCount) return b.servicesCount - a.servicesCount;
      return a.name.localeCompare(b.name, 'ru');
    });
}

/**
 * Мягкий Zod-парсинг ответа `/api/v1/discovery`.
 * Битые записи служб отбрасываются по одной, чтобы не ломать весь каталог.
 * При отсутствии `availableCountries` / `countryCode` (старый ответ сервера)
 * список стран вычисляется из `services` с дефолтом `RU`.
 */
export function parseDiscoveryResponse(raw: unknown): DiscoveryCatalog {
  const envelope = rawDiscoveryEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    throw new Error('Не удалось прочитать каталог служб');
  }

  const services: DiscoveryServiceItem[] = [];
  for (const entry of envelope.data.services) {
    const parsed = rawServiceSchema.safeParse(entry);
    if (!parsed.success) continue;

    const validatedUrl = validateServerUrl(parsed.data.apiBaseUrl);
    if (!validatedUrl.ok) continue;

    const name = sanitizeOptionalText(parsed.data.name);
    if (!name) continue;

    services.push({
      serviceId: parsed.data.serviceId.trim(),
      name,
      city: sanitizeOptionalText(parsed.data.city),
      countryCode: normalizeCountryCode(parsed.data.countryCode),
      serviceCode: sanitizeOptionalText(parsed.data.serviceCode, 32),
      logoUrl: sanitizeLogoUrl(parsed.data.logoUrl),
      brandColor: sanitizeBrandColor(parsed.data.brandColor),
      apiBaseUrl: validatedUrl.url,
    });
  }

  const citySet = new Set<string>();
  if (Array.isArray(envelope.data.availableCities)) {
    for (const rawCity of envelope.data.availableCities) {
      const city = sanitizeOptionalText(rawCity);
      if (city) citySet.add(city);
    }
  }
  for (const item of services) {
    if (item.city) citySet.add(item.city);
  }
  const availableCities = Array.from(citySet).sort((a, b) => a.localeCompare(b, 'ru'));

  let availableCountries: DiscoveryCountryOption[] = [];
  if (Array.isArray(envelope.data.availableCountries)) {
    const derivedMap = new Map(
      deriveCountriesFromServices(services).map((item) => [item.code, item]),
    );
    const seen = new Set<string>();

    for (const rawCountry of envelope.data.availableCountries) {
      const parsed = rawCountrySchema.safeParse(rawCountry);
      if (!parsed.success) continue;

      const code = normalizeCountryCode(parsed.data.code);
      if (seen.has(code)) continue;
      seen.add(code);

      const fallback = derivedMap.get(code);
      availableCountries.push({
        code,
        name: sanitizeOptionalText(parsed.data.name, 80) ?? getCountryName(code),
        citiesCount: parsed.data.citiesCount ?? fallback?.citiesCount ?? 0,
        servicesCount: parsed.data.servicesCount ?? fallback?.servicesCount ?? 0,
      });
    }
  }

  if (availableCountries.length === 0 && services.length > 0) {
    availableCountries = deriveCountriesFromServices(services);
  }

  return {
    services,
    availableCities,
    availableCountries,
  };
}

/**
 * Автовыбор единственной страны: если в каталоге одна страна — пропускаем шаг 1.
 */
export function resolveInitialCountry(countries: DiscoveryCountryOption[]): string | null {
  if (countries.length === 1) return countries[0].code;
  return null;
}

/**
 * Города выбранной страны. Если есть службы без города, добавляется `OTHER_CITY_KEY`.
 */
export function getCitiesForCountry(
  services: DiscoveryServiceItem[],
  countryCode: string | null,
): string[] {
  const normalizedCountry = countryCode ? normalizeCountryCode(countryCode) : null;
  const citySet = new Set<string>();
  let hasUncategorized = false;

  for (const item of services) {
    if (normalizedCountry && item.countryCode !== normalizedCountry) continue;
    if (item.city) {
      citySet.add(item.city);
    } else {
      hasUncategorized = true;
    }
  }

  const cities = Array.from(citySet).sort((a, b) => a.localeCompare(b, 'ru'));
  if (hasUncategorized) {
    cities.push(OTHER_CITY_KEY);
  }
  return cities;
}

export function getCityDisplayLabel(cityKey: string): string {
  return cityKey === OTHER_CITY_KEY ? OTHER_CITY_LABEL : cityKey;
}

/**
 * Быстрая фильтрация списка городов по подстроке.
 */
export function filterCities(cities: string[], query: string): string[] {
  const normalized = query.trim().toLocaleLowerCase('ru');
  if (!normalized) return cities;
  return cities.filter((city) =>
    getCityDisplayLabel(city).toLocaleLowerCase('ru').includes(normalized),
  );
}

/**
 * Службы для выбранной страны и города.
 */
export function getServicesForSelection(
  services: DiscoveryServiceItem[],
  countryCode: string | null,
  cityKey: string | null,
): DiscoveryServiceItem[] {
  const normalizedCountry = countryCode ? normalizeCountryCode(countryCode) : null;
  const normalizedCity = cityKey && cityKey !== OTHER_CITY_KEY
    ? cityKey.trim().toLocaleLowerCase('ru')
    : null;

  return services
    .filter((item) => {
      if (normalizedCountry && item.countryCode !== normalizedCountry) return false;
      if (cityKey === OTHER_CITY_KEY) return !item.city;
      if (normalizedCity) {
        return (item.city?.trim().toLocaleLowerCase('ru') ?? '') === normalizedCity;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/**
 * Разбор ручного ввода:
 * - 4–10 цифр (например `123456`) → `https://123456.taxi-sphere.com`;
 * - домен без схемы (`taxi-city.ru`) → `https://taxi-city.ru`;
 * - полный URL: разрешён `https://` или локальный `http://` для отладки;
 * - опасные схемы (`javascript:`, `file:`, и др.) и мусор отклоняются.
 */
export function resolveManualServerInput(raw: string): ResolveServerResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Введите код службы или адрес сервера' };
  }
  if (/\s/.test(trimmed) || hasControlChars(trimmed)) {
    return { ok: false, error: 'Код или адрес не должны содержать пробелы' };
  }

  if (SERVICE_CODE_RE.test(trimmed)) {
    return {
      ok: true,
      url: `https://${trimmed}.${DEFAULT_SERVICES_DOMAIN}`,
      kind: 'code',
      code: trimmed,
    };
  }

  if (trimmed.includes('://')) {
    const validated = validateServerUrl(trimmed);
    return validated.ok
      ? { ok: true, url: validated.url, kind: 'url' }
      : { ok: false, error: validated.error };
  }

  if (DISALLOWED_SCHEME_PREFIX_RE.test(trimmed)) {
    return { ok: false, error: 'Недопустимая схема адреса' };
  }

  // Для локального адреса без схемы (например localhost:3003) подставляем http://.
  const hostCandidate = trimmed.split('/')[0].split(':')[0];
  const prefix = isLocalDebugHost(hostCandidate) ? 'http://' : 'https://';
  const validated = validateServerUrl(`${prefix}${trimmed}`);
  if (!validated.ok) {
    return {
      ok: false,
      error:
        validated.error === 'Проверьте доменное имя сервера'
          ? 'Введите 4–10 цифр кода службы или корректный адрес сервера'
          : validated.error,
    };
  }

  return { ok: true, url: validated.url, kind: 'url' };
}

/**
 * Безопасный разбор deep-link подключения:
 * `taxisphere-driver://connect?server=https://...&name=...&city=...`
 * (также поддерживается существующая схема `taxi-sphere-driver://`).
 */
export function parseDriverConnectUrl(rawUrl: string): ParsedDriverConnect | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (!CONNECT_SCHEMES.has(parsed.protocol.toLowerCase())) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  const isConnectRoute =
    (host === 'connect' && path === '') || (host === '' && path === 'connect');
  if (!isConnectRoute) {
    return null;
  }

  const serverParam = parsed.searchParams.get('server');
  if (!serverParam) return null;

  const validated = validateServerUrl(serverParam);
  if (!validated.ok) return null;

  return {
    serverUrl: validated.url,
    serviceName: sanitizeOptionalText(parsed.searchParams.get('name')),
    serviceCity: sanitizeOptionalText(parsed.searchParams.get('city')),
  };
}

/**
 * Подпись выбранной службы для экрана входа и настроек.
 */
export function formatServiceLabel(
  serviceName: string | null | undefined,
  serviceCity: string | null | undefined,
  serverUrl: string | null | undefined,
): string | null {
  const name = sanitizeOptionalText(serviceName);
  const city = sanitizeOptionalText(serviceCity);
  if (name && city) return `${name} · ${city}`;
  if (name) return name;

  const url = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (!url) return null;
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

export function hasConfiguredService(serverUrl: string | null | undefined): boolean {
  return typeof serverUrl === 'string' && serverUrl.trim().length > 0;
}

/**
 * Склонение числительных для русского языка (1 город, 2 города, 5 городов).
 */
export function pluralizeRu(count: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  if (mod100 >= 11 && mod100 <= 19) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}
