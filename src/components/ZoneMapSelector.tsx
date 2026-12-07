import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { useShallow } from 'zustand/react/shallow';
import { useSessionStore } from '@/auth/sessionStore';
import { isMapQuad, mapVertices } from '@/geometry/zoneEdits';
import { GeometryHistory, VertexFields } from './GeometryControls';
import { Button } from './UiKit';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { fitYandexMap, yandexPoint, type YandexPoint } from '@/maps/yandex';
import { useYandexMap } from '@/maps/useYandexMap';
import type { ParkingZone } from '@/types';

export type MapPoint = {
  lat: number;
  lng: number;
};

type ZoneMapOverlay = {
  id: ParkingZone['id'];
  points: MapPoint[];
  isActive?: boolean;
};

function hasCoordinates(latitude?: number | null, longitude?: number | null): latitude is number {
  return typeof latitude === 'number'
    && Number.isFinite(latitude)
    && typeof longitude === 'number'
    && Number.isFinite(longitude);
}

function toYandexPoint(point: MapPoint): YandexPoint {
  return yandexPoint(point.lat, point.lng);
}

function fromYandexPoint(point: YandexPoint): MapPoint {
  return { lat: point[0], lng: point[1] };
}

function zoneGeoPoints(zone: ParkingZone): MapPoint[] | null {
  const points = zone.points
    .filter(point => hasCoordinates(point.latitude, point.longitude))
    .slice(0, 4)
    .map(point => ({ lat: point.latitude!, lng: point.longitude! }));
  const uniqueCoords = new Set(points.map(point => `${point.lat},${point.lng}`));
  return points.length === 4 && uniqueCoords.size > 1 ? points : null;
}

function stopYandexEventPropagation(event: any) {
  if (typeof event?.stopPropagation === 'function') event.stopPropagation();
}

export function YandexZoneGeometryMap({
  center,
  points,
  otherZones,
  fitVersion,
  editable = true,
  onMapClick,
  onPointsCommit,
  onInteractionStart
}: {
  center: YandexPoint;
  points: MapPoint[];
  otherZones: ZoneMapOverlay[];
  fitVersion: number;
  editable?: boolean;
  onMapClick: (point: MapPoint) => void;
  onPointsCommit: (points: MapPoint[]) => void;
  onInteractionStart: () => void;
}) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const pointsRef = useRef(points);
  const { ymaps, map, loading, error } = useYandexMap(mapRef, { center, zoom: 16, syncView: false });

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  useEffect(() => {
    if (!map || points.length > 0) return;
    map.setCenter(center, 16, { duration: 200 });
  }, [map, center, points.length]);

  useEffect(() => {
    const pointsToFit = pointsRef.current;
    if (!map || fitVersion === 0 || pointsToFit.length === 0) return;
    fitYandexMap(map, pointsToFit.map(toYandexPoint), 16);
  }, [map, fitVersion]);

  useEffect(() => {
    if (!map || !editable) return;
    const onClick = (event: any) => {
      const coords = event.get('coords') as YandexPoint | undefined;
      if (!coords) return;
      onMapClick(fromYandexPoint(coords));
    };
    map.events.add('click', onClick);
    return () => {
      map.events.remove('click', onClick);
    };
  }, [map, onMapClick, editable]);

  useEffect(() => {
    if (!ymaps || !map) return;

    const collection = new ymaps.GeoObjectCollection();
    const isComplete = points.length === 4;
    const placemarks: any[] = [];
    let shape: any;
    let dragLine: any;

    const visibleLineCoordinates = (nextPoints: MapPoint[]) => nextPoints.map(toYandexPoint);
    const dragLineCoordinates = (nextPoints: MapPoint[]) => {
      const coordinates = visibleLineCoordinates(nextPoints);
      return isComplete && coordinates.length > 0
        ? [...coordinates, coordinates[0]]
        : coordinates;
    };

    const updateMapGeometryFromDrag = (nextPoints: MapPoint[], source?: any) => {
      const coordinates = visibleLineCoordinates(nextPoints);
      if (shape && shape !== source) {
        shape.geometry.setCoordinates(isComplete ? [coordinates] : coordinates);
      }
      if (dragLine && dragLine !== source) {
        dragLine.geometry.setCoordinates(dragLineCoordinates(nextPoints));
      }
      placemarks.forEach((placemark, index) => {
        if (placemark === source) return;
        const point = nextPoints[index];
        if (point) {
          placemark.geometry.setCoordinates(toYandexPoint(point));
        }
      });
    };

    otherZones.forEach(otherZone => {
      const coordinates = otherZone.points.map(toYandexPoint);
      const polygon = new ymaps.Polygon(
        [coordinates],
        {
          hintContent: `Зона #${String(otherZone.id)}`
        },
        {
          strokeColor: otherZone.isActive === false ? '#9ca3af' : '#0f766e',
          strokeOpacity: 0.72,
          strokeWidth: 2,
          fillColor: otherZone.isActive === false ? '#9ca3af' : '#0f766e',
          fillOpacity: otherZone.isActive === false ? 0.08 : 0.14,
          zIndex: 80,
          interactivityModel: 'default#transparent'
        }
      );
      collection.add(polygon);
    });

    const pointsFromDraggedGeometry = (geoObject: any) => {
      const coordinates = geoObject.geometry.getCoordinates();
      const line = Array.isArray(coordinates?.[0]?.[0])
        ? coordinates[0]
        : coordinates;
      return line
        .slice(0, points.length)
        .map((coordinate: YandexPoint) => fromYandexPoint(coordinate));
    };

    const onDragStart = (event: any) => {
      stopYandexEventPropagation(event);
      onInteractionStart();
      map.behaviors.disable(['drag']);
    };

    const onShapeDrag = (source: any) => {
      const latest = pointsFromDraggedGeometry(source);
      if (latest.length !== points.length) return;
      updateMapGeometryFromDrag(latest, source);
    };

    const onPointDrag = (pointIndex: number, placemark: any) => {
      const latest = points.map(point => ({ ...point }));
      const current = placemark.geometry.getCoordinates() as YandexPoint | undefined;
      if (!current) return;
      latest[pointIndex] = fromYandexPoint(current);
      updateMapGeometryFromDrag(latest, placemark);
    };

    const onShapeDragEnd = (source: any) => {
      const latest = pointsFromDraggedGeometry(source);
      if (latest.length === points.length) {
        updateMapGeometryFromDrag(latest, source);
        onPointsCommit(latest);
      }
      map.behaviors.enable(['drag']);
      onInteractionStart();
    };

    const onPointDragEnd = (pointIndex: number, placemark: any) => {
      const latest = points.map(point => ({ ...point }));
      const current = placemark.geometry.getCoordinates() as YandexPoint | undefined;
      if (current) {
        latest[pointIndex] = fromYandexPoint(current);
        updateMapGeometryFromDrag(latest, placemark);
        onPointsCommit(latest);
      }
      map.behaviors.enable(['drag']);
      onInteractionStart();
    };

    if (points.length >= 2) {
      const coordinates = points.map(toYandexPoint);
      shape = isComplete
        ? new ymaps.Polygon(
          [coordinates],
          {},
          {
            strokeColor: '#ff7a45',
            strokeOpacity: 0.92,
            strokeWidth: 2,
            fillColor: '#ff7a453d',
            fillOpacity: 0.24,
            zIndex: 250,
            draggable: editable
          }
        )
        : new ymaps.Polyline(
          coordinates,
          {},
          {
            strokeColor: '#ff7a45',
            strokeOpacity: 0.92,
            strokeWidth: 2,
            strokeStyle: 'dash',
            zIndex: 250,
            draggable: editable
          }
        );

      dragLine = new ymaps.Polyline(
        dragLineCoordinates(points),
        {},
        {
          strokeColor: '#ff7a45',
          strokeOpacity: 0.01,
          strokeWidth: 22,
          zIndex: 200,
          cursor: 'move',
          draggable: editable
        }
      );

      shape.events.add('dragstart', onDragStart);
      shape.events.add('drag', () => onShapeDrag(shape));
      shape.events.add('dragend', () => onShapeDragEnd(shape));
      dragLine.events.add('dragstart', onDragStart);
      dragLine.events.add('drag', () => onShapeDrag(dragLine));
      dragLine.events.add('dragend', () => onShapeDragEnd(dragLine));
      collection.add(shape);
      collection.add(dragLine);
    }

    points.forEach((point, index) => {
      const placemark = new ymaps.Placemark(
        toYandexPoint(point),
        {
          hintContent: `Точка ${index + 1}`
        },
        {
          preset: 'islands#circleIcon',
          iconColor: '#ffd43b',
          zIndex: 1000,
          zIndexHover: 1100,
          zIndexActive: 1200,
          cursor: 'move',
          draggable: editable
        }
      );

      placemark.events.add('dragstart', onDragStart);
      placemark.events.add('drag', () => onPointDrag(index, placemark));
      placemark.events.add('dragend', () => onPointDragEnd(index, placemark));
      placemarks.push(placemark);
      collection.add(placemark);
    });

    map.geoObjects.add(collection);
    return () => {
      map.behaviors.enable(['drag']);
      map.geoObjects.remove(collection);
    };
  }, [ymaps, map, points, otherZones, onInteractionStart, onMapClick, onPointsCommit, editable]);

  return (
    <div className="yandex-map-host" ref={mapRef}>
      {loading && <div className="map-status-overlay" role="status">Загрузка Яндекс.Карт…</div>}
      {error && <div className="map-status-overlay error" role="alert">{error}</div>}
    </div>
  );
}

export default function ZoneMapSelector({ returnHref }: { returnHref?: string }) {
  const { zones, activeZoneId, cameraMeta, loading, hideOtherZones } = useStore(useShallow(state => ({
    zones: state.zones, activeZoneId: state.activeZoneId, cameraMeta: state.cameraMeta,
    loading: state.loading, hideOtherZones: state.hideOtherZones
  })));
  const state = useStore.getState();
  const zone = zones.find(item => item.id === activeZoneId);
  const canCreate = useSessionStore(session => session.hasPermission('zones.create'));
  const canUpdate = useSessionStore(session => session.hasPermission('zones.update'));
  const editable = Boolean(zone && (Number(zone.id) < 0 ? canCreate : canUpdate));
  const feedback = useFeedbackStore.getState();
  const [fitVersion, setFitVersion] = useState(1);
  const [error, setError] = useState<string>();
  const ignoreClickUntil = useRef(0);
  const points = useMemo(() => zone ? mapVertices(zone).map(({ x, y }) => ({ lng: x, lat: y })) : [], [zone]);
  const center = useMemo(() => {
    if (points[0]) return toYandexPoint(points[0]);
    if (hasCoordinates(cameraMeta?.latitude, cameraMeta?.longitude)) return yandexPoint(cameraMeta.latitude, cameraMeta.longitude);
    return yandexPoint(59.9386, 30.3141);
  }, [points, cameraMeta]);
  const overlays = useMemo<ZoneMapOverlay[]>(() => hideOtherZones ? [] : zones.flatMap(item => {
    if (!zone || item.id === zone.id || item.camera_id !== zone.camera_id) return [];
    const vertices = zoneGeoPoints(item);
    return vertices ? [{ id: item.id, isActive: item.is_active, points: vertices }] : [];
  }), [hideOtherZones, zones, zone]);

  function edit(next: MapPoint[]) {
    if (!zone || !editable || useStore.getState().loading) return;
    state.recordGeometryEdit();
    const vertices = zone.points.map((point, index) => ({
      ...point, latitude: next[index]?.lat ?? null, longitude: next[index]?.lng ?? null
    })) as ParkingZone['points'];
    state.updateZone(zone.id, { points: vertices });
    setError(undefined);
  }

  async function save() {
    if (!zone || !editable || useStore.getState().loading) return;
    if (!await state.saveZone(zone.id)) {
      setError(useStore.getState().error || 'Не удалось сохранить зону.');
      return;
    }
    feedback.success('Зона сохранена.');
    state.setViewMode('labeler');
  }

  return <>
    <aside className="sidebar" aria-label="Редактор геометрии на карте">
      {returnHref && <a href={returnHref}>← К зоне</a>}
      <h3>Геометрия на карте</h3>
      <Button variant="outline" onClick={() => state.setViewMode('labeler')}>К разметке кадра</Button>
      {zone ? <p className="small">{Number(zone.id) < 0 ? 'Новая зона' : `Зона #${zone.id}`}</p>
        : <p className="small" role="status">Сначала выберите зону в списке.</p>}
      {zone && !editable && <p className="small" role="status">Недостаточно прав для редактирования зоны.</p>}
      {editable && <>
        <GeometryHistory enabled />
        <label><input type="checkbox" checked={hideOtherZones} onChange={event => useStore.setState({ hideOtherZones: event.target.checked })} /> Скрыть остальные зоны</label>
        <p className="small" role="status">{points.length === 4 && !isMapQuad(points.map(({ lng, lat }) => ({ x: lng, y: lat })))
          ? 'Контур на карте должен быть выпуклым.' : `Вершины контура (${points.length}/4)`}</p>
        {!loading && <VertexFields map points={points.map(({ lng, lat }) => ({ x: lng, y: lat }))}
          onChange={(index, { x, y }) => {
            const next = [...points];
            next[index] = { lng: x, lat: y };
            edit(next);
            setFitVersion(value => value + 1);
          }} />}
        <div className="labeler-action-stack">
          <Button disabled={loading} onClick={save}>Сохранить зону</Button>
          <Button variant="ghost" disabled={loading || !points.length} onClick={() => edit([])}>Сбросить контур</Button>
          <Button variant="ghost" disabled={!points.length} onClick={() => setFitVersion(value => value + 1)}>Показать контур целиком</Button>
        </div>
      </>}
      {error && <p className="notice error" role="alert">{error}</p>}
    </aside>
    <div className="canvas">
      <YandexZoneGeometryMap center={center} points={points} otherZones={overlays} fitVersion={fitVersion}
        editable={editable && !loading}
        onMapClick={point => {
          if (Date.now() >= ignoreClickUntil.current && points.length < 4) edit([...points, point]);
        }}
        onPointsCommit={edit}
        onInteractionStart={() => { ignoreClickUntil.current = Date.now() + 350; }} />
    </div>
  </>;
}
