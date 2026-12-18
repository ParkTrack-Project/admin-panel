import { searchId } from '@/searchId';
import { createPortal } from 'react-dom';
import { lazy, Suspense, useContext, useLayoutEffect } from 'react';
import { HeaderTabsContext } from '@/layout/shellPageInfo';
import { periodFor } from '@/recognitions/data';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '@/api/client';
import { ApiRequestError } from '@/api/http';
import type { DetectionRegistryFilters } from '@/api/analytics';
import { clearDetectionPreviews, preloadDetectionPreview } from '@/api/detectionPreviews';
import { detectionArtifactUrl, fetchPublishedArtifact, publishedArtifactUrl } from '@/api/detectionArtifacts';
import { reconcileDetectionRuns, refreshDetectionRuns, uniqueDetectionRuns } from '@/api/detectionHistory';
import { ignoreViewerShortcut } from '@/utils/viewerShortcuts';
import type { DetectionArchiveKind, DetectionArchiveResult } from '@/api/detectionArchives';
import type {
  AnalyticsConfidence,
  AnalyticsDetectorHealth,
  AnalyticsDetectorHealthItem,
  AnalyticsForecast,
  AnalyticsGranularity,
  AnalyticsHistory,
  AnalyticsObservationPoint,
  AnalyticsObservationsRate,
  AnalyticsQuery,
  AnalyticsSummary,
  AnalyticsUpdateFrequency,
  Camera,
  CameraSnapshot,
  DetectionFeedback,
  DetectionFeedbackErrorType,
  DetectionFeedbackRating,
  DetectionRunDetail,
  DetectionRunList,
  ForecastQualityResponse,
  LegacyForecastSeriesPoint,
  LegacyOccupancySeriesPoint
} from '@/api/client';
import type { ParkingZone } from '@/types';
import { Button, Field, Input, Select, StatusPill } from '@/components/UiKit';
import { UiIcon } from '@/components/UiIcon';
import { useModalDialog } from '@/components/useModalDialog';
import AnalyticsFiltersPanel from '@/components/AnalyticsFiltersPanel';
import DetectionRegistryControls from '@/components/DetectionRegistryControls';
import DetectionViewport from '@/components/DetectionViewport';
import DetectionListPicker from '@/components/DetectionListPicker';
import DetectionSelectionActions from '@/components/DetectionSelectionActions';
import { confirmPendingChanges, hasPendingChanges, setConfirmedHash, usePendingChanges } from '@/router/pendingChanges';
import { canViewDetectionQuality, useSessionStore } from '@/auth/sessionStore';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useYandexMap } from '@/maps/useYandexMap';
import { fitYandexMap, yandexPoint, type YandexPoint } from '@/maps/yandex';
import { useStore } from '@/store/useStore';
import { navigate, routeFromHash, routeHref, routeQuery, useHashLocation } from '@/router/routes';
import { analyticsDashboardHref, analyticsReturnHref, analyticsTabs, dateIso, defaultFilters, rangeForFilters, readAnalyticsState, type AnalyticsFilters, type AnalyticsTab, type AutoRefreshInterval } from '@/router/analyticsViewState';
import { camerasApi, type CameraSnapshotMode } from '@/api/cameras';
import { fetchCachedCameraSnapshot } from '@/api/cameraSnapshotCache';
import { listAllZones, zonesApi } from '@/api/zones';
import {
  availableCameraSnapshotModes,
  CAMERA_SNAPSHOT_MODE_CONTENT,
  canViewCameraSnapshotMode,
  defaultCameraSnapshotMode
} from '@/components/CameraSnapshotModeSelector';

const Workspace = lazy(() => import('@/recognitions/Workspace'));

type LoadState<T> = {
  loading: boolean;
  data?: T;
  error?: string;
};

type ChartPoint = {
  x: string;
  y: number | null;
  startsSegment?: boolean;
  meta?: Record<string, unknown>;
};

type ChartSeries = {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
  points: ChartPoint[];
};

type LegacyOccupancyDataset = {
  key: string;
  label: string;
  points: LegacyOccupancySeriesPoint[];
};

type LegacyForecastDataset = {
  key: string;
  label: string;
  points: LegacyForecastSeriesPoint[];
};

type AnalyticsRouteState =
  | { view: 'dashboard' }
  | { view: 'zone'; zoneId: string }
  | { view: 'camera'; cameraId: string }
  | { view: 'detection'; detectionRunId: string };

const DETECTION_REVIEW_LIMIT = 100;
const DETECTION_TABLE_PAGE_SIZE = 20;

const AUTO_REFRESH_INTERVALS: Record<AutoRefreshInterval, number | null> = {
  off: null,
  '10s': 10_000,
  '30s': 30_000,
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '30m': 30 * 60_000,
  '1h': 60 * 60_000
};
const MAX_VISIBLE_SERIES = 10;
const MAX_CHART_POINTS = 120;
const MAX_MARKER_POINTS = 90;
const STALE_THRESHOLD_MINUTES = Number(import.meta.env.VITE_ANALYTICS_STALE_MINUTES ?? 10);
const CHART_COLORS = ['#128a45', '#2563eb', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#be123c', '#4d7c0f', '#9333ea', '#0f766e'];
const GRANULARITY_LABELS: Record<AnalyticsGranularity, string> = {
  '5m': '5 минут',
  '15m': '15 минут',
  '1h': '1 час',
  '1d': '1 день'
};

function emptyState<T>(): LoadState<T> {
  return { loading: false };
}

function parseAnalyticsRoute(hash: string): AnalyticsRouteState {
  const params = routeQuery(hash);
  const view = params.get('view');
  const zoneId = params.get('zoneId');
  const cameraId = params.get('cameraId');
  const detectionRunId = params.get('detectionRunId');
  if (view === 'zone' && zoneId) return { view, zoneId };
  if (view === 'camera' && cameraId) return { view, cameraId };
  if (view === 'detection' && detectionRunId) return { view, detectionRunId };
  return { view: 'dashboard' };
}

function setAnalyticsRoute(route: AnalyticsRouteState) {
  const currentHash = window.location.hash;
  const current = routeQuery(currentHash);
  const from = analyticsReturnHref(current.get('fromAnalytics'));
  const inAnalytics = routeFromHash(currentHash) === 'analytics';
  const params = inAnalytics ? current : from ? routeQuery(from) : new URLSearchParams();
  if (inAnalytics && !params.has('view') && !params.has('period')) params.set('period', 'today');
  if (!inAnalytics && !params.has('tab') && route.view === 'detection') params.set('tab', 'detections');
  for (const key of ['view', 'zoneId', 'cameraId', 'detectionRunId', 'section']) params.delete(key);
  if (route.view !== 'dashboard') params.set('view', route.view);
  if (route.view === 'zone') params.set('zoneId', route.zoneId);
  if (route.view === 'camera') params.set('cameraId', route.cameraId);
  if (route.view === 'detection') params.set('detectionRunId', route.detectionRunId);
  const suffix = params.toString();
  window.location.hash = suffix ? `#/analytics?${suffix}` : '#/analytics';
}

function readDetailFilters(hash: string) {
  const params = routeQuery(hash);
  return readAnalyticsState(params, { ...defaultFilters(), period: '7d', granularity: '1h' }).filters;
}

function normalizePercent(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value > 1 ? value : value * 100;
}

function formatPercent(value?: number | null) {
  const percent = normalizePercent(value);
  return percent === null ? '—' : `${percent.toFixed(percent >= 10 ? 0 : 1)}%`;
}

function formatNumber(value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('ru-RU') : '—';
}

function formatDateTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

function formatRelativeDateTime(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  const differenceMs = date.getTime() - Date.now();
  const absoluteMs = Math.abs(differenceMs);
  const units: Array<{ unit: Intl.RelativeTimeFormatUnit; milliseconds: number }> = [
    { unit: 'year', milliseconds: 365 * 24 * 60 * 60_000 },
    { unit: 'month', milliseconds: 30 * 24 * 60 * 60_000 },
    { unit: 'day', milliseconds: 24 * 60 * 60_000 },
    { unit: 'hour', milliseconds: 60 * 60_000 },
    { unit: 'minute', milliseconds: 60_000 },
    { unit: 'second', milliseconds: 1_000 }
  ];
  const selected = units.find(item => absoluteMs >= item.milliseconds) ?? units[units.length - 1];
  const amount = Math.round(differenceMs / selected.milliseconds);

  return new Intl.RelativeTimeFormat('ru-RU', { numeric: 'auto' }).format(amount, selected.unit);
}

function formatStatus(value?: string | null) {
  const labels: Record<string, string> = {
    active: 'Активна',
    inactive: 'Неактивна',
    stale: 'Данные устарели',
    error: 'Ошибка'
  };
  return labels[value ?? ''] ?? value ?? '—';
}

function formatDetectionStatus(value?: string | null) {
  switch (value) {
    case 'success': return 'Успешно';
    case 'failed': return 'Ошибка';
    case 'partial': return 'Частично';
    default: return value ?? '—';
  }
}

function detectorStatus(value?: string | null) {
  const normalized = (value ?? 'no_data').trim().toLowerCase().replaceAll(' ', '_');
  const labels: Record<string, string> = {
    online: 'Онлайн',
    stale: 'Данные устарели',
    offline: 'Офлайн',
    no_data: 'Нет данных',
    low_confidence: 'Низкая уверенность',
    error: 'Ошибка'
  };
  return {
    key: normalized,
    label: labels[normalized] ?? value ?? labels.no_data
  };
}

function parsePointTime(value: string) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatAxisDateTime(value: string | number) {
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatAxisNumber(value: number, unit?: string) {
  const digits = Math.abs(value) >= 10 || value === 0 ? 0 : 1;
  return `${value.toFixed(digits)}${unit ?? ''}`;
}

function chartTickAnchor(index: number, total: number): 'start' | 'middle' | 'end' {
  if (total === 1) return 'middle';
  if (index === 0) return 'start';
  if (index === total - 1) return 'end';
  return 'middle';
}

function formatMetaValue(value: unknown) {
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'string' && value.trim()) return value;
  return undefined;
}

function chartTooltipLines(label: string, point: ChartPoint, value: string) {
  const meta = point.meta ?? {};
  const lines = [label, formatAxisDateTime(point.x), value];
  const zoneLabel = formatMetaValue(meta.zone_label);
  const zoneId = formatMetaValue(meta.zone_id);
  const cameraId = formatMetaValue(meta.camera_id);
  const occupied = formatMetaValue((meta as any).occupied_count ?? (meta as any).occupied ?? (meta as any).actual_occupied_count ?? (meta as any).predicted_occupied_count);
  const free = formatMetaValue((meta as any).free_count ?? (meta as any).free ?? (meta as any).predicted_free_count);
  const capacity = formatMetaValue((meta as any).capacity ?? (meta as any).total);
  const confidence = normalizePercent((meta as any).confidence_avg ?? (meta as any).average_confidence ?? (meta as any).confidence);
  const observations = formatMetaValue((meta as any).observations_count ?? (meta as any).observations ?? (meta as any).count);
  const forecastCreatedAt = formatMetaValue((meta as any).forecast_created_at);
  const modelVersion = formatMetaValue((meta as any).model_version);
  const errorPercent = normalizePercent((meta as any).absolute_error_occupancy_percent);
  const aggregatedCount = formatMetaValue((meta as any).aggregated_count);

  if (zoneLabel) lines.push(zoneLabel);
  else if (zoneId) lines.push(`Зона #${zoneId}`);
  if (cameraId) lines.push(`Камера #${cameraId}`);
  if (occupied) lines.push(`Занято: ${occupied}`);
  if (free) lines.push(`Свободно: ${free}`);
  if (capacity) lines.push(`Всего мест: ${capacity}`);
  if (confidence !== null) lines.push(`Уверенность: ${formatPercent(confidence)}`);
  if (observations) lines.push(`Наблюдений: ${observations}`);
  if (forecastCreatedAt) lines.push(`Прогноз создан: ${formatDateTime(forecastCreatedAt)}`);
  if (modelVersion) lines.push(`Модель: ${modelVersion}`);
  if (errorPercent !== null) lines.push(`Ошибка: ${formatPercent(errorPercent)}`);
  if (aggregatedCount) lines.push(`Агрегировано точек: ${aggregatedCount}`);

  return lines;
}

function wrapTooltipLines(lines: string[], maxCharacters = 26) {
  return lines.flatMap(line => {
    if (line.length <= maxCharacters) return [line];

    const wrapped: string[] = [];
    let current = '';
    line.split(/\s+/).forEach(word => {
      if (word.length > maxCharacters) {
        if (current) {
          wrapped.push(current);
          current = '';
        }
        for (let index = 0; index < word.length; index += maxCharacters) {
          wrapped.push(word.slice(index, index + maxCharacters));
        }
        return;
      }

      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxCharacters) {
        wrapped.push(current);
        current = word;
      } else {
        current = candidate;
      }
    });
    if (current) wrapped.push(current);
    return wrapped;
  });
}

function sortChartPoints(points: ChartPoint[]) {
  return [...points].sort((a, b) => {
    const aTime = parsePointTime(a.x);
    const bTime = parsePointTime(b.x);
    if (aTime !== null && bTime !== null) return aTime - bTime;
    return a.x.localeCompare(b.x);
  });
}

function bucketPointTime(value: string, granularity?: AnalyticsGranularity) {
  if (!granularity) return value;
  const time = parsePointTime(value);
  if (time === null) return value;

  const date = new Date(time);
  if (granularity === '1d') {
    date.setHours(0, 0, 0, 0);
  } else if (granularity === '1h') {
    date.setMinutes(0, 0, 0);
  } else {
    const stepMinutes = granularity === '5m' ? 5 : 15;
    date.setMinutes(Math.floor(date.getMinutes() / stepMinutes) * stepMinutes, 0, 0);
  }
  return date.toISOString();
}

function compactLinePoints(points: ChartPoint[], maxPoints = MAX_CHART_POINTS, granularity?: AnalyticsGranularity): ChartPoint[] {
  const grouped = new Map<string, { sum: number; count: number; meta?: Record<string, unknown> }>();
  points.forEach(point => {
    const key = bucketPointTime(point.x, granularity);
    const bucket = grouped.get(key) ?? { sum: 0, count: 0, meta: point.meta };
    if (typeof point.y === 'number' && Number.isFinite(point.y)) {
      if (!bucket.count) bucket.meta = point.meta;
      bucket.sum += point.y;
      bucket.count += 1;
    }
    grouped.set(key, bucket);
  });

  const averaged = sortChartPoints([...grouped.entries()].map(([x, value]) => ({
    x,
    y: value.count ? value.sum / value.count : null,
    meta: {
      ...value.meta,
      aggregated_count: value.count
    }
  })));

  const step = granularity ? ({ '5m': 5, '15m': 15, '1h': 60, '1d': 1440 })[granularity] * 60_000 : undefined;
  const segments: (ChartPoint & { y: number })[][] = [];
  let segment: (ChartPoint & { y: number })[] = [];
  let previousTime: number | null = null;
  for (const point of averaged) {
    const time = parsePointTime(point.x);
    if (point.y === null || (step && previousTime !== null && time !== null && time - previousTime > step * 1.5)) segment = [];
    previousTime = time;
    if (point.y === null) continue;
    if (!segment.length) segments.push(segment);
    segment.push({ ...point, y: point.y });
  }
  const bucketSize = Math.max(1, Math.ceil(averaged.length / maxPoints));
  return segments.flatMap(run => {
    const compacted: ChartPoint[] = [];
    for (let index = 0; index < run.length; index += bucketSize) {
      const bucket = run.slice(index, index + bucketSize);
      const middle = bucket[Math.floor(bucket.length / 2)];
      const point = bucket.length === 1 ? middle : {
        x: middle.x,
        y: bucket.reduce((sum, value) => sum + value.y, 0) / bucket.length,
        meta: { aggregated_count: bucket.length }
      };
      compacted.push({ ...point, startsSegment: index === 0 });
    }
    return compacted;
  });
}

function compactBarPoints(points: ChartPoint[], maxPoints = MAX_CHART_POINTS, granularity?: AnalyticsGranularity): ChartPoint[] {
  const grouped = new Map<string, number>();
  points.forEach(point => {
    if (typeof point.y !== 'number' || !Number.isFinite(point.y)) return;
    const key = bucketPointTime(point.x, granularity);
    grouped.set(key, (grouped.get(key) ?? 0) + point.y);
  });

  const summed = sortChartPoints([...grouped.entries()].map(([x, y]) => ({ x, y })));
  if (summed.length <= maxPoints) return summed;

  const bucketSize = Math.ceil(summed.length / maxPoints);
  const compacted: ChartPoint[] = [];
  for (let index = 0; index < summed.length; index += bucketSize) {
    const bucket = summed.slice(index, index + bucketSize);
    const middle = bucket[Math.floor(bucket.length / 2)];
    compacted.push({
      x: middle.x,
      y: bucket.reduce((sum, point) => sum + (point.y ?? 0), 0),
      meta: { aggregated_count: bucket.length }
    });
  }
  return compacted;
}

function chartTimeDomain(series: ChartSeries[]) {
  const timestamps = series
    .flatMap(item => item.points.map(point => parsePointTime(point.x)))
    .filter((value): value is number => value !== null);
  if (!timestamps.length) return null;
  const min = Math.min(...timestamps);
  const max = Math.max(...timestamps);
  return min === max ? null : { min, max };
}

function formatDuration(seconds?: number | null) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)} сек`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} мин`;
  return `${(seconds / 3600).toFixed(1)} ч`;
}

function getPointTime(point: { ts?: string; timestamp?: string; predicted_for?: string | null }) {
  return point.ts ?? point.timestamp ?? point.predicted_for ?? '';
}

function pointOccupied(point: { occupied_count?: number | null; occupied?: number | null }) {
  return point.occupied_count ?? point.occupied ?? null;
}

function pointFree(point: { free_count?: number | null; free?: number | null }) {
  return point.free_count ?? point.free ?? null;
}

function pointCapacity(point: { capacity?: number | null; total?: number | null }) {
  return point.capacity ?? point.total ?? null;
}

function pointConfidence(point: { confidence_avg?: number | null; average_confidence?: number | null; confidence?: number | null }) {
  return point.confidence_avg ?? point.average_confidence ?? point.confidence ?? null;
}

function pointObservationCount(point: { observations_count?: number | null; observations?: number | null; count?: number | null }) {
  return point.observations_count ?? point.observations ?? point.count ?? null;
}

function getZoneLabel(zoneId: number | string | undefined, zones: ParkingZone[]) {
  if (zoneId === undefined) return 'Среднее';
  const zone = zones.find(item => String(item.id) === String(zoneId));
  return zone ? `Зона #${zone.id} · камера #${zone.camera_id}` : `Зона #${String(zoneId)}`;
}

function getCameraLabel(cameraId: number | undefined | null, cameras: Camera[]) {
  if (!cameraId) return 'Камера';
  const camera = cameras.find(item => item.camera_id === cameraId);
  return camera ? `#${camera.camera_id} · ${camera.title}` : `Камера #${cameraId}`;
}

function asItems<T>(input?: { items?: T[]; points?: T[] }) {
  return input?.items ?? input?.points ?? [];
}

function averageSeries(points: ChartPoint[], label = 'Среднее по выбранным зонам'): ChartSeries[] {
  const grouped = new Map<string, number[]>();
  points.forEach(point => {
    const values = grouped.get(point.x) ?? [];
    if (point.y !== null && Number.isFinite(point.y)) values.push(point.y);
    grouped.set(point.x, values);
  });
  return [{
    key: 'average',
    label,
    color: CHART_COLORS[0],
    points: [...grouped.entries()].map(([x, values]) => ({
      x,
      y: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
    }))
  }];
}

function historyToOccupancySeries(history: AnalyticsHistory | undefined, zones: ParkingZone[]): ChartSeries[] {
  const rawSeries = history?.series?.length
    ? history.series.map((series, index) => ({
      key: String(series.id ?? series.zone_id ?? index),
      label: series.label ?? getZoneLabel(series.zone_id ?? series.id, zones),
      color: CHART_COLORS[index % CHART_COLORS.length],
      points: series.points.map(point => ({
        x: getPointTime(point),
        y: normalizePercent(point.occupancy_percent) ?? (
          typeof pointOccupied(point) === 'number' && typeof pointCapacity(point) === 'number' && pointCapacity(point)! > 0
            ? (pointOccupied(point)! / pointCapacity(point)!) * 100
            : null
        ),
        meta: point as Record<string, unknown>
      }))
    }))
    : groupHistoryPoints(asItems(history), zones);

  if (rawSeries.length <= MAX_VISIBLE_SERIES) return rawSeries;
  return averageSeries(rawSeries.flatMap(series => series.points));
}

function groupHistoryPoints(points: NonNullable<AnalyticsHistory['points']>, zones: ParkingZone[]): ChartSeries[] {
  const grouped = new Map<string, ChartPoint[]>();
  points.forEach(point => {
    const key = String(point.zone_id ?? 'average');
    const total = pointCapacity(point);
    const occupancy = normalizePercent(point.occupancy_percent) ?? (
      typeof pointOccupied(point) === 'number' && typeof total === 'number' && total > 0
        ? (pointOccupied(point)! / total) * 100
        : null
    );
    grouped.set(key, [
      ...(grouped.get(key) ?? []),
      { x: getPointTime(point), y: occupancy, meta: point as Record<string, unknown> }
    ]);
  });
  return [...grouped.entries()].map(([key, seriesPoints], index) => ({
    key,
    label: key === 'average' ? 'Среднее' : getZoneLabel(key, zones),
    color: CHART_COLORS[index % CHART_COLORS.length],
    points: seriesPoints
  }));
}

function forecastToSeries(history: AnalyticsHistory | undefined, forecast: AnalyticsForecast | undefined, zones: ParkingZone[]): ChartSeries[] {
  const fact = historyToOccupancySeries(history, zones).slice(0, 3).map(series => ({
    ...series,
    label: `${series.label} · факт`
  }));
  const forecastPoints = forecast?.series?.length
    ? forecast.series.map((series, index) => ({
      key: `forecast-${String(series.id ?? series.zone_id ?? index)}`,
      label: `${series.label ?? getZoneLabel(series.zone_id ?? series.id, zones)} · прогноз`,
      color: fact[index]?.color ?? CHART_COLORS[index % CHART_COLORS.length],
      dashed: true,
      points: series.points.map(point => ({
        x: getPointTime(point),
        y: normalizePercent((point as any).predicted_occupancy_percent ?? point.occupancy_percent),
        meta: point as Record<string, unknown>
      }))
    }))
    : groupForecastPoints(asItems(forecast), zones);
  return [...fact, ...forecastPoints];
}

function forecastQualityToSeries(data: ForecastQualityResponse | undefined, zones: ParkingZone[]): ChartSeries[] {
  const points = data?.points ?? [];
  return [
    {
      key: 'quality-actual',
      label: 'Факт',
      color: CHART_COLORS[0],
      points: points.map(point => ({
        x: getPointTime(point),
        y: normalizePercent(point.actual_occupancy_percent),
        meta: {
          ...point,
          zone_label: getZoneLabel(point.zone_id ?? undefined, zones)
        }
      }))
    },
    {
      key: 'quality-predicted',
      label: 'Прогноз',
      color: CHART_COLORS[1],
      dashed: true,
      points: points.map(point => ({
        x: getPointTime(point),
        y: normalizePercent(point.predicted_occupancy_percent),
        meta: {
          ...point,
          zone_label: getZoneLabel(point.zone_id ?? undefined, zones)
        }
      }))
    }
  ];
}

function groupForecastPoints(points: NonNullable<AnalyticsForecast['points']>, zones: ParkingZone[]): ChartSeries[] {
  const grouped = new Map<string, ChartPoint[]>();
  points.forEach(point => {
    const key = String(point.zone_id ?? 'average');
    grouped.set(key, [
      ...(grouped.get(key) ?? []),
      {
        x: getPointTime(point),
        y: normalizePercent(point.predicted_occupancy_percent ?? point.occupancy_percent),
        meta: point as Record<string, unknown>
      }
    ]);
  });
  return [...grouped.entries()].map(([key, seriesPoints], index) => ({
    key: `forecast-${key}`,
    label: `${key === 'average' ? 'Среднее' : getZoneLabel(key, zones)} · прогноз`,
    color: CHART_COLORS[index % CHART_COLORS.length],
    dashed: true,
    points: seriesPoints
  }));
}

function observationsToBars(data?: AnalyticsObservationsRate): ChartPoint[] {
  return asItems<AnalyticsObservationPoint>(data).map(point => ({
    x: getPointTime(point),
    y: pointObservationCount(point),
    meta: point as Record<string, unknown>
  }));
}

function confidenceToSeries(data?: AnalyticsConfidence): ChartSeries[] {
  return [{
    key: 'confidence',
    label: 'Уверенность модели',
    color: CHART_COLORS[0],
    points: asItems(data).map(point => ({
      x: getPointTime(point),
      y: normalizePercent(pointConfidence(point)),
      meta: point as Record<string, unknown>
    }))
  }];
}

function makeLegacySeriesTargets(filters: AnalyticsFilters, zones: ParkingZone[], cameras: Camera[]) {
  if (filters.selectedZoneIds.length > 0) {
    return filters.selectedZoneIds.slice(0, MAX_VISIBLE_SERIES).map(zoneId => ({
      key: `zone-${zoneId}`,
      label: getZoneLabel(zoneId, zones),
      query: { zone_id: zoneId }
    }));
  }

  if (filters.selectedCameraIds.length > 0) {
    return filters.selectedCameraIds.slice(0, MAX_VISIBLE_SERIES).map(cameraId => ({
      key: `camera-${cameraId}`,
      label: getCameraLabel(Number(cameraId), cameras),
      query: { camera_id: cameraId }
    }));
  }

  return [{
    key: 'all',
    label: 'Все доступные зоны',
    query: {}
  }];
}

function legacyOccupancyToSeries(datasets?: LegacyOccupancyDataset[]): ChartSeries[] {
  return (datasets ?? []).map((dataset, index) => ({
    key: dataset.key,
    label: dataset.label,
    color: CHART_COLORS[index % CHART_COLORS.length],
    points: [...dataset.points].reverse().map(point => ({
      x: point.observed_at,
      y: point.capacity > 0 ? (point.occupied / point.capacity) * 100 : null,
      meta: point as unknown as Record<string, unknown>
    }))
  }));
}

function legacyForecastToSeries(occupancy?: LegacyOccupancyDataset[], forecast?: LegacyForecastDataset[]): ChartSeries[] {
  const factSeries = legacyOccupancyToSeries(occupancy).slice(0, MAX_VISIBLE_SERIES).map(series => ({
    ...series,
    label: `${series.label} · факт`
  }));

  const forecastSeries = (forecast ?? []).slice(0, MAX_VISIBLE_SERIES).map((dataset, index) => ({
    key: `forecast-${dataset.key}`,
    label: `${dataset.label} · прогноз`,
    color: CHART_COLORS[index % CHART_COLORS.length],
    dashed: true,
    points: [...dataset.points].map(point => ({
      x: point.predicted_for,
      y: point.capacity > 0 ? (point.predicted_occupied / point.capacity) * 100 : null,
      meta: point as unknown as Record<string, unknown>
    }))
  }));

  return [...factSeries, ...forecastSeries];
}

function legacyObservationsToBars(datasets?: LegacyOccupancyDataset[]): ChartPoint[] {
  const grouped = new Map<string, number>();
  (datasets ?? []).forEach(dataset => {
    dataset.points.forEach(point => {
      const bucket = point.observed_at;
      grouped.set(bucket, (grouped.get(bucket) ?? 0) + 1);
    });
  });
  return [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([x, y]) => ({ x, y }));
}

function legacyConfidenceToSeries(datasets?: LegacyOccupancyDataset[]): ChartSeries[] {
  return (datasets ?? []).map((dataset, index) => ({
    key: `confidence-${dataset.key}`,
    label: dataset.label,
    color: CHART_COLORS[index % CHART_COLORS.length],
    points: [...dataset.points].reverse().map(point => ({
      x: point.observed_at,
      y: normalizePercent(point.confidence),
      meta: point as unknown as Record<string, unknown>
    }))
  }));
}

function blockError(error: unknown) {
  return String((error as any)?.message || error);
}

function hasCoordinates(latitude?: number | null, longitude?: number | null): latitude is number {
  return typeof latitude === 'number'
    && Number.isFinite(latitude)
    && typeof longitude === 'number'
    && Number.isFinite(longitude);
}

function zoneMapPoints(zone: ParkingZone): YandexPoint[] {
  if (zone.geometry?.coordinates?.[0]?.length) {
    return zone.geometry.coordinates[0]
      .slice(0, -1)
      .map(([longitude, latitude]) => yandexPoint(latitude, longitude));
  }
  return zone.points
    .filter(point => hasCoordinates(point.latitude, point.longitude))
    .map(point => yandexPoint(point.latitude!, point.longitude!));
}

function occupancyColor(value?: number | null, updatedAt?: string | null) {
  if (updatedAt) {
    const ageMinutes = (Date.now() - new Date(updatedAt).getTime()) / 60_000;
    if (Number.isFinite(ageMinutes) && ageMinutes > STALE_THRESHOLD_MINUTES) return '#f97316';
  }
  const percent = normalizePercent(value);
  if (percent === null) return '#9ca3af';
  if (percent < 60) return '#15803d';
  if (percent <= 85) return '#d97706';
  return '#dc2626';
}

export default function AnalyticsPage() {
  const hash = useHashLocation();
  const route = parseAnalyticsRoute(hash);

  if (route.view === 'zone') return <ZoneAnalyticsPage key={route.zoneId} zoneId={route.zoneId} />;
  if (route.view === 'camera') return <CameraAnalyticsPage key={route.cameraId} cameraId={route.cameraId} />;
  if (route.view === 'detection') return <DetectionAnalyticsPage key={route.detectionRunId} detectionRunId={route.detectionRunId} />;
  return <AnalyticsDashboard hash={hash} />;
}

type AnalyticsTarget = { id: string; query: Pick<AnalyticsQuery, 'zone_id' | 'camera_id'> };

function analyticsTargetLabel(target: AnalyticsTarget, zones: ParkingZone[], cameras: Camera[]) {
  if (target.query.zone_id !== undefined) return getZoneLabel(target.query.zone_id, zones);
  if (target.query.camera_id !== undefined) return getCameraLabel(Number(target.query.camera_id), cameras);
  return 'Все доступные зоны';
}
type DashboardRow = {
  target: AnalyticsTarget;
  summary?: LoadState<AnalyticsSummary>;
  frequency?: LoadState<AnalyticsUpdateFrequency>;
  confidence?: LoadState<AnalyticsConfidence>;
  history?: LoadState<AnalyticsHistory>;
  observations?: LoadState<AnalyticsObservationsRate>;
  health?: LoadState<AnalyticsDetectorHealth>;
  forecast?: LoadState<AnalyticsForecast>;
  quality?: LoadState<ForecastQualityResponse>;
};

async function readMetric<T>(result: Promise<T>): Promise<LoadState<T>> {
  try {
    return { loading: false, data: await result };
  } catch (error) {
    return { loading: false, error: blockError(error) };
  }
}

async function loadAnalyticsRow(tab: AnalyticsTab, target: AnalyticsTarget, query: AnalyticsQuery, isAdmin: boolean, signal: AbortSignal): Promise<DashboardRow> {
  const scope = { partner_id: query.partner_id, from: query.from, to: query.to, ...target.query };
  const series = { ...scope, granularity: query.granularity };
  const { analytics } = api;
  if (tab === 'occupancy') {
    const [summary, frequency, confidence, history, observations] = await Promise.all([
      readMetric(analytics.summary(scope, signal)),
      readMetric(analytics.updateFrequency(series, signal)),
      readMetric(analytics.confidence(series, signal)),
      readMetric(analytics.occupancyHistory(series, signal)),
      readMetric(analytics.observationsRate(series, signal))
    ]);
    return { target, summary, frequency, confidence, history, observations };
  }
  if (tab === 'infrastructure') {
    const [summary, health] = await Promise.all([
      readMetric(analytics.summary(scope, signal)), readMetric(analytics.detectorHealth(scope, signal))
    ]);
    return { target, summary, health };
  }
  const [history, forecast, quality] = await Promise.all([
    scope.zone_id ? readMetric(analytics.occupancyHistory(series, signal)) : undefined,
    scope.zone_id ? readMetric(analytics.occupancyForecast({
      partner_id: scope.partner_id, from: scope.from, to: scope.to, zone_id: scope.zone_id,
      forecast_created_at: query.forecast_created_at
    }, signal)) : undefined,
    isAdmin ? readMetric(analytics.forecastQuality({ ...series, forecast_created_at: query.forecast_created_at }, signal)) : undefined
  ]);
  return { target, history, forecast, quality };
}

function AnalyticsDashboard({ hash }: { hash: string }) {
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const isAdmin = useSessionStore(state => state.isAdmin());
  const { tab, filters } = useMemo(() => readAnalyticsState(routeQuery(hash)), [hash]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [catalogKey, setCatalogKey] = useState(0);
  const [catalog, setCatalog] = useState<{ loading: boolean; cameras: LoadState<Camera[]>; zones: LoadState<ParkingZone[]> }>(
    { loading: true, cameras: emptyState(), zones: emptyState() });
  const [results, setResults] = useState<{ key: string; rows: DashboardRow[]; loading: boolean }>();
  const cameras = useMemo(() => catalog.cameras.data ?? [], [catalog.cameras.data]);
  const zones = useMemo(() => catalog.zones.data ?? [], [catalog.zones.data]);
  const invalidRange = filters.period === 'custom' && (!dateIso(filters.from) || !dateIso(filters.to) || Date.parse(filters.from) >= Date.parse(filters.to));

  useEffect(() => {
    const controller = new AbortController();
    setCatalog(previous => ({ ...previous, loading: true }));
    void Promise.all([
      readMetric(camerasApi.list({ partner_id: partnerId }, controller.signal)),
      readMetric(listAllZones({ partner_id: partnerId }, controller.signal))
    ]).then(([cameras, zones]) => {
      if (!controller.signal.aborted) setCatalog({ loading: false, cameras, zones });
    });
    return () => controller.abort();
  }, [partnerId, catalogKey]);

  const scopedZones = useMemo(() => zones.filter(zone =>
    (!filters.selectedZoneIds.length || filters.selectedZoneIds.includes(String(zone.id))) &&
    (!filters.selectedCameraIds.length || filters.selectedCameraIds.includes(String(zone.camera_id)))),
  [zones, filters.selectedCameraIds, filters.selectedZoneIds]);
  const scopedCameras = useMemo(() => cameras.filter(camera =>
    (!filters.selectedCameraIds.length || filters.selectedCameraIds.includes(String(camera.camera_id))) &&
    (!filters.selectedZoneIds.length || scopedZones.some(zone => zone.camera_id === camera.camera_id))),
  [cameras, filters.selectedCameraIds, filters.selectedZoneIds, scopedZones]);
  const matchedZones = filters.selectedCameraIds.length && filters.selectedZoneIds.length
    ? scopedZones.map(zone => String(zone.id)).join(',') : '';
  const targets = useMemo<AnalyticsTarget[]>(() => {
    if (filters.selectedZoneIds.length) {
      const ids = filters.selectedCameraIds.length ? matchedZones.split(',').filter(Boolean) : filters.selectedZoneIds;
      return ids.map(id => ({ id: `zone-${id}`, query: { zone_id: id } }));
    }
    if (filters.selectedCameraIds.length) return filters.selectedCameraIds.map(id => ({
      id: `camera-${id}`, query: { camera_id: id }
    }));
    return [{ id: 'all', query: {} }];
  }, [filters.selectedCameraIds, filters.selectedZoneIds, matchedZones]);
  const resultsKey = JSON.stringify([hash, partnerId, targets]);

  useEffect(() => {
    if (tab === 'detections') return;
    if (invalidRange || !targets.length) {
      setResults({ key: resultsKey, rows: [], loading: false });
      return;
    }
    const controller = new AbortController();
    const query = {
      partner_id: partnerId, ...rangeForFilters(filters), granularity: filters.granularity,
      forecast_created_at: dateIso(filters.forecastCreatedAt)
    };
    setResults(previous => ({ key: resultsKey, rows: previous?.key === resultsKey ? previous.rows : [], loading: true }));
    void Promise.all(targets.map(target => loadAnalyticsRow(tab, target, query, isAdmin, controller.signal))).then(rows => {
      if (!controller.signal.aborted) setResults({ key: resultsKey, rows, loading: false });
    });
    return () => controller.abort();
  }, [filters, invalidRange, isAdmin, partnerId, refreshKey, resultsKey, tab, targets]);

  useEffect(() => {
    const interval = AUTO_REFRESH_INTERVALS[filters.autoRefreshInterval];
    if (!interval) return;
    const timer = window.setInterval(() => { if (!hasPendingChanges()) setRefreshKey(value => value + 1); }, interval);
    return () => window.clearInterval(timer);
  }, [filters.autoRefreshInterval]);

  function updateFilters(change: (previous: AnalyticsFilters) => AnalyticsFilters) {
    const current = readAnalyticsState(routeQuery());
    const review = current.tab === 'detections' && routeQuery().get('review') === '1';
    const href = analyticsDashboardHref(current.tab, change(current.filters)) + (review ? '&review=1' : '');
    if (window.location.hash === href) return;
    window.history.replaceState(window.history.state, '', href);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  function selectTab(key: AnalyticsTab) {
    if (key !== tab) window.location.hash = analyticsDashboardHref(key, filters);
  }

  const rows = results?.key === resultsKey ? results.rows : [];
  const loading = tab !== 'detections' && (results?.key !== resultsKey || results.loading);
  const labelFor = (row: DashboardRow) => analyticsTargetLabel(row.target, zones, cameras);
  const tabs = <div className="analytics-section-tabs" role="tablist" aria-label="Разделы аналитики" onKeyDown={event => {
      const current = analyticsTabs.findIndex(([key]) => key === tab);
      const keys: Record<string, number> = { ArrowLeft: (current + 3) % 4, ArrowRight: (current + 1) % 4, Home: 0, End: 3 };
      const index = keys[event.key];
      if (index === undefined) return;
      event.preventDefault();
      const key = analyticsTabs[index][0];
      selectTab(key);
      event.currentTarget.querySelector<HTMLButtonElement>(`#analytics-tab-${key}`)?.focus();
    }}>
      {analyticsTabs.map(([key, label]) => <button key={key} type="button" id={`analytics-tab-${key}`} role="tab"
        aria-controls="analytics-tab-panel" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
        onClick={() => selectTab(key)}>{label}</button>)}
    </div>;
  const slot = useContext(HeaderTabsContext);
  useLayoutEffect(() => {
    if (!slot) return;
    const selected = slot.querySelector<HTMLElement>('[aria-selected=true]');
    if (!selected) return;
    const observer = new ResizeObserver(() => {
      slot.scrollLeft += selected.getBoundingClientRect().left - slot.getBoundingClientRect().left
        - (slot.clientWidth - selected.offsetWidth) / 2;
    });
    observer.observe(slot);
    return () => observer.disconnect();
  }, [slot, tab]);
  if (tab === 'detections') {
    const selected = cameras.find(c => String(c.camera_id) === filters.reviewCameraId) ?? scopedCameras[0] ?? cameras[0];
    const range = rangeForFilters(filters);
    const moscow = (v: string) => new Date(Date.parse(v) + 10800000).toISOString().slice(0,16);
    const initialPeriod = filters.period === 'today' || !range.from || !range.to ? periodFor() :
      { from: moscow(range.from), to: moscow(range.to), all: false };
    return <section className="recognition-screen">
      {slot ? createPortal(tabs,slot) : tabs}
      <div id="analytics-tab-panel" role="tabpanel" aria-labelledby="analytics-tab-detections">
        {catalog.loading ? <p role="status">Загрузка камер…</p> : catalog.cameras.error ?
          <p role="alert">{catalog.cameras.error} <Button onClick={() => setCatalogKey(k => k+1)}>Повторить</Button></p> :
          selected ? <Suspense fallback={<p role="status">Загрузка…</p>}><Workspace key={partnerId ?? 'all'} cameras={cameras} cameraId={selected.camera_id} initialPeriod={initialPeriod}
            choose={id => updateFilters(previous => ({ ...previous, reviewCameraId: String(id) }))}
            details={detectionRunId => setAnalyticsRoute({ view: 'detection', detectionRunId })} /></Suspense> : <p>Нет доступных камер.</p>}
      </div>
    </section>;
  }
  return <section className="page-stack analytics-page analytics-dashboard">
    <div className="page-heading"><div><h1>Аналитика</h1><p>Занятость парковок, состояние инфраструктуры и качество распознаваний</p></div></div>
    {slot ? createPortal(tabs, slot) : tabs}
    <AnalyticsFiltersPanel tab={tab} filters={filters} cameras={cameras} zones={zones}
      catalog={catalog} onChange={updateFilters} onRefresh={() => {
        setRefreshKey(value => value + 1);
        if (catalog.cameras.error || catalog.zones.error) setCatalogKey(value => value + 1);
      }} />
    <div id="analytics-tab-panel" role="tabpanel" aria-labelledby={`analytics-tab-${tab}`} className="page-stack">
      {invalidRange ? <p className="notice warning" role="status">Укажите начало и конец периода. Начало должно быть раньше конца.</p> : <>
        {loading && <span className="small" role="status">{rows.length ? 'Обновление данных…' : 'Загрузка данных…'}</span>}
        {!targets.length ? <p className="empty-state" role="status">{catalog.loading ? 'Загрузка списка зон…'
            : catalog.zones.error ?? 'Выбранные зоны не относятся к выбранным камерам.'}</p>
          : tab === 'infrastructure' ? <InfrastructureResults rows={rows} zones={scopedZones} cameras={scopedCameras} loading={loading || catalog.loading} catalogError={catalog.zones.error ?? catalog.cameras.error} labelFor={labelFor} />
          : tab === 'occupancy' ? rows.map(row => <OccupancyResults key={row.target.id} row={row} label={labelFor(row)} zones={zones} granularity={filters.granularity} />)
          : <>
            {!filters.selectedZoneIds.length && <p className="empty-state">Выберите парковочную зону, чтобы увидеть прогноз занятости.</p>}
            {rows.map(row => <ForecastResults key={row.target.id} row={row} label={labelFor(row)} zones={zones} granularity={filters.granularity} />)}
          </>}
      </>}
    </div>
  </section>;
}

function OccupancyResults({ row, label, zones, granularity }: { row: DashboardRow; label: string; zones: ParkingZone[]; granularity: AnalyticsGranularity }) {
  const { summary, frequency, confidence, history, observations } = row;
  const occupancySeries = useMemo(() => historyToOccupancySeries(history?.data, zones), [history?.data, zones]);
  let peak: { value: number; at: string; label: string } | undefined;
  for (const series of occupancySeries) {
    for (const point of series.points) {
      if (point.y !== null && Number.isFinite(point.y) && (!peak || point.y > peak.value)) {
        peak = { value: point.y, at: point.x, label: series.label };
      }
    }
  }
  const data = summary?.data;
  const primary = [
    { label: 'Средняя занятость', value: formatPercent(data?.avg_occupancy_percent ?? data?.average_occupancy_percent), detail: 'За выбранный период' },
    { label: 'Пиковая занятость', value: peak ? peak.value.toFixed(peak.value >= 10 ? 0 : 1) + '%' : '—',
      detail: peak ? formatDateTime(peak.at) + (occupancySeries.length > 1 ? ' · ' + peak.label : '') : 'Нет наблюдений за период' },
    { label: 'Свободно сейчас', value: formatNumber(data?.current_free_count ?? data?.free_now),
      detail: data?.total_capacity != null ? 'Из ' + formatNumber(data.total_capacity) + ' мест' : 'По доступным данным' }
  ];
  return <section className="page-stack">
    <h2 className="analytics-result-title">{label}</h2>
    {summary?.error && <p className="notice error" role="alert">{summary.error}</p>}
    <div className="metric-grid analytics-headline-metrics" role="group" aria-label="Показатели занятости">
      {primary.map(card => <div className="metric-card" key={card.label}>
        <span className="metric-label">{card.label}</span>
        <strong className="metric-value">{card.value}</strong>
        <span className="dashboard-kpi-detail">{card.detail}</span>
      </div>)}
    </div>
    <div className="analytics-chart-grid">
      <Block title="История занятости" state={history ?? emptyState()}>
        <LineChart series={occupancySeries} unit="%" granularity={granularity} yLabel="Занятость, %" fillArea emptyMessage="Нет данных занятости за выбранный период" />
      </Block>
      <Block title="Состояние данных" state={{ loading: false }}>
        {(frequency?.error || confidence?.error) && <p className="notice error" role="alert">{frequency?.error ?? confidence?.error}</p>}
        <KpiGrid summary={summary ?? emptyState()} frequency={frequency ?? emptyState()} confidence={confidence ?? emptyState()} />
      </Block>
      <Block title="Количество наблюдений" state={observations ?? emptyState()}>
        <BarChart points={observationsToBars(observations?.data)} granularity={granularity} yLabel="Наблюдений" emptyMessage="Нет наблюдений за выбранный период" />
      </Block>
      <Block title="Уверенность модели" state={confidence ?? emptyState()}>
        <LineChart series={confidenceToSeries(confidence?.data)} unit="%" granularity={granularity} yLabel="Уверенность, %" emptyMessage="Нет данных по уверенности модели" />
      </Block>
    </div>
  </section>;
}

function InfrastructureResults({ rows, cameras, zones, loading, catalogError, labelFor }: {
  rows: DashboardRow[]; cameras: Camera[]; zones: ParkingZone[]; loading: boolean; catalogError?: string; labelFor: (row: DashboardRow) => string;
}) {
  const healthItems = [...new Map(rows.flatMap(row => row.health?.data?.items ?? []).map(item => [String(item.zone_id), item])).values()];
  const health = { items: healthItems };
  const summary: AnalyticsSummary = {
    zones: rows.flatMap(row => row.summary?.data?.zones ?? []),
    cameras: rows.flatMap(row => row.summary?.data?.cameras ?? [])
  };
  return <>
    <Block title="Карта зон и камер" state={{ loading, error: catalogError }}>
      {(cameras.length || zones.length) ? <AnalyticsMap zones={zones} cameras={cameras} summary={summary} health={health} />
        : !loading && <p className="empty-state">Нет камер и зон по выбранным условиям.</p>}
    </Block>
    <Block title="Состояние зон" state={{ loading }}>
      {rows.filter(row => row.health?.error).map(row => <p key={row.target.id} className="notice error" role="alert">{labelFor(row)} · {row.health?.error}</p>)}
      {(!loading || healthItems.length > 0) && <DetectorHealthTable items={healthItems} />}
    </Block>
  </>;
}

function ForecastResults({ row, label, zones, granularity }: { row: DashboardRow; label: string; zones: ParkingZone[]; granularity: AnalyticsGranularity }) {
  const { history, forecast, quality } = row;
  if (!forecast && !quality) return null;
  return <section className="page-stack">
    <h2 className="analytics-result-title">{label}</h2>
    {forecast && <Block title="Занятость и прогноз" state={{ loading: false }}>
      {(history?.error || forecast.error) && <p className="notice error" role="alert">{history?.error ?? forecast.error}</p>}
      {!forecast.error && !asItems(forecast.data).length && !forecast.data?.series?.some(series => series.points.length)
        && <p className="small" role="status">Нет прогноза за выбранный период.</p>}
      <LineChart series={forecastToSeries(history?.data, forecast.data, zones)} unit="%" granularity={granularity}
        yLabel="Занятость, %" emptyMessage="Нет наблюдений и прогнозов за выбранный период" />
    </Block>}
    {quality && <Block title="Качество прогнозов" state={quality}>
      <div className="details-grid analytics-detail-grid compact analytics-forecast-quality-metrics">
        <Detail label="Средняя абсолютная ошибка, места" value={formatNumber(quality.data?.metrics?.mae_occupied_count)} />
        <Detail label="Средняя абсолютная ошибка, %" value={formatPercent(quality.data?.metrics?.mae_occupancy_percent)} />
        <Detail label="Смещение занятости, %" value={formatPercent(quality.data?.metrics?.bias_occupancy_percent)} />
        <Detail label="Точек сравнения" value={formatNumber(quality.data?.metrics?.points_count)} />
      </div>
      <LineChart series={forecastQualityToSeries(quality.data, zones)} unit="%" granularity={granularity}
        yLabel="Занятость, %" emptyMessage="Нет данных для оценки качества прогноза" />
    </Block>}
  </section>;
}

function KpiGrid({
  summary,
  frequency,
  confidence
}: {
  summary: LoadState<AnalyticsSummary>;
  frequency: LoadState<AnalyticsUpdateFrequency>;
  confidence: LoadState<AnalyticsConfidence>;
}) {
  const summaryData = summary.data;
  const frequencyData = frequency.data;
  const confidenceData = confidence.data;
  const freshestUpdate = summaryData?.freshest_update_at ?? summaryData?.newest_update_at ?? frequencyData?.freshest_update_at ?? frequencyData?.newest_update_at;
  const oldestUpdate = summaryData?.oldest_update_at ?? frequencyData?.oldest_update_at;
  const cards = [
    { label: 'Активных зон', value: formatNumber(summaryData?.active_zones_count ?? summaryData?.active_zones) },
    { label: 'Всего мест', value: formatNumber(summaryData?.total_capacity) },
    { label: 'Занято сейчас', value: formatNumber(summaryData?.current_occupied_count ?? summaryData?.occupied_now) },
    { label: 'Самое свежее обновление', value: formatRelativeDateTime(freshestUpdate), exact: formatDateTime(freshestUpdate) },
    { label: 'Самое старое обновление', value: formatRelativeDateTime(oldestUpdate), exact: formatDateTime(oldestUpdate) },
    { label: 'Средняя частота', value: formatDuration(summaryData?.avg_update_interval_sec ?? frequencyData?.avg_update_interval_sec ?? frequencyData?.average_interval_seconds) },
    { label: 'Макс. интервал', value: formatDuration(summaryData?.max_update_interval_sec ?? frequencyData?.max_update_interval_sec ?? frequencyData?.max_interval_seconds) },
    { label: 'Уверенность модели', value: formatPercent(confidenceData?.avg_confidence ?? confidenceData?.average_confidence ?? summaryData?.avg_confidence ?? summaryData?.average_confidence) }
  ];

  return (
    <dl className="analytics-diagnostic-grid">
      {cards.map(card => (
        <div key={card.label}>
          <dt className="metric-label">{card.label}</dt>
          <dd>{summary.loading || frequency.loading || confidence.loading ? '...' : card.value}
          {!summary.loading && !frequency.loading && !confidence.loading && card.exact && card.exact !== '—' && (
            <div className="analytics-kpi-exact">{card.exact}</div>
          )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Block<T>({
  title,
  state,
  children
}: {
  title: string;
  state: LoadState<T>;
  children: React.ReactNode;
}) {
  return (
    <div className="section-panel analytics-block">
      <div className="analytics-block-head">
        <h2>{title}</h2>
        {state.loading && <span className="small">Загрузка...</span>}
      </div>
      {state.error ? (
        <div className="notice error" role="alert">Не удалось загрузить данные. {state.error}</div>
      ) : children}
    </div>
  );
}

function LineChart({
  series,
  unit,
  emptyMessage,
  granularity,
  fillArea = false,
  initialHiddenSeries = [],
  xLabel = 'Время',
  yLabel = unit ? `Значение, ${unit}` : 'Значение'
}: {
  series: ChartSeries[];
  unit?: string;
  emptyMessage: string;
  granularity?: AnalyticsGranularity;
  fillArea?: boolean;
  initialHiddenSeries?: string[];
  xLabel?: string;
  yLabel?: string;
}) {
  const hasData = series.some(item => item.points.some(point => typeof point.y === 'number' && Number.isFinite(point.y)));
  const { ref: chartRef, width } = useChartWidth(hasData);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(initialHiddenSeries));
  const [tooltip, setTooltip] = useState<{
    key: string;
    x: number;
    y: number;
    boxX: number;
    boxY: number;
    width: number;
    height: number;
    lines: string[];
    color: string;
    pinned: boolean;
  } | undefined>();
  const visibleSeries = series
    .filter(item => !hidden.has(item.key))
    .map(item => ({ ...item, points: compactLinePoints(item.points, MAX_CHART_POINTS, granularity) }));
  const values = visibleSeries.flatMap(item => item.points.map(point => point.y).filter((value): value is number => typeof value === 'number'));
  const maxValue = unit === '%' ? Math.max(100, ...values) : Math.max(1, ...values);
  const minValue = unit === '%' ? 0 : Math.min(0, ...values);
  const height = 260;
  const padding = chartPadding(width);
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const domain = chartTimeDomain(visibleSeries);
  const longestSeries = visibleSeries.reduce<ChartSeries | undefined>(
    (current, item) => !current || item.points.length > current.points.length ? item : current,
    undefined
  );
  const totalPointCount = visibleSeries.reduce((sum, item) => sum + item.points.length, 0);
  const showMarkers = totalPointCount <= MAX_MARKER_POINTS;

  useEffect(() => {
    setTooltip(undefined);
  }, [series, granularity, hidden, width]);

  if (!hasData) {
    return <div className="empty-state">{emptyMessage}</div>;
  }

  const toX = (point: ChartPoint, pointIndex: number, total: number) => {
    const timestamp = parsePointTime(point.x);
    if (domain && timestamp !== null) {
      return padding.left + ((timestamp - domain.min) / (domain.max - domain.min)) * plotWidth;
    }
    if (total <= 1) return padding.left;
    return padding.left + (pointIndex / (total - 1)) * plotWidth;
  };
  const toY = (value: number | null) => {
    const safeValue = value ?? minValue;
    return height - padding.bottom - ((safeValue - minValue) / (maxValue - minValue || 1)) * plotHeight;
  };
  const yTicks = unit === '%'
    ? [0, 25, 50, 75, 100]
    : [minValue, minValue + (maxValue - minValue) / 2, maxValue];
  const tickPositions = chartTickPositions(plotWidth);
  const xTicks = domain
    ? tickPositions.map(position => ({
      x: padding.left + plotWidth * position,
      label: formatAxisDateTime(domain.min + (domain.max - domain.min) * position)
    }))
    : tickPositions.map(position => {
      const points = longestSeries?.points ?? [];
      const index = points.length <= 1 ? 0 : Math.round(position * (points.length - 1));
      return {
        x: padding.left + position * plotWidth,
        label: points[index]?.x ? formatAxisDateTime(points[index].x) : ''
      };
    }).filter(tick => tick.label);
  const tooltipValue = (value: number) => {
    const digits = unit === '%' ? 1 : Math.abs(value) >= 10 ? 0 : 1;
    return `${value.toFixed(digits)}${unit ?? ''}`;
  };
  const pointTooltip = (item: ChartSeries, point: ChartPoint, index: number, pinned: boolean) => {
    if (point.y === null) return undefined;
    const pointX = toX(point, index, item.points.length);
    const pointY = toY(point.y);
    const maxWidth = Math.min(230, width - 16);
    const lines = wrapTooltipLines(chartTooltipLines(item.label, point, tooltipValue(point.y)),
      Math.max(10, Math.min(26, Math.floor((maxWidth - 24) / 7.2))));
    const tooltipWidth = Math.min(maxWidth, Math.max(128, Math.max(...lines.map(line => line.length)) * 7.2 + 24));
    const tooltipHeight = Math.max(58, 22 + lines.length * 16);
    let boxX = pointX + 12;
    let boxY = pointY - tooltipHeight - 12;
    if (boxX + tooltipWidth > width - 8) boxX = pointX - tooltipWidth - 12;
    boxX = Math.max(8, Math.min(width - tooltipWidth - 8, boxX));
    if (boxY < padding.top) boxY = pointY + 12;
    boxY = Math.max(8, Math.min(height - tooltipHeight - 8, boxY));
    return {
      key: `${item.key}-${index}`,
      x: pointX,
      y: pointY,
      boxX,
      boxY,
      width: tooltipWidth,
      height: tooltipHeight,
      lines,
      color: item.color,
      pinned
    };
  };
  const showPointTooltip = (item: ChartSeries, point: ChartPoint, index: number, pinned = false) => {
    const next = pointTooltip(item, point, index, pinned);
    if (next) setTooltip(next);
  };

  return (
    <div className="analytics-chart" ref={chartRef}>
      <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`${yLabel} по оси ${xLabel}`} onClick={() => setTooltip(undefined)}>
        {yTicks.map((tick, index) => {
          const y = toY(tick);
          return (
            <g key={`y-${index}`}>
              <line x1={padding.left} y1={y} x2={width - padding.right} y2={y} className="chart-grid-line" />
              <text x={padding.left - 10} y={y + 4} textAnchor="end" className="chart-axis-tick">
                {formatAxisNumber(tick, unit)}
              </text>
            </g>
          );
        })}
        <line x1={padding.left} y1={height - padding.bottom} x2={width - padding.right} y2={height - padding.bottom} className="chart-axis" />
        <line x1={padding.left} y1={padding.top} x2={padding.left} y2={height - padding.bottom} className="chart-axis" />
        {visibleSeries.map(item => {
          const points = item.points
            .map((point, index) => `${point.startsSegment ? 'M' : 'L'}${toX(point, index, item.points.length)},${toY(point.y)}`)
            .join(' ');
          const drawArea = fillArea && visibleSeries.length === 1 && !item.dashed;
          let area = '';
          if (drawArea && item.points.length > 1) {
            const baseline = toY(minValue);
            item.points.forEach((point, index) => {
              const x = toX(point, index, item.points.length);
              if (index === 0 || point.startsSegment) {
                if (index > 0) area += ` L${toX(item.points[index - 1], index - 1, item.points.length)},${baseline} Z `;
                area += `M${x},${baseline} L${x},${toY(point.y)}`;
              } else {
                area += ` L${x},${toY(point.y)}`;
              }
              if (index === item.points.length - 1) area += ` L${x},${baseline} Z`;
            });
          }
          return (
            <g key={item.key}>
              {area && <path d={area} fill={item.color} fillOpacity="0.13" aria-hidden="true" />}
              <path
              d={points}
              fill="none"
              stroke={item.color}
              strokeWidth="2.4"
              strokeDasharray={item.dashed ? '7 7' : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
              />
            </g>
          );
        })}
        {showMarkers && visibleSeries.map(item => item.points.map((point, index) => {
          if (point.y === null) return null;
          return (
            <circle key={`${item.key}-${index}`} cx={toX(point, index, item.points.length)} cy={toY(point.y)} r="3" fill={item.color} className="chart-point-marker">
              <title>{`${item.label}\n${formatDateTime(point.x)}\n${point.y.toFixed(1)}${unit ?? ''}`}</title>
            </circle>
          );
        }))}
        {visibleSeries.map(item => item.points.map((point, index) => {
          if (point.y === null) return null;
          const pointX = toX(point, index, item.points.length);
          const pointY = toY(point.y);
          return (
            <circle
              key={`hit-${item.key}-${index}`}
              cx={pointX}
              cy={pointY}
              r={showMarkers ? 9 : 7}
              fill="transparent"
              pointerEvents="all"
              tabIndex={0}
              role="button"
              aria-label={chartTooltipLines(item.label, point, tooltipValue(point.y)).join(', ')}
              className="chart-point-hit"
              onMouseEnter={() => showPointTooltip(item, point, index)}
              onFocus={() => showPointTooltip(item, point, index)}
              onClick={(event) => {
                event.stopPropagation();
                showPointTooltip(item, point, index, true);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  setTooltip(undefined);
                  return;
                }
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                showPointTooltip(item, point, index, true);
              }}
              onMouseLeave={() => setTooltip(current => current?.pinned ? current : undefined)}
              onBlur={() => setTooltip(current => current?.pinned ? current : undefined)}
            />
          );
        }))}
        {xTicks.map((tick, index) => (
          <text
            key={`x-${index}`}
            x={tick.x}
            y={height - padding.bottom + 22}
            textAnchor={chartTickAnchor(index, xTicks.length)}
            className="chart-axis-tick"
            data-axis="x"
          >
            {tick.label}
          </text>
        ))}
        <text x={padding.left + plotWidth / 2} y={height - 8} textAnchor="middle" className="chart-axis-label">
          {xLabel}
        </text>
        <text
          x={14}
          y={padding.top + plotHeight / 2}
          textAnchor="middle"
          transform={`rotate(-90 14 ${padding.top + plotHeight / 2})`}
          className="chart-axis-label"
        >
          {yLabel}
        </text>
        {tooltip && (
          <g className="chart-tooltip" pointerEvents="none">
            <line x1={tooltip.x} y1={padding.top} x2={tooltip.x} y2={height - padding.bottom} className="chart-tooltip-guide" />
            <circle cx={tooltip.x} cy={tooltip.y} r="5" fill="#fff" stroke={tooltip.color} strokeWidth="3" />
            <g transform={`translate(${tooltip.boxX} ${tooltip.boxY})`}>
              <rect width={tooltip.width} height={tooltip.height} rx="4" />
              <text x="10" y="18">
                {tooltip.lines.map((line, index) => (
                  <tspan key={`${tooltip.key}-${index}`} x="10" dy={index === 0 ? 0 : 16} fontWeight={index === 0 ? 700 : 500}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          </g>
        )}
      </svg>
      {granularity && (
        <div className="chart-meta">Детализация: {GRANULARITY_LABELS[granularity]}</div>
      )}
      <div className="chart-legend">
        {series.map(item => (
          <button
            key={item.key}
            type="button"
            aria-pressed={!hidden.has(item.key)}
            className={hidden.has(item.key) ? 'muted' : ''}
            onClick={() => setHidden(prev => {
              const next = new Set(prev);
              if (next.has(item.key)) next.delete(item.key);
              else next.add(item.key);
              return next;
            })}
          >
            <span className={item.dashed ? 'forecast-legend-line' : undefined} style={{ color: item.color, background: item.dashed ? undefined : item.color }} />
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function useChartWidth(hasData: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const chart = ref.current;
    if (!hasData || !chart) return;
    const measure = () => {
      if (chart.clientWidth > 0) setWidth(Math.max(180, chart.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chart);
    return () => observer.disconnect();
  }, [hasData]);
  return { ref, width };
}

function chartPadding(width: number) {
  return { top: 24, right: width < 360 ? 12 : 20, bottom: 54, left: width < 360 ? 50 : 58 };
}

function chartTickPositions(plotWidth: number) {
  return plotWidth < 120 ? [.5] : plotWidth < 290 ? [0, 1]
    : plotWidth < 650 ? [0, .5, 1] : plotWidth < 850 ? [0, .25, .5, .75, 1] : [0, .2, .4, .6, .8, 1];
}

function BarChart({
  points,
  emptyMessage,
  granularity,
  xLabel = 'Время',
  yLabel = 'Количество'
}: {
  points: ChartPoint[];
  emptyMessage: string;
  granularity?: AnalyticsGranularity;
  xLabel?: string;
  yLabel?: string;
}) {
  const chartPoints = compactBarPoints(points, MAX_CHART_POINTS, granularity);
  const values = chartPoints.map(point => point.y).filter((value): value is number => typeof value === 'number');
  const maxValue = Math.max(1, ...values);
  const hasData = points.length > 0 && values.length > 0;
  const { ref: chartRef, width } = useChartWidth(hasData);
  const height = 260;
  const padding = chartPadding(width);
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;

  if (!hasData) {
    return <div className="empty-state">{emptyMessage}</div>;
  }

  const barStep = plotWidth / chartPoints.length;
  const barWidth = Math.min(18, barStep * 0.72);
  const yTicks = [0, maxValue / 2, maxValue];
  const xTicks = chartTickPositions(plotWidth).map(position => {
    const index = chartPoints.length <= 1 ? 0 : Math.round(position * (chartPoints.length - 1));
    return {
      x: padding.left + position * plotWidth,
      label: chartPoints[index]?.x ? formatAxisDateTime(chartPoints[index].x) : ''
    };
  }).filter(tick => tick.label);

  return (
    <div className="analytics-chart" ref={chartRef}>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${yLabel} по оси ${xLabel}`}>
        {yTicks.map((tick, index) => {
          const y = height - padding.bottom - (tick / maxValue) * plotHeight;
          return (
            <g key={`bar-y-${index}`}>
              <line x1={padding.left} y1={y} x2={width - padding.right} y2={y} className="chart-grid-line" />
              <text x={padding.left - 10} y={y + 4} textAnchor="end" className="chart-axis-tick">
                {formatAxisNumber(tick)}
              </text>
            </g>
          );
        })}
        <line x1={padding.left} y1={height - padding.bottom} x2={width - padding.right} y2={height - padding.bottom} className="chart-axis" />
        <line x1={padding.left} y1={padding.top} x2={padding.left} y2={height - padding.bottom} className="chart-axis" />
        {chartPoints.map((point, index) => {
          const value = point.y ?? 0;
          const barHeight = (value / maxValue) * plotHeight;
          const x = padding.left + index * barStep + (barStep - barWidth) / 2;
          const y = height - padding.bottom - barHeight;
          return (
            <rect key={`${point.x}-${index}`} x={x} y={y} width={barWidth} height={barHeight} rx="4" fill="#128a45">
              <title>{`${formatDateTime(point.x)}\n${formatNumber(value)}`}</title>
            </rect>
          );
        })}
        {xTicks.map((tick, index) => (
          <text
            key={`bar-x-${index}`}
            x={tick.x}
            y={height - padding.bottom + 22}
            textAnchor={chartTickAnchor(index, xTicks.length)}
            className="chart-axis-tick"
            data-axis="x"
          >
            {tick.label}
          </text>
        ))}
        <text x={padding.left + plotWidth / 2} y={height - 8} textAnchor="middle" className="chart-axis-label">
          {xLabel}
        </text>
        <text
          x={14}
          y={padding.top + plotHeight / 2}
          textAnchor="middle"
          transform={`rotate(-90 14 ${padding.top + plotHeight / 2})`}
          className="chart-axis-label"
        >
          {yLabel}
        </text>
      </svg>
      {granularity && (
        <div className="chart-meta">Детализация: {GRANULARITY_LABELS[granularity]}</div>
      )}
    </div>
  );
}

function AnalyticsMap({
  zones,
  cameras,
  summary,
  health
}: {
  zones: ParkingZone[];
  cameras: Camera[];
  summary?: AnalyticsSummary;
  health?: AnalyticsDetectorHealth;
}) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const fittedMapRef = useRef<unknown>();
  const focusedSelectionRef = useRef<{ map: unknown; key: string }>();
  const [selected, setSelected] = useState<{ kind: 'camera' | 'zone'; id: string } | null>(null);
  const [cameraSearch, setCameraSearch] = useState('');
  const query = cameraSearch.trim().toLocaleLowerCase('ru-RU');
  const cameraIdQuery = searchId(query);
  const visibleCameras = useMemo(() => cameras.filter(camera => cameraIdQuery === undefined
    ? camera.title.toLocaleLowerCase('ru-RU').includes(query) : camera.camera_id === cameraIdQuery), [cameras, query, cameraIdQuery]);
  const summaryByZone = useMemo(() => new Map((summary?.zones ?? []).map(item => [String(item.zone_id), item])), [summary?.zones]);
  const healthByZone = useMemo(() => new Map((health?.items ?? []).map(item => [String(item.zone_id), item])), [health?.items]);
  const summaryByCamera = useMemo(() => new Map((summary?.cameras ?? []).map(item => [item.camera_id, item])), [summary?.cameras]);
  const selectedCamera = selected?.kind === 'camera' ? cameras.find(camera => String(camera.camera_id) === selected.id) : undefined;
  const selectedZone = selected?.kind === 'zone' ? zones.find(zone => String(zone.id) === selected.id) : undefined;

  function cameraStatus(camera: Camera) {
    return camera.is_active === false
      ? { key: 'offline', label: 'Неактивна' }
      : detectorStatus(summaryByCamera.get(camera.camera_id)?.status);
  }

  function zoneMetrics(zone: ParkingZone) {
    const zoneSummary = summaryByZone.get(String(zone.id));
    const zoneHealth = healthByZone.get(String(zone.id));
    const capacity = zoneHealth?.capacity ?? zoneSummary?.capacity ?? zone.capacity;
    const occupied = zoneHealth?.occupied_count ?? zoneHealth?.occupied ?? zoneSummary?.occupied_count ?? zoneSummary?.occupied ?? zone.occupied;
    const free = zoneHealth?.free_count ?? zoneHealth?.free ?? zoneSummary?.free_count ?? zoneSummary?.free ?? zone.free_count;
    const occupancy = zoneHealth?.occupancy_percent ?? zoneSummary?.occupancy_percent ?? (
      typeof occupied === 'number' && typeof capacity === 'number' && capacity > 0 ? (occupied / capacity) * 100 : null
    );
    const lastUpdate = zoneHealth?.last_update_at ?? zoneSummary?.last_update_at ?? zone.occupancy_updated_at;
    return { capacity, occupied, free, occupancy, lastUpdate };
  }

  const center = useMemo<YandexPoint>(() => {
    const camera = cameras.find(item => hasCoordinates(item.latitude, item.longitude));
    if (camera) return yandexPoint(camera.latitude, camera.longitude);
    const zone = zones.map(zoneMapPoints).find(points => points.length > 0);
    if (zone?.[0]) return zone[0];
    return yandexPoint(59.9386, 30.3141);
  }, [cameras, zones]);
  const { ymaps, map, loading, error } = useYandexMap(mapRef, { center, zoom: 12, syncView: false });

  useEffect(() => {
    if (!map || !mapRef.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => map.container.fitToViewport());
    observer.observe(mapRef.current);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    if (selected && !selectedCamera && !selectedZone) setSelected(null);
  }, [selected, selectedCamera, selectedZone]);

  useEffect(() => {
    if (!ymaps || !map) return;
    const collection = new ymaps.GeoObjectCollection();
    const boundsPoints: YandexPoint[] = [];

    zones.forEach(zone => {
      const points = zoneMapPoints(zone);
      if (points.length < 3) return;
      boundsPoints.push(...points);
      const { occupancy, lastUpdate } = zoneMetrics(zone);
      const color = occupancyColor(occupancy, lastUpdate);
      const polygon = new ymaps.Polygon(
        [points],
        { hintContent: `Зона #${String(zone.id)}` },
        {
          strokeColor: color,
          strokeOpacity: 0.95,
          strokeWidth: selected?.kind === 'zone' && selected.id === String(zone.id) ? 4 : 2,
          fillColor: color,
          fillOpacity: 0.2,
          zIndex: 150
        }
      );
      polygon.events.add('click', () => setSelected({ kind: 'zone', id: String(zone.id) }));
      collection.add(polygon);
    });

    cameras.forEach(camera => {
      if (!hasCoordinates(camera.latitude, camera.longitude)) return;
      const point = yandexPoint(camera.latitude, camera.longitude);
      boundsPoints.push(point);
      const placemark = new ymaps.Placemark(
        point,
        { hintContent: `Камера #${camera.camera_id}` },
        {
          preset: 'islands#circleDotIcon',
          iconColor: selected?.kind === 'camera' && selected.id === String(camera.camera_id)
            ? '#2563eb'
            : camera.is_active === false ? '#9ca3af' : '#128a45'
        }
      );
      placemark.events.add('click', () => setSelected({ kind: 'camera', id: String(camera.camera_id) }));
      collection.add(placemark);
    });

    map.geoObjects.add(collection);
    if (boundsPoints.length && fittedMapRef.current !== map) {
      fitYandexMap(map, boundsPoints, 12);
      fittedMapRef.current = map;
    }
    return () => {
      map.geoObjects.remove(collection);
    };
  }, [ymaps, map, zones, cameras, summary, health, selected]);

  useEffect(() => {
    if (!selected) {
      focusedSelectionRef.current = undefined;
      return;
    }
    if (!map) return;
    const key = `${selected.kind}:${selected.id}`;
    const previousFocus = focusedSelectionRef.current;
    if (previousFocus && previousFocus.map === map && previousFocus.key === key) return;
    if (selectedCamera && hasCoordinates(selectedCamera.latitude, selectedCamera.longitude)) {
      map.setCenter(yandexPoint(selectedCamera.latitude, selectedCamera.longitude), 16, { duration: 200 });
    } else if (selectedZone) {
      fitYandexMap(map, zoneMapPoints(selectedZone), 16);
    }
    focusedSelectionRef.current = { map, key };
  }, [map, selected, selectedCamera, selectedZone]);

  const selectedZoneMetrics = selectedZone ? zoneMetrics(selectedZone) : undefined;

  return (
    <div className="analytics-map-layout">
      <aside className="analytics-map-sidebar" aria-label="Выбор камеры">
        <div className="analytics-camera-navigation">
          <label className="col">
            <span className="metric-label">Найти камеру</span>
            <Input type="search" aria-label="Поиск камер по названию или ID" placeholder="Название или ID камеры" value={cameraSearch} onChange={event => setCameraSearch(event.target.value)} />
          </label>
          <span className="small" role="status">Камер: {visibleCameras.length} из {cameras.length}</span>
          {visibleCameras.length ? (
            <ul className="analytics-camera-list" aria-label="Камеры аналитики">
              {visibleCameras.map(camera => {
                const isSelected = selected?.kind === 'camera' && selected.id === String(camera.camera_id);
                const status = cameraStatus(camera);
                return (
                  <li key={camera.camera_id} className={`analytics-camera-item${isSelected ? ' selected' : ''}`}>
                    <button type="button" className="analytics-camera-select" aria-pressed={isSelected} onClick={() => setSelected({ kind: 'camera', id: String(camera.camera_id) })}>
                      <strong>{camera.title || `Камера #${camera.camera_id}`}</strong>
                      <span className="small">Камера #{camera.camera_id}</span>
                      <span className={`status-pill analytics-status-${status.key}`}>{status.label}</span>
                      {!hasCoordinates(camera.latitude, camera.longitude) && <span className="small">Нет координат на карте</span>}
                    </button>
                    <Button variant="ghost" className="analytics-camera-open" aria-label={`Аналитика камеры #${camera.camera_id}`} onClick={() => setAnalyticsRoute({ view: 'camera', cameraId: String(camera.camera_id) })}>Аналитика <UiIcon name="arrow-right" /></Button>
                  </li>
                );
              })}
            </ul>
          ) : <div className="empty-state">{cameras.length ? 'Камеры не найдены. Измените поисковый запрос.' : 'Камеры пока не добавлены.'}</div>}
        </div>
        <div className="analytics-map-details">
          {selectedCamera ? (
            <MapDetails
              title={`Камера #${selectedCamera.camera_id}`}
              rows={[
                ['Название', selectedCamera.title],
                ['Активность', selectedCamera.is_active === false ? 'Неактивна' : 'Активна'],
                ['Состояние детектора', cameraStatus(selectedCamera).label],
                ['Последнее наблюдение', formatDateTime(summaryByCamera.get(selectedCamera.camera_id)?.last_update_at)]
              ]}
              actions={[
                ['Аналитика камеры', () => setAnalyticsRoute({ view: 'camera', cameraId: String(selectedCamera.camera_id) })]
              ]}
            />
          ) : selectedZone && selectedZoneMetrics ? (
            <MapDetails
              title={`Зона #${String(selectedZone.id)}`}
              rows={[
                ['Всего мест', formatNumber(selectedZoneMetrics.capacity)],
                ['Занято', formatNumber(selectedZoneMetrics.occupied)],
                ['Свободно', formatNumber(selectedZoneMetrics.free)],
                ['Занятость', formatPercent(selectedZoneMetrics.occupancy)],
                ['Последнее обновление', formatDateTime(selectedZoneMetrics.lastUpdate)]
              ]}
              actions={[
                ['Аналитика камеры', () => setAnalyticsRoute({ view: 'camera', cameraId: String(selectedZone.camera_id) })],
                ['Аналитика зоны', () => setAnalyticsRoute({ view: 'zone', zoneId: String(selectedZone.id) })]
              ]}
            />
          ) : <div className="empty-state">Выберите камеру в списке или объект на карте.</div>}
        </div>
      </aside>
      <div className="analytics-map-host" ref={mapRef}>
        {loading && <div className="map-status-overlay" role="status">Загрузка Яндекс.Карт…</div>}
        {error && <div className="map-status-overlay error" role="alert">{error}</div>}
      </div>
    </div>
  );
}

function MapDetails({
  title,
  rows,
  actions
}: {
  title: string;
  rows: Array<[string, React.ReactNode]>;
  actions: Array<[string, () => void]>;
}) {
  return (
    <div className="analytics-map-card">
      <h3>{title}</h3>
      <div className="analytics-detail-list">
        {rows.map(([label, value]) => (
          <div key={label}>
            <span className="metric-label">{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="row" style={{ flexWrap: 'wrap', marginTop: 12 }}>
        {actions.map(([label, action]) => (
          <Button key={label} variant="ghost" onClick={action}>{label}</Button>
        ))}
      </div>
    </div>
  );
}

function DetectorHealthTable({ items }: { items: AnalyticsDetectorHealthItem[] }) {
  if (!items.length) {
    return <div className="empty-state">У зоны нет свежих наблюдений.</div>;
  }

  return (
    <div className="analytics-health-content">
      <div className="analytics-health-count">Показано зон: {items.length}</div>
      <div className="table-scroll analytics-health-table-wrap" role="region" aria-label="Состояние зон" tabIndex={0}>
        <table className="accessible-data-table analytics-health-table" aria-label="Состояние зон">
          <thead><tr>
            {['Зона', 'Камера', 'Статус', 'Всего', 'Занято', 'Свободно', 'Занятость', 'Уверенность модели',
              'Последнее обновление', 'Возраст', 'Средний интервал', 'Макс. интервал'].map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>
          {items.map(item => {
            const status = detectorStatus(item.status);
            const open = () => setAnalyticsRoute({ view: 'zone', zoneId: String(item.zone_id) });
            return (
              <tr key={String(item.zone_id)} className="data-table-action-row" onClick={open}>
                <th scope="row"><button type="button" className="data-table-row-action" onClick={event => { event.stopPropagation(); open(); }}>
                  <span className="visually-hidden">Зона </span>#{String(item.zone_id)}<span className="visually-hidden"> — открыть аналитику</span>
                </button></th>
                <td><span className="analytics-health-camera">
                  <strong>{item.camera_id ? `#${item.camera_id}` : '—'}</strong>
                  {item.camera_title && <span className="small">{item.camera_title}</span>}
                </span></td>
                <td><span className={`status-pill analytics-status-${status.key}`}>{status.label}</span></td>
                <td>{formatNumber(item.capacity)}</td>
                <td>{formatNumber(item.occupied_count ?? item.occupied)}</td>
                <td>{formatNumber(item.free_count ?? item.free)}</td>
                <td>{formatPercent(item.occupancy_percent)}</td>
                <td>{formatPercent(item.confidence_avg ?? item.confidence)}</td>
                <td>{formatDateTime(item.last_update_at)}</td>
                <td>{formatDuration(item.sec_ago ?? item.stale_seconds)}</td>
                <td>{formatDuration(item.avg_update_interval_sec ?? item.average_interval_seconds)}</td>
                <td>{formatDuration(item.max_update_interval_sec ?? item.max_interval_seconds)}</td>
              </tr>
            );
          })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatMs(value?: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value < 1000) return `${Math.round(value)} мс`;
  return `${(value / 1000).toFixed(2)} сек`;
}

function zoneCapacity(zone?: ParkingZone, summary?: AnalyticsSummary) {
  if (!zone) return undefined;
  const zoneSummary = summary?.zones?.find(item => String(item.zone_id) === String(zone.id));
  return {
    capacity: zoneSummary?.capacity ?? summary?.total_capacity ?? zone.capacity,
    occupied: zoneSummary?.occupied_count ?? zoneSummary?.occupied ?? summary?.current_occupied_count ?? zone.occupied,
    free: zoneSummary?.free_count ?? zoneSummary?.free ?? summary?.current_free_count ?? zone.free_count,
    occupancy: zoneSummary?.occupancy_percent ?? summary?.avg_occupancy_percent ?? summary?.average_occupancy_percent,
    confidence: zoneSummary?.confidence_avg ?? zoneSummary?.confidence ?? summary?.avg_confidence ?? summary?.average_confidence ?? zone.confidence,
    lastUpdate: zoneSummary?.last_update_at ?? summary?.freshest_update_at ?? summary?.newest_update_at ?? zone.occupancy_updated_at,
    status: zoneSummary?.status ?? (zone.is_active === false ? 'inactive' : 'active')
  };
}

function zoneCoordinateRows(zone: ParkingZone) {
  const geometryPoints = zoneMapPoints(zone);
  if (geometryPoints.length) {
    return geometryPoints.map((point, index) => `#${index + 1}: ${point[0].toFixed(6)}, ${point[1].toFixed(6)}`);
  }
  return zone.points.map((point, index) => `#${index + 1}: ${point.latitude ?? '—'}, ${point.longitude ?? '—'}`);
}

function ZoneAnalyticsPage({ zoneId }: { zoneId: string }) {
  const hash = useHashLocation();
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const [zone, setZone] = useState<LoadState<ParkingZone>>(emptyState);
  const [summary, setSummary] = useState<LoadState<AnalyticsSummary>>(emptyState);
  const [history, setHistory] = useState<LoadState<AnalyticsHistory>>(emptyState);
  const [forecast, setForecast] = useState<LoadState<AnalyticsForecast>>(emptyState);
  const [confidence, setConfidence] = useState<LoadState<AnalyticsConfidence>>(emptyState);
  const [frequency, setFrequency] = useState<LoadState<AnalyticsUpdateFrequency>>(emptyState);
  const query = useMemo<AnalyticsQuery>(() => {
    const filters = readDetailFilters(hash);
    return { partner_id: currentPartnerId, zone_id: zoneId, ...rangeForFilters(filters),
      granularity: filters.granularity, forecast_created_at: dateIso(filters.forecastCreatedAt) };
  }, [currentPartnerId, zoneId, hash]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setZone({ loading: true });
    setSummary({ loading: true });
    setHistory({ loading: true });
    setForecast({ loading: true });
    setConfidence({ loading: true });
    setFrequency({ loading: true });

    Promise.allSettled([
      zonesApi.get(zoneId, signal),
      api.analytics.summary(query, signal),
      api.analytics.occupancyHistory(query, signal),
      api.analytics.occupancyForecast(query, signal),
      api.analytics.confidence(query, signal),
      api.analytics.updateFrequency(query, signal)
    ]).then(results => {
      if (signal.aborted) return;
      const [zoneResult, summaryResult, historyResult, forecastResult, confidenceResult, frequencyResult] = results;
      setZone(zoneResult.status === 'fulfilled' ? { loading: false, data: zoneResult.value } : { loading: false, error: blockError(zoneResult.reason) });
      setSummary(summaryResult.status === 'fulfilled' ? { loading: false, data: summaryResult.value } : { loading: false, error: blockError(summaryResult.reason) });
      setHistory(historyResult.status === 'fulfilled' ? { loading: false, data: historyResult.value } : { loading: false, error: blockError(historyResult.reason) });
      setForecast(forecastResult.status === 'fulfilled' ? { loading: false, data: forecastResult.value } : { loading: false, error: blockError(forecastResult.reason) });
      setConfidence(confidenceResult.status === 'fulfilled' ? { loading: false, data: confidenceResult.value } : { loading: false, error: blockError(confidenceResult.reason) });
      setFrequency(frequencyResult.status === 'fulfilled' ? { loading: false, data: frequencyResult.value } : { loading: false, error: blockError(frequencyResult.reason) });
    });

    return () => controller.abort();
  }, [zoneId, query]);

  const metrics = zoneCapacity(zone.data, summary.data);
  const zonesForLabels = zone.data ? [zone.data] : [];
  const occupancySeries = historyToOccupancySeries(history.data, zonesForLabels);
  const occupiedFreeSeries = useMemo<ChartSeries[]>(() => {
    const points = asItems(history.data).length
      ? asItems(history.data)
      : history.data?.series?.flatMap(series => series.points) ?? [];
    return [
      {
        key: 'occupied',
        label: 'Занято',
        color: '#dc2626',
        points: points.map(point => ({ x: getPointTime(point), y: pointOccupied(point), meta: point as Record<string, unknown> }))
      },
      {
        key: 'free',
        label: 'Свободно',
        color: '#128a45',
        points: points.map(point => ({ x: getPointTime(point), y: pointFree(point), meta: point as Record<string, unknown> }))
      }
    ];
  }, [history.data]);

  return (
    <section className="page-stack analytics-page">
      <div className="page-heading">
        <div>
          <h1>Аналитика зоны #{zoneId}</h1>
          <p>Занятость, прогноз, геометрия и качество данных по одной парковочной зоне</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={() => setAnalyticsRoute({ view: 'dashboard' })}>Назад к аналитике</Button>
          {zone.data && <a className="button ghost" href={routeHref('zones', { zoneId, fromAnalytics: hash })}>Карточка зоны</a>}
          {zone.data && <Button onClick={() => setAnalyticsRoute({ view: 'camera', cameraId: String(zone.data!.camera_id) })}>Открыть камеру</Button>}
        </div>
      </div>

      <Block title="Сводка зоны" state={zone}>
        {zone.data ? (
          <div className="details-grid analytics-detail-grid">
            <Detail label="ID зоны" value={`#${zone.data.id}`} />
            <Detail label="Камера" value={`#${zone.data.camera_id}`} />
            <Detail label="Всего мест" value={formatNumber(metrics?.capacity)} />
            <Detail label="Занято сейчас" value={formatNumber(metrics?.occupied)} />
            <Detail label="Свободно сейчас" value={formatNumber(metrics?.free)} />
            <Detail label="Занятость" value={formatPercent(metrics?.occupancy)} />
            <Detail label="Уверенность модели" value={formatPercent(metrics?.confidence)} />
            <Detail label="Последнее обновление" value={formatDateTime(metrics?.lastUpdate)} />
            <Detail label="Статус" value={formatStatus(metrics?.status)} />
          </div>
        ) : <div className="empty-state">Зона не найдена.</div>}
      </Block>

      <div className="analytics-dashboard-grid">
        <Block title="Карта зоны" state={zone}>
          {zone.data ? <ZoneGeometryPreview zone={zone.data} /> : <div className="empty-state">У зоны не задана геометрия.</div>}
        </Block>
        <Block title="Интервалы обновления" state={frequency}>
          <div className="details-grid analytics-detail-grid compact">
            <Detail label="Средний интервал" value={formatDuration(frequency.data?.avg_update_interval_sec ?? frequency.data?.average_interval_seconds)} />
            <Detail label="Максимальный интервал" value={formatDuration(frequency.data?.max_update_interval_sec ?? frequency.data?.max_interval_seconds)} />
            <Detail label="Самое свежее обновление" value={formatDateTime(frequency.data?.freshest_update_at ?? frequency.data?.newest_update_at)} />
            <Detail label="Самое старое обновление" value={formatDateTime(frequency.data?.oldest_update_at)} />
          </div>
        </Block>
      </div>

      <div className="analytics-chart-grid">
        <Block title="Занято / свободно" state={history}>
          <LineChart
            series={occupiedFreeSeries}
            granularity={query.granularity}
            initialHiddenSeries={['free']}
            yLabel="Мест"
            emptyMessage="Нет данных за выбранный период"
          />
        </Block>
        <Block title="Занятость, %" state={history}>
          <LineChart series={occupancySeries} unit="%" granularity={query.granularity} yLabel="Занятость, %" emptyMessage="Нет данных за выбранный период" />
        </Block>
        <Block title="Прогноз занятости" state={forecast}>
          <LineChart series={forecastToSeries(history.data, forecast.data, zonesForLabels)} unit="%" granularity={query.granularity} yLabel="Занятость, %" emptyMessage="Прогноз недоступен" />
        </Block>
        <Block title="Уверенность модели" state={confidence}>
          <LineChart series={confidenceToSeries(confidence.data)} unit="%" granularity={query.granularity} yLabel="Уверенность, %" emptyMessage="Нет данных по уверенности модели" />
        </Block>
      </div>
    </section>
  );
}

function ZoneGeometryPreview({ zone }: { zone: ParkingZone }) {
  const points = zoneMapPoints(zone);
  return (
    <div className="analytics-zone-geometry">
      {points.length >= 3 ? (
        <AnalyticsMap zones={[zone]} cameras={[]} summary={{ zones: [{ zone_id: zone.id, occupancy_percent: zone.occupied && zone.capacity ? zone.occupied / zone.capacity : null }] }} />
      ) : (
        <div className="empty-state">У зоны не задана геометрия.</div>
      )}
      <div className="analytics-coordinate-list">
        {zoneCoordinateRows(zone).map(row => <span key={row}>{row}</span>)}
      </div>
    </div>
  );
}

export function CameraAnalyticsPage({ cameraId, embedded = false }: { cameraId: string; embedded?: boolean }) {
  const hash = useHashLocation();
  const historyRegion = useRef<HTMLDivElement>(null);
  const currentPartnerId = useSessionStore(state => state.currentPartnerId);
  const canViewCamera = useSessionStore(state => state.hasPermission('cameras.view'));
  const canViewZones = useSessionStore(state => state.hasPermission('zones.view'));
  const setLabelerReturnRoute = useStore(state => state.setLabelerReturnRoute);
  const setLabelerCamera = useStore(state => state.setCamera);
  const loadCameraMeta = useStore(state => state.loadCameraMeta);
  const loadZones = useStore(state => state.loadZones);
  const setViewMode = useStore(state => state.setViewMode);
  const numericCameraId = Number(cameraId);
  const [camera, setCamera] = useState<LoadState<Camera>>(emptyState);
  const [zones, setZones] = useState<LoadState<ParkingZone[]>>(emptyState);
  const [health, setHealth] = useState<LoadState<AnalyticsDetectorHealth>>(emptyState);
  const [frequency, setFrequency] = useState<LoadState<AnalyticsUpdateFrequency>>(emptyState);
  const [confidence, setConfidence] = useState<LoadState<AnalyticsConfidence>>(emptyState);
  const [observations, setObservations] = useState<LoadState<AnalyticsObservationsRate>>(emptyState);
  const query = useMemo<AnalyticsQuery>(() => {
    const filters = readDetailFilters(analyticsReturnHref(routeQuery(hash).get('fromAnalytics')) ?? hash);
    return { partner_id: currentPartnerId, camera_id: cameraId, ...rangeForFilters(filters), granularity: filters.granularity };
  }, [currentPartnerId, cameraId, hash]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setCamera({ loading: true });
    setZones({ loading: true });
    setHealth({ loading: true });
    setFrequency({ loading: true });
    setConfidence({ loading: true });
    setObservations({ loading: true });

    Promise.allSettled([
      camerasApi.get(numericCameraId, signal),
      listAllZones({ camera_id: numericCameraId, partner_id: currentPartnerId }, signal),
      api.analytics.detectorHealth(query, signal),
      api.analytics.updateFrequency(query, signal),
      api.analytics.confidence(query, signal),
      api.analytics.observationsRate(query, signal)
    ]).then(results => {
      if (signal.aborted) return;
      const [cameraResult, zonesResult, healthResult, frequencyResult, confidenceResult, observationsResult] = results;
      setCamera(cameraResult.status === 'fulfilled' ? { loading: false, data: cameraResult.value } : { loading: false, error: blockError(cameraResult.reason) });
      setZones(zonesResult.status === 'fulfilled' ? { loading: false, data: zonesResult.value } : { loading: false, error: blockError(zonesResult.reason) });
      setHealth(healthResult.status === 'fulfilled' ? { loading: false, data: healthResult.value } : { loading: false, error: blockError(healthResult.reason) });
      setFrequency(frequencyResult.status === 'fulfilled' ? { loading: false, data: frequencyResult.value } : { loading: false, error: blockError(frequencyResult.reason) });
      setConfidence(confidenceResult.status === 'fulfilled' ? { loading: false, data: confidenceResult.value } : { loading: false, error: blockError(confidenceResult.reason) });
      setObservations(observationsResult.status === 'fulfilled' ? { loading: false, data: observationsResult.value } : { loading: false, error: blockError(observationsResult.reason) });
    });

    return () => controller.abort();
  }, [numericCameraId, currentPartnerId, query]);

  useEffect(() => {
    if (routeQuery(hash).get('section') === 'detections') historyRegion.current?.focus();
  }, [hash]);

  function openCameraAdmin() {
    window.location.hash = routeHref('cameras', { cameraId, ...(routeFromHash(hash) === 'analytics' && { fromAnalytics: hash }) });
  }

  async function openCameraLabeler() {
    if (!await confirmPendingChanges()) return;
    setLabelerReturnRoute('cameras');
    setLabelerCamera(String(numericCameraId));
    loadCameraMeta(numericCameraId);
    loadZones();
    setViewMode('labeler');
    setConfirmedHash(routeHref('labeler'));
  }

  return (
    <section className="page-stack analytics-page">
      {!embedded && <div className="page-heading">
        <div>
          <h1>Аналитика камеры #{cameraId}</h1>
          <p>Снимки, наблюдения, интервалы обновления и здоровье связанных зон</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={() => setAnalyticsRoute({ view: 'dashboard' })}>Назад к аналитике</Button>
          {canViewCamera && <Button variant="ghost" onClick={openCameraAdmin}>Открыть камеру</Button>}
          {canViewZones && <Button onClick={openCameraLabeler}>Открыть разметку</Button>}
        </div>
      </div>}

      <Block title="Сводка камеры" state={camera}>
        {camera.data ? (
          <div className="details-grid analytics-detail-grid">
            <Detail label="ID и название" value={`#${camera.data.camera_id} · ${camera.data.title}`} />
            <Detail label="Источник" value={camera.data.source} />
            <Detail label="Статус" value={camera.data.is_active === false ? 'Неактивна' : 'Активна'} />
            <Detail label="Координаты" value={hasCoordinates(camera.data.latitude, camera.data.longitude) ? `${camera.data.latitude.toFixed(6)}, ${camera.data.longitude.toFixed(6)}` : '—'} />
            <Detail label="Связанных зон" value={zones.data?.length ?? '—'} />
            <Detail label="Последнее обновление" value={formatDateTime(frequency.data?.freshest_update_at ?? frequency.data?.newest_update_at ?? camera.data.updated_at)} />
            <Detail label="Средний интервал" value={formatDuration(frequency.data?.avg_update_interval_sec ?? frequency.data?.average_interval_seconds)} />
            <Detail label="Уверенность модели" value={formatPercent(confidence.data?.avg_confidence ?? confidence.data?.average_confidence)} />
          </div>
        ) : <div className="empty-state">Камера не найдена.</div>}
      </Block>

      <Block title="Снимки камеры" state={camera}>
        {!embedded && <CameraSnapshots cameraId={numericCameraId} />}
      </Block>

      <div className="analytics-chart-grid">
        <Block title="Количество наблюдений" state={observations}>
          <BarChart points={observationsToBars(observations.data)} yLabel="Наблюдений" emptyMessage="Нет наблюдений по камере" />
        </Block>
        <Block title="Уверенность модели" state={confidence}>
          <LineChart series={confidenceToSeries(confidence.data)} unit="%" granularity={query.granularity} yLabel="Уверенность, %" emptyMessage="Нет данных по уверенности модели" />
        </Block>
        <Block title="Интервалы обновлений" state={frequency}>
          <BarChart
            points={[
              { x: 'Средний', y: frequency.data?.avg_update_interval_sec ?? frequency.data?.average_interval_seconds ?? null },
              { x: 'Максимальный', y: frequency.data?.max_update_interval_sec ?? frequency.data?.max_interval_seconds ?? null }
            ]}
            xLabel="Метрика"
            yLabel="Секунды"
            emptyMessage="Интервалы обновления недоступны"
          />
        </Block>
        <Block title="Здоровье зон камеры" state={health}>
          <DetectorHealthTable items={health.data?.items ?? []} />
        </Block>
      </div>

      {!embedded && <div ref={historyRegion} tabIndex={-1} role="region" aria-label="История распознаваний">
        <DetectionHistory key={currentPartnerId ?? 'all'} cameraId={numericCameraId} query={query}
          periodFilters={readDetailFilters(analyticsReturnHref(routeQuery(hash).get('fromAnalytics')) ?? hash)} />
      </div>}
    </section>
  );
}

export function CameraDetectionPanel({ cameraId }: { cameraId: number }) {
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const query = useMemo(() => ({
    ...rangeForFilters({ ...defaultFilters(), period: '7d' }),
    camera_id: cameraId,
    partner_id: partnerId
  }), [cameraId, partnerId]);
  return <DetectionHistory cameraId={cameraId} query={query} periodFilters={{ ...defaultFilters(), period: '7d' }} />;
}

function CameraSnapshots({ cameraId }: { cameraId: number }) {
  const canViewStoredSnapshots = useSessionStore(state => state.hasPermission('analytics.view'));
  const canViewLiveSnapshot = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const [tab, setTab] = useState<CameraSnapshotMode>(() => defaultCameraSnapshotMode({
    canViewStoredSnapshots,
    canViewLiveSnapshot
  }));
  const [snapshot, setSnapshot] = useState<LoadState<CameraSnapshot>>(emptyState);
  const [fullscreen, setFullscreen] = useState(false);
  const snapshotBlock = useRef<HTMLDivElement>(null);
  const fullscreenDialog = useModalDialog(fullscreen, '.fullscreen-close', snapshotBlock);
  const visibleRequestRef = useRef(0);

  useEffect(() => {
    const access = { canViewStoredSnapshots, canViewLiveSnapshot };
    if (!canViewCameraSnapshotMode(tab, access)) {
      setTab(defaultCameraSnapshotMode(access));
    }
  }, [canViewLiveSnapshot, canViewStoredSnapshots, tab]);

  const load = useCallback(async (targetTab: CameraSnapshotMode, force = false) => {
    if (!canViewCameraSnapshotMode(targetTab, {
      canViewStoredSnapshots,
      canViewLiveSnapshot
    })) {
      setSnapshot({
        loading: false,
        error: 'Недостаточно прав для просмотра этого варианта снимка.'
      });
      return;
    }

    const requestId = ++visibleRequestRef.current;
    setSnapshot({ loading: true });
    try {
      const result = await fetchCachedCameraSnapshot(cameraId, targetTab, force);
      if (visibleRequestRef.current !== requestId) return;
      setSnapshot({ loading: false, data: result });
    } catch (error) {
      if (visibleRequestRef.current !== requestId) return;
      setSnapshot({ loading: false, error: blockError(error) });
    }
  }, [cameraId, canViewLiveSnapshot, canViewStoredSnapshots]);

  useEffect(() => {
    load(tab);
    return () => { visibleRequestRef.current += 1; };
  }, [load, tab]);

  function renderTabs(className = '') {
    const modes = availableCameraSnapshotModes({
      canViewStoredSnapshots,
      canViewLiveSnapshot
    });

    return (
      <div className={`segmented analytics-snapshot-tabs ${className}`.trim()} role="group" aria-label="Вариант снимка камеры">
        {modes.map(mode => (
          <button
            key={mode}
            type="button"
            aria-pressed={tab === mode}
            className={tab === mode ? 'active' : ''}
            onClick={() => setTab(mode)}
          >
            {CAMERA_SNAPSHOT_MODE_CONTENT[mode].label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="analytics-snapshot-block" ref={snapshotBlock}>
      {renderTabs()}
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <span className="small">Снято: {formatDateTime(snapshot.data?.captured_at)}</span>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Button variant="ghost" onClick={() => load(tab, true)} disabled={snapshot.loading}>{snapshot.loading ? 'Загрузка...' : 'Обновить'}</Button>
          <Button variant="ghost" onClick={() => setFullscreen(true)} disabled={!snapshot.data?.image_url}>На весь экран</Button>
        </div>
      </div>
      {snapshot.error && <div className="notice error" role="alert">Снимок недоступен: {snapshot.error}</div>}
      {snapshot.data?.image_url ? (
        <img className="analytics-snapshot" src={snapshot.data.image_url} alt="Снимок камеры" referrerPolicy="no-referrer" onError={() => setSnapshot({ loading: false, error: 'Не удалось загрузить изображение.' })} />
      ) : !snapshot.error && <div className="empty-state" role="status">{snapshot.loading ? 'Загрузка снимка…' : 'Снимок недоступен'}</div>}
      {fullscreen && (
        <dialog ref={fullscreenDialog} className="fullscreen-preview analytics-snapshot-fullscreen" aria-label="Полноэкранный просмотр снимка камеры"
          onCancel={event => { event.preventDefault(); setFullscreen(false); }}>
          <div className="analytics-snapshot-fullscreen-toolbar">
            {renderTabs('fullscreen-tabs')}
            <span>Снято: {formatDateTime(snapshot.data?.captured_at)}</span>
            <Button variant="ghost" onClick={() => load(tab, true)} disabled={snapshot.loading}>
              {snapshot.loading ? 'Загрузка...' : 'Обновить'}
            </Button>
          </div>
          <button type="button" className="fullscreen-close" onClick={() => setFullscreen(false)} aria-label="Закрыть полноэкранный просмотр"><UiIcon name="x" /></button>
          <div className="analytics-snapshot-fullscreen-stage">
            {snapshot.error && <div className="notice error" role="alert">Снимок недоступен: {snapshot.error}</div>}
            {snapshot.data?.image_url ? (
              <img src={snapshot.data.image_url} alt="Снимок камеры" referrerPolicy="no-referrer" onError={() => setSnapshot({ loading: false, error: 'Не удалось загрузить изображение.' })} />
            ) : !snapshot.loading && !snapshot.error ? (
              <div className="analytics-snapshot-fullscreen-state" role="status">Снимок недоступен</div>
            ) : (
              <div className="analytics-snapshot-fullscreen-state" role="status">Загрузка снимка…</div>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}

function DetectionHistory({ cameraId, query, periodFilters, refreshKey }: {
  cameraId: number; query: AnalyticsQuery; periodFilters?: Pick<AnalyticsFilters, 'period' | 'from' | 'to'>; refreshKey?: number;
}) {
  const [history, setHistory] = useState<LoadState<DetectionRunList>>({ loading: true });
  const [page, setPage] = useState(0);
  const [reviewId, setReviewId] = useState<string>();
  const [variant, setVariant] = useState<DetectionImageVariant>('annotated');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const requestedScope = useRef<string>();
  const pinnedQuery = useRef<DetectionRegistryFilters>();
  const stream = useRef<AbortController>();
  const morePending = useRef(false);
  const refreshing = useRef(false);
  const advanceFrom = useRef<string>();
  const [moreError, setMoreError] = useState<string>();
  const [legacy, setLegacy] = useState(false);
  const [filters, setFilters] = useState<DetectionRegistryFilters>({});
  const [allHistory, setAllHistory] = useState(false);
  const detailsCache = useRef(new Map<string, DetectionRunDetail>());
  const partnerId = useSessionStore(state => state.currentPartnerId);
  const canSeeRatings = useSessionStore(state => canViewDetectionQuality(state.user));
  const { from, to, status } = query;
  const explicitPeriod = filters.from !== undefined || filters.to !== undefined;
  const scope = JSON.stringify({ ...registryQuery(), ...(periodFilters && !allHistory && !explicitPeriod ? {
    from: periodFilters.period === 'custom' ? periodFilters.from : undefined,
    to: periodFilters.period === 'custom' ? periodFilters.to : undefined, period: periodFilters.period
  } : {}) });
  const data = requestedScope.current === scope ? history.data : undefined;
  const detections = data?.items ?? [];
  const selectedDetections = detections.filter(item => selectedIds.has(String(item.detection_run_id)));
  const reviewIndex = detections.findIndex(item => String(item.detection_run_id) === reviewId);
  const current = detections[reviewIndex];
  const pageCount = Math.ceil(detections.length / DETECTION_TABLE_PAGE_SIZE);
  const pageStart = page * DETECTION_TABLE_PAGE_SIZE;

  function registryQuery(cursor?: string) {
    return { ...filters, camera_id: cameraId, partner_id: partnerId, zone_id: filters.zone_id ?? query.zone_id,
      from: allHistory ? undefined : explicitPeriod ? filters.from : from,
      to: allHistory ? undefined : explicitPeriod ? filters.to : to, status: filters.status ?? status, cursor };
  }

  function clearDeniedReview(error: unknown) {
    if (!(error instanceof ApiRequestError) || error.status !== 403) return false;
    clearDetectionPreviews();
    detailsCache.current.clear();
    advanceFrom.current = undefined;
    setReviewId(undefined);
    setPage(0);
    setSelectedIds(new Set());
    setHistory({ loading: false, error: blockError(error) });
    return true;
  }

  async function loadMore() {
    const cursor = data?.next_cursor;
    const controller = stream.current;
    if (!cursor || refreshing.current || !controller || controller.signal.aborted || morePending.current) return;
    morePending.current = true;
    setMoreError(undefined);
    try {
      const next = await api.analytics.detectionRegistry({ ...pinnedQuery.current, cursor }, controller.signal);
      if (controller.signal.aborted) return;
      if (next.next_cursor === cursor) throw new Error('Сервер вернул тот же курсор.');
      setHistory(previous => ({ loading: false, data: { ...next, items: uniqueDetectionRuns([
        ...(previous.data?.items ?? []), ...next.items
      ]) } }));
    } catch (error) {
      if (!controller.signal.aborted && !clearDeniedReview(error)) setMoreError(blockError(error));
    } finally {
      if (!controller.signal.aborted) morePending.current = false;
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    stream.current = controller;
    refreshing.current = true;
    morePending.current = false;
    setMoreError(undefined);
    const sameScope = requestedScope.current === scope;
    const range = explicitPeriod ? { from: filters.from, to: filters.to } : periodFilters ? rangeForFilters(periodFilters) : { from, to };
    const nextQuery = { ...registryQuery(), from: allHistory ? undefined : range.from, to: allHistory ? undefined : range.to };
    const cursorScopeChanged = JSON.stringify(pinnedQuery.current) !== JSON.stringify(nextQuery);
    requestedScope.current = scope;
    setHistory(previous => ({ loading: true, data: sameScope ? previous.data : undefined }));
    if (!sameScope) {
      setLegacy(false);
      detailsCache.current.clear();
      advanceFrom.current = undefined;
      setPage(0);
      setReviewId(undefined);
      setSelectedIds(new Set());
    }
    const readPage = (cursor?: string) => api.analytics.detectionRegistry({ ...nextQuery, cursor }, controller.signal).catch(error => {
      if (cursor || controller.signal.aborted || !(error instanceof ApiRequestError) || error.status !== 404) throw error;
      if (allHistory || Object.values(filters).some(value => value !== undefined)) throw new Error('Расширенные фильтры недоступны на этом сервере. Сбросьте фильтры.');
      if (data && !legacy) throw error;
      return api.analytics.cameraDetections(cameraId, { from: range.from, to: range.to, status, limit: DETECTION_REVIEW_LIMIT }, controller.signal)
        .then(result => {
          if (!controller.signal.aborted) setLegacy(true);
          return result;
        });
    });
    const reconcile = cursorScopeChanged || filters.sort === 'asc' || filters.rating !== undefined || filters.my_rating !== undefined;
    void (reconcile ? reconcileDetectionRuns : refreshDetectionRuns)(data, readPage, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        refreshing.current = false;
        pinnedQuery.current = nextQuery;
        setHistory({ loading: false, data: result });
        setPage(value => Math.min(value, Math.max(0, Math.ceil(result.items.length / DETECTION_TABLE_PAGE_SIZE) - 1)));
        const ids = new Set(result.items.map(item => String(item.detection_run_id)));
        setSelectedIds(previous => new Set([...previous].filter(id => ids.has(id))));
        setReviewId(previous => previous && ids.has(previous) ? previous : undefined);
      }
    }).catch(error => {
      if (!controller.signal.aborted) {
        refreshing.current = false;
        if (!clearDeniedReview(error)) setHistory(previous => ({ ...previous, loading: false, error: blockError(error) }));
      }
    });
    return () => controller.abort();
  }, [scope, reloadKey, refreshKey]);

  useEffect(() => {
    if (!history.loading && !history.error && !moreError && Math.max(reviewIndex + 1, pageStart + DETECTION_TABLE_PAGE_SIZE) >= detections.length - 10) void loadMore();
  }, [data, history.loading, history.error, moreError, pageStart, reviewIndex]);

  useEffect(() => {
    if (advanceFrom.current !== reviewId) advanceFrom.current = undefined;
    if (advanceFrom.current && detections[reviewIndex + 1]) {
      advanceFrom.current = undefined;
      void showDetection(reviewIndex + 1, true);
    }
  }, [reviewId, reviewIndex, detections]);

  useEffect(() => {
    if (!current) return;
    function onKey(event: KeyboardEvent) {
      if (ignoreViewerShortcut(event)) return;
      if (event.key === 'ArrowLeft') showDetection(reviewIndex - 1);
      else if (event.key === 'ArrowRight') showDetection(reviewIndex + 1);
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, reviewIndex, detections, data?.next_cursor]);

  useEffect(() => {
    if (reviewIndex < 0 || legacy) return;
    const controller = new AbortController();
    for (const item of [detections[reviewIndex - 1], detections[reviewIndex + 1]]) {
      if (!item) continue;
      if (detectionArtifactUrl(item, 'raw') || detectionArtifactUrl(item, 'annotated')) {
        preloadDetectionPreview(item, 'raw');
        preloadDetectionPreview(item, 'annotated');
        continue;
      }
      const id = String(item.detection_run_id);
      if (detailsCache.current.has(id)) continue;
      void api.analytics.detection(id, controller.signal).then(detail => {
        if (controller.signal.aborted || detail.camera_id !== cameraId ||
          String(detail.canonical_detection_run_id ?? detail.detection_run_id) !== id) return;
        if (detailsCache.current.size >= 12) detailsCache.current.delete(detailsCache.current.keys().next().value!);
        detailsCache.current.set(id, detail);
        preloadDetectionPreview(detail, 'raw');
        preloadDetectionPreview(detail, 'annotated');
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [cameraId, detections, legacy, reviewIndex]);

  async function showDetection(index: number, confirmed = false) {
    if (index < 0 || index === reviewIndex || index > detections.length) return;
    if (!confirmed && !await confirmPendingChanges()) return;
    const item = detections[index];
    if (!item) {
      if (index === detections.length && reviewId && data?.next_cursor) {
        advanceFrom.current = reviewId;
        void loadMore();
      }
      return;
    }
    setPage(Math.floor(index / DETECTION_TABLE_PAGE_SIZE));
    setReviewId(String(item.detection_run_id));
  }

  function toggleSelection(id: string) {
    setSelectedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <Block title={current ? 'Проверка распознаваний' : 'Последние распознавания'} state={{ loading: history.loading }}>
      {!legacy && <div hidden={!!current}><DetectionRegistryControls canSeeRatings={canSeeRatings} onApply={(values, entireHistory) => {
        setFilters(values);
        setAllHistory(Boolean(entireHistory));
      }} /></div>}
      {!current && <Button variant="ghost" disabled={history.loading} onClick={() => setReloadKey(key => key + 1)}>Обновить историю</Button>}
      {legacy && <p className="small">Доступна история камеры без курсорной пагинации.
        {(allHistory || Object.values(filters).some(value => value !== undefined)) &&
          <Button variant="ghost" onClick={() => { setFilters({}); setAllHistory(false); }}>Сбросить фильтры</Button>}
      </p>}
      {moreError && <p role="alert">{moreError} <Button variant="ghost" onClick={loadMore}>Повторить загрузку</Button></p>}
      {detections.length > 0 && (
        <div className="analytics-review-selection">
          <div className="analytics-review-controls">
            {legacy && <span className="small" role="status">Отмечено в этой сессии: {selectedDetections.length}</span>}
            {legacy && selectedDetections.length > 0 && <Button variant="ghost" onClick={() => setSelectedIds(new Set())}>Снять все отметки</Button>}
          </div>
          <DetectionArchiveActions cameraId={cameraId} selected={selectedDetections} />
          {!legacy && <DetectionSelectionActions runs={selectedDetections} onClear={() => setSelectedIds(new Set())} onRemove={toggleSelection} />}
        </div>
      )}
      {history.error && (
        <div className="analytics-review-controls">
          <div className="notice error" role="alert">Не удалось загрузить распознавания: {history.error}</div>
          <Button variant="ghost" onClick={() => setReloadKey(key => key + 1)}>Повторить</Button>
        </div>
      )}
      {current ? (
        <div className="page-stack analytics-review">
          <div className="analytics-review-controls">
            <Button variant="ghost" onClick={async () => { if (await confirmPendingChanges()) setReviewId(undefined); }}>К списку</Button>
            <div className="analytics-review-controls" role="group" aria-label="Перелистывание распознаваний">
              <Button variant="ghost" disabled={reviewIndex === 0} onClick={() => showDetection(reviewIndex - 1)}>← Предыдущее</Button>
              <Select aria-label="Выбрать детекцию из истории" value={reviewId} onChange={event => void showDetection(detections.findIndex(item => String(item.detection_run_id) === event.target.value))}>
                {detections.map(item => <option key={item.detection_run_id} value={String(item.detection_run_id)}>{formatDateTime(item.started_at)} · #{item.detection_run_id}</option>)}
              </Select>
              <Button variant="ghost" disabled={reviewIndex + 1 === detections.length && !data?.next_cursor} onClick={() => showDetection(reviewIndex + 1)}>Следующее →</Button>
            </div>
            <Button variant="ghost" onClick={() => setAnalyticsRoute({ view: 'detection', detectionRunId: String(current.detection_run_id) })}>Детали и оценка</Button>
          </div>
          <Button variant={selectedIds.has(String(current.detection_run_id)) ? 'primary' : 'outline'} aria-pressed={selectedIds.has(String(current.detection_run_id))} onClick={() => toggleSelection(String(current.detection_run_id))}>{selectedIds.has(String(current.detection_run_id)) ? 'Убрать из выбранных' : '+ В выбранные'}</Button>
          <DetectionReview key={String(current.detection_run_id)} cameraId={cameraId} item={current} variant={variant}
            onVariantChange={setVariant} legacy={legacy} cached={detailsCache.current.get(String(current.detection_run_id))}
            onFeedbackSaved={rating => setHistory(previous => ({ ...previous, data: previous.data && { ...previous.data,
              items: previous.data.items.map(item => String(item.detection_run_id) === reviewId ? { ...item, has_feedback: true, my_rating: rating } : item) } }))} />
        </div>
      ) : data ? (
        <>
          {detections.length > 0 && (
            <div className="analytics-review-controls">
              <Button onClick={() => showDetection(pageStart)}>Начать проверку</Button>
              <span className="small">
                {data.total && data.total > detections.length
                  ? `Загружено: ${detections.length} из ${data.total}`
                  : `Загружено: ${detections.length}${data.next_cursor ? '+' : ''}`}
              </span>
            </div>
          )}
          <DetectionsTable
            detections={detections.slice(pageStart, pageStart + DETECTION_TABLE_PAGE_SIZE)}
            selectedIds={selectedIds}
            onToggleSelection={toggleSelection}
            onReview={index => showDetection(pageStart + index)}
          />
          {pageCount > 1 && (
            <nav className="analytics-review-controls" aria-label="Страницы распознаваний">
              <Button variant="ghost" disabled={page === 0} onClick={() => setPage(value => value - 1)}>← Новее</Button>
              <span className="small" role="status">Страница {page + 1} из {pageCount}</span>
              <Button variant="ghost" disabled={page + 1 === pageCount} onClick={() => setPage(value => value + 1)}>Старее →</Button>
            </nav>
          )}
        </>
      ) : null}
    </Block>
  );
}

export function DetectionReview({
  cameraId, item, variant, onVariantChange, legacy, cached, onFeedbackSaved
}: {
  cameraId: number;
  item: DetectionRunList['items'][number];
  variant: DetectionImageVariant;
  onVariantChange: (variant: DetectionImageVariant) => void;
  legacy: boolean;
  cached?: DetectionRunDetail;
  onFeedbackSaved?: (rating: DetectionFeedbackRating) => void;
}) {
  const id = String(legacy ? item.detection_run_id : item.canonical_detection_run_id ?? item.detection_run_id);
  const [detail, setDetail] = useState<LoadState<DetectionRunDetail> & { id: string }>();
  const [reloadKey, setReloadKey] = useState(0);
  const initial = !legacy && (detectionArtifactUrl(item, 'raw') || detectionArtifactUrl(item, 'annotated')) ? item : cached;
  const initialMatches = initial && initial.camera_id === cameraId && String(initial.canonical_detection_run_id ?? initial.detection_run_id) === id;
  const activeDetail: (LoadState<DetectionRunDetail> & { id: string }) | undefined = detail?.id === id
    ? detail : !reloadKey && initialMatches ? { id, loading: false, data: initial } : undefined;
  const metadata = activeDetail?.data ?? item;
  const image = activeDetail?.data && detectionArtifactUrl(activeDetail.data, variant);
  const imageTitle = variant === 'annotated' ? 'Кадр с разметкой' : 'Исходный кадр';

  useEffect(() => {
    if (initial && !reloadKey && initialMatches) {
      setDetail({ id, loading: false, data: initial });
      return;
    }
    const controller = new AbortController();
    setDetail({ id, loading: true });
    api.analytics.detection(id, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (data?.camera_id !== cameraId || String(data.canonical_detection_run_id ?? data.detection_run_id) !== id && String(data.detection_run_id) !== id) {
        throw new Error('Сервер вернул данные другого распознавания.');
      }
      setDetail({ id, loading: false, data });
    }).catch(error => {
      if (!controller.signal.aborted) setDetail({ id, loading: false, error: blockError(error) });
    });
    return () => controller.abort();
  }, [cameraId, id, reloadKey, initial, initialMatches]);

  return (
    <div className="detection-review-workspace">
      <div className="detection-review-layout">
        <div className="detection-review-media">
          <div className="analytics-review-controls" role="group" aria-label="Вариант кадра">
            <Button variant={variant === 'raw' ? 'primary' : 'ghost'} aria-pressed={variant === 'raw'} onClick={() => onVariantChange('raw')}>Исходный</Button>
            <Button variant={variant === 'annotated' ? 'primary' : 'ghost'} aria-pressed={variant === 'annotated'} onClick={() => onVariantChange('annotated')}>С разметкой</Button>
          </div>
          {activeDetail?.error ? (
            <div className="analytics-review-controls">
              <div className="notice error" role="alert">Не удалось загрузить распознавание: {activeDetail.error}</div>
              <Button variant="ghost" onClick={() => setReloadKey(key => key + 1)}>Повторить</Button>
            </div>
          ) : !activeDetail?.data ? <div className="empty-state" role="status">Загрузка кадра…</div> : (
            legacy ? <ReviewFrame key={`${id}:${variant}:${image}`} url={image?.trim()} title={imageTitle} />
              : <DetectionViewport detail={activeDetail.data} variant={variant} />
          )}
          {!legacy && activeDetail?.data && <div className="analytics-review-controls"><DetectionListPicker ids={[id]} /></div>}
        </div>
        <div className="detection-review-inspector" role="group" aria-label="Оценка и данные распознавания">
          <div className="detection-review-inspector-top">
            <h3>Распознавание #{id}</h3>
            <StatusPill tone={metadata.status === 'success' ? 'success' : metadata.status === 'failed' ? 'error' : metadata.status === 'partial' ? 'warning' : 'neutral'}>{formatDetectionStatus(metadata.status)}</StatusPill>
          </div>
          <dl className="registry-properties detection-review-counts">
            <dt>Модель</dt><dd>{metadata.model_version || '—'}</dd>
            <dt>Уверенность модели</dt><dd>{formatPercent(metadata.confidence_avg ?? metadata.confidence)}</dd>
            <dt>Машин найдено</dt><dd>{formatNumber(metadata.detected_cars_count ?? metadata.cars_detected)}</dd>
            <dt>Занято / свободно</dt><dd>{formatNumber(metadata.occupied_count ?? metadata.occupied)} / {formatNumber(metadata.free_count ?? metadata.free)}</dd>
          </dl>
          {!legacy && activeDetail?.data && <PersonalDetectionFeedback id={id} onSaved={onFeedbackSaved} />}
          <details className="detection-review-metadata" open={legacy || undefined}>
            <summary>Параметры распознавания</summary>
            <dl className="registry-properties">
              <dt>Время</dt><dd>{formatDateTime(metadata.started_at ?? metadata.finished_at)}</dd>
              <dt>Время обработки</dt><dd>{formatMs(metadata.processing_time_ms)}</dd>
            </dl>
          </details>
        </div>
      </div>
    </div>
  );
}

function DetectionArchiveActions({ cameraId, selected }: { cameraId: number; selected: DetectionRunList['items'] }) {
  type Report = Pick<DetectionArchiveResult, 'includedCount' | 'skipped'> & {
    kind: DetectionArchiveKind;
    save?: () => void;
  };
  const requestRef = useRef<AbortController>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [report, setReport] = useState<Report>();

  useEffect(() => () => requestRef.current?.abort(), []);

  async function download(kind: DetectionArchiveKind) {
    if (!selected.length || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setBusy(true);
    setMessage('');
    setReport(undefined);
    try {
      const { buildDetectionArchive, downloadDetectionArchive } = await import('@/api/detectionArchives');
      const { archive, includedCount, skipped } = await buildDetectionArchive({ cameraId, detections: selected, kind, signal: controller.signal });
      if (controller.signal.aborted) return;
      const save = archive ? () => downloadDetectionArchive(archive) : undefined;
      setReport({ kind, includedCount, skipped, save });
      save?.();
    } catch (error) {
      if (!controller.signal.aborted) setMessage(`Не удалось скачать ZIP: ${blockError(error)}`);
    } finally {
      if (!controller.signal.aborted) {
        requestRef.current = undefined;
        setBusy(false);
      }
    }
  }

  function cancel() {
    requestRef.current?.abort();
    requestRef.current = undefined;
    setBusy(false);
    setMessage('Скачивание отменено.');
  }

  return (
    <>
      <div className="analytics-review-controls" role="group" aria-label="Пакетное скачивание отмеченных распознаваний">
        <Button variant="ghost" disabled={!selected.length || busy} onClick={() => void download('annotated')}>Скачать кадры с разметкой (ZIP)</Button>
        <Button variant="ghost" disabled={!selected.length || busy} onClick={() => void download('labels')}>Скачать YOLO labels (ZIP)</Button>
        {busy && <><span className="small" role="status">Собираем архив…</span><Button variant="ghost" onClick={cancel}>Отменить</Button></>}
      </div>
      {message && <div className="notice" role="status">{message}</div>}
      {report && (
        <div className={`notice${report.includedCount ? '' : ' error'}`}>
          <div role="status">
            {report.kind === 'annotated' ? 'Кадры с разметкой. ' : 'YOLO labels. '}
            {report.includedCount ? `ZIP готов. Файлов в архиве: ${report.includedCount}.` : 'ZIP не создан: нет доступных файлов.'}
            {' '}Пропущено: {report.skipped.length}.
          </div>
          {report.skipped.length > 0 && (
            <ul className="analytics-archive-skips">
              {report.skipped.map(item => <li key={String(item.detectionRunId)}>#{item.detectionRunId} — {item.reason}</li>)}
            </ul>
          )}
          {report.save && <Button variant="ghost" className="analytics-archive-save" onClick={report.save}>Сохранить готовый ZIP</Button>}
        </div>
      )}
    </>
  );
}

function ReviewFrame({ url, title }: { url?: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="analytics-detection-image">
      <h3>{title}</h3>
      {url && !failed
        ? <img src={url} alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <div className="empty-state">Изображение недоступно.</div>}
    </div>
  );
}

function DetectionsTable({
  detections, selectedIds, onToggleSelection, onReview
}: {
  detections: DetectionRunList['items'];
  selectedIds: ReadonlySet<string>;
  onToggleSelection: (id: string) => void;
  onReview: (index: number) => void;
}) {
  if (!detections.length) {
    return <div className="empty-state">Распознавания не найдены.</div>;
  }

  return (
    <div className="table-scroll" role="region" aria-label="Таблица распознаваний" tabIndex={0}>
      <table className="accessible-data-table analytics-detections-table" aria-label="Распознавания">
        <thead><tr>
          {['Отметка', 'Время и ID', 'Действия', 'Статус', 'Обработка', 'Машин', 'Занято', 'Свободно', 'Уверенность модели', 'Моя оценка']
            .map(label => <th key={label} scope="col">{label}</th>)}
        </tr></thead>
        <tbody>
        {detections.map((item, index) => {
          const id = String(item.detection_run_id);
          return (
            <tr key={id}>
              <td><input type="checkbox" aria-label={`Выбрать распознавание #${id} для действий`} checked={selectedIds.has(id)} onChange={() => onToggleSelection(id)} /></td>
              <th scope="row">{formatDateTime(item.started_at ?? item.finished_at)} <span className="small">#{id}</span></th>
              <td><div className="analytics-review-controls">
                <Button variant="ghost" aria-label={`Проверить распознавание #${id}`} onClick={() => onReview(index)}>Проверить</Button>
                <Button variant="ghost" aria-label={`Открыть детали распознавания #${id}`} onClick={() => setAnalyticsRoute({ view: 'detection', detectionRunId: id })}>Детали</Button>
              </div></td>
              <td>{formatDetectionStatus(item.status)}</td>
              <td>{formatMs(item.processing_time_ms)}</td>
              <td>{formatNumber(item.detected_cars_count ?? item.cars_detected)}</td>
              <td>{formatNumber(item.occupied_count ?? item.occupied)}</td>
              <td>{formatNumber(item.free_count ?? item.free)}</td>
              <td>{formatPercent(item.confidence_avg ?? item.confidence)}</td>
              <td>{item.my_rating === 'correct' ? 'Верно' : item.my_rating === 'partially_correct' ? 'Частично' : item.my_rating === 'incorrect' ? 'Неверно' : item.canonical_detection_run_id ? 'Не оценено' : item.has_feedback ? 'Есть оценка' : '—'}</td>
            </tr>
          );
        })}
        </tbody>
      </table>
    </div>
  );
}

function DetectionAnalyticsPage({ detectionRunId }: { detectionRunId: string }) {
  const [variant, setVariant] = useState<DetectionImageVariant>('raw');
  const canViewFeedback = useSessionStore(state => canViewDetectionQuality(state.user));
  const canWriteFeedback = useSessionStore(state => state.hasPermission('analytics.feedback.create'));
  const notifySuccess = useFeedbackStore(state => state.success);
  const [detail, setDetail] = useState<LoadState<DetectionRunDetail>>(emptyState);
  const [feedback, setFeedback] = useState<LoadState<{ items: DetectionFeedback[] }>>(emptyState);
  const [selectedFeedback, setSelectedFeedback] = useState<LoadState<DetectionFeedback>>(emptyState);
  const [saving, setSaving] = useState(false);
  const reads = useRef<AbortController>();
  const feedbackReads = useRef<AbortController>();

  const load = useCallback(async () => {
    reads.current?.abort();
    const controller = new AbortController();
    reads.current = controller;
    setDetail({ loading: true });
    setFeedback({ loading: canViewFeedback });
    const [nextDetail, nextFeedback] = await Promise.allSettled([
      api.analytics.detection(detectionRunId, controller.signal),
      canViewFeedback ? api.analytics.detectionFeedback(detectionRunId, controller.signal) : Promise.resolve(undefined)
    ]);
    if (controller.signal.aborted) return;
    setDetail(nextDetail.status === 'fulfilled' ? { loading: false, data: nextDetail.value } : { loading: false, error: blockError(nextDetail.reason) });
    setFeedback(nextFeedback.status === 'fulfilled' ? { loading: false, data: nextFeedback.value } : { loading: false, error: blockError(nextFeedback.reason) });
  }, [detectionRunId, canViewFeedback]);

  useEffect(() => {
    void load();
    return () => { reads.current?.abort(); feedbackReads.current?.abort(); };
  }, [load]);

  async function saveFeedback(data: {
    rating: DetectionFeedbackRating;
    expected_occupied_count?: number | null;
    expected_free_count?: number | null;
    error_type?: DetectionFeedbackErrorType | null;
    comment?: string | null;
  }) {
    setSaving(true);
    try {
      await api.analytics.createDetectionFeedback(detectionRunId, data);
      notifySuccess('Оценка сохранена.');
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function openFeedback(feedbackId?: number | string) {
    if (!feedbackId) return;
    feedbackReads.current?.abort();
    const controller = new AbortController();
    feedbackReads.current = controller;
    setSelectedFeedback({ loading: true });
    try {
      const next = await api.analytics.detectionFeedbackDetail(detectionRunId, feedbackId, controller.signal);
      if (!controller.signal.aborted) setSelectedFeedback({ loading: false, data: next });
    } catch (error) {
      if (!controller.signal.aborted) setSelectedFeedback({ loading: false, error: blockError(error) });
    }
  }

  const item = detail.data;

  return (
    <section className="page-stack analytics-page">
      <div className="page-heading">
        <div>
          <h1>Распознавание #{detectionRunId}</h1>
          <p>Просмотр запуска detector-а и оценка качества распознавания</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Button variant="ghost" onClick={() => setAnalyticsRoute({ view: 'dashboard' })}>Назад к аналитике</Button>
          {item?.camera_id && <Button onClick={() => setAnalyticsRoute({ view: 'camera', cameraId: String(item.camera_id) })}>К камере</Button>}
        </div>
      </div>

      <Block title="Информация о распознавании" state={detail}>
        {item ? (
          <div className="details-grid analytics-detail-grid">
            <Detail label="ID распознавания" value={`#${item.detection_run_id}`} />
            <Detail label="Камера" value={`#${item.camera_id}`} />
            <Detail label="Зона" value={item.zone_id ? `#${item.zone_id}` : '—'} />
            <Detail label="Начало" value={formatDateTime(item.started_at)} />
            <Detail label="Завершение" value={formatDateTime(item.finished_at)} />
            <Detail label="Статус" value={item.status ?? '—'} />
            <Detail label="Время обработки" value={formatMs(item.processing_time_ms)} />
            <Detail label="Версия модели" value={item.model_version ?? '—'} />
            <Detail label="Машин найдено" value={formatNumber(item.detected_cars_count ?? item.cars_detected)} />
            <Detail label="Занято" value={formatNumber(item.occupied_count ?? item.occupied)} />
            <Detail label="Свободно" value={formatNumber(item.free_count ?? item.free)} />
            <Detail label="Всего мест" value={formatNumber(item.capacity ?? item.total)} />
            <Detail label="Уверенность модели" value={formatPercent(item.confidence_avg ?? item.confidence)} />
            <Detail label="Ошибка" value={item.error_message ?? item.error_code ?? item.error ?? '—'} />
          </div>
        ) : <div className="empty-state">Распознавание не найдено.</div>}
      </Block>

      {item && (
        <Block title="Сравнение изображений" state={detail}>
          {item.canonical_detection_run_id ? <>
            <div className="analytics-review-controls">
              <Button variant="ghost" aria-pressed={variant === 'raw'} onClick={() => setVariant('raw')}>Исходный</Button>
              <Button variant="ghost" aria-pressed={variant === 'annotated'} onClick={() => setVariant('annotated')}>С разметкой</Button>
            </div>
            <DetectionViewport detail={item} variant={variant} />
            <DetectionListPicker ids={[item.canonical_detection_run_id]} />
          </> : <>
          <DetectionImageComparison
            rawUrl={item.raw_snapshot_url}
            annotatedUrl={item.annotated_snapshot_url}
          />
          <DetectionLabelsDownload
            key={`${item.detection_run_id}:${item.yolo_labels_url}`}
            detectionRunId={item.detection_run_id}
            url={item.yolo_labels_url}
          />
          </>}
        </Block>
      )}

      {item && (
        <Block title="Оценка качества распознавания" state={detail}>
          {item.canonical_detection_run_id ? <PersonalDetectionFeedback id={String(item.canonical_detection_run_id)} /> : <>
            {item.feedback && <FeedbackSummary feedback={item.feedback} />}
            {canWriteFeedback ? <DetectionFeedbackForm saving={saving} onSubmit={saveFeedback} /> : <p>Недостаточно прав для изменения оценки.</p>}
          </>}
        </Block>
      )}

      {canViewFeedback && (
        <Block title="История оценок качества" state={feedback}>
          <FeedbackHistory
            items={feedback.data?.items ?? []}
            selected={selectedFeedback}
            onOpen={openFeedback}
          />
        </Block>
      )}
    </section>
  );
}

function DetectionLabelsDownload({ detectionRunId, url }: { detectionRunId: number | string; url?: string | null }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const requestRef = useRef<AbortController>();
  const labelsUrl = publishedArtifactUrl(url);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function download() {
    if (!labelsUrl || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError(undefined);
    try {
      const response = await fetchPublishedArtifact(labelsUrl, controller.signal);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const labels = await response.text();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = `data:text/plain;charset=utf-8,${encodeURIComponent(labels)}`;
      link.download = `detection-${detectionRunId}-labels.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(`Не удалось скачать labels: ${blockError(error)}. Проверьте доступность файла и настройки CORS хранилища.`);
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (requestRef.current === controller) requestRef.current = undefined;
    }
  }

  return (
    <div className="page-stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <Button variant="ghost" disabled={!labelsUrl || loading} onClick={download}>
          {loading ? 'Скачивание...' : 'Скачать YOLO labels'}
        </Button>
        {!labelsUrl && <span className="small">Labels-файл недоступен для этого распознавания.</span>}
      </div>
      {error && <div className="notice error" role="alert">{error}</div>}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="detail-card">
      <div className="metric-label">{label}</div>
      <div className="detail-value">{value}</div>
    </div>
  );
}

type DetectionImageVariant = 'raw' | 'annotated';

type DetectionImageOption = {
  key: DetectionImageVariant;
  title: string;
  selectorLabel: string;
  url?: string | null;
};

function DetectionImageComparison({ rawUrl, annotatedUrl }: { rawUrl?: string | null; annotatedUrl?: string | null }) {
  const [fullscreenImage, setFullscreenImage] = useState<DetectionImageVariant | null>(null);
  const fullscreenRequest = useRef(0);
  const images: DetectionImageOption[] = [
    { key: 'raw', title: 'Исходное изображение', selectorLabel: 'Исходное', url: publishedArtifactUrl(rawUrl) },
    { key: 'annotated', title: 'Изображение с разметкой', selectorLabel: 'С разметкой', url: publishedArtifactUrl(annotatedUrl) }
  ];
  const availableImages = images.filter(image => Boolean(image.url));
  const selectedImage = images.find(image => image.key === fullscreenImage);
  const fullscreenOpen = Boolean(fullscreenImage && selectedImage?.url);
  const fullscreenDialog = useModalDialog(fullscreenOpen, '.fullscreen-close');

  useEffect(() => {
    if (!fullscreenOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onFullscreenChange() {
      if (!document.fullscreenElement) {
        fullscreenRequest.current += 1;
        setFullscreenImage(null);
      }
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [fullscreenOpen]);

  async function openFullscreen(image: DetectionImageOption) {
    if (!image.url) return;
    const request = ++fullscreenRequest.current;
    setFullscreenImage(image.key);

    if (!document.fullscreenElement) {
      try {
        await document.documentElement.requestFullscreen();
        if (request !== fullscreenRequest.current && document.fullscreenElement === document.documentElement) {
          await document.exitFullscreen();
        }
      } catch {
      }
    }
  }

  async function closeFullscreen() {
    fullscreenRequest.current += 1;
    setFullscreenImage(null);
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch { /* The modal can still be closed if native fullscreen fails. */ }
    }
  }

  return (
    <>
      <div className="analytics-image-compare">
        {images.map(image => (
          <DetectionImage
            key={image.key}
            title={image.title}
            url={image.url}
            onFullscreen={() => openFullscreen(image)}
          />
        ))}
      </div>

      {fullscreenImage && selectedImage?.url && (
        <dialog ref={fullscreenDialog} className="fullscreen-preview analytics-detection-fullscreen" aria-label="Полноэкранное сравнение изображений"
          onCancel={event => { event.preventDefault(); void closeFullscreen(); }} onKeyDown={event => {
            if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || availableImages.length < 2) return;
            event.preventDefault();
            const currentIndex = availableImages.findIndex(image => image.key === fullscreenImage);
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            const next = availableImages[(currentIndex + direction + availableImages.length) % availableImages.length];
            setFullscreenImage(next.key);
            if ((event.target as HTMLElement).closest('.analytics-detection-fullscreen-selector')) {
              event.currentTarget.querySelector<HTMLButtonElement>(`[data-image-variant="${next.key}"]`)?.focus();
            }
          }}>
          <div className="analytics-detection-fullscreen-toolbar">
            <div className="segmented analytics-detection-fullscreen-selector" role="group" aria-label="Выбор изображения">
              {images.map(image => (
                <button
                  key={image.key}
                  type="button"
                  data-image-variant={image.key}
                  aria-pressed={fullscreenImage === image.key}
                  className={fullscreenImage === image.key ? 'active' : ''}
                  disabled={!image.url}
                  onClick={() => image.url && setFullscreenImage(image.key)}
                >
                  {image.selectorLabel}
                </button>
              ))}
            </div>
            <span className="analytics-detection-fullscreen-title">{selectedImage.title}</span>
          </div>
          <button type="button" className="fullscreen-close" onClick={closeFullscreen} aria-label="Закрыть полноэкранный просмотр"><UiIcon name="x" /></button>
          <div className="analytics-detection-fullscreen-stage">
            <img src={selectedImage.url} alt={selectedImage.title} referrerPolicy="no-referrer" />
          </div>
        </dialog>
      )}
    </>
  );
}

function DetectionImage({
  title,
  url,
  onFullscreen
}: {
  title: string;
  url?: string | null;
  onFullscreen: () => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const available = Boolean(url && url !== failedUrl);

  return (
    <div className="analytics-detection-image">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h3>{title}</h3>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Button variant="ghost" disabled={!available} onClick={onFullscreen}>На весь экран</Button>
          <Button variant="ghost" disabled={!url} onClick={() => url && window.open(url, '_blank', 'noopener,noreferrer')}>В новой вкладке</Button>
        </div>
      </div>
      {available ? <img src={url!} alt={title} referrerPolicy="no-referrer" onError={() => setFailedUrl(url!)} /> : <div className="empty-state">Изображение недоступно</div>}
    </div>
  );
}

function PersonalDetectionFeedback({ id, onSaved }: { id: string; onSaved?: (rating: DetectionFeedbackRating) => void }) {
  const canWrite = useSessionStore(state => state.hasPermission('analytics.feedback.create'));
  const [feedback, setFeedback] = useState<LoadState<DetectionFeedback>>({ loading: true });
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFeedback({ loading: true });
    api.analytics.myDetectionFeedback(id, controller.signal).then(data => {
      if (!controller.signal.aborted) setFeedback({ loading: false, data });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setFeedback({ loading: false, error: error instanceof ApiRequestError && error.status === 404 ? undefined : blockError(error) });
    });
    return () => controller.abort();
  }, [id, retry]);
  return <section>
    <h3>Моя оценка</h3>
    {feedback.loading ? <p role="status">Загрузка оценки…</p>
      : feedback.error ? <p role="alert">{feedback.error} <Button variant="ghost" onClick={() => setRetry(value => value + 1)}>Повторить</Button></p>
      : canWrite ? <DetectionFeedbackForm saving={saving} initial={feedback.data} shortcuts onSubmit={async data => {
        setSaving(true);
        try {
          setFeedback({ loading: false, data: await api.analytics.saveMyDetectionFeedback(id, data) });
          onSaved?.(data.rating);
          useFeedbackStore.getState().success('Оценка сохранена.');
        } finally {
          setSaving(false);
        }
      }} />
      : feedback.data ? <FeedbackSummary feedback={feedback.data} /> : <p>Оценка отсутствует.</p>}
  </section>;
}

function DetectionFeedbackForm({
  saving,
  initial,
  shortcuts = false,
  onSubmit
}: {
  saving: boolean;
  initial?: DetectionFeedback;
  shortcuts?: boolean;
  onSubmit: (data: {
    rating: DetectionFeedbackRating;
    expected_occupied_count?: number | null;
    expected_free_count?: number | null;
    error_type?: DetectionFeedbackErrorType | null;
    comment?: string | null;
  }) => Promise<void>;
}) {
  const formId = useId();
  const [rating, setRating] = useState<DetectionFeedbackRating>((initial?.rating as DetectionFeedbackRating) || 'correct');
  const [correctOccupied, setCorrectOccupied] = useState(String(initial?.expected_occupied_count ?? ''));
  const [correctFree, setCorrectFree] = useState(String(initial?.expected_free_count ?? ''));
  const [errorType, setErrorType] = useState<DetectionFeedbackErrorType | ''>((initial?.error_type as DetectionFeedbackErrorType) || '');
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [error, setError] = useState<string | undefined>();
  const submitting = useRef(false);
  const formValue = JSON.stringify([rating, correctOccupied, correctFree, errorType, comment]);
  const [saved, setSaved] = useState(formValue);
  usePendingChanges(!saving && saved !== formValue);
  useEffect(() => {
    if (!shortcuts) return;
    function rate(event: KeyboardEvent) {
      if (ignoreViewerShortcut(event)) return;
      const choices: Record<string, DetectionFeedbackRating> = { '1': 'correct', '2': 'partially_correct', '3': 'incorrect' };
      if (choices[event.key] && !submitting.current) { event.preventDefault(); setRating(choices[event.key]); }
    }
    window.addEventListener('keydown', rate);
    return () => window.removeEventListener('keydown', rate);
  }, [shortcuts]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || submitting.current) return;
    submitting.current = true;
    setError(undefined);
    try {
      await onSubmit({
        rating,
        expected_occupied_count: correctOccupied ? Number(correctOccupied) : null,
        expected_free_count: correctFree ? Number(correctFree) : null,
        error_type: errorType || null,
        comment: comment.trim() || null
      });
      setSaved(formValue);
    } catch (submitError) {
      setError(blockError(submitError));
    } finally {
      submitting.current = false;
    }
  }

  return (
    <form className="analytics-feedback-form" onSubmit={submit}>
      <Field label="Оценка" htmlFor={formId + '-rating'}>
        <Select id={formId + '-rating'} value={rating} onChange={event => setRating(event.target.value as DetectionFeedbackRating)}>
          <option value="correct">Корректно</option>
          <option value="partially_correct">Частично корректно</option>
          <option value="incorrect">Некорректно</option>
        </Select>
      </Field>
      <Field label="Ожидается занято" htmlFor={formId + '-occupied'}>
        <Input id={formId + '-occupied'} type="number" min={0} max={2147483647} step={1} placeholder="Количество мест" value={correctOccupied} onChange={event => setCorrectOccupied(event.target.value)} />
      </Field>
      <Field label="Ожидается свободно" htmlFor={formId + '-free'}>
        <Input id={formId + '-free'} type="number" min={0} max={2147483647} step={1} placeholder="Количество мест" value={correctFree} onChange={event => setCorrectFree(event.target.value)} />
      </Field>
      <Field label="Тип ошибки" htmlFor={formId + '-error'}>
        <Select id={formId + '-error'} value={errorType} onChange={event => setErrorType(event.target.value as DetectionFeedbackErrorType | '')}>
          <option value="">Не задан</option>
          <option value="false_positive_car">Лишняя машина</option>
          <option value="false_negative_car">Машина не найдена</option>
          <option value="wrong_zone_assignment">Машина не в той зоне</option>
          <option value="bad_lighting">Плохое освещение</option>
          <option value="bad_camera_angle">Плохой ракурс</option>
          <option value="calibration_problem">Проблема калибровки</option>
          <option value="other">Другое</option>
        </Select>
      </Field>
      <Field label="Комментарий" htmlFor={formId + '-comment'}>
        <textarea id={formId + '-comment'} className="input" maxLength={4000} placeholder="Опишите ошибку или оставьте комментарий" value={comment} onChange={event => setComment(event.target.value)} rows={3} />
      </Field>
      {shortcuts && <details><summary>Горячие клавиши</summary><small>1 — корректно, 2 — частично, 3 — некорректно. Стрелки ← → — переход между распознаваниями.</small></details>}
      {error && <div className="notice error" role="alert">{error}</div>}
      <Button type="submit" disabled={saving}>{saving ? 'Сохранение...' : 'Сохранить оценку'}</Button>
    </form>
  );
}

function FeedbackSummary({ feedback }: { feedback: DetectionFeedback }) {
  return (
    <div className="notice">
      Уже есть оценка: {feedback.rating ?? '—'}
      {feedback.error_type ? ` · ${feedback.error_type}` : ''}
      {feedback.comment ? ` · ${feedback.comment}` : ''}
    </div>
  );
}

function FeedbackHistory({
  items,
  selected,
  onOpen
}: {
  items: DetectionFeedback[];
  selected: LoadState<DetectionFeedback>;
  onOpen: (feedbackId?: number | string) => void;
}) {
  if (!items.length) {
    return <div className="empty-state">Для данного распознавания ещё нет оценок качества.</div>;
  }

  return (
    <div className="analytics-feedback-history">
      <div className="table-scroll" role="region" aria-label="История оценок качества" tabIndex={0}>
        <table className="accessible-data-table analytics-feedback-table" aria-label="История оценок качества">
          <thead><tr>
            {['Дата', 'Пользователь', 'Оценка', 'Занято', 'Свободно', 'Ошибка', 'Комментарий'].map(label => <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>
          {items.map(item => {
            const date = formatDateTime(item.created_at);
            return <tr key={String(item.feedback_id)} className="data-table-action-row" onClick={() => onOpen(item.feedback_id)}>
              <th scope="row"><button type="button" className="data-table-row-action" onClick={event => { event.stopPropagation(); onOpen(item.feedback_id); }}>
                {date}<span className="visually-hidden"> — открыть оценку</span>
              </button></th>
              <td>{item.created_by_email ?? item.user_email ?? item.created_by_user_id ?? item.user_id ?? '—'}</td>
              <td>{item.rating ?? '—'}</td>
              <td>{formatNumber(item.expected_occupied_count ?? item.correct_occupied)}</td>
              <td>{formatNumber(item.expected_free_count ?? item.correct_free)}</td>
              <td>{item.error_type ?? '—'}</td>
              <td>{item.comment ?? '—'}</td>
            </tr>;
          })}
          </tbody>
        </table>
      </div>
      {selected.loading && <div className="small" role="status">Загрузка оценки…</div>}
      {selected.error && <div className="notice error" role="alert">{selected.error}</div>}
      {selected.data && (
        <div className="analytics-feedback-detail">
          <h3>Подробная оценка</h3>
          <div className="details-grid analytics-detail-grid compact">
            <Detail label="Автор" value={selected.data.created_by_email ?? selected.data.user_email ?? selected.data.created_by_user_id ?? selected.data.user_id ?? '—'} />
            <Detail label="Создано" value={formatDateTime(selected.data.created_at)} />
            <Detail label="Обновлено" value={formatDateTime(selected.data.updated_at)} />
            <Detail label="Оценка" value={selected.data.rating ?? '—'} />
            <Detail label="Правильно занято" value={formatNumber(selected.data.expected_occupied_count ?? selected.data.correct_occupied)} />
            <Detail label="Правильно свободно" value={formatNumber(selected.data.expected_free_count ?? selected.data.correct_free)} />
            <Detail label="Тип ошибки" value={selected.data.error_type ?? '—'} />
            <Detail label="Комментарий" value={selected.data.comment ?? '—'} />
          </div>
        </div>
      )}
    </div>
  );
}
