import { useStore } from '@/store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { apiConfig, api } from '@/api/client';
import { useSessionStore } from '@/auth/sessionStore';
import { Button, Field, Input, FilePicker } from './UiKit';
import { UiIcon } from './UiIcon';
import { useEffect, useState, useCallback, useRef } from 'react';
import { routeHref } from '@/router/routes';
import { confirmPendingChanges, setConfirmedHash } from '@/router/pendingChanges';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import type { CameraSnapshotMode } from '@/api/cameras';
import {
  CAMERA_SNAPSHOT_MODE_CONTENT,
  CameraSnapshotModeSelector,
  canViewCameraSnapshotMode,
  defaultCameraSnapshotMode
} from './CameraSnapshotModeSelector';

export default function TopBar({ returnHref, collapsed, onTogglePanel }: {
  returnHref?: string; collapsed: boolean; onTogglePanel: () => void;
}) {
  const { apiBase, token, cameraId, cameraMeta, viewMode, setImage, image, imageCameraId, setViewMode, labelerReturnRoute } = useStore(useShallow(state => ({
    apiBase: state.apiBase, token: state.token, cameraId: state.cameraId, cameraMeta: state.cameraMeta, viewMode: state.viewMode,
    setImage: state.setImage, image: state.image, imageCameraId: state.imageCameraId,
    setViewMode: state.setViewMode, labelerReturnRoute: state.labelerReturnRoute
  })));
  const sessionAccessToken = useSessionStore(state => state.accessToken);
  const canViewStoredSnapshots = useSessionStore(state => state.hasPermission('analytics.view'));
  const canViewLiveSnapshot = useSessionStore(state => state.hasPermission('admin.monitoring.view'));
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string>();
  const [snapshotMode, setSnapshotMode] = useState<CameraSnapshotMode>(
    () => defaultCameraSnapshotMode({ canViewStoredSnapshots, canViewLiveSnapshot })
  );
  const snapshotCacheRef = useRef<Map<string, Awaited<ReturnType<typeof loadImage>>>>(new Map());
  const snapshotRequestsRef = useRef<Map<string, Promise<Awaited<ReturnType<typeof loadImage>>>>>(new Map());
  const snapshotCacheGenerationRef = useRef(0);
  const cacheCameraIdRef = useRef(cameraId);
  const activeSnapshotModeRef = useRef(snapshotMode);
  const lastRequestedMode = useRef<CameraSnapshotMode>();
  const customImageUrl = useRef<string>();
  const notifySuccess = useFeedbackStore(state => state.success);
  const notifyError = useFeedbackStore(state => state.error);
  const effectiveToken = sessionAccessToken || token;
  activeSnapshotModeRef.current = snapshotMode;

  useEffect(() => {
    apiConfig.set(apiBase, effectiveToken);
  }, [apiBase, effectiveToken]);

  const clearSnapshotCache = useCallback(() => {
    snapshotCacheGenerationRef.current += 1;
    for (const cachedImage of snapshotCacheRef.current.values()) {
      revokeImage(cachedImage);
    }
    snapshotCacheRef.current.clear();
    snapshotRequestsRef.current.clear();
  }, []);

  useEffect(() => {
    if (cacheCameraIdRef.current === cameraId) return;
    clearSnapshotCache();
    cacheCameraIdRef.current = cameraId;
  }, [cameraId, clearSnapshotCache]);

  useEffect(() => {
    return () => clearSnapshotCache();
  }, [clearSnapshotCache]);

  useEffect(() => {
    const access = { canViewStoredSnapshots, canViewLiveSnapshot };
    if (!canViewCameraSnapshotMode(snapshotMode, access)) {
      setSnapshotMode(defaultCameraSnapshotMode(access));
    }
  }, [canViewLiveSnapshot, canViewStoredSnapshots, snapshotMode]);

  async function loadImageFromUrl() {
    const url = imageUrlInput.trim();
    if (!url) return;
    try {
      const img = await loadImage(url);
      if (useStore.getState().cameraId !== cameraId) return;
      clearSnapshotCache();
      customImageUrl.current = img.url;
      lastRequestedMode.current = snapshotMode;
      setImage(img, cameraId || undefined);
      fitToView(img);
      notifySuccess('Изображение открыто.');
    } catch (error: any) {
      notifyError(String(error?.message || 'Не удалось открыть изображение.'));
    }
  }

  const loadByCameraId = useCallback(async (
    targetMode: CameraSnapshotMode = snapshotMode,
    force = false
  ) => {
    if (!cameraId) return;

    const access = { canViewStoredSnapshots, canViewLiveSnapshot };
    if (!canViewCameraSnapshotMode(targetMode, access)) {
      setLoadingSnapshot(false);
      setSnapshotError('Недостаточно прав для просмотра этого варианта снимка.');
      const fallbackMode = defaultCameraSnapshotMode(access);
      if (canViewCameraSnapshotMode(fallbackMode, access)) {
        setSnapshotMode(fallbackMode);
      }
      return;
    }

    const key = snapshotCacheKey(cameraId, targetMode);
    const cached = snapshotCacheRef.current.get(key);
    if (cached && !force) {
      setLoadingSnapshot(false);
      setSnapshotError(undefined);
      if (image?.url !== cached.url || imageCameraId !== cameraId) {
        setImage(cached, cameraId, { revokePrevious: customImageUrl.current === image?.url });
        customImageUrl.current = undefined;
        fitToView(cached);
      }
      return;
    }

    setLoadingSnapshot(true);
    setSnapshotError(undefined);
    try {
      apiConfig.set(apiBase, effectiveToken);

      let request = snapshotRequestsRef.current.get(key);
      if (!request) {
        const cacheGeneration = snapshotCacheGenerationRef.current;
        request = api.getSnapshot(parseInt(cameraId, 10), targetMode).then(async snap => {
          if (!snap?.image_url) {
            throw new Error('API не вернул изображение для этой камеры.');
          }

          try {
            const loadedImage = await loadImage(snap.image_url);
            if (cacheGeneration !== snapshotCacheGenerationRef.current) {
              revokeImage(loadedImage);
              const cancellation = new Error('Snapshot request cancelled');
              cancellation.name = 'AbortError';
              throw cancellation;
            }
            const previous = snapshotCacheRef.current.get(key);
            if (previous?.url !== loadedImage.url) {
              revokeImage(previous);
            }
            snapshotCacheRef.current.set(key, loadedImage);
            return loadedImage;
          } catch (error) {
            revokeImage({ url: snap.image_url });
            throw error;
          }
        }).finally(() => {
          if (snapshotRequestsRef.current.get(key) === request) {
            snapshotRequestsRef.current.delete(key);
          }
        });
        snapshotRequestsRef.current.set(key, request);
      }

      const img = await request;
      if (
        useStore.getState().viewMode === 'labeler'
        && useStore.getState().cameraId === cameraId
        && activeSnapshotModeRef.current === targetMode
      ) {
        setImage(img, cameraId, { revokePrevious: customImageUrl.current === useStore.getState().image?.url });
        customImageUrl.current = undefined;
        fitToView(img);
      }
    } catch (error: any) {
      console.error('Error loading snapshot:', error);
      if (
        error?.name !== 'AbortError'
        && useStore.getState().viewMode === 'labeler'
        && useStore.getState().cameraId === cameraId
        && activeSnapshotModeRef.current === targetMode
      ) {
        const modeLabel = CAMERA_SNAPSHOT_MODE_CONTENT[targetMode].label;
        setSnapshotError(
          `Не удалось загрузить «${modeLabel}»: ${String(error?.message || error)}`
        );
      }
    } finally {
      if (
        useStore.getState().viewMode === 'labeler'
        && useStore.getState().cameraId === cameraId
        && activeSnapshotModeRef.current === targetMode
      ) {
        setLoadingSnapshot(false);
      }
    }
  }, [
    apiBase,
    cameraId,
    canViewLiveSnapshot,
    canViewStoredSnapshots,
    effectiveToken,
    image?.url,
    imageCameraId,
    setImage,
    snapshotMode
  ]);

  function fitToView(img: { naturalWidth: number; naturalHeight: number; url: string }) {
    useStore.getState().setView(1, 0, 0);
  }

  const isLabeler = viewMode === 'labeler';

  async function backToOrigin() {
    if (!await confirmPendingChanges()) return;
    setImage(undefined);
    clearSnapshotCache();
    if (returnHref) {
      setConfirmedHash(returnHref);
      return;
    }
    if (labelerReturnRoute === 'zones') {
      setConfirmedHash(routeHref('zones'));
      return;
    }
    setViewMode('cameras');
    setConfirmedHash(routeHref('cameras', cameraId ? { cameraId } : undefined));
  }

  useEffect(() => {
    if (viewMode === 'labeler' && cameraId && (!image || imageCameraId !== cameraId || lastRequestedMode.current !== snapshotMode)) {
      const timer = setTimeout(() => {
        lastRequestedMode.current = snapshotMode;
        loadByCameraId(snapshotMode);
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [viewMode, cameraId, snapshotMode, loadByCameraId]);

  return (<>
    <div className="topbar labeler-header">
      <div className="labeler-title">
        <h1>Разметка зон</h1>
        <p>{cameraMeta?.title || (cameraId ? `Камера #${cameraId}` : 'Редактирование контура')}</p>
      </div>
      <div className="labeler-header-actions">
        <Button type="button" variant="outline" aria-controls="labeler-zone-panel" aria-expanded={!collapsed}
          onClick={onTogglePanel}><UiIcon name="panel-left" />{collapsed ? 'Показать панель зон' : 'Свернуть панель зон'}</Button>
          {cameraId && (
            <Button variant="outline" onClick={backToOrigin}><UiIcon name="chevron-left" />
              {labelerReturnRoute === 'zones' ? 'Назад к зоне' : 'Назад к камере'}
            </Button>
          )}
      </div>
    </div>
    {isLabeler && <div className="labeler-imagebar">
        <div className="labeler-file-controls">
          <FilePicker accept="image/*" onPick={async (f) => {
            let url: string | undefined;
            try {
              url = URL.createObjectURL(f);
              const img = await loadImage(url);
              if (useStore.getState().cameraId !== cameraId) { URL.revokeObjectURL(url); return; }
              clearSnapshotCache();
              customImageUrl.current = img.url;
              lastRequestedMode.current = snapshotMode;
              setImage(img, cameraId || undefined);
              fitToView(img);
              notifySuccess('Файл изображения открыт.');
            } catch (error: any) { if (url) URL.revokeObjectURL(url); notifyError(String(error?.message || 'Не удалось открыть файл.')); }
          }} />
          <details className="labeler-url-picker"><summary>По ссылке</summary>
            <Field label="Ссылка на изображение"><Input value={imageUrlInput} onChange={e => setImageUrlInput(e.target.value)} placeholder="https://…/frame.jpg" /></Field>
            <Button type="button" onClick={loadImageFromUrl}>Открыть</Button>
          </details>
        </div>
        {cameraId && (
          <div className="labeler-snapshot-controls">
            <CameraSnapshotModeSelector
              value={image && image.url === customImageUrl.current ? undefined : snapshotMode}
              canViewStoredSnapshots={canViewStoredSnapshots}
              canViewLiveSnapshot={canViewLiveSnapshot}
              onChange={mode => { if (mode === snapshotMode) void loadByCameraId(mode, true); else setSnapshotMode(mode); }}
              ariaLabel="Источник кадра для разметки"
              presentation="icons"
            />
            <Button
              variant="ghost"
              title="Обновить кадр" aria-label="Обновить кадр"
              onClick={() => loadByCameraId(snapshotMode, true)}
              disabled={loadingSnapshot}
            >
              <UiIcon name="refresh" />
            </Button>
          </div>
        )}

      {snapshotError && (
        <div className="notice warning labeler-snapshot-error">{snapshotError}</div>
      )}
    </div>}
  </>);
}

async function loadImage(url: string) {
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('Image load error'));
    img.src = url;
  });
  return { url, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
}

function snapshotCacheKey(cameraId: string, mode: CameraSnapshotMode) {
  return `${cameraId}:${mode}`;
}

function revokeImage(image?: { url: string }) {
  if (image?.url.startsWith('blob:')) {
    URL.revokeObjectURL(image.url);
  }
}
