import { Stage, Layer, Image as KImage } from 'react-konva';
import useImage from 'use-image';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import ZoneLayer from './ZoneLayer';
import type { KonvaEventObject } from 'konva/lib/Node';
import type { Stage as KonvaStage } from 'konva/lib/Stage';
import { Button } from './UiKit';
import { UiIcon } from './UiIcon';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { fitImageView, resizeImageView, revealImagePoint, screenToImage, zoomImageView } from '@/geometry/transforms';
import { clampVertex, describeVertex, frameVertexBounds, nextSelection, nudgeVertex, shortcutKey, vertexIndex } from '@/geometry/keyboardGeometry';
import { canEditWorkspaceZone, saveActiveFrameZone } from '@/geometry/workspaceActions';
import { useSessionStore } from '@/auth/sessionStore';
import type { PxPoint } from '@/types';
import type { KeyboardEvent } from 'react';

function pinchSample(touches: Touch[], bounds: DOMRect) {
  if (touches.length !== 2) return undefined;
  const [a, b] = touches;
  const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  if (distance < 1) return undefined;
  return {
    pair: [a.identifier, b.identifier].sort((x, y) => x - y).join(':'),
    center: { x: (a.clientX + b.clientX) / 2 - bounds.left, y: (a.clientY + b.clientY) / 2 - bounds.top },
    distance,
    frame: [bounds.left, bounds.top, bounds.width, bounds.height].join(':')
  };
}

export default function ImageViewport() {
  const { image, scale, offsetX, offsetY, setView, tool, draft, activeVertexIndex, activeZone, loading, redrawZoneId } = useStore(useShallow(state => ({
    image: state.image, scale: state.scale, offsetX: state.offsetX, offsetY: state.offsetY,
    setView: state.setView, tool: state.tool, draft: state.zoneDraft, activeVertexIndex: state.activeVertexIndex,
    activeZone: state.zones.find(zone => zone.id === state.activeZoneId), loading: state.loading, redrawZoneId: state.redrawZoneId
  })));
  const canCreate = useSessionStore(state => state.hasPermission('zones.create'));
  const canUpdate = useSessionStore(state => state.hasPermission('zones.update'));
  const [img] = useImage(image?.url ?? '');
  const shortcutsId = useId();
  const stageRef = useRef<KonvaStage>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const stageHostRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ active: boolean; lastX: number; lastY: number } | null>(null);
  const [size, setSize] = useState({ w: 100, h: 100 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [cursor, setCursor] = useState<PxPoint>();
  const lastLayout = useRef<{ url: string; w: number; h: number }>();

  const centerImage = useCallback((
    viewportWidth = size.w,
    viewportHeight = size.h,
    nativeScale = false
  ) => {
    if (!image || viewportWidth <= 0 || viewportHeight <= 0) return;

    const view = fitImageView(image, { w: viewportWidth, h: viewportHeight }, nativeScale);
    setView(view.scale, view.offsetX, view.offsetY);
  }, [image, setView, size.h, size.w]);

  useEffect(() => {
    function onResize() {
      if (!stageHostRef.current) return;
      // clientWidth/clientHeight round to the nearest integer. At fractional
      // CSS sizes (font metrics, zoom) that can make the canvas extend beyond
      // its clipped host. An integer floor keeps every canvas pixel reachable.
      const rect = stageHostRef.current.getBoundingClientRect();
      const w = Math.floor(rect.width), h = Math.floor(rect.height);
      if (w > 0 && h > 0) setSize(previous => previous.w === w && previous.h === h ? previous : { w, h });
    }
    onResize();
    window.addEventListener('resize', onResize);

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(onResize)
      : undefined;
    if (resizeObserver && stageHostRef.current) {
      resizeObserver.observe(stageHostRef.current);
    }

    return () => {
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    function onFullscreenChange() {
      const enteredFullscreen = document.fullscreenElement === containerRef.current;
      setIsFullscreen(enteredFullscreen);
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  async function toggleFullscreen() {
    const container = containerRef.current;
    if (!container) return;

    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
        return;
      }
      await container.requestFullscreen();
    } catch {
      useFeedbackStore.getState().error('Не удалось переключить полноэкранный режим.');
    }
  }

  // Refit the default view on resize, preserving the center of manually zoomed views.
  useEffect(() => {
    if (!image) {
      lastLayout.current = undefined;
      return;
    }
    if (!img || size.w === 0 || size.h === 0) return;
    const previous = lastLayout.current;
    if (previous?.url === image.url && previous.w === size.w && previous.h === size.h) return;
    lastLayout.current = { url: image.url, ...size };
    const view = previous?.url === image.url
      ? resizeImageView(useStore.getState(), image, previous, size)
      : fitImageView(image, size);
    setView(view.scale, view.offsetX, view.offsetY);
  }, [image, img, size.w, size.h, setView]);

  function zoom(factor: number, pointer = { x: size.w / 2, y: size.h / 2 }) {
    const view = zoomImageView(useStore.getState(), factor, pointer);
    setView(view.scale, view.offsetX, view.offsetY);
  }

  function initialCursor(): PxPoint {
    const state = useStore.getState();
    if (!state.image) return { x: 0, y: 0 };
    const center = screenToImage(size.w / 2, size.h / 2, state);
    return clampVertex({ x: Math.round(center.x), y: Math.round(center.y) },
      frameVertexBounds(state.image.naturalWidth, state.image.naturalHeight));
  }

  function reveal(point: PxPoint | undefined) {
    if (!point) return;
    const state = useStore.getState();
    const view = revealImagePoint(state, point, size);
    if (view.offsetX !== state.offsetX || view.offsetY !== state.offsetY) setView(view.scale, view.offsetX, view.offsetY);
  }

  function onGeometryKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || !image || event.defaultPrevented || event.nativeEvent.isComposing
      || event.ctrlKey || event.metaKey || event.altKey || useFeedbackStore.getState().confirmDialog) return;
    const state = useStore.getState();
    if (state.viewMode !== 'labeler') return;
    const session = useSessionStore.getState();
    const key = shortcutKey(event);
    const selectedZone = state.zones.find(zone => zone.id === state.activeZoneId);
    const editable = !state.loading && canEditWorkspaceZone(selectedZone?.id);
    const drawing = state.tool === 'drawZone';
    const canDraw = !state.loading && (state.redrawZoneId === undefined
      ? session.hasPermission('zones.create') : canEditWorkspaceZone(state.redrawZoneId));
    const bounds = frameVertexBounds(image.naturalWidth, image.naturalHeight);
    const points = drawing ? state.zoneDraft ?? [] : selectedZone?.image_quad ?? [];
    const count = Math.min(4, points.length + (drawing ? 1 : 0));
    const index = vertexIndex(state.activeVertexIndex, count);
    const candidate = clampVertex(cursor ?? state.zoneDraft?.at(-1) ?? initialCursor(), bounds);
    const currentPoint = points[index] ?? (drawing && index === points.length ? candidate : undefined);

    if (key === 'n' && !drawing && !state.loading && session.hasPermission('zones.create')) {
      event.preventDefault();
      if (event.repeat) return;
      const start = initialCursor();
      state.addZone();
      setCursor(start);
      reveal(start);
      return;
    }
    if (key === 'escape' && !state.loading && state.tool !== 'select') {
      event.preventDefault();
      if (drawing) state.zoneDraftClear();
      else state.setTool('select');
      return;
    }
    if (key === 'e' && !drawing && editable) {
      event.preventDefault();
      state.setTool('editZone');
      reveal(selectedZone?.image_quad[index]);
      return;
    }
    if ((key === 's' || key === 'm') && !drawing && editable) {
      event.preventDefault();
      if (event.repeat) return;
      if (key === 's') void saveActiveFrameZone();
      else state.setViewMode('zoneMapSelector');
      return;
    }
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoom(1.2);
      if (drawing || state.tool === 'editZone') reveal(currentPoint);
      return;
    }
    if (event.key === '-') {
      event.preventDefault();
      zoom(1 / 1.2);
      return;
    }
    if (state.tool === 'select') {
      const zoneIndex = state.zones.findIndex(zone => zone.id === state.activeZoneId);
      const selection = nextSelection(zoneIndex, state.zones.length, event.key);
      if (selection !== undefined && !state.loading) {
        event.preventDefault();
        const zone = state.zones[selection];
        state.selectZone(zone.id);
        reveal(zone.image_quad[0]);
        return;
      }
      if (event.key === 'Enter' && !state.loading && state.zones.length) {
        event.preventDefault();
        if (!selectedZone) {
          state.selectZone(state.zones[0].id);
          reveal(state.zones[0].image_quad[0]);
        } else if (editable) {
          state.setTool('editZone');
          reveal(selectedZone.image_quad[index]);
        }
        return;
      }
      const offsets: Record<string, [number, number]> = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] };
      const offset = offsets[event.key];
      if (offset) {
        event.preventDefault();
        setView(state.scale, state.offsetX + offset[0], state.offsetY + offset[1]);
      }
      return;
    }
    if (drawing ? !canDraw : !editable) return;
    const selection = nextSelection(index, count, event.key);
    if (selection !== undefined) {
      event.preventDefault();
      state.selectVertex(selection);
      reveal(points[selection] ?? candidate);
      return;
    }
    if (drawing && index === points.length && points.length < 4 && event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) {
        state.setFrameVertex(index, candidate);
        setCursor(candidate);
      }
      return;
    }
    const next = currentPoint && nudgeVertex(currentPoint, event.key, event.shiftKey, 'frame', bounds);
    if (next) {
      event.preventDefault();
      if (drawing && index === points.length) setCursor(next);
      else state.setFrameVertex(index, next);
      reveal(next);
    }
  }

  const editable = !loading && !!activeZone && (Number(activeZone.id) < 0 ? canCreate : canUpdate);
  const canDraw = !loading && (redrawZoneId === undefined || Number(redrawZoneId) < 0 ? canCreate : canUpdate);
  const drawing = tool === 'drawZone';
  const selectedIndex = vertexIndex(activeVertexIndex, Math.min(4, (drawing ? draft?.length ?? 0 : activeZone?.image_quad.length ?? 0) + (drawing ? 1 : 0)));
  const selectedPoint = drawing ? draft?.[selectedIndex] : activeZone?.image_quad[selectedIndex];
  const adding = drawing && canDraw && selectedIndex === (draft?.length ?? 0) && selectedIndex < 4;
  const keyboardCursor = image && adding && keyboardFocused
    ? clampVertex(cursor ?? draft?.at(-1) ?? initialCursor(), frameVertexBounds(image.naturalWidth, image.naturalHeight)) : undefined;
  const geometryStatus = drawing
    ? `Вершины ${draft?.length ?? 0}/4 · ${adding ? `Новая вершина ${selectedIndex + 1}${keyboardCursor ? ': ' + describeVertex(keyboardCursor, 'frame') : ''}` : `Вершина ${selectedIndex + 1}${selectedPoint ? ': ' + describeVertex(selectedPoint, 'frame') : ''}`}`
    : tool === 'editZone' && editable && selectedPoint
      ? `Вершина ${selectedIndex + 1}: ${describeVertex(selectedPoint, 'frame')}`
      : `Выбор зон${activeZone ? ` · ${Number(activeZone.id) < 0 ? 'Новая зона' : 'Зона #' + activeZone.id}` : ''} · PgUp/PgDn`;

  const onWheel = (e: KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault();
    const pointer = stageRef.current?.getPointerPosition();
    if (pointer) zoom(e.evt.deltaY > 0 ? 0.9 : 1.1, pointer);
  };

  function setStageCursor(cursor: string) {
    const st = stageRef.current;
    if (!st) return;
    st.container().style.cursor = cursor;
  }

  function startPan(clientX: number, clientY: number) {
    const st = stageRef.current;
    st?.stopDrag();
    panRef.current = { active: true, lastX: clientX, lastY: clientY };
    setIsPanning(true);
    setStageCursor('grabbing');
  }

  function movePan(clientX: number, clientY: number) {
    const currentPan = panRef.current;
    if (!currentPan?.active) return;

    const dx = clientX - currentPan.lastX;
    const dy = clientY - currentPan.lastY;
    currentPan.lastX = clientX;
    currentPan.lastY = clientY;

    const currentView = useStore.getState();
    const nextOffsetX = currentView.offsetX + dx;
    const nextOffsetY = currentView.offsetY + dy;
    setView(currentView.scale, nextOffsetX, nextOffsetY);
  }

  function stopPan() {
    if (!panRef.current?.active) return;
    panRef.current = null;
    setIsPanning(false);
    setStageCursor(tool === 'select' ? 'grab' : 'default');
  }

  const onMouseDown = (e: KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 1 && e.evt.button !== 2) return;
    e.evt.preventDefault();
    startPan(e.evt.clientX, e.evt.clientY);
  };

  const onMouseMove = (e: KonvaEventObject<MouseEvent>) => {
    if (!panRef.current?.active) return;
    e.evt.preventDefault();
    movePan(e.evt.clientX, e.evt.clientY);
  };

  const onMouseUp = (e: KonvaEventObject<MouseEvent>) => {
    if (!panRef.current?.active) return;
    e.evt.preventDefault();
    stopPan();
  };

  useEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;
    let ownsGesture = false;
    let previous: ReturnType<typeof pinchSample>;

    // Capture before Konva handles touchstart or its window-level drag listener
    // sees touchmove. A single touch still edits/selects/draws as before. Once
    // a pinch starts, the remaining finger must not become an accidental edit.
    function onTouch(event: TouchEvent) {
      if (!host || !stageRef.current) return;
      const touches = Array.from(event.touches).filter(touch => touch.target instanceof Node && host.contains(touch.target));
      if (event.type === 'touchstart' && touches.length === 1) {
        ownsGesture = false;
        previous = undefined;
      }
      if (!ownsGesture && touches.length < 2) return;
      if (!ownsGesture) {
        stageRef.current.stopDrag();
        ownsGesture = true;
      }
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      if (event.type === 'touchcancel' || !touches.length) {
        // A cancelled finger may leave another finger on the canvas.
        // Keep suppressing that gesture until every canvas touch ends.
        ownsGesture = touches.length > 0;
        previous = undefined;
        return;
      }
      const next = pinchSample(touches, host.getBoundingClientRect());
      if (event.type === 'touchmove' && next && previous && next.pair === previous.pair && next.frame === previous.frame) {
        const view = zoomImageView(useStore.getState(), next.distance / previous.distance, previous.center, next.center);
        setView(view.scale, view.offsetX, view.offsetY);
      }
      previous = next;
    }
    const types = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
    for (const type of types) host.addEventListener(type, onTouch, { capture: true, passive: false });
    return () => {
      for (const type of types) host.removeEventListener(type, onTouch, true);
    };
  }, [image?.url, setView]);

  const onDragEnd = (e: KonvaEventObject<DragEvent>) => {
    const st = stageRef.current;
    if (!st || e.target !== st) return;
    setView(useStore.getState().scale, st.x(), st.y());
  };

  return (
    <div className="canvas image-viewport" ref={containerRef} tabIndex={image ? 0 : -1} role="group" aria-label="Кадр для разметки"
      aria-describedby={image ? shortcutsId : undefined}
      onFocus={event => {
        if (event.target === event.currentTarget) {
          setKeyboardFocused(true);
          setCursor(useStore.getState().zoneDraft?.at(-1) ?? initialCursor());
        }
      }}
      onBlur={event => { if (event.target === event.currentTarget) setKeyboardFocused(false); }}
      onKeyDown={onGeometryKey}>
      {!image ? (
        <div className="viewport-empty-message" role="status">
          Выберите файл или источник кадра на панели под изображением.
        </div>
      ) : (
        <>
          <span className="visually-hidden" id={shortcutsId}>PgUp/PgDn — выбор зоны или вершины; Home и End — первая и последняя. N — новая зона, E — редактировать. Стрелки перемещают кадр в режиме выбора, курсор или вершину при разметке; Shift ускоряет. Enter добавляет вершину, Escape отменяет рисование или возвращает выбор. Плюс и минус меняют масштаб. S — сохранить, M — карта. Tab выводит из кадра.</span>
          <div className="toolbar">
            <span className="small frame-dimensions">{image.naturalWidth} × {image.naturalHeight}</span>
            <span className="badge">{Math.round(scale * 100)}%</span>
            <Button type="button" variant="ghost" aria-label="Уменьшить масштаб" onClick={() => zoom(1 / 1.2)}><UiIcon name="minus" /></Button>
            <Button type="button" variant="ghost" aria-label="Увеличить масштаб" onClick={() => zoom(1.2)}><UiIcon name="plus" /></Button>
            <Button type="button" variant="ghost" title="Исходный масштаб" onClick={() => centerImage(size.w, size.h, true)}>1:1</Button>
            <Button
              type="button"
              variant="ghost"
              className="viewport-center-button"
              onClick={() => centerImage()}
              title="Вписать кадр"
              aria-label="Вписать кадр"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="5" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
              </svg>
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="viewport-fullscreen-button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Выйти из полноэкранного режима' : 'Открыть разметку на весь экран'}
            >
              {isFullscreen ? 'Свернуть' : 'На весь экран'}
            </Button>
            <span className="geometry-view-status small" role="status" aria-live={keyboardFocused ? 'polite' : 'off'} aria-atomic="true">{geometryStatus}</span>
          </div>
        </>
      )}
      <div className="image-viewport-stage" ref={stageHostRef}>
        {image && <Stage
            ref={stageRef}
            width={size.w}
            height={size.h}
            scaleX={scale}
            scaleY={scale}
            x={offsetX}
            y={offsetY}
            onWheel={onWheel}
            draggable={tool === 'select' && !isPanning}
            onDragEnd={onDragEnd}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onMouseLeave={onMouseUp}
            onContextMenu={e => e.evt.preventDefault()}
            onPointerCancel={stopPan}
          >
            <Layer>
              {img && (
                <KImage
                  image={img}
                  width={image.naturalWidth}
                  height={image.naturalHeight}
                />
              )}
              <ZoneLayer keyboardCursor={keyboardCursor} />
            </Layer>
          </Stage>}
      </div>
    </div>
  );
}
