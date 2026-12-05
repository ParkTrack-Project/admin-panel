import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DetectionRunDetail } from '@/api/analytics';
import { DetectionReview } from '@/pages/AnalyticsPage';
import { Button } from './UiKit';

export function canonicalId(item: DetectionRunDetail) {
  return String(item.canonical_detection_run_id ?? item.detection_run_id);
}

export default function DetectionResultReview({ runs, active, onChange, more, extra }: {
  runs: DetectionRunDetail[]; active: string; onChange: (id?: string) => void;
  more?: () => void; extra?: ReactNode;
}) {
  const [variant, setVariant] = useState<'raw' | 'annotated'>('raw');
  const advanceFrom = useRef<string>();
  const unique = [...new Map(runs.map(item => [canonicalId(item), item])).values()];
  const index = unique.findIndex(item => canonicalId(item) === active);
  const current = unique[index];
  function move(delta: number) {
    const next = unique[index + delta];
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
    if (!current) return;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
        (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, dialog, .detection-viewport-frame, [contenteditable=true]'))) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!current) return null;
  return <section className="section-panel page-stack">
    <div className="analytics-review-controls">
      <Button variant="ghost" onClick={() => onChange()}>К результатам</Button>
      <Button variant="ghost" disabled={index === 0} onClick={() => move(-1)}>← Предыдущее</Button>
      <Button variant="ghost" disabled={!more && index === unique.length - 1} onClick={() => move(1)}>Следующее →</Button>
      <span role="status">{index + 1} из {unique.length} загруженных</span>
    </div>
    <DetectionReview key={active} cameraId={current.camera_id} item={current} cached={current}
      variant={variant} onVariantChange={setVariant} legacy={false} />
    {extra}
  </section>;
}
