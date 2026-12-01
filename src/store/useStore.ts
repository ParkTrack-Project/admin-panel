import { create } from 'zustand';
import {
  ImageMeta,
  ParkingZone,
  PxPoint,
  ToolMode,
  ViewMode,
  GeoPoint,
  Id
} from '@/types';
import { api, Camera } from '@/api/client';
import { listAllZones, zonesApi } from '@/api/zones';
import { changedZoneFields, isMapQuad, mapVertices, zoneHasEdits } from '@/geometry/zoneEdits';
import { isZoneQuad } from '@/geometry/zoneGeometry';
import { useSessionStore } from '@/auth/sessionStore';

let tmpZoneId = -1;
let zoneRead: AbortController | undefined;

function detectDefaultApiBase() {
  const configuredBase = import.meta.env.VITE_API_BASE_URL?.trim();
  if (configuredBase) {
    return configuredBase.replace(/\/+$/, '');
  }

  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://127.0.0.1:8000/api/v1';
    }
  }

  return '/api/v1';
}

const toGeo = (p: PxPoint): GeoPoint => ({ x: p.x, y: p.y, longitude: null, latitude: null });
const revokeImage = (image?: ImageMeta) => {
  if (image?.url.startsWith('blob:')) {
    URL.revokeObjectURL(image.url);
  }
};

type GeometrySnapshot = Pick<State, 'zones' | 'activeZoneId' | 'zoneDraft' | 'redrawZoneId' | 'tool'>;

function geometrySnapshot({ zones, activeZoneId, zoneDraft, redrawZoneId, tool }: State): GeometrySnapshot {
  return { zones, activeZoneId, zoneDraft, redrawZoneId, tool };
}

function restoreGeometry(snapshot: GeometrySnapshot, current: ParkingZone[]): GeometrySnapshot {
  return { ...snapshot, zones: snapshot.zones.map(zone => {
    const edited = current.find(item => item.id === zone.id);
    return edited ? { ...edited, image_quad: zone.image_quad, image_polygon: zone.image_polygon, points: zone.points } : zone;
  }) };
}

type State = {
  apiBase: string;
  token?: string;
  cameraId: string;
  labelerReturnRoute?: 'cameras' | 'zones';
  image?: ImageMeta;
  imageCameraId?: string;
  cameraMeta?: Camera;

  viewMode: ViewMode;
  tool: ToolMode;
  zones: ParkingZone[];
  savedZones: ParkingZone[];
  activeZoneId?: Id;
  redrawZoneId?: Id;
  geometryUndo: GeometrySnapshot[];
  geometryRedo: GeometrySnapshot[];
  hideOtherZones: boolean;

  zoneDraft: PxPoint[] | null;

  scale: number;
  offsetX: number;
  offsetY: number;

  loading: boolean;
  error?: string;
  info?: string;

  setViewMode(mode: ViewMode): void;
  setCamera(id: string): void;
  setLabelerReturnRoute(route?: 'cameras' | 'zones'): void;
  setImage(
    img: ImageMeta | undefined,
    cameraId?: string,
    options?: { revokePrevious?: boolean }
  ): void;

  loadCameraMeta(id: number): Promise<void>;
  saveCamera(id: number, patch: Partial<Camera>): Promise<boolean>;

  setTool(t: ToolMode): void;
  setView(scale: number, offsetX: number, offsetY: number): void;

  selectZone(id?: Id): void;

  loadZones(): Promise<boolean>;

  addZone(replaceId?: Id): void;
  createZoneFromDraft(): void;

  updateZone(id: Id, patch: Partial<ParkingZone>): void;
  recordGeometryEdit(): void;
  undoGeometry(): void;
  redoGeometry(): void;
  discardZoneEdits(): void;
  removeZone(id: Id): Promise<boolean>;
  saveZone(id: Id): Promise<boolean>;

  zoneDraftAddPoint(p: PxPoint): void;
  zoneDraftClear(): void;
};

export const useStore = create<State>((set, get) => ({
  apiBase: detectDefaultApiBase(),
  cameraId: '',
  labelerReturnRoute: 'cameras',
  image: undefined,
  imageCameraId: undefined,
  cameraMeta: undefined,
  viewMode: 'cameras',
  tool: 'select',
  zones: [],
  savedZones: [],
  geometryUndo: [],
  geometryRedo: [],
  hideOtherZones: false,
  zoneDraft: null,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  loading: false,

  setViewMode(mode) { set({ viewMode: mode }); },
  setCamera(id) {
    set((state) => {
      if (state.cameraId === id) {
        return { cameraId: id };
      }
      zoneRead?.abort();
      revokeImage(state.image);
      return {
        cameraId: id,
        image: undefined,
        imageCameraId: undefined,
        cameraMeta: undefined,
        zones: [],
        savedZones: [],
        geometryUndo: [],
        geometryRedo: [],
        redrawZoneId: undefined,
        activeZoneId: undefined,
        zoneDraft: null,
        tool: 'select',
        loading: false,
        error: undefined,
        info: undefined
      };
    });
  },
  setLabelerReturnRoute(route) { set({ labelerReturnRoute: route }); },
  setImage(img, cameraId, options) {
    set((state) => {
      if (
        options?.revokePrevious !== false
        && state.image?.url
        && state.image.url !== img?.url
      ) {
        revokeImage(state.image);
      }
      return {
        image: img,
        imageCameraId: img ? cameraId : undefined
      };
    });
  },

  async loadCameraMeta(id) {
    try {
      const cam = await api.getCamera(id);
      if (get().cameraId === String(id)) set({ cameraMeta: cam });
    } catch (e: any) {
      if (get().cameraId !== String(id) || e?.name === 'AbortError') return;
      set({ error: String(e) });
    }
  },

  async saveCamera(id, patch) {
    set({ loading: true, error: undefined, info: undefined });
    try {
      const updated = await api.updateCamera(id, patch);
      set({ cameraMeta: updated, info: 'camera-updated' });
      return true;
    } catch (e: any) {
      set({ error: String(e) });
      return false;
    } finally {
      set({ loading: false });
    }
  },

  setTool(t) { set({ tool: t }); },
  setView(scale, offsetX, offsetY) { set({ scale, offsetX, offsetY }); },

  selectZone(id) { set({ activeZoneId: id }); },

  async loadZones() {
    const cameraId = get().cameraId;
    const partnerId = useSessionStore.getState().currentPartnerId;
    zoneRead?.abort();
    const controller = new AbortController();
    zoneRead = controller;
    set({ loading: true, error: undefined });
    try {
      const cid = cameraId ? parseInt(cameraId, 10) : undefined;
      const zones = await listAllZones({ camera_id: cid, partner_id: partnerId }, controller.signal);
      if (controller.signal.aborted || get().cameraId !== cameraId || useSessionStore.getState().currentPartnerId !== partnerId) return false;

      if (zones.length === 0) {
        tmpZoneId = -1;
      }

      const state = get();
      const edited = state.zones.filter(zone => zoneHasEdits(zone, state.savedZones));
      const editedIds = new Set(edited.map(zone => zone.id));
      const clean = zones.filter(zone => !editedIds.has(zone.id));
      set({ zones: [...clean, ...edited], savedZones: [...clean, ...state.savedZones.filter(zone => editedIds.has(zone.id))],
        geometryUndo: [], geometryRedo: [] });
      return true;
    } catch (e: any) {
      if (!controller.signal.aborted && get().cameraId === cameraId && e?.name !== 'AbortError') set({ error: String(e) });
      return false;
    } finally {
      if (zoneRead === controller) {
        zoneRead = undefined;
        if (get().cameraId === cameraId) set({ loading: false });
      }
    }
  },


  addZone(redrawZoneId) {
    const state = get();
    if (state.loading || (state.tool === 'drawZone' && state.redrawZoneId === redrawZoneId)) return;
    state.recordGeometryEdit();
    set({ tool: 'drawZone', zoneDraft: [], redrawZoneId });
  },

  createZoneFromDraft() {
    const draft = get().zoneDraft;
    if (!draft || !isZoneQuad(draft)) return;

    const { cameraId, zones, cameraMeta } = get();
    const cid = parseInt(cameraId || '0', 10) || 0;

    const quad = draft;
    const redrawZoneId = get().redrawZoneId;
    if (redrawZoneId !== undefined) {
      get().updateZone(redrawZoneId, { image_quad: quad });
      set({ tool: 'editZone', zoneDraft: null, redrawZoneId: undefined });
      return;
    }

    const z: ParkingZone = {
      id: tmpZoneId--,
      camera_id: cid,
      zone_type: 'standard',
      capacity: 1,
      pay: 0,
      image_quad: quad,
      image_polygon: quad,
      points: quad.map(toGeo) as any,
      partner_id: useSessionStore.getState().currentPartnerId ?? cameraMeta?.partner_id ?? null,
      is_active: true,
      is_private: false,
      is_accessible: false
    };

    set({
      zones: [...zones, z],
      activeZoneId: z.id,
      tool: 'editZone',
      zoneDraft: null
    });
  },

  updateZone(id, patch) {
    if (get().loading) return;
    set((s) => ({
      zones: s.zones.map(z => {
        if (String(z.id) !== String(id)) return z;
        const next = { ...z, ...patch };
        if (patch.image_quad) {
          next.image_polygon = patch.image_quad;
          next.points = next.points.map((point, index) => ({ ...point, ...patch.image_quad![index] })) as ParkingZone['points'];
        }
        return next;
      })
    }));
  },

  recordGeometryEdit() {
    const state = get();
    if (state.loading) return;
    set({ geometryUndo: [...state.geometryUndo.slice(-79), geometrySnapshot(state)], geometryRedo: [] });
  },

  undoGeometry() {
    const state = get();
    const previous = state.geometryUndo.at(-1);
    if (!previous || state.loading) return;
    set({ ...restoreGeometry(previous, state.zones), geometryUndo: state.geometryUndo.slice(0, -1),
      geometryRedo: [...state.geometryRedo, geometrySnapshot(state)] });
  },

  redoGeometry() {
    const state = get();
    const next = state.geometryRedo.at(-1);
    if (!next || state.loading) return;
    set({ ...restoreGeometry(next, state.zones), geometryRedo: state.geometryRedo.slice(0, -1),
      geometryUndo: [...state.geometryUndo, geometrySnapshot(state)] });
  },

  discardZoneEdits() {
    set(state => ({ zones: state.savedZones, zoneDraft: null, redrawZoneId: undefined, activeZoneId: undefined,
      geometryUndo: [], geometryRedo: [], tool: 'select' }));
  },

  async removeZone(id) {
    set({ loading: true, error: undefined, info: undefined });
    try {
      const isPersisted = (typeof id === 'number' && id > 0) || typeof id === 'string';
      if (isPersisted) await api.deleteZone(id);

      set((s) => {
        const nextZones = s.zones.filter(z => String(z.id) !== String(id));

        if (nextZones.length === 0) {
          tmpZoneId = -1;
        }

        return {
          zones: nextZones,
          savedZones: s.savedZones.filter(zone => String(zone.id) !== String(id)),
          geometryUndo: [], geometryRedo: [],
          activeZoneId: String(s.activeZoneId) === String(id) ? undefined : s.activeZoneId
        };
      });
      set({ info: 'zone-deleted' });
      return true;
    } catch (e: any) {
      set({ error: String(e) });
      return false;
    } finally {
      set({ loading: false });
    }
  },

  async saveZone(id) {
    const state = get();
    const current = state.zones.find(zone => zone.id === id);
    if (state.loading || !current) return false;
    const saved = state.savedZones.find(zone => zone.id === id);
    const changes = saved && changedZoneFields(current, saved);
    const reject = (error: string) => { set({ error }); return false; };
    if (state.redrawZoneId === id || (!saved || changes?.frameChanged) && !isZoneQuad(current.image_quad)) {
      return reject('На кадре нужны четыре вершины выпуклого контура.');
    }
    if ((!saved || changes?.mapChanged) && !isMapQuad(mapVertices(current))) {
      return reject('На карте нужны четыре вершины выпуклого контура.');
    }
    if ((!saved || changes?.patch.capacity !== undefined) && (!Number.isSafeInteger(current.capacity) || current.capacity < 1)) {
      return reject('Вместимость должна быть целым числом не меньше 1.');
    }
    if ((!saved || changes?.patch.pay !== undefined) && (!Number.isSafeInteger(current.pay) || current.pay < 0)) {
      return reject('Цена должна быть целым неотрицательным числом.');
    }
    if (changes && !Object.keys(changes.patch).length) return true;

    set({ loading: true, info: undefined, error: undefined });
    try {
      const updated = changes ? await zonesApi.update(id, changes.patch)
        : { ...current, id: (await zonesApi.create(current)).zone_id };
      if (get().cameraId !== state.cameraId || get().savedZones !== state.savedZones) return false;
      set(s => ({
        zones: s.zones.map(zone => zone.id === id ? updated : zone),
        savedZones: [...s.savedZones.filter(zone => zone.id !== id), updated],
        activeZoneId: s.activeZoneId === id ? updated.id : s.activeZoneId,
        geometryUndo: [], geometryRedo: [], info: changes ? 'zone-updated' : 'zone-created'
      }));
      return true;
    } catch (e: any) {
      console.error('saveZone error:', e);
      if (get().cameraId === state.cameraId) set({ error: String(e?.message || e) });
      return false;
    } finally {
      if (get().cameraId === state.cameraId) set({ loading: false });
    }
  },

  zoneDraftAddPoint(p) {
    const state = get();
    if (state.loading || state.tool !== 'drawZone' || (state.zoneDraft?.length ?? 0) >= 4) return;
    state.recordGeometryEdit();
    set({ zoneDraft: [...(state.zoneDraft ?? []), p] });
    get().createZoneFromDraft();
  },
  zoneDraftClear() {
    if (get().zoneDraft === null) return;
    get().recordGeometryEdit();
    set({ zoneDraft: null, redrawZoneId: undefined, tool: 'select' });
  }
}));
