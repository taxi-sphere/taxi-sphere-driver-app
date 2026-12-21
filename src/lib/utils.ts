/**
 * @file: src/lib/utils.ts
 * @description:
 *   Чистые утилиты без зависимостей от react-native: форматирование (валюта,
 *   расстояние, время), нормализация и маска телефона, разбор адресных строк
 *   и шаг селектора времени подачи.
 *
 *   Модуль намеренно свободен от импортов RN — его функции переиспользуются
 *   на экране входа, в модалке принятия заказа и на экране текущего заказа,
 *   и проверяются без нативного окружения.
 * @dependencies: нет
 * @created: 2026-03-12 18:00:00
 * @updated: 2026-08-28 (v1.5.12)
 */

export const DEFAULT_CURRENCY_SYMBOL = '₽';
export const DEFAULT_MINOR_UNIT_DECIMALS = 0;

const CURRENCY_DEFAULTS: Record<string, { symbol: string; decimals: number }> = {
  RUB: { symbol: '₽', decimals: 0 },
  KZT: { symbol: '₸', decimals: 0 },
  UZS: { symbol: 'UZS', decimals: 0 },
  USD: { symbol: '$', decimals: 2 },
  EUR: { symbol: '€', decimals: 2 },
  BYN: { symbol: 'Br', decimals: 2 },
  KGS: { symbol: 'с', decimals: 2 },
  BHD: { symbol: 'BD', decimals: 3 },
  KWD: { symbol: 'KD', decimals: 3 },
};

/**
 * Разрешить метаданные валюты с безопасным fallback на RUB / ₽ для старых
 * ответов сервера, где поля валюты ещё отсутствуют.
 */
export function resolveCurrencyMeta(meta?: {
  currency?: string | null;
  currencySymbol?: string | null;
  minorUnitDecimals?: number | null;
}): { currency: string; currencySymbol: string; minorUnitDecimals: number } {
  const code = (meta?.currency ?? 'RUB').trim().toUpperCase() || 'RUB';
  const known = CURRENCY_DEFAULTS[code];
  const currencySymbol =
    meta?.currencySymbol?.trim() || known?.symbol || DEFAULT_CURRENCY_SYMBOL;
  const rawDecimals = meta?.minorUnitDecimals;
  const minorUnitDecimals =
    typeof rawDecimals === 'number' && Number.isFinite(rawDecimals)
      ? Math.max(0, Math.min(4, Math.floor(rawDecimals)))
      : (known?.decimals ?? DEFAULT_MINOR_UNIT_DECIMALS);

  return { currency: code, currencySymbol, minorUnitDecimals };
}

/**
 * Форматировать денежную сумму в валюте заказа/службы: «150 ₽», «1500 ₸», «12.50 $».
 * Для старых ответов сервера без поля валюты безопасно использует '₽' и 0 знаков.
 */
export function formatMoney(
  amount: number | null | undefined,
  currencySymbol?: string | null,
  minorUnitDecimals?: number | null,
): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const decimals =
    typeof minorUnitDecimals === 'number' && Number.isFinite(minorUnitDecimals)
      ? Math.max(0, Math.min(4, Math.floor(minorUnitDecimals)))
      : DEFAULT_MINOR_UNIT_DECIMALS;
  const factor = 10 ** decimals;
  const absRounded = Math.round((Math.abs(amount) + Number.EPSILON) * factor) / factor;
  const safeValue = absRounded === 0 ? 0 : amount < 0 ? -absRounded : absRounded;
  const formatted = decimals > 0 ? safeValue.toFixed(decimals) : String(safeValue);
  const symbol = currencySymbol?.trim() || DEFAULT_CURRENCY_SYMBOL;
  return `${formatted} ${symbol}`;
}

/**
 * Форматировать сумму в валюте (совместимая обёртка над `formatMoney`).
 */
export function formatCurrency(
  amount: number | null | undefined,
  currencySymbol?: string | null,
  minorUnitDecimals?: number | null,
): string {
  return formatMoney(amount, currencySymbol, minorUnitDecimals);
}

/**
 * Форматировать расстояние в км: «2.3 км» или «450 м»
 */
export function formatDistance(km: number | null | undefined): string {
  if (km == null) return '—';
  if (km < 1) return `${Math.round(km * 1000)} м`;
  return `${km.toFixed(1)} км`;
}

/**
 * Форматировать длительность в минутах: «5 мин» или «1 ч 20 мин»
 */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes == null) return '—';
  const m = Math.round(minutes);
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest > 0 ? `${h} ч ${rest} мин` : `${h} ч`;
}

/**
 * Форматировать время из ISO-строки: «14:35»
 */
export function formatTime(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Форматировать дату из ISO-строки: «12 мар 2026»
 */
export function formatDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  return d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Время подачи предзаказа: «Сегодня 18:30», «Завтра 09:00», «12 мар, 09:00».
 *
 * Водителю важно не столько число, сколько «сегодня это или нет» — от
 * этого зависит, планировать ли смену вокруг заказа. Голая дата такого
 * ответа не даёт, поэтому ближайшие двое суток называются словами.
 *
 * @param now подставляется в тестах; по умолчанию — текущий момент
 */
export function formatScheduledAt(
  isoDate: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!isoDate) return '—';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '—';

  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  // Сравниваем календарные дни, а не разницу в часах: заказ в 00:30 —
  // это «завтра», даже если до него сорок минут.
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);

  if (days === 0) return `Сегодня ${time}`;
  if (days === 1) return `Завтра ${time}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Маскировать телефон: «+7 900 *** ** 44»
 */
export function maskPhone(phone: string): string {
  if (phone.length < 6) return phone;
  const visible = phone.slice(0, 5);
  const last2 = phone.slice(-2);
  return `${visible} *** ** ${last2}`;
}

/**
 * Форматировать секунды в «MM:SS»
 */
export function formatTimer(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* -------------------------------------------------------------------------- */
/*  Телефон                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Оставить только цифры номера, без кода страны.
 *
 * Ведущая «7» или «8» снимается ВСЕГДА, ровно одна. Это не эвристика по длине,
 * а следствие того, что функция работает в паре с `formatPhoneInput`: та
 * рисует префикс «+7», и её вывод возвращается сюда на следующем нажатии
 * клавиши. Если снимать семёрку только у длинных строк, префикс на каждом
 * шаге дочитывается как цифра номера и значение лавинообразно портится —
 * ввод «8923018» превращался в «+7 777 793 19 96» (проверено на эмуляторе).
 * При безусловном снятии функция идемпотентна: f(f(x)) === f(x).
 *
 * Ограничение осознанное: десятизначный номер, начинающийся с 7 или 8, ввести
 * нельзя. Для российских мобильных это не ограничение вовсе — они начинаются
 * с девятки, а «8» в начале это код выхода на межгород.
 */
function localDigits(input: string): string {
  let d = String(input ?? '').replace(/\D/g, '');
  if (d.startsWith('7') || d.startsWith('8')) d = d.slice(1);
  return d.slice(0, 10);
}

/**
 * Привести номер к формату хранения: «+79230189196».
 *
 * ВАЖНО: бэкенд ищет пользователя ТОЧНЫМ совпадением строки
 * (`db.user.findUnique({ where: { phone } })`, src/app/api/v1/auth/login),
 * без какой-либо нормализации на своей стороне. Поэтому привести номер к
 * единому виду обязан клиент — иначе водитель с верным паролем получает
 * «Неверный номер телефона или пароль».
 *
 * Логика повторяет `normalizePhone` из админки (src/lib/utils.ts там же),
 * чтобы формат по обе стороны был один.
 */
export function normalizePhone(input: string): string {
  const d = String(input ?? '').replace(/\D/g, '');

  if (d.length === 11 && d.startsWith('8')) return `+7${d.slice(1)}`;
  if (d.length === 11 && d.startsWith('7')) return `+${d}`;
  if (d.length === 10) return `+7${d}`;

  return `+${d}`;
}

/**
 * Маска ввода: что видит водитель, пока набирает. «+7 923 018 91 96».
 *
 * Принимает любой мусор (вставка из контактов со скобками и дефисами,
 * набор через «8») и отдаёт единый вид. Пустой ввод остаётся пустым, чтобы
 * placeholder не перекрывался префиксом «+7».
 */
export function formatPhoneInput(input: string): string {
  const d = localDigits(input);
  if (!d) return '';

  const groups = [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8, 10)];
  return `+7 ${groups.filter(Boolean).join(' ')}`.trimEnd();
}

/** Введены ли все десять цифр номера. */
export function isPhoneComplete(input: string): boolean {
  return localDigits(input).length === 10;
}

/* -------------------------------------------------------------------------- */
/*  Адреса                                                                     */
/* -------------------------------------------------------------------------- */

export interface AddressWithEntrance {
  /** Адрес без хвоста «подъезд N». */
  address: string;
  /** Номер подъезда или null. */
  entrance: string | null;
}

/**
 * Развести адрес и подъезд, если подъезд продублирован внутри адресной строки.
 *
 * ЗАЧЕМ: диспетчер выбирает подсказку, где подъезд уже входит в строку
 * («Бортникова, д. 48 подъезд 1»), и одновременно заполняется отдельное поле
 * `pickupEntrance`. Приложение честно рисовало оба, и водитель видел подъезд
 * дважды подряд.
 *
 * Вырезаем только тот подъезд, что совпадает с переданным номером: если в
 * адресе указан другой — это не дубль, и трогать строку нельзя. Ничего не
 * совпало — адрес возвращается как есть.
 */
export function splitAddressEntrance(
  address: string | null | undefined,
  entrance: string | null | undefined,
): AddressWithEntrance {
  const addr = String(address ?? '').trim();
  const ent = String(entrance ?? '').trim();

  if (!addr) return { address: '', entrance: ent || null };
  if (!ent) return { address: addr, entrance: null };

  const escaped = ent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Формы записи: «подъезд 1», «подъезда 1», «под. 1», «пд 1», «п1», «п № 1».
  // Слева обязателен разделитель — иначе «п» поймается внутри слова.
  const pattern = new RegExp(
    `(^|[\\s,])(?:подъезда|подъезд|под|пд|п)\\.?\\s*№?\\s*${escaped}(?!\\d)`,
    'gi',
  );

  const cleaned = addr
    .replace(pattern, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/,\s*,/g, ',')
    .replace(/[\s,]+$/, '')
    .trim();

  return { address: cleaned || addr, entrance: ent };
}

/**
 * Снять общий префикс города у набора адресов одного заказа.
 *
 * ЗАЧЕМ: на экране принятия ширина 320 px, а название города повторяется в
 * каждой строке и съедает её треть — при том что для водителя оно не несёт
 * информации, город и так его собственный.
 *
 * Город определяется не из настроек, а из самих данных: если первый сегмент
 * (до запятой) одинаков у ВСЕХ адресов заказа — он избыточен и снимается.
 * Как только адреса в разных городах, префикс сохраняется у обоих — это уже
 * сигнал «выезд за город», и прятать его нельзя. Такой способ не требует ни
 * запроса базового города с сервера, ни новой настройки.
 */
export function stripSharedCityPrefix(
  addresses: (string | null | undefined)[],
): string[] {
  const list = addresses.map((a) => String(a ?? '').trim());
  const filled = list.filter(Boolean);
  if (filled.length < 2) return list;

  const head = (s: string) => (s.split(',')[0] ?? '').trim().toLowerCase();
  const city = head(filled[0] as string);
  if (!city) return list;
  if (!filled.every((a) => head(a) === city)) return list;

  return list.map((a) => {
    if (!a) return a;
    const comma = a.indexOf(',');
    if (comma < 0) return a;
    // Если кроме города в адресе ничего нет — оставляем как было.
    return a.slice(comma + 1).trim() || a;
  });
}

/* -------------------------------------------------------------------------- */
/*  Время подачи                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Шаг изменения времени подачи, соразмерный самому значению.
 *
 * ЗАЧЕМ: шаг был фиксированный в 1 минуту при диапазоне до 1440. Чтобы дойти
 * от 5 минут до часа, требовалось 55 нажатий, а при оценке в сотни минут
 * кнопки становились бесполезны вовсе.
 */
export function pickupEtaStep(value: number): number {
  if (!Number.isFinite(value) || value < 30) return 1;
  if (value < 120) return 5;
  return 15;
}

/**
 * Пресеты под рекомендацию сервера.
 *
 * Считаются от РЕКОМЕНДАЦИИ, а не от текущего значения: иначе набор кнопок
 * прыгал бы под пальцем, пока водитель крутит стрелки.
 */
export function pickupEtaPresets(recommended: number): number[] {
  if (!Number.isFinite(recommended) || recommended <= 20) return [3, 5, 7, 10, 15];
  if (recommended <= 45) return [10, 15, 20, 30, 45];
  if (recommended <= 90) return [20, 30, 45, 60, 90];
  return [30, 45, 60, 90, 120];
}

/**
 * Разложить кнопки по РАВНЫМ рядам, не больше `maxPerRow` в каждом.
 *
 * ЗАЧЕМ НЕ ОБЫЧНЫЙ `flexWrap` (1.5.54). Перенос по мере заполнения даёт
 * ряды разной длины: пять кнопок укладываются как «четыре и одна», и
 * одинокая кнопка внизу читается как отдельная, особенная — хотя она
 * такая же, как остальные. Ряды считаем сами: пять становятся «три и
 * два», четыре — «два и два», шесть — «три и три».
 *
 * @param items что раскладываем
 * @param maxPerRow сколько влезает в ряд при выбранном размере кнопки
 */
export function balancedRows<T>(items: T[], maxPerRow = 3): T[][] {
  if (items.length === 0) return [];
  const rowCount = Math.ceil(items.length / maxPerRow);
  const perRow = Math.ceil(items.length / rowCount);

  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(items.slice(i, i + perRow));
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/*  Адрес: сокращения типов улиц                                               */
/* -------------------------------------------------------------------------- */

/**
 * Тип улицы целиком → общепринятое сокращение.
 *
 * Ключи в нижнем регистре: сверка идёт по приведённому токену.
 */
const STREET_TYPE_SHORT: Record<string, string> = {
  улица: 'ул.',
  проспект: 'пр-т',
  переулок: 'пер.',
  бульвар: 'б-р',
  набережная: 'наб.',
  шоссе: 'ш.',
  площадь: 'пл.',
  микрорайон: 'мкр.',
  тупик: 'туп.',
  проезд: 'пр-д',
};

/**
 * Сократить тип улицы в адресе: «проспект Красноярский рабочий» →
 * «пр-т Красноярский рабочий».
 *
 * ЗАЧЕМ. Заголовок в шторке — две строки крупным шрифтом, и на 360 точках
 * длинный адрес в них не помещается: «проспект» съедает почти всю первую
 * строку, а водителю нужен не тип улицы, а её название и дом.
 *
 * ПОТОКЕННО, А НЕ РЕГУЛЯРКОЙ. Граница слова `\b` в JS считается по ASCII,
 * кириллица в неё не входит — на этом уже обжигались в `order-city.ts`.
 * Разбор по пробелам от этой ловушки свободен вовсе.
 *
 * Только для ПОКАЗА: навигатор ходит по координатам, а диспетчеру и в базе
 * адрес нужен полным.
 */
export function shortenStreetType(address: string): string {
  return address
    .split(',')
    .map((segment) => {
      const trimmed = segment.trimStart();
      const indent = segment.slice(0, segment.length - trimmed.length);
      const tokens = trimmed.split(' ');

      /**
       * СОКРАЩАЕМ ПОСЛЕДНЕЕ СЛОВО-ТИП, А НЕ ПЕРВОЕ.
       *
       * «Набережная» бывает и типом («набережная Обводного канала»), и
       * собственным именем улицы («Набережная улица», «Набережная, д. 76»).
       * То же у Проезда, Площади, Бульвара, Линии, Аллеи.
       *
       * Первая версия сокращала первое слово вслепую и съедала название:
       * «наб., д. 76». Вторая требовала слова после него — и на «Набережная
       * улица, 76» выдала «наб. улица, 76»: следующее слово оказалось не
       * названием, а ВТОРЫМ типом (замечено на экране водителя 10.09.2026).
       *
       * Правило, которое держит все три случая: в русском адресе тип стоит
       * либо перед названием («улица Мира»), либо после него («Набережная
       * улица»). Значит, если типов в сегменте два — первый из них имя, а
       * сокращать надо второй. И сокращать вообще нечего, если в сегменте
       * нет ни одного слова, кроме самого типа: от «Набережная, д. 76»
       * осталось бы «наб., д. 76».
       */
      const typeIndexes = tokens
        .map((token, index) => (STREET_TYPE_SHORT[token.toLowerCase()] ? index : -1))
        .filter((index) => index !== -1);
      if (typeIndexes.length === 0) return segment;

      const target = typeIndexes[typeIndexes.length - 1]!;

      // Сокращаем, только если после этого в сегменте останется слово с
      // буквами: иначе от улицы не останется ничего («наб., д. 76»).
      // Считаем ОСТАЛЬНЫЕ слова, а не «не-типы»: в «Набережная улица» имя —
      // это первый из двух типов. Цифра именем не считается: «Набережная
      // 76» — это дом.
      const hasName = tokens.some(
        (token, index) => index !== target && /[А-Яа-яЁёA-Za-z]/.test(token),
      );
      if (!hasName) return segment;

      const short = STREET_TYPE_SHORT[tokens[target]!.toLowerCase()]!;

      return indent + tokens.map((token, index) => (index === target ? short : token)).join(' ');
    })
    .join(',');
}

/**
 * Годится ли текст «Что нового» для показа водителю.
 *
 * Страховка на стороне приложения. Чистка живёт на сервере
 * (`driverChangelogFromBody`, v1.99.78), но в базе остались релизы, куда
 * автотекст GitHub уже записан: «**Full Changelog**: https://github.com/…».
 * Показывать водителю ссылку вместо описания — хуже, чем не показывать
 * ничего, поэтому такой текст здесь просто не выводится.
 */
export function usableChangelog(text: string | null | undefined): string | null {
  const value = (text ?? '').trim();
  if (!value) return null;
  // Осталось ли что-то, кроме ссылок и разметки.
  const words = value
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>\-\s:]/g, '');
  if (!words) return null;
  if (/^\**full\s+changelog\**\s*:/i.test(value)) return null;
  return value;
}

/**
 * Текст ошибки, который не стыдно показать водителю.
 *
 * Клиент API вытаскивает человеческое сообщение из тела ответа
 * (`{ error: '...' }`), но не всякая ошибка приходит с телом: маршрута нет
 * на сервере — Next.js отвечает HTML, и до экрана долетает «Request failed
 * with status code 404: POST https://…/release». Водителю такое показывать
 * нельзя: он видит ссылку и решает, что приложение сломалось.
 *
 * Технические подробности при этом не теряются — они уходят в лог админки
 * там же, где вызывается эта функция.
 */
export function humanApiError(message: string, fallback: string): string {
  const technical =
    /https?:\/\//.test(message) ||
    /status code \d{3}/i.test(message) ||
    /^\s*(Request failed|Network Error|Failed to fetch)/i.test(message);
  return technical ? fallback : message;
}

/**
 * Что сказать водителю, когда сервер ответил ошибкой без объяснения.
 *
 * ЗАЧЕМ. Обычно сервер присылает человеческий текст в теле (`{ error }`), и
 * его показывают как есть. Но не всегда: у несуществующего маршрута тела
 * нет вовсе — Next.js отвечает HTML, и до экрана долетало «Request failed
 * with status code 404: POST https://…/release». Водитель видел адрес и код
 * ответа вместо причины.
 *
 * Каждая строка отвечает на вопрос «что мне теперь делать», а не «что
 * произошло в протоколе»: код ответа водителю не поможет, а диспетчер и
 * админский лог его и так получат.
 */
export function apiErrorForStatus(status: number): string {
  if (status === 404) {
    return 'Сервер пока не умеет это делать — нужно обновление сервера. Сообщите диспетчеру.';
  }
  if (status === 401 || status === 403) {
    return 'Доступ закрыт. Войдите в приложение заново.';
  }
  if (status === 408 || status === 504) {
    return 'Сервер не ответил вовремя. Проверьте связь и попробуйте ещё раз.';
  }
  if (status === 429) {
    return 'Слишком часто. Подождите немного и повторите.';
  }
  if (status >= 500) {
    return 'Сервер не справился с запросом. Попробуйте ещё раз через минуту.';
  }
  return 'Запрос не прошёл. Попробуйте ещё раз.';
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Безопасно извлечь человекочитаемое сообщение ошибки из JSON-ответа сервера.
 * Поддерживает `{ error: string }`, `{ message: string }`,
 * `{ error: { message: string } }` и `{ message: string[] }`.
 */
export function extractServerErrorMessage(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const record = data as { error?: unknown; message?: unknown };

  const directError = nonEmptyTrimmed(record.error);
  if (directError) return directError;

  if (record.error && typeof record.error === 'object') {
    const nested = nonEmptyTrimmed((record.error as { message?: unknown }).message);
    if (nested) return nested;
  }

  const directMessage = nonEmptyTrimmed(record.message);
  if (directMessage) return directMessage;

  if (Array.isArray(record.message)) {
    const parts = record.message
      .map((item) => nonEmptyTrimmed(item))
      .filter((item): item is string => Boolean(item));
    if (parts.length > 0) return parts.join('. ');
  }

  return undefined;
}

/**
 * Отказ клиента (400/401/403/404/409/422 и др.), который бессмысленно
 * автоматически повторять: ответ сервера уже получен и решение принято.
 * Таймаут прокси (408) и ограничение частоты (429) в список не входят.
 */
export function isNonRetryableHttpError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: unknown; response?: { status?: unknown } };
  const status = typeof e.response?.status === 'number' ? e.response.status : null;
  if (e.name !== 'HTTPError' || status === null) return false;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * Человеческий текст ошибки при смене статуса водителя (`POST /driver/status`).
 * Сохраняет точное сообщение сервера на 400/422/403/409 (например, отсутствие
 * автомобиля или ограничение баланса) и не подменяет его на «Ошибка сети».
 */
export function formatDriverStatusError(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return 'Ошибка соединения с сервером';
  }
  const e = error as { name?: unknown; message?: unknown; response?: { status?: unknown } };
  const message = nonEmptyTrimmed(e.message);
  const status = typeof e.response?.status === 'number' ? e.response.status : null;

  if (e.name === 'TimeoutError') {
    return 'Сервер не ответил вовремя. Проверьте связь и попробуйте ещё раз.';
  }
  if (e.name === 'HTTPError' && status !== null) {
    const fallback = apiErrorForStatus(status);
    return message ? humanApiError(message, fallback) : fallback;
  }
  if (e.name === 'TypeError') {
    return 'Нет связи с сервером. Проверьте подключение к интернету.';
  }
  if (error instanceof Error && message) {
    return humanApiError(message, 'Ошибка соединения с сервером');
  }
  return 'Ошибка соединения с сервером';
}
