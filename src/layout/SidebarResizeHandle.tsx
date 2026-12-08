import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { readPreference, writePreference } from '@/preferences/localPreferences';
import {
  constrainSidebarWidth, readSidebarWidth, sidebarKeyboardWidth, sidebarWidthLimit,
  SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_MOBILE_BREAKPOINT
} from './sidebarSizing';

type SidebarDrag = {
  pointerId: number;
  startX: number;
  startWidth: number;
  width: number;
  frame?: number;
};

const preferenceKey = 'sidebar.width';

export default function SidebarResizeHandle({ collapsed }: { collapsed: boolean }) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<SidebarDrag>();
  const [preferredWidth, setPreferredWidth] = useState(() => readSidebarWidth(readPreference(preferenceKey)));
  const [availableWidth, setAvailableWidth] = useState(() => window.innerWidth);
  const [previewWidth, setPreviewWidth] = useState<number>();
  const limit = sidebarWidthLimit(availableWidth);
  const width = constrainSidebarWidth(previewWidth ?? preferredWidth, limit);
  const hidden = collapsed || availableWidth <= SIDEBAR_MOBILE_BREAKPOINT;

  useLayoutEffect(() => {
    const shell = handle.current?.parentElement;
    if (!shell) return;
    const measure = () => setAvailableWidth(Math.floor(shell.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    measure();
    return () => {
      observer.disconnect();
      if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
      shell.style.removeProperty('--sidebar-expanded-width');
    };
  }, []);

  useLayoutEffect(() => {
    handle.current?.parentElement?.style.setProperty('--sidebar-expanded-width', `${width}px`);
  }, [width]);

  const commitWidth = useCallback((next: number) => {
    const value = constrainSidebarWidth(next, limit);
    setPreferredWidth(value);
    writePreference(preferenceKey, String(value));
  }, [limit]);

  const endDrag = useCallback((commit: boolean) => {
    const active = drag.current;
    if (!active) return;
    if (active.frame !== undefined) cancelAnimationFrame(active.frame);
    drag.current = undefined;
    setPreviewWidth(undefined);
    if (commit && active.width !== active.startWidth) commitWidth(active.width);
    const element = handle.current;
    if (element?.hasPointerCapture(active.pointerId)) element.releasePointerCapture(active.pointerId);
  }, [commitWidth]);

  useLayoutEffect(() => {
    if (hidden) endDrag(false);
  }, [hidden, endDrag]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (hidden || !event.isPrimary || event.button !== 0 || drag.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, width };
    setPreviewWidth(width);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    active.width = constrainSidebarWidth(active.startWidth + event.clientX - active.startX, limit);
    if (active.frame !== undefined) return;
    active.frame = requestAnimationFrame(() => {
      active.frame = undefined;
      setPreviewWidth(active.width);
    });
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (commit) active.width = constrainSidebarWidth(active.startWidth + event.clientX - active.startX, limit);
    endDrag(commit);
  }

  return <div ref={handle} className="sidebar-resize-handle" role="separator" tabIndex={hidden ? -1 : 0}
    aria-label="Ширина боковой панели" aria-orientation="vertical" aria-controls="admin-sidebar"
    aria-valuemin={SIDEBAR_MIN_WIDTH} aria-valuemax={limit} aria-valuenow={width} aria-valuetext={`${width} пикселей`}
    aria-keyshortcuts="ArrowLeft ArrowRight Home End" title="Изменить ширину меню · двойной щелчок — сброс"
    data-resizing={previewWidth !== undefined} hidden={hidden}
    onPointerDown={startDrag} onPointerMove={moveDrag}
    onPointerUp={event => finishDrag(event, true)} onPointerCancel={event => finishDrag(event, false)}
    onLostPointerCapture={event => finishDrag(event, false)}
    onDoubleClick={() => commitWidth(SIDEBAR_DEFAULT_WIDTH)}
    onKeyDown={event => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault();
        endDrag(false);
        return;
      }
      if (drag.current) return;
      const next = sidebarKeyboardWidth(event.key, width, limit, event.shiftKey);
      if (next === undefined) return;
      event.preventDefault();
      commitWidth(next);
    }} />;
}
