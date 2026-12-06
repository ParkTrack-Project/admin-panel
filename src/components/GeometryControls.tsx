import { useEffect, useId, useRef, useState } from 'react';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useStore } from '@/store/useStore';
import { useShallow } from 'zustand/react/shallow';
import type { PxPoint } from '@/types';
import { Button, Field, Input, Select } from './UiKit';

export function GeometryHistory({ enabled }: { enabled: boolean }) {
  const { canUndo, canRedo, undoGeometry, redoGeometry, loading } = useStore(useShallow(state => ({
    canUndo: state.geometryUndo.length > 0, canRedo: state.geometryRedo.length > 0,
    undoGeometry: state.undoGeometry, redoGeometry: state.redoGeometry, loading: state.loading
  })));
  useEffect(() => {
    if (!enabled) return;
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented || useFeedbackStore.getState().confirmDialog
        || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable=true]'))) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redoGeometry();
      else undoGeometry();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, redoGeometry, undoGeometry]);

  return <div className="row geometry-controls" role="group" aria-label="История геометрии">
    <Button type="button" variant="ghost" disabled={!enabled || loading || !canUndo} onClick={undoGeometry}>Отменить</Button>
    <Button type="button" variant="ghost" disabled={!enabled || loading || !canRedo} onClick={redoGeometry}>Повторить</Button>
  </div>;
}

export function VertexFields({ points, map = false, bounds, onChange }: {
  points: PxPoint[]; map?: boolean; bounds?: PxPoint; onChange: (index: number, point: PxPoint) => void;
}) {
  const id = useId();
  const fields = useRef<HTMLFormElement>(null);
  const [chosen, setChosen] = useState(0);
  const index = points.length === 4 ? chosen : points.length;
  const point = points[index];
  return <details className="geometry-vertex-fields">
    <summary>Координаты вершин</summary>
    {points.length === 4 && <Field label="Вершина" htmlFor={`${id}-vertex`}>
      <Select id={`${id}-vertex`} value={chosen} onChange={event => setChosen(Number(event.target.value))}>
        {points.map((_, vertex) => <option key={vertex} value={vertex}>{vertex + 1}</option>)}
      </Select>
    </Field>}
    <form ref={fields} key={`${index}:${point?.x}:${point?.y}`} onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      onChange(index, { x: Number(form.get('x')), y: Number(form.get('y')) });
      requestAnimationFrame(() => fields.current?.querySelector('input')?.focus());
    }}>
      <Field label={map ? 'Долгота' : 'X, пиксели'} htmlFor={`${id}-x`}>
        <Input id={`${id}-x`} name="x" type="number" required min={map ? -180 : 0} max={map ? 180 : bounds?.x}
          step="any" defaultValue={point?.x} />
      </Field>
      <Field label={map ? 'Широта' : 'Y, пиксели'} htmlFor={`${id}-y`}>
        <Input id={`${id}-y`} name="y" type="number" required min={map ? -90 : 0} max={map ? 90 : bounds?.y}
          step="any" defaultValue={point?.y} />
      </Field>
      <Button type="submit" variant="outline">{point ? 'Обновить вершину' : `Добавить вершину ${index + 1}`}</Button>
    </form>
  </details>;
}
