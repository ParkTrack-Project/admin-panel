import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DetectionRunDetail } from '@/api/analytics';
import { DetectionReview } from '@/pages/AnalyticsPage';
import { ignoreViewerShortcut } from '@/utils/viewerShortcuts';
import { preloadDetectionPreview } from '@/api/detectionPreviews';
import { confirmPendingChanges } from '@/router/pendingChanges';
import { Button } from './UiKit';

export function canonicalId(item: DetectionRunDetail) {
  return String(item.canonical_detection_run_id ?? item.detection_run_id);
}

export default function DetectionResultReview({ runs, active, onChange, more, loading, error, extra, selected, onToggle, onFeedbackSaved }: {
  runs: DetectionRunDetail[]; active: string; onChange: (id?: string) => void;
  more?: () => void; loading?: boolean; error?: string; extra?: ReactNode;
  selected?: ReadonlySet<string>; onToggle?: (id: string) => void;
  onFeedbackSaved?: () => void;
}) {
  const [variant, setVariant] = useState<'raw' | 'annotated'>('raw');
  const advanceFrom = useRef<string>();
  const unique = [...new Map(runs.map(item => [canonicalId(item), item])).values()];
  const index = unique.findIndex(item => canonicalId(item) === active);
  const current = unique[index];
  async function move(delta: number) {
    const next = unique[index + delta];
    if (!next && (delta < 0 || !more)) return;
    if (!await confirmPendingChanges()) return;
    if (next) onChange(canonicalId(next));
    else if (delta > 0 && more) {
      advanceFrom.current = active;
      more();
    }
  }
  useEffect(() => {
    if (advanceFrom.current !== active) {
      advanceFrom.current = undefined;
      return;
    }
    const next = unique[index + 1];
    if (next) {
      advanceFrom.current = undefined;
      onChange(canonicalId(next));
    }
  });
  useEffect(() => {
    if (index < 0) return;
    for (const item of [unique[index - 1], unique[index + 1]]) {
      if (!item) continue;
      preloadDetectionPreview(item, 'raw');
      preloadDetectionPreview(item, 'annotated');
    }
    if (more && !loading && !error && index >= unique.length - 3) more();
  }, [active, index, unique.length, loading, error, more, runs]);
  useEffect(() => {
    if (!current) return;
    function key(event: KeyboardEvent) {
      if (ignoreViewerShortcut(event)) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      void move(event.key === 'ArrowLeft' ? -1 : 1);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!current) return null;
  return <section className="section-panel page-stack">
    <div className="analytics-review-controls">
      <Button variant="ghost" onClick={async () => { if (await confirmPendingChanges()) onChange(); }}>К результатам</Button>
      <Button variant="ghost" disabled={index === 0} onClick={() => move(-1)}>← Предыдущее</Button>
      <Button variant="ghost" disabled={!more && index === unique.length - 1} onClick={() => move(1)}>Следующее →</Button>
      <span role="status">{index + 1} из {unique.length} загруженных</span>
      {onToggle && <label><input type="checkbox" checked={selected?.has(active) ?? false} onChange={() => onToggle(active)} /> Выбрать для действий</label>}
    </div>
    <DetectionReview key={active} cameraId={current.camera_id} item={current} cached={current}
      variant={variant} onVariantChange={setVariant} legacy={false} onFeedbackSaved={onFeedbackSaved} />
    {extra}
  </section>;
}
