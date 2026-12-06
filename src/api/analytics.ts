import { buildQuery, request, requestBinary, requestBlob } from './http';

export type AnalyticsGranularity = '5m' | '15m' | '1h' | '1d';

export type AnalyticsRange = {
  from?: string;
  to?: string;
};

export type AnalyticsQuery = AnalyticsRange & {
  partner_id?: number;
  zone_id?: number | string;
  camera_id?: number | string;
  granularity?: AnalyticsGranularity;
  forecast_created_at?: string;
  status?: string;
  limit?: number;
  top?: number;
  offset?: number;
};

export type AnalyticsSummary = {
  active_zones_count?: number | null;
  active_zones?: number | null;
  current_occupied_count?: number | null;
  total_capacity?: number | null;
  current_free_count?: number | null;
  occupied_now?: number | null;
  free_now?: number | null;
  avg_occupancy_percent?: number | null;
  average_occupancy_percent?: number | null;
  freshest_update_at?: string | null;
  newest_update_at?: string | null;
  oldest_update_at?: string | null;
  avg_update_interval_sec?: number | null;
  max_update_interval_sec?: number | null;
  avg_confidence?: number | null;
  average_confidence?: number | null;
  zones?: AnalyticsZoneSummary[];
  cameras?: AnalyticsCameraSummary[];
};

export type AnalyticsZoneSummary = {
  zone_id: number | string;
  camera_id?: number | null;
  capacity?: number | null;
  occupied_count?: number | null;
  occupied?: number | null;
  free_count?: number | null;
  free?: number | null;
  occupancy_percent?: number | null;
  confidence_avg?: number | null;
  confidence?: number | null;
  last_update_at?: string | null;
  status?: AnalyticsDetectorStatus | string | null;
};

export type AnalyticsCameraSummary = {
  camera_id: number;
  title?: string | null;
  status?: string | null;
  last_update_at?: string | null;
  confidence?: number | null;
};

export type AnalyticsUpdateFrequency = {
  avg_update_interval_sec?: number | null;
  average_interval_seconds?: number | null;
  max_update_interval_sec?: number | null;
  max_interval_seconds?: number | null;
  freshest_update_at?: string | null;
  newest_update_at?: string | null;
  oldest_update_at?: string | null;
  by_zone?: AnalyticsUpdateFrequencyItem[];
  items?: AnalyticsUpdateFrequencyItem[];
};

export type AnalyticsUpdateFrequencyItem = {
  zone_id?: number | string | null;
  camera_id?: number | null;
  avg_update_interval_sec?: number | null;
  average_interval_seconds?: number | null;
  max_update_interval_sec?: number | null;
  max_interval_seconds?: number | null;
  last_update_at?: string | null;
  newest_update_at?: string | null;
  oldest_update_at?: string | null;
};

export type AnalyticsConfidence = {
  granularity?: string;
  avg_confidence?: number | null;
  average_confidence?: number | null;
  points?: AnalyticsConfidencePoint[];
  items?: AnalyticsConfidencePoint[];
};

export type AnalyticsConfidencePoint = {
  ts?: string;
  timestamp?: string;
  zone_id?: number | string | null;
  camera_id?: number | null;
  confidence?: number | null;
  confidence_avg?: number | null;
  confidence_min?: number | null;
  confidence_max?: number | null;
  average_confidence?: number | null;
  observations_count?: number | null;
  observations?: number | null;
};

export type AnalyticsHistory = {
  granularity?: string;
  series?: AnalyticsSeries[];
  points?: AnalyticsHistoryPoint[];
  items?: AnalyticsHistoryPoint[];
};

export type AnalyticsSeries = {
  id?: number | string;
  zone_id?: number | string;
  camera_id?: number;
  label?: string;
  points: AnalyticsHistoryPoint[];
};

export type AnalyticsHistoryPoint = {
  ts?: string;
  timestamp?: string;
  zone_id?: number | string | null;
  camera_id?: number | null;
  occupied_count?: number | null;
  occupied?: number | null;
  free_count?: number | null;
  free?: number | null;
  total?: number | null;
  capacity?: number | null;
  occupancy_percent?: number | null;
  confidence_avg?: number | null;
  confidence?: number | null;
  observations_count?: number | null;
  observations?: number | null;
};

export type AnalyticsForecast = {
  available?: boolean;
  reason?: string | null;
  series?: AnalyticsSeries[];
  points?: AnalyticsForecastPoint[];
  items?: AnalyticsForecastPoint[];
};

export type AnalyticsForecastPoint = AnalyticsHistoryPoint & {
  predicted_for?: string | null;
  forecast_created_at?: string | null;
  model_version?: string | null;
  predicted_occupied_count?: number | null;
  predicted_occupied?: number | null;
  predicted_free_count?: number | null;
  predicted_free?: number | null;
  predicted_occupancy_percent?: number | null;
};

export type ForecastQualityMetrics = {
  mae_occupied_count?: number | null;
  mae_occupancy_percent?: number | null;
  bias_occupancy_percent?: number | null;
  points_count?: number | null;
};

export type ForecastQualityPoint = {
  timestamp?: string;
  zone_id?: number | string | null;
  actual_occupied_count?: number | null;
  actual_occupancy_percent?: number | null;
  predicted_occupied_count?: number | null;
  predicted_occupancy_percent?: number | null;
  absolute_error_occupancy_percent?: number | null;
};

export type ForecastQualityResponse = {
  granularity?: string;
  metrics?: ForecastQualityMetrics;
  points?: ForecastQualityPoint[];
};

export type AnalyticsObservationsRate = {
  points?: AnalyticsObservationPoint[];
  items?: AnalyticsObservationPoint[];
};

export type AnalyticsObservationPoint = {
  ts?: string;
  timestamp?: string;
  zone_id?: number | string | null;
  camera_id?: number | null;
  observations_count?: number | null;
  observations?: number | null;
  count?: number | null;
};

export type AnalyticsDetectorStatus =
  | 'online'
  | 'stale'
  | 'offline'
  | 'no_data'
  | 'low_confidence'
  | 'error';

export type AnalyticsDetectorHealth = {
  items: AnalyticsDetectorHealthItem[];
  total?: number;
};

export type AnalyticsDetectorHealthItem = {
  zone_id: number | string;
  camera_id?: number | null;
  camera_title?: string | null;
  capacity?: number | null;
  occupied_count?: number | null;
  occupied?: number | null;
  free_count?: number | null;
  free?: number | null;
  occupancy_percent?: number | null;
  confidence_avg?: number | null;
  confidence?: number | null;
  last_update_at?: string | null;
  sec_ago?: number | null;
  stale_seconds?: number | null;
  avg_update_interval_sec?: number | null;
  average_interval_seconds?: number | null;
  max_update_interval_sec?: number | null;
  max_interval_seconds?: number | null;
  status?: AnalyticsDetectorStatus | string | null;
};

export type DetectionRunList = {
  next_cursor?: string | null;
  has_more?: boolean;
  items: DetectionRunListItem[];
  total?: number;
};

export type DetectionRunListItem = {
  canonical_detection_run_id?: number | string;
  model_version?: string | null;
  has_raw_snapshot?: boolean;
  has_annotated_snapshot?: boolean;
  has_labels?: boolean;
  detection_run_id: number | string;
  camera_id: number;
  zone_id?: number | string | null;
  started_at?: string | null;
  finished_at?: string | null;
  status?: string | null;
  processing_time_ms?: number | null;
  detected_cars_count?: number | null;
  cars_detected?: number | null;
  occupied_count?: number | null;
  occupied?: number | null;
  free_count?: number | null;
  free?: number | null;
  capacity?: number | null;
  confidence_avg?: number | null;
  confidence?: number | null;
  has_feedback?: boolean | null;
  my_rating?: DetectionFeedbackRating | null;
  observed_at?: string | null;
};

export type DetectionRunDetail = DetectionRunListItem & {
  model_version?: string | null;
  total?: number | null;
  error_code?: string | null;
  error_message?: string | null;
  error?: string | null;
  raw_snapshot_url?: string | null;
  annotated_snapshot_url?: string | null;
  yolo_labels_url?: string | null;
  feedback?: DetectionFeedback | null;
};

export type DetectionFeedbackRating = 'correct' | 'partially_correct' | 'incorrect';

export type DetectionFeedbackErrorType =
  | 'false_positive_car'
  | 'false_negative_car'
  | 'wrong_zone_assignment'
  | 'bad_lighting'
  | 'bad_camera_angle'
  | 'calibration_problem'
  | 'other';

export type DetectionFeedback = {
  feedback_id?: number | string;
  created_at?: string | null;
  updated_at?: string | null;
  created_by_user_id?: number | null;
  created_by_email?: string | null;
  created_by_name?: string | null;
  is_read?: boolean | null;
  user_id?: number | null;
  user_email?: string | null;
  rating?: DetectionFeedbackRating | string | null;
  expected_occupied_count?: number | null;
  expected_free_count?: number | null;
  correct_occupied?: number | null;
  correct_free?: number | null;
  error_type?: DetectionFeedbackErrorType | string | null;
  comment?: string | null;
  history?: unknown[];
};

export type DetectionFeedbackRequest = {
  rating: DetectionFeedbackRating;
  expected_occupied_count?: number | null;
  expected_free_count?: number | null;
  error_type?: DetectionFeedbackErrorType | null;
  comment?: string | null;
};

export type DetectionFeedbackList = {
  items: DetectionFeedback[];
  total?: number;
};

export type LegacyOccupancySeriesPoint = {
  observed_at: string;
  occupied: number;
  free_count: number;
  capacity: number;
  confidence: number;
  confidence_level?: string | null;
  source_type?: string | null;
};

export type LegacyForecastSeriesPoint = {
  predicted_for: string;
  predicted_occupied: number;
  predicted_free_count: number;
  capacity: number;
  probability_free_space: number;
  confidence: number;
  confidence_level?: string | null;
  model_type?: string | null;
  generated_at?: string | null;
};

export type LegacySeriesQuery = AnalyticsRange & {
  partner_id?: number;
  zone_id?: number | string;
  camera_id?: number | string;
  granularity?: AnalyticsGranularity;
};

function analyticsQuery(query: AnalyticsQuery = {}, includeForecastCreatedAt = false) {
  const search = new URLSearchParams();
  const scalarQuery = buildQuery({
    partner_id: query.partner_id,
    zone_id: query.zone_id,
    camera_id: query.camera_id,
    from: query.from,
    to: query.to,
    granularity: query.granularity,
    forecast_created_at: includeForecastCreatedAt ? query.forecast_created_at : undefined,
    status: query.status,
    limit: query.limit,
    top: query.top,
    offset: query.offset
  });

  if (scalarQuery) {
    const scalarParams = new URLSearchParams(scalarQuery.slice(1));
    scalarParams.forEach((value, key) => search.set(key, value));
  }

  const result = search.toString();
  return result ? `?${result}` : '';
}

function legacySeriesQuery(query: LegacySeriesQuery = {}, view: 'series') {
  return buildQuery({
    partner_id: query.partner_id,
    zone_id: query.zone_id,
    camera_id: query.camera_id,
    from: query.from,
    to: query.to,
    granularity: query.granularity,
    view
  });
}

export type DetectionRegistryFilters = Pick<AnalyticsQuery, 'camera_id' | 'zone_id' | 'partner_id' | 'from' | 'to' | 'status'> & {
  model_version?: string;
  confidence_min?: number;
  confidence_max?: number;
  rating?: string;
  my_rating?: string;
  has_labels?: boolean;
  has_raw_snapshot?: boolean;
  cursor?: string;
  sort?: 'asc' | 'desc';
};

export const analyticsApi = {
  async detectionRegistry(filters: DetectionRegistryFilters, signal?: AbortSignal) {
    return request<DetectionRunList>('GET', `/admin/analytics/detections${buildQuery({ ...filters, limit: 50 })}`, undefined, signal);
  },
  async myDetectionFeedback(id: string, signal?: AbortSignal) {
    return request<DetectionFeedback>('GET', `/admin/analytics/detections/${encodeURIComponent(id)}/my-feedback`, undefined, signal);
  },
  async saveMyDetectionFeedback(id: string, data: DetectionFeedbackRequest) {
    return request<DetectionFeedback>('PUT', `/admin/analytics/detections/${encodeURIComponent(id)}/my-feedback`, data);
  },
  async detectionArtifact(id: string, variant: 'raw' | 'annotated' | 'labels', signal?: AbortSignal) {
    const path = `/admin/analytics/detections/${encodeURIComponent(id)}`;
    return requestBlob(variant === 'labels' ? path + '/labels' : path + '/snapshot?variant=' + variant, signal);
  },
  async detectionArtifactResponse(id: string, variant: 'raw' | 'annotated' | 'labels', signal?: AbortSignal) {
    const path = `/admin/analytics/detections/${encodeURIComponent(id)}`;
    return requestBinary(variant === 'labels' ? path + '/labels' : path + '/snapshot?variant=' + variant, signal);
  },
  async legacyOccupancySeries(query?: LegacySeriesQuery) {
    return request<LegacyOccupancySeriesPoint[]>('GET', `/occupancy${legacySeriesQuery(query, 'series')}`);
  },

  async legacyForecastSeries(query?: LegacySeriesQuery) {
    return request<LegacyForecastSeriesPoint[]>('GET', `/forecasts${legacySeriesQuery(query, 'series')}`);
  },

  async summary(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsSummary>('GET', `/admin/analytics/summary${analyticsQuery(query)}`, undefined, signal);
  },

  async updateFrequency(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsUpdateFrequency>('GET', `/admin/analytics/update-frequency${analyticsQuery(query)}`, undefined, signal);
  },

  async confidence(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsConfidence>('GET', `/admin/analytics/confidence${analyticsQuery(query)}`, undefined, signal);
  },

  async occupancyHistory(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsHistory>('GET', `/admin/analytics/occupancy-history${analyticsQuery(query)}`, undefined, signal);
  },

  async occupancyForecast(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsForecast>('GET', `/admin/analytics/occupancy-forecast${analyticsQuery(query, true)}`, undefined, signal);
  },

  async occupancyHeatmap(query?: AnalyticsQuery) {
    return request<AnalyticsHistory>('GET', `/admin/analytics/occupancy-heatmap${analyticsQuery(query)}`);
  },

  async observationsRate(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsObservationsRate>('GET', `/admin/analytics/observations-rate${analyticsQuery(query)}`, undefined, signal);
  },

  async detectorHealth(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<AnalyticsDetectorHealth>('GET', `/admin/analytics/detector-health${analyticsQuery(query)}`, undefined, signal);
  },

  async forecastQuality(query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<ForecastQualityResponse>('GET', `/admin/analytics/forecast-quality${analyticsQuery(query, true)}`, undefined, signal);
  },

  async cameraDetections(cameraId: number, query?: AnalyticsQuery, signal?: AbortSignal) {
    return request<DetectionRunList>('GET', `/admin/analytics/cameras/${encodeURIComponent(cameraId)}/detections${analyticsQuery(query)}`, undefined, signal);
  },

  async detection(detectionRunId: number | string, signal?: AbortSignal) {
    return request<DetectionRunDetail>('GET', `/admin/analytics/detections/${encodeURIComponent(detectionRunId)}`, undefined, signal);
  },

  async createDetectionFeedback(detectionRunId: number | string, data: DetectionFeedbackRequest) {
    return request<DetectionFeedback>('POST', `/admin/analytics/detections/${encodeURIComponent(detectionRunId)}/feedback`, data);
  },

  async detectionFeedback(detectionRunId: number | string, signal?: AbortSignal) {
    return request<DetectionFeedbackList>('GET', `/admin/analytics/detections/${encodeURIComponent(detectionRunId)}/feedback`, undefined, signal);
  },

  async detectionFeedbackDetail(detectionRunId: number | string, feedbackId: number | string, signal?: AbortSignal) {
    return request<DetectionFeedback>('GET', `/admin/analytics/detections/${encodeURIComponent(detectionRunId)}/feedback/${encodeURIComponent(feedbackId)}`, undefined, signal);
  }
};
