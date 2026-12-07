import { Stage, Layer, Image as KImage } from 'react-konva';
import useImage from 'use-image';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/store/useStore';
import ZoneLayer from './ZoneLayer';
import type { KonvaEventObject } from 'konva/lib/Node';
import { Button } from './UiKit';
import { UiIcon } from './UiIcon';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { fitImageView, resizeImageView } from '@/geometry/transforms';

export default function ImageViewport() {
  const { image, scale, offsetX, offsetY, setView, tool } = useStore(useShallow(state => ({
    image: state.image, scale: state.scale, offsetX: state.offsetX, offsetY: state.offsetY,
    setView: state.setView, tool: state.tool
  })));
  const [img] = useImage(image?.url ?? '');
  const shortcutsId = useId();
  const stageRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale, offsetX, offsetY });
  const panRef = useRef<{ active: boolean; lastX: number; lastY: number } | null>(null);
  const [size, setSize] = useState({ w: 100, h: 100 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const lastLayout = useRef<{ url: string; w: number; h: number }>();

  useEffect(() => {
    viewRef.current = { scale, offsetX, offsetY };
  }, [scale, offsetX, offsetY]);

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
      if (!containerRef.current) return;
      const { clientWidth: w, clientHeight: h } = containerRef.current;
      if (w > 0 && h > 0) setSize(previous => previous.w === w && previous.h === h ? previous : { w, h });
    }
    onResize();
    window.addEventListener('resize', onResize);

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(onResize)
      : undefined;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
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
      window.setTimeout(() => {
        if (!containerRef.current) return;
        const nextSize = {
          w: containerRef.current.clientWidth,
          h: containerRef.current.clientHeight
        };
        if (nextSize.w > 0 && nextSize.h > 0) setSize(nextSize);
      }, 0);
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
    const { scale, offsetX, offsetY } = useStore.getState();
    const next = factor < 1 ? Math.min(scale, Math.max(0.01, scale * factor)) : Math.max(scale, Math.min(12, scale * factor));
    setView(next, pointer.x - (pointer.x - offsetX) * next / scale, pointer.y - (pointer.y - offsetY) * next / scale);
  }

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

    const currentView = viewRef.current;
    const nextOffsetX = currentView.offsetX + dx;
    const nextOffsetY = currentView.offsetY + dy;
    viewRef.current = { ...currentView, offsetX: nextOffsetX, offsetY: nextOffsetY };
    setView(currentView.scale, nextOffsetX, nextOffsetY);
  }

  function stopPan() {
    if (!panRef.current?.active) return;
    panRef.current = null;
    setIsPanning(false);
    setStageCursor(tool === 'select' ? 'grab' : 'default');
  }

  function touchCenter(touches: TouchList) {
    return {
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2
    };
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

  const onTouchStart = (e: KonvaEventObject<TouchEvent>) => {
    if (e.evt.touches.length < 2) return;
    e.evt.preventDefault();
    const center = touchCenter(e.evt.touches);
    startPan(center.x, center.y);
  };

  const onTouchMove = (e: KonvaEventObject<TouchEvent>) => {
    if (!panRef.current?.active || e.evt.touches.length < 2) return;
    e.evt.preventDefault();
    const center = touchCenter(e.evt.touches);
    movePan(center.x, center.y);
  };

  const onTouchEnd = () => {
    stopPan();
  };

  const onDragEnd = (_e: KonvaEventObject<DragEvent>) => {
    const st = stageRef.current;
    if (!st) return;
    setView(scale, st.x(), st.y());
  };

  return (
    <div className="canvas image-viewport" ref={containerRef} tabIndex={image ? 0 : undefined} role="group" aria-label="Кадр для разметки"
      aria-describedby={image ? shortcutsId : undefined}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || !image) return;
        const offsets: Record<string, [number, number]> = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40] };
        const pan = offsets[event.key];
        if (pan) setView(scale, offsetX + pan[0], offsetY + pan[1]);
        else if (event.key === '+' || event.key === '=') zoom(1.2);
        else if (event.key === '-') zoom(1 / 1.2);
        else return;
        event.preventDefault();
      }}>
      {!image ? (
        <div className="viewport-empty-message" role="status">
          Выберите файл или источник кадра на панели под изображением.
        </div>
      ) : (
        <>
          <span className="visually-hidden" id={shortcutsId}>Стрелки перемещают кадр, плюс и минус меняют масштаб.</span>
          <div className="toolbar">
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
          </div>
          <Stage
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
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onPointerCancel={onTouchEnd}
          >
            <Layer>
              {img && (
                <KImage
                  image={img}
                  width={image.naturalWidth}
                  height={image.naturalHeight}
                />
              )}
              <ZoneLayer />
            </Layer>
          </Stage>
        </>
      )}
    </div>
  );
}
