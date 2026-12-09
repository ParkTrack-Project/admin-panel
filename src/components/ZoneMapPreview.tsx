import { useEffect, useMemo, useRef } from 'react';
import { useYandexMap } from '@/maps/useYandexMap';
import { fitYandexMap, yandexPoint } from '@/maps/yandex';
import { Button } from '@/components/UiKit';
import type { PxPoint } from '@/types';

export default function ZoneMapPreview({ rings, onRetry }: { rings: PxPoint[][]; onRetry: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const coordinates = useMemo(() => rings.map(ring => ring.map(({ x, y }) => yandexPoint(y, x))), [rings]);
  const { map, ymaps, loading, error } = useYandexMap(host, { center: coordinates[0][0], zoom: 17, controls: [], syncView: false });

  useEffect(() => {
    if (!map || !ymaps) return;
    map.behaviors.disable(['scrollZoom', 'drag', 'dblClickZoom', 'multiTouch']);
    const polygon = new ymaps.Polygon(coordinates, {}, {
      strokeColor: '#075c3d', strokeWidth: 3, fillColor: '#11a66b60', interactivityModel: 'default#transparent'
    });
    map.geoObjects.add(polygon);
    fitYandexMap(map, coordinates[0], 17);
    return () => map.geoObjects.remove(polygon);
  }, [map, ymaps, coordinates]);

  const points = rings[0];
  const minX = Math.min(...points.map(point => point.x));
  const maxY = Math.max(...points.map(point => point.y));
  const longitudeScale = Math.cos(maxY * Math.PI / 180);
  const extent = Math.max((Math.max(...points.map(point => point.x)) - minX) * longitudeScale,
    maxY - Math.min(...points.map(point => point.y)));
  const outline = rings.map(ring => 'M' + ring.map(({ x, y }) =>
    `${(x - minX) * longitudeScale / extent * 80},${(maxY - y) / extent * 80}`).join(' L') + ' Z').join(' ');

  return <>
    <div className="zone-preview-map">
      <div ref={host} className="zone-readonly-map" role="img" aria-label="Расположение парковочной зоны на карте" aria-hidden={!map} />
      {!map && <div className="zone-preview-placeholder">
        <svg className="zone-schematic" viewBox="-10 -10 100 100" role="img" aria-label="Схема границ зоны, север сверху">
          <path d={outline} fillRule="evenodd" />
        </svg>
      </div>}
    </div>
    {loading && <span className="small" role="status">Загрузка карты…</span>}
    {error && <div className="small"><span role="status">Карта недоступна. Показана схема контура.</span>{' '}
      <Button variant="ghost" onClick={onRetry}>Обновить карту</Button>
    </div>}
  </>;
}
