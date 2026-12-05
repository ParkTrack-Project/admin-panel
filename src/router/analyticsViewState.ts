import type { AnalyticsGranularity } from '@/api/analytics';

export type PeriodPreset = 'today' | 'yesterday' | '1h' | '6h' | '12h' | '24h' | '7d' | '30d' | 'custom';
export type AutoRefreshInterval = 'off' | '10s' | '30s' | '1m' | '5m' | '15m' | '30m' | '1h';

export type AnalyticsFilters = {
  period: PeriodPreset;
  from: string;
  to: string;
  granularity: AnalyticsGranularity;
  selectedZoneIds: string[];
  selectedCameraIds: string[];
  forecastCreatedAt: string;
  reviewCameraId?: string;
  autoRefreshInterval: AutoRefreshInterval;
};

export const analyticsTabs = [
  ['occupancy', 'Занятость'], ['infrastructure', 'Инфраструктура'],
  ['detections', 'Распознавания'], ['forecast', 'Прогнозирование']
] as const;

export type AnalyticsTab = typeof analyticsTabs[number][0];
export const MAX_ANALYTICS_SELECTION = 5;

function toDateInputValue(date: Date) {
  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

function startOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function endOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
}

export function defaultFilters(): AnalyticsFilters {
  const now = new Date();
  return {
    period: 'today',
    from: toDateInputValue(startOfDay(now)),
    to: toDateInputValue(endOfDay(now)),
    granularity: '15m',
    selectedZoneIds: [],
    selectedCameraIds: [],
    forecastCreatedAt: '',
    autoRefreshInterval: '1m'
  };
}

export function rangeForFilters(filters: Pick<AnalyticsFilters, 'period' | 'from' | 'to'>) {
  const now = new Date();
  if (filters.period === 'today') {
    return { from: startOfDay(now).toISOString(), to: endOfDay(now).toISOString() };
  }
  if (filters.period === 'yesterday') {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return { from: startOfDay(yesterday).toISOString(), to: endOfDay(yesterday).toISOString() };
  }
  const relativePeriodMs: Partial<Record<PeriodPreset, number>> = {
    '1h': 60 * 60_000,
    '6h': 6 * 60 * 60_000,
    '12h': 12 * 60 * 60_000,
    '24h': 24 * 60 * 60_000
  };
  const relativeMs = relativePeriodMs[filters.period];
  if (relativeMs) {
    return { from: new Date(now.getTime() - relativeMs).toISOString(), to: now.toISOString() };
  }
  if (filters.period === '7d') {
    const from = new Date(now);
    from.setDate(from.getDate() - 7);
    return { from: from.toISOString(), to: now.toISOString() };
  }
  if (filters.period === '30d') {
    const from = new Date(now);
    from.setDate(from.getDate() - 30);
    return { from: from.toISOString(), to: now.toISOString() };
  }
  return {
    from: dateIso(filters.from),
    to: dateIso(filters.to)
  };
}

export function dateIso(value: string) {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

function readDate(value: string | null) {
  const iso = dateIso(value ?? '');
  return iso ? toDateInputValue(new Date(iso)) : '';
}

function readChoice<T extends string>(params: URLSearchParams, key: string, options: readonly T[], fallback: T): T {
  const value = params.get(key);
  return options.find(option => option === value) ?? fallback;
}

function readIds(params: URLSearchParams, key: string) {
  return [...new Set(params.getAll(key).filter(value => /^[1-9]\d{0,15}$/.test(value)))].slice(0, MAX_ANALYTICS_SELECTION);
}

export function readAnalyticsState(params: URLSearchParams, defaults = defaultFilters()) {
  const tab = analyticsTabs.find(([key]) => key === params.get('tab'))?.[0] ?? 'occupancy';
  const filters: AnalyticsFilters = {
    period: readChoice(params, 'period', ['today', 'yesterday', '1h', '6h', '12h', '24h', '7d', '30d', 'custom'], defaults.period),
    granularity: readChoice(params, 'step', ['5m', '15m', '1h', '1d'], defaults.granularity),
    autoRefreshInterval: readChoice(params, 'refresh', ['off', '10s', '30s', '1m', '5m', '15m', '30m', '1h'], defaults.autoRefreshInterval),
    from: params.has('from') ? readDate(params.get('from')) : defaults.from,
    to: params.has('to') ? readDate(params.get('to')) : defaults.to,
    forecastCreatedAt: readDate(params.get('forecastAt')),
    selectedZoneIds: readIds(params, 'zone'),
    selectedCameraIds: readIds(params, 'camera'),
    reviewCameraId: readIds(params, 'reviewCamera')[0]
  };
  return { tab, filters };
}

export function analyticsDashboardHref(tab: AnalyticsTab, filters: AnalyticsFilters) {
  const params = new URLSearchParams({ tab, period: filters.period, step: filters.granularity, refresh: filters.autoRefreshInterval });
  for (const id of filters.selectedCameraIds) params.append('camera', id);
  for (const id of filters.selectedZoneIds) params.append('zone', id);
  if (filters.period === 'custom') {
    params.set('from', dateIso(filters.from) ?? '');
    params.set('to', dateIso(filters.to) ?? '');
  }
  if (filters.forecastCreatedAt) params.set('forecastAt', dateIso(filters.forecastCreatedAt) ?? '');
  if (filters.reviewCameraId) params.set('reviewCamera', filters.reviewCameraId);
  return `#/analytics?${params}`;
}

export function analyticsReturnHref(value: string | null) {
  return value && /^#\/analytics(?:\?|$)/.test(value) ? value : undefined;
}
