import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useSessionStore } from '@/auth/sessionStore';
import { useStore } from '@/store/useStore';
import { useShallow } from 'zustand/react/shallow';
import type { PxPoint } from '@/types';
import { describeVertex, nextSelection, nudgeVertex, shortcutKey, vertexIndex, type VertexBounds, type VertexSpace } from '@/geometry/keyboardGeometry';
import { Button, Field, Input, Select } from './UiKit';

export function geometryHistoryCommand(event: KeyboardEvent): 'undo' | 'redo' | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented || event.nativeEvent.isComposing
    || useFeedbackStore.getState().confirmDialog
    || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog'))) return;
  const key = shortcutKey(event);
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y') return 'redo';
}

// Only the currently focused geometry workspace owns these shortcuts. Native
// text-field undo and shortcuts on navigation, other pages and dialogs stay intact.
export function handleWorkspaceHistory(event: KeyboardEvent<HTMLDivElement>) {
  const command = geometryHistoryCommand(event);
  if (!command) return;
  const state = useStore.getState();
  const session = useSessionStore.getState();
  if (state.loading || (state.viewMode !== 'labeler' && state.viewMode !== 'zoneMapSelector')
    || (!session.hasPermission('zones.create') && !session.hasPermission('zones.update'))) return;
  event.preventDefault();
  if (command === 'undo') state.undoGeometry();
  else state.redoGeometry();
}

export function GeometryHistoryButtons({ canUndo, canRedo, onUndo, onRedo }: {
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
}) {
  return <div className="row geometry-controls" role="group" aria-label="История геометрии">
    <Button type="button" variant="ghost" aria-disabled={!canUndo} aria-keyshortcuts="Control+Z Meta+Z" onClick={() => { if (canUndo) onUndo(); }}>Отменить</Button>
    <Button type="button" variant="ghost" aria-disabled={!canRedo} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" onClick={() => { if (canRedo) onRedo(); }}>Повторить</Button>
  </div>;
}

export function GeometryHistory({ enabled }: { enabled: boolean }) {
  const { canUndo, canRedo, undoGeometry, redoGeometry, loading } = useStore(useShallow(state => ({
    canUndo: state.geometryUndo.length > 0, canRedo: state.geometryRedo.length > 0,
    undoGeometry: state.undoGeometry, redoGeometry: state.redoGeometry, loading: state.loading
  })));
  return <GeometryHistoryButtons canUndo={enabled && !loading && canUndo} canRedo={enabled && !loading && canRedo}
    onUndo={undoGeometry} onRedo={redoGeometry} />;
}

export function VertexFields({ points, space = 'frame', bounds, allowAdd = false, selectedIndex, onSelect, onChange, disabled = false }: {
  points: readonly (PxPoint | undefined)[];
  space?: VertexSpace;
  bounds: VertexBounds;
  allowAdd?: boolean;
  selectedIndex: number;
  onSelect: (index: number) => void;
  onChange: (index: number, point: PxPoint) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const fields = useRef<HTMLFormElement>(null);
  const [movementFocused, setMovementFocused] = useState(false);
  const [validation, setValidation] = useState<{ key: string; axis: 'x' | 'y'; message: string }>();
  const count = Math.min(4, points.length + (allowAdd ? 1 : 0));
  if (!count) return null;
  const index = vertexIndex(selectedIndex, count);
  const point = points[index];
  const formKey = `${index}:${point?.x}:${point?.y}`;
  const error = validation?.key === formKey ? validation : undefined;
  const xLabel = space === 'map' ? 'Долгота' : 'X, пиксели';
  const yLabel = space === 'map' ? 'Широта' : 'Y, пиксели';
  const movement = space === 'map' ? 'Стрелки — 0,00001°, Shift + стрелки — 0,0001°.'
    : 'Стрелки — 1 px, Shift + стрелки — 10 px.';

  return <details className="geometry-vertex-fields">
    <summary>Координаты вершин</summary>
    <div className="geometry-coordinate-panel">
      <Field label="Вершина" htmlFor={`${id}-vertex`}>
        <Select id={`${id}-vertex`} disabled={disabled} value={index} onChange={event => {
          setValidation(undefined);
          onSelect(Number(event.target.value));
        }}>
          {Array.from({ length: count }, (_, vertex) => <option key={vertex} value={vertex}>
            {vertex + 1}{!points[vertex] ? ' — добавить' : ''}
          </option>)}
        </Select>
      </Field>
      <div className="geometry-nudge" role="group" aria-label={`Перемещение вершины ${index + 1}`}
        tabIndex={disabled ? -1 : 0} aria-describedby={`${id}-movement`}
        onFocus={event => {
          setMovementFocused(true);
          event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }} onBlur={() => setMovementFocused(false)}
        onKeyDown={event => {
          if (disabled || event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.nativeEvent.isComposing) return;
          const selection = nextSelection(index, count, event.key);
          if (selection !== undefined) {
            event.preventDefault();
            onSelect(selection);
            return;
          }
          const next = point && nudgeVertex(point, event.key, event.shiftKey, space, bounds);
          if (next) {
            event.preventDefault();
            onChange(index, next);
          }
        }}>
        <span className="geometry-coordinate-status" role="status" aria-live={movementFocused ? 'polite' : 'off'} aria-atomic="true">
          {point ? `Вершина ${index + 1}: ${describeVertex(point, space)}` : `Новая вершина ${index + 1}. Введите координаты ниже.`}
        </span>
        <span className="small" id={`${id}-movement`}>{movement} PgUp/PgDn — выбор вершины.</span>
      </div>
      <form ref={fields} key={formKey} noValidate onSubmit={event => {
        event.preventDefault();
        if (disabled) return;
        const form = new FormData(event.currentTarget);
        for (const axis of ['x', 'y'] as const) {
          const raw = String(form.get(axis) ?? '').trim();
          const value = Number(raw);
          const min = axis === 'x' ? bounds.minX : bounds.minY;
          const max = axis === 'x' ? bounds.maxX : bounds.maxY;
          if (!raw || !Number.isFinite(value) || value < min || value > max) {
            setValidation({ key: formKey, axis, message: `Введите число от ${min} до ${max}.` });
            event.currentTarget.querySelector<HTMLInputElement>(`input[name="${axis}"]`)?.focus();
            return;
          }
        }
        setValidation(undefined);
        onChange(index, { x: Number(form.get('x')), y: Number(form.get('y')) });
        requestAnimationFrame(() => fields.current?.querySelector('input')?.focus());
      }} onInput={() => setValidation(undefined)}>
        <Field label={xLabel} htmlFor={`${id}-x`} error={error?.axis === 'x' ? error.message : undefined}>
          <Input id={`${id}-x`} name="x" disabled={disabled} type="number" required min={bounds.minX} max={bounds.maxX}
            step="any" defaultValue={point?.x} />
        </Field>
        <Field label={yLabel} htmlFor={`${id}-y`} error={error?.axis === 'y' ? error.message : undefined}>
          <Input id={`${id}-y`} name="y" disabled={disabled} type="number" required min={bounds.minY} max={bounds.maxY}
            step="any" defaultValue={point?.y} />
        </Field>
        <Button type="submit" variant="outline" disabled={disabled}>{point ? 'Обновить вершину' : `Добавить вершину ${index + 1}`}</Button>
      </form>
    </div>
  </details>;
}
