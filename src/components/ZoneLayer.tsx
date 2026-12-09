import { useStore } from '@/store/useStore';
import { memo, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Group, Line, Circle, Rect } from 'react-konva';
import { isZoneQuad } from '@/geometry/zoneGeometry';
import { useSessionStore } from '@/auth/sessionStore';
import type { PxPoint } from '@/types';

export default memo(function ZoneLayer({ keyboardCursor }: { keyboardCursor?: PxPoint }) {
  const {
    zones, image, activeZoneId, selectZone, updateZone, tool,
    zoneDraft, zoneDraftAddPoint, recordGeometryEdit, hideOtherZones, scale, loading, activeVertexIndex, selectVertex
  } = useStore(useShallow(state => ({
    zones: state.zones, image: state.image, activeZoneId: state.activeZoneId, selectZone: state.selectZone,
    updateZone: state.updateZone, tool: state.tool, zoneDraft: state.zoneDraft, zoneDraftAddPoint: state.zoneDraftAddPoint,
    recordGeometryEdit: state.recordGeometryEdit, hideOtherZones: state.hideOtherZones, scale: state.scale, loading: state.loading,
    activeVertexIndex: state.activeVertexIndex, selectVertex: state.selectVertex
  })));
  const canCreate = useSessionStore(state => state.hasPermission('zones.create'));
  const canUpdate = useSessionStore(state => state.hasPermission('zones.update'));
  const redrawZoneId = useStore(state => state.redrawZoneId);

  const W = image?.naturalWidth ?? 0;
  const H = image?.naturalHeight ?? 0;
  const activeZone = zones.find(z => String(z.id) === String(activeZoneId));
  const orderedZones = useMemo(() => [
    ...zones.filter(z => String(z.id) !== String(activeZoneId)),
    ...zones.filter(z => String(z.id) === String(activeZoneId))
  ], [zones, activeZoneId]);

  function onCanvasClick(e: any) {
    const canDraw = redrawZoneId === undefined || Number(redrawZoneId) < 0 ? canCreate : canUpdate;
    if (tool !== 'drawZone' || loading || !canDraw) return;
    const stage = e.target.getStage();
    const pos = stage.getPointerPosition();
    if (!pos) return;
    const imagePos = {
      x: Math.min(W - 1, Math.max(0, (pos.x - stage.x()) / stage.scaleX())),
      y: Math.min(H - 1, Math.max(0, (pos.y - stage.y()) / stage.scaleY()))
    };
    zoneDraftAddPoint(imagePos);
  }

  return (
    <Group>
      {orderedZones.map(z => {
        const active = String(z.id) === String(activeZoneId);
        if ((!active && hideOtherZones) || !isZoneQuad(z.image_quad) && !active) return null;
        const pts = z.image_quad.flatMap(p => [p.x, p.y]);
        const canSelect = tool === 'select';

        return (
          <Group
            key={String(z.id)}
            listening={canSelect}
            onClick={(e) => {
              if (!canSelect) return;
              e.cancelBubble = true;
              selectZone(z.id);
            }}
            onTap={(e) => {
              if (!canSelect) return;
              e.cancelBubble = true;
              selectZone(z.id);
            }}
          >
            <Line
              listening={canSelect}
              points={pts}
              closed
              stroke={active ? '#ff7a45' : '#6aa0ff'}
              strokeWidth={active ? 4 : 2}
              shadowColor={active ? '#ff7a45' : undefined}
              shadowBlur={active ? 12 : 0}
              shadowOpacity={active ? 0.5 : 0}
              fill={active ? 'rgba(255,122,69,0.12)' : 'rgba(106,160,255,0.10)'}
            />
          </Group>
        );
      })}

      {activeZone && tool === 'editZone' && !loading && (Number(activeZone.id) < 0 ? canCreate : canUpdate) && (
        <Group listening>
          {activeZone.image_quad.map((p,i)=>(
            <Circle
              key={i}
              x={p.x}
              y={p.y}
              radius={(i === activeVertexIndex ? 10 : 7) / scale}
              stroke={i === activeVertexIndex ? '#ffce70' : '#ff7a45'}
              fill="#0b1020"
              strokeWidth={(i === activeVertexIndex ? 3 : 2) / scale}
              hitStrokeWidth={30 / scale}
              draggable
              dragBoundFunc={position => {
                const stage = useStore.getState();
                return { x: Math.min(stage.offsetX + (W - 1) * scale, Math.max(stage.offsetX, position.x)),
                  y: Math.min(stage.offsetY + (H - 1) * scale, Math.max(stage.offsetY, position.y)) };
              }}
              onMouseDown={(e:any)=>{ e.cancelBubble = true; selectVertex(i); }}
              onTouchStart={(e:any)=>{ e.cancelBubble = true; selectVertex(i); }}
              onDragStart={(e:any)=>{
                e.cancelBubble = true;
                recordGeometryEdit();
                e.target.moveToTop();
                e.target.getLayer()?.batchDraw();
              }}
              onDragMove={(e)=>{
                e.cancelBubble = true;
                const {x,y} = e.target.position();
                const next = activeZone.image_quad.map((point,index) => index === i ? { x, y } : point) as typeof activeZone.image_quad;
                updateZone(activeZone.id, { image_quad: next });
              }}
              onDragEnd={(e:any)=>{ e.cancelBubble = true; }}
            />
          ))}
        </Group>
      )}

      {/* Keep this above existing zones so new points can be placed inside them. */}
      {tool === 'drawZone' && W>0 && H>0 && (
        <Rect
          x={0} y={0} width={W} height={H}
          fill="rgba(0,0,0,0.001)"
          onClick={onCanvasClick}
          onTap={onCanvasClick}
        />
      )}

      {tool === 'drawZone' && zoneDraft && zoneDraft.length>0 && (
        <Group listening={false}>
          <Line
            points={zoneDraft.flatMap(p=>[p.x,p.y])}
            closed={false}
            stroke="#cbbdff"
            strokeWidth={2}
            dash={[6,6]}
          />
          {zoneDraft.map((p,i)=>(
            <Circle key={i} x={p.x} y={p.y} radius={(i === activeVertexIndex ? 9 : 4) / scale}
              fill={i === activeVertexIndex ? '#0b1020' : '#cbbdff'} stroke="#cbbdff" strokeWidth={2 / scale} />
          ))}
        </Group>
      )}
      {keyboardCursor && <Group x={keyboardCursor.x} y={keyboardCursor.y} listening={false}>
        <Circle radius={10 / scale} stroke="#0b1020" strokeWidth={5 / scale} />
        <Circle radius={10 / scale} stroke="#fff" strokeWidth={2 / scale} />
        <Line points={[-15 / scale, 0, 15 / scale, 0]} stroke="#0b1020" strokeWidth={4 / scale} />
        <Line points={[0, -15 / scale, 0, 15 / scale]} stroke="#0b1020" strokeWidth={4 / scale} />
        <Line points={[-15 / scale, 0, 15 / scale, 0]} stroke="#fff" strokeWidth={1.5 / scale} />
        <Line points={[0, -15 / scale, 0, 15 / scale]} stroke="#fff" strokeWidth={1.5 / scale} />
      </Group>}
    </Group>
  );
});
