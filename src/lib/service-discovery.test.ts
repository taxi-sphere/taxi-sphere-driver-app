/**
 * @file: src/lib/service-discovery.test.ts
 * @description:
 *   Unit-тесты чистой логики каталога служб Discovery, ручного подключения
 *   и deep-link `taxisphere-driver://connect` (HQ-037B).
 * @dependencies: vitest, ./service-discovery
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BRAND_COLOR,
  DEFAULT_COUNTRY_CODE,
  DEFAULT_DISCOVERY_URL,
  EMPTY_CATALOG_MESSAGE,
  OTHER_CITY_KEY,
  filterCities,
  formatServiceLabel,
  getCitiesForCountry,
  getServicesForSelection,
  hasConfiguredService,
  parseDiscoveryResponse,
  parseDriverConnectUrl,
  pluralizeRu,
  resolveInitialCountry,
  resolveManualServerInput,
  resolveServicePickerStep,
} from '@/lib/service-discovery';

describe('DEFAULT_DISCOVERY_URL и пустой каталог', () => {
  it('указывает на актуальный endpoint owner.taxi-sphere.com', () => {
    expect(DEFAULT_DISCOVERY_URL).toBe('https://owner.taxi-sphere.com/api/v1/discovery');
    expect(DEFAULT_DISCOVERY_URL).not.toContain('panel.taxi-sphere.com');
  });

  it('разбирает пустой каталог 200 без ошибки и переводит модалку в спокойное состояние empty', () => {
    const emptyCatalog = parseDiscoveryResponse({
      services: [],
      availableCities: [],
      availableCountries: [],
    });

    expect(emptyCatalog).toEqual({
      services: [],
      availableCities: [],
      availableCountries: [],
    });

    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: null,
        catalog: emptyCatalog,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('empty');

    expect(EMPTY_CATALOG_MESSAGE).toBe(
      'В каталоге пока нет опубликованных служб — введите код службы вручную',
    );
    expect(EMPTY_CATALOG_MESSAGE).not.toMatch(/Не уда[лёя]/i);
  });

  it('корректно переключает шаги при загрузке, повторной попытке, сетевой ошибке и ручном вводе', () => {
    const emptyCatalog = { services: [], availableCities: [], availableCountries: [] };
    const singleCountryCatalog = parseDiscoveryResponse({
      services: [
        {
          serviceId: 'srv-1',
          name: 'Север',
          city: 'Томск',
          countryCode: 'RU',
          apiBaseUrl: 'https://north.example.com',
        },
      ],
    });
    const multiCountryCatalog = parseDiscoveryResponse({
      services: [
        {
          serviceId: 'srv-1',
          name: 'Север',
          city: 'Томск',
          countryCode: 'RU',
          apiBaseUrl: 'https://north.example.com',
        },
        {
          serviceId: 'srv-2',
          name: 'Степь',
          city: 'Астана',
          countryCode: 'KZ',
          apiBaseUrl: 'https://steppe.example.com',
        },
      ],
    });

    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: null,
        catalog: null,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('loading');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: true,
        errorMessage: null,
        catalog: emptyCatalog,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('empty');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: 'Нет связи с каталогом служб.',
        catalog: null,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('error');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: 'Нет связи с каталогом служб.',
        catalog: emptyCatalog,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('error');
    expect(
      resolveServicePickerStep({
        manualMode: true,
        loading: false,
        errorMessage: 'Нет связи с каталогом служб.',
        catalog: null,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('manual');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: null,
        catalog: singleCountryCatalog,
        selectedCountry: 'RU',
        selectedCity: null,
      }),
    ).toBe('city');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: null,
        catalog: multiCountryCatalog,
        selectedCountry: null,
        selectedCity: null,
      }),
    ).toBe('country');
    expect(
      resolveServicePickerStep({
        manualMode: false,
        loading: false,
        errorMessage: null,
        catalog: multiCountryCatalog,
        selectedCountry: 'RU',
        selectedCity: 'Томск',
      }),
    ).toBe('service');
  });
});

describe('parseDiscoveryResponse', () => {
  it('разбирает расширенный ответ с availableCountries и countryCode', () => {
    const catalog = parseDiscoveryResponse({
      services: [
        {
          serviceId: 'srv-1',
          name: 'Север Такси',
          city: 'Томск',
          countryCode: 'ru',
          serviceCode: '201002',
          logoUrl: 'https://cdn.example.com/logo.png',
          brandColor: '#123456',
          apiBaseUrl: 'https://201002.taxi-sphere.com/',
        },
        {
          serviceId: 'srv-2',
          name: 'Степь Такси',
          city: 'Алматы',
          countryCode: 'KZ',
          serviceCode: '301001',
          logoUrl: 'http://insecure.example.com/logo.png',
          brandColor: 'not-a-color',
          apiBaseUrl: 'https://301001.taxi-sphere.com',
        },
      ],
      availableCities: ['Томск', 'Алматы', 'Томск'],
      availableCountries: [
        { code: 'RU', name: 'Россия', citiesCount: 1, servicesCount: 1 },
        { code: 'KZ', name: 'Казахстан', citiesCount: 1, servicesCount: 1 },
      ],
    });

    expect(catalog.services).toHaveLength(2);
    expect(catalog.services[0]).toEqual({
      serviceId: 'srv-1',
      name: 'Север Такси',
      city: 'Томск',
      countryCode: 'RU',
      serviceCode: '201002',
      logoUrl: 'https://cdn.example.com/logo.png',
      brandColor: '#123456',
      apiBaseUrl: 'https://201002.taxi-sphere.com',
    });
    expect(catalog.services[1].logoUrl).toBeNull();
    expect(catalog.services[1].brandColor).toBe(DEFAULT_BRAND_COLOR);
    expect(catalog.availableCities).toEqual(['Алматы', 'Томск']);
    expect(catalog.availableCountries).toHaveLength(2);
  });

  it('вычисляет availableCountries и дефолт RU для старого ответа без них', () => {
    const catalog = parseDiscoveryResponse({
      services: [
        {
          serviceId: 'srv-1',
          name: 'Город',
          city: 'Новосибирск',
          logoUrl: null,
          brandColor: '#00AA55',
          apiBaseUrl: 'https://city1.taxi-sphere.com',
        },
        {
          serviceId: 'srv-2',
          name: 'Экспресс',
          city: 'Новосибирск',
          logoUrl: null,
          brandColor: '#0055AA',
          apiBaseUrl: 'https://city2.taxi-sphere.com',
        },
        {
          serviceId: 'srv-3',
          name: 'Юг',
          city: 'Сочи',
          logoUrl: null,
          brandColor: '#AA5500',
          apiBaseUrl: 'https://south.taxi-sphere.com',
        },
      ],
      availableCities: ['Сочи', 'Новосибирск'],
    });

    expect(catalog.services.every((s) => s.countryCode === DEFAULT_COUNTRY_CODE)).toBe(true);
    expect(catalog.availableCountries).toEqual([
      {
        code: 'RU',
        name: 'Россия',
        citiesCount: 2,
        servicesCount: 3,
      },
    ]);
    expect(resolveInitialCountry(catalog.availableCountries)).toBe('RU');
  });

  it('отбрасывает битые записи и небезопасные URL, не ломая весь каталог', () => {
    const catalog = parseDiscoveryResponse({
      services: [
        {
          serviceId: 'ok',
          name: 'Рабочая',
          city: 'Казань',
          logoUrl: null,
          brandColor: '#4f46e5',
          apiBaseUrl: 'https://ok.taxi-sphere.com',
        },
        {
          serviceId: 'bad-js',
          name: 'Злая',
          city: 'Казань',
          apiBaseUrl: 'javascript:alert(1)',
        },
        {
          serviceId: 'bad-http',
          name: 'Без TLS',
          city: 'Казань',
          apiBaseUrl: 'http://public.example.com',
        },
        {
          serviceId: 'bad-creds',
          name: 'С паролем',
          city: 'Казань',
          apiBaseUrl: 'https://user:pass@example.com',
        },
        null,
      ],
    });

    expect(catalog.services).toHaveLength(1);
    expect(catalog.services[0].serviceId).toBe('ok');
  });

  it('кидает ошибку на невалидную структуру ответа', () => {
    expect(() => parseDiscoveryResponse(null)).toThrow('Не удалось прочитать каталог служб');
    expect(() => parseDiscoveryResponse({ items: [] })).toThrow(
      'Не удалось прочитать каталог служб',
    );
  });
});

describe('выбор страны, городов и служб', () => {
  const services = parseDiscoveryResponse({
    services: [
      {
        serviceId: '1',
        name: 'Бета',
        city: 'Томск',
        countryCode: 'RU',
        apiBaseUrl: 'https://beta.taxi-sphere.com',
      },
      {
        serviceId: '2',
        name: 'Альфа',
        city: 'Томск',
        countryCode: 'RU',
        apiBaseUrl: 'https://alpha.taxi-sphere.com',
      },
      {
        serviceId: '3',
        name: 'Без города',
        city: null,
        countryCode: 'RU',
        apiBaseUrl: 'https://noc.taxi-sphere.com',
      },
      {
        serviceId: '4',
        name: 'Астана Такси',
        city: 'Астана',
        countryCode: 'KZ',
        apiBaseUrl: 'https://astana.taxi-sphere.com',
      },
    ],
  }).services;

  it('автовыбирает единственную страну и возвращает null при нескольких', () => {
    expect(
      resolveInitialCountry([{ code: 'RU', name: 'Россия', citiesCount: 1, servicesCount: 2 }]),
    ).toBe('RU');
    expect(
      resolveInitialCountry([
        { code: 'RU', name: 'Россия', citiesCount: 1, servicesCount: 2 },
        { code: 'KZ', name: 'Казахстан', citiesCount: 1, servicesCount: 1 },
      ]),
    ).toBeNull();
    expect(resolveInitialCountry([])).toBeNull();
  });

  it('возвращает города страны и отдельную группу для служб без города', () => {
    expect(getCitiesForCountry(services, 'RU')).toEqual(['Томск', OTHER_CITY_KEY]);
    expect(getCitiesForCountry(services, 'KZ')).toEqual(['Астана']);
  });

  it('фильтрует города без учёта регистра', () => {
    const cities = ['Алматы', 'Астана', 'Казань', 'Томск', OTHER_CITY_KEY];
    expect(filterCities(cities, 'том')).toEqual(['Томск']);
    expect(filterCities(cities, 'другой')).toEqual([OTHER_CITY_KEY]);
    expect(filterCities(cities, '')).toEqual(cities);
  });

  it('фильтрует и сортирует службы по стране и городу', () => {
    const tomsk = getServicesForSelection(services, 'RU', 'Томск');
    expect(tomsk.map((s) => s.name)).toEqual(['Альфа', 'Бета']);

    const uncategorized = getServicesForSelection(services, 'RU', OTHER_CITY_KEY);
    expect(uncategorized.map((s) => s.serviceId)).toEqual(['3']);
  });
});

describe('resolveManualServerInput', () => {
  it('преобразует короткий код из 4–10 цифр в поддомен taxi-sphere.com', () => {
    expect(resolveManualServerInput('201002')).toEqual({
      ok: true,
      url: 'https://201002.taxi-sphere.com',
      kind: 'code',
      code: '201002',
    });
    expect(resolveManualServerInput('  1234  ')).toEqual({
      ok: true,
      url: 'https://1234.taxi-sphere.com',
      kind: 'code',
      code: '1234',
    });
    expect(resolveManualServerInput('1234567890')).toEqual({
      ok: true,
      url: 'https://1234567890.taxi-sphere.com',
      kind: 'code',
      code: '1234567890',
    });
  });

  it('подставляет https:// для домена без схемы и нормализует полный URL', () => {
    expect(resolveManualServerInput('taxi-city.ru')).toEqual({
      ok: true,
      url: 'https://taxi-city.ru',
      kind: 'url',
    });
    expect(resolveManualServerInput('https://Taxi-City.ru/')).toEqual({
      ok: true,
      url: 'https://taxi-city.ru',
      kind: 'url',
    });
  });

  it('разрешает локальный http:// для отладки', () => {
    expect(resolveManualServerInput('http://localhost:3003/')).toEqual({
      ok: true,
      url: 'http://localhost:3003',
      kind: 'url',
    });
    expect(resolveManualServerInput('localhost:3003')).toEqual({
      ok: true,
      url: 'http://localhost:3003',
      kind: 'url',
    });
    expect(resolveManualServerInput('http://10.0.2.2:3003')).toEqual({
      ok: true,
      url: 'http://10.0.2.2:3003',
      kind: 'url',
    });
    const privateLanHost = [192, 168, 1, 25].join('.');
    expect(resolveManualServerInput(`http://${privateLanHost}:3003`)).toEqual({
      ok: true,
      url: `http://${privateLanHost}:3003`,
      kind: 'url',
    });
  });

  it('отклоняет небезопасные схемы, публичный http://, короткие числа и мусор', () => {
    const invalidInputs = [
      '',
      '   ',
      '123',
      '12345678901',
      'http://taxi-city.ru',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>',
      'ftp://taxi-city.ru',
      'https://user:pass@taxi-city.ru',
      'https://taxi-city.ru?x=1',
      'https://taxi-city.ru#hash',
      'taxi city.ru',
      'просто-мусор',
      'https://',
    ];

    for (const input of invalidInputs) {
      expect(resolveManualServerInput(input).ok, `input=${input}`).toBe(false);
    }
  });
});

describe('parseDriverConnectUrl', () => {
  it('разбирает валидные deep-link с обеими схемами', () => {
    const url =
      'taxisphere-driver://connect?server=https%3A%2F%2F201002.taxi-sphere.com%2F&name=%D0%A1%D0%B5%D0%B2%D0%B5%D1%80&city=%D0%A2%D0%BE%D0%BC%D1%81%D0%BA';
    expect(parseDriverConnectUrl(url)).toEqual({
      serverUrl: 'https://201002.taxi-sphere.com',
      serviceName: 'Север',
      serviceCity: 'Томск',
    });

    expect(
      parseDriverConnectUrl('taxi-sphere-driver://connect?server=https://city.example.com'),
    ).toEqual({
      serverUrl: 'https://city.example.com',
      serviceName: null,
      serviceCity: null,
    });

    expect(
      parseDriverConnectUrl('taxisphere-driver:///connect?server=http://localhost:3003&name=Dev'),
    ).toEqual({
      serverUrl: 'http://localhost:3003',
      serviceName: 'Dev',
      serviceCity: null,
    });
  });

  it('отклоняет невалидные и небезопасные deep-link', () => {
    const badUrls = [
      '',
      'not-a-url',
      'https://owner.taxi-sphere.com/connect?server=https://a.example.com',
      'taxisphere-driver://orders?server=https://a.example.com',
      'taxisphere-driver://connect',
      'taxisphere-driver://connect?server=javascript:alert(1)',
      'taxisphere-driver://connect?server=file:///etc/passwd',
      'taxisphere-driver://connect?server=http://public.example.com',
      'taxisphere-driver://connect?server=https://user:pass@public.example.com',
      'taxisphere-driver://connect?server=201002',
    ];

    for (const badUrl of badUrls) {
      expect(parseDriverConnectUrl(badUrl), `url=${badUrl}`).toBeNull();
    }
  });
});

describe('вспомогательные функции отображения', () => {
  it('formatServiceLabel и hasConfiguredService работают предсказуемо', () => {
    expect(formatServiceLabel('Север', 'Томск', 'https://201002.taxi-sphere.com')).toBe(
      'Север · Томск',
    );
    expect(formatServiceLabel('Север', null, 'https://201002.taxi-sphere.com')).toBe('Север');
    expect(formatServiceLabel(null, null, 'https://201002.taxi-sphere.com')).toBe(
      '201002.taxi-sphere.com',
    );
    expect(formatServiceLabel(null, null, '')).toBeNull();
    expect(hasConfiguredService('')).toBe(false);
    expect(hasConfiguredService('https://201002.taxi-sphere.com')).toBe(true);
  });

  it('pluralizeRu склоняет числительные', () => {
    expect(pluralizeRu(1, 'служба', 'службы', 'служб')).toBe('служба');
    expect(pluralizeRu(2, 'служба', 'службы', 'служб')).toBe('службы');
    expect(pluralizeRu(5, 'служба', 'службы', 'служб')).toBe('служб');
    expect(pluralizeRu(11, 'служба', 'службы', 'служб')).toBe('служб');
    expect(pluralizeRu(21, 'город', 'города', 'городов')).toBe('город');
  });
});
