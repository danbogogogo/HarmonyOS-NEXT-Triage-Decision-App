const CHINA_OFFSET_MS = 8 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

interface ChinaDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
}

interface HourMinute {
  hour: number;
  minute: number;
}

interface DayToken {
  raw: string;
  normalized: string;
}

export interface DeadlineFact {
  date: Date;
  expression: string;
}

function shiftToChina(value: Date): Date {
  return new Date(value.getTime() + CHINA_OFFSET_MS);
}

function getChinaParts(value: Date): ChinaDateParts {
  const shifted = shiftToChina(value);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay()
  };
}

function parseChineseNumber(input: string): number {
  const text = input.trim();
  if (/^\d+$/.test(text)) {
    return Number(text);
  }
  const digits = new Map<string, number>([
    ['零', 0],
    ['〇', 0],
    ['一', 1],
    ['二', 2],
    ['两', 2],
    ['三', 3],
    ['四', 4],
    ['五', 5],
    ['六', 6],
    ['七', 7],
    ['八', 8],
    ['九', 9]
  ]);
  if (text === '十') {
    return 10;
  }
  const tenIndex = text.indexOf('十');
  if (tenIndex >= 0) {
    const tensPart = text.slice(0, tenIndex);
    const onesPart = text.slice(tenIndex + 1);
    const tens = tensPart.length === 0 ? 1 : (digits.get(tensPart) ?? 0);
    const ones = onesPart.length === 0 ? 0 : (digits.get(onesPart) ?? 0);
    return tens * 10 + ones;
  }
  if (text.length === 1) {
    return digits.get(text) ?? Number.NaN;
  }
  let result = 0;
  for (let index = 0; index < text.length; index += 1) {
    const digit = digits.get(text[index]);
    if (digit === undefined) {
      return Number.NaN;
    }
    result = result * 10 + digit;
  }
  return result;
}

function normalizePeriod(period: string, hour: number): number {
  if ((period === '下午' || period === '晚上') && hour < 12) {
    return hour + 12;
  }
  if (period === '中午' && hour < 11) {
    return hour + 12;
  }
  if (period === '凌晨' && hour === 12) {
    return 0;
  }
  return hour;
}

export function parseHourMinute(content: string): HourMinute | null {
  const colonMatch = content.match(/(上午|下午|中午|晚上|凌晨)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (colonMatch) {
    const rawHour = Number(colonMatch[2]);
    const minute = Number(colonMatch[3]);
    if (rawHour >= 0 && rawHour <= 23 && minute >= 0 && minute <= 59) {
      return { hour: normalizePeriod(colonMatch[1] ?? '', rawHour), minute };
    }
  }

  const pointMatch = content.match(
    /(上午|下午|中午|晚上|凌晨)?\s*([零〇一二两三四五六七八九十\d]{1,3})\s*[点时](?:\s*([零〇一二两三四五六七八九十\d]{1,3})\s*分?)?/
  );
  if (!pointMatch) {
    return null;
  }
  const rawHour = parseChineseNumber(pointMatch[2]);
  const minuteText = pointMatch[3] ?? '';
  const minute = minuteText.length > 0 ? parseChineseNumber(minuteText) : 0;
  if (!Number.isFinite(rawHour) || rawHour < 0 || rawHour > 23 ||
    !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return null;
  }
  return { hour: normalizePeriod(pointMatch[1] ?? '', rawHour), minute };
}

export function extractDayToken(content: string): DayToken | null {
  const relativeMatch = content.match(/今天|明天|后天/);
  if (relativeMatch) {
    return { raw: relativeMatch[0], normalized: relativeMatch[0] };
  }
  const weekdayMatch = content.match(/(?:周|星期)([一二三四五六日天])/);
  if (!weekdayMatch) {
    return null;
  }
  const normalizedDay = weekdayMatch[1] === '天' ? '日' : weekdayMatch[1];
  return {
    raw: weekdayMatch[0],
    normalized: `周${normalizedDay}`
  };
}

function weekdayIndex(dayCharacter: string): number {
  const normalized = dayCharacter === '天' ? '日' : dayCharacter;
  const order = new Map<string, number>([
    ['日', 0],
    ['一', 1],
    ['二', 2],
    ['三', 3],
    ['四', 4],
    ['五', 5],
    ['六', 6]
  ]);
  return order.get(normalized) ?? 0;
}

function computeDayOffset(dayToken: DayToken, referenceDate: Date): number {
  if (dayToken.normalized === '今天') {
    return 0;
  }
  if (dayToken.normalized === '明天') {
    return 1;
  }
  if (dayToken.normalized === '后天') {
    return 2;
  }
  const targetWeekday = weekdayIndex(dayToken.normalized.slice(1));
  const referenceWeekday = getChinaParts(referenceDate).weekday;
  return (targetWeekday - referenceWeekday + 7) % 7;
}

export function parseDeadline(content: string, referenceTime: string): DeadlineFact | null {
  const referenceDate = new Date(referenceTime);
  if (Number.isNaN(referenceDate.getTime())) {
    return null;
  }
  const dayToken = extractDayToken(content);
  const time = parseHourMinute(content);
  if (!dayToken || !time) {
    return null;
  }
  const reference = getChinaParts(referenceDate);
  const dayOffset = computeDayOffset(dayToken, referenceDate);
  const targetUtc = Date.UTC(reference.year, reference.month, reference.day + dayOffset, time.hour, time.minute);
  return {
    date: new Date(targetUtc - CHINA_OFFSET_MS),
    expression: `${dayToken.raw} ${time.hour.toString().padStart(2, '0')}:${time.minute.toString().padStart(2, '0')}`
  };
}

export function hasDeadlineContext(content: string): boolean {
  return /截止|提交|到期|前完成|之前|deadline|报名表|作业|材料/i.test(content);
}

export function isDeadlineWithinThreshold(
  fact: DeadlineFact,
  referenceTime: string,
  thresholdHours: number
): boolean {
  const referenceMs = Date.parse(referenceTime);
  if (Number.isNaN(referenceMs)) {
    return false;
  }
  const difference = fact.date.getTime() - referenceMs;
  return difference <= thresholdHours * HOUR_MS && difference >= -DAY_MS;
}

export function extractTimeSignature(content: string): string | null {
  const dayToken = extractDayToken(content);
  const time = parseHourMinute(content);
  if (!dayToken || !time) {
    return null;
  }
  const hour = time.hour.toString().padStart(2, '0');
  const minute = time.minute.toString().padStart(2, '0');
  return `${dayToken.normalized} ${hour}:${minute}`;
}

export function extractPlaceSignature(content: string): string | null {
  const locationMatch = content.match(/(?:地点\s*[：:]?\s*|改到\s*|改至\s*|换到\s*|搬到\s*)([A-Za-z0-9-]{2,12})/);
  if (!locationMatch) {
    return null;
  }
  return locationMatch[1].toUpperCase();
}

export function hasChangeMarker(content: string): boolean {
  return /更正|改为|改到|改至|有变|变更|调整为|取消|延期|推迟/.test(content);
}
