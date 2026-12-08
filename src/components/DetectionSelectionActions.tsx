import { useCallback, useEffect, useState } from 'react';
import type { DetectionRunDetail } from '@/api/analytics';
import DetectionListPicker from './DetectionListPicker';
import { DetectionRunComparison } from './DetectionViewport';
import { Button } from './UiKit';

export default function DetectionSelectionActions({ runs, onClear, onRemove, canAdd = true, comparisonOpen: controlledOpen, onComparisonChange }: {
  runs: DetectionRunDetail[]; onClear: () => void; onRemove: (id: string) => void; canAdd?: boolean;
  comparisonOpen?: boolean;
  onComparisonChange?: (open: boolean) => void;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const controlled = controlledOpen !== undefined;
  const comparing = controlledOpen ?? localOpen;
  const setComparing = useCallback((open: boolean) => {
    if (!controlled) setLocalOpen(open);
    onComparisonChange?.(open);
  }, [controlled, onComparisonChange]);
  const unique = [...new Map(runs.map(run => [String(run.canonical_detection_run_id ?? run.detection_run_id), run])).values()];
  const canCompare = unique.length >= 2 && unique.length <= 4;
  const comparisonOpen = canCompare && comparing;
  useEffect(() => { if (comparing && !canCompare) setComparing(false); }, [comparing, canCompare, setComparing]);
  if (!unique.length) return null;
  return <section className="page-stack">
    <div className="analytics-review-controls">
      <span role="status" className="status-pill status-success">Выбрано: {unique.length}</span>
      <Button variant="ghost" onClick={() => { setComparing(false); onClear(); }}>Снять выделение</Button>
      <Button variant={comparisonOpen ? 'primary' : 'outline'} disabled={!canCompare} aria-pressed={comparisonOpen} onClick={() => setComparing(!comparisonOpen)}>Сравнить детекции</Button>
      {!canCompare && <small>Для сравнения выберите от 2 до 4 детекций.</small>}
      {canAdd && <DetectionListPicker ids={unique.map(run => run.canonical_detection_run_id ?? run.detection_run_id)} />}
    </div>
    {comparisonOpen && <DetectionRunComparison runs={unique} onClose={() => setComparing(false)} onRemove={onRemove} />}
  </section>;
}
