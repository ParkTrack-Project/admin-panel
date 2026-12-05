const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

function loadTypeScript(file, imports = {}) {
  const filename = resolve(__dirname, '../src', file);
  const source = readFileSync(filename, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  const requireStub = name => {
    assert.ok(Object.hasOwn(imports, name), 'Unexpected import ' + name);
    return imports[name];
  };
  compileFunction(outputText, ['exports', 'require'], { filename })(exports, requireStub);
  return exports;
}

const overview = loadTypeScript('dashboard/overview.ts', { '../geometry/zoneGeometry': loadTypeScript('geometry/zoneGeometry.ts') });
const now = Date.parse('2026-12-01T14:00:00Z');
const maxAge = overview.freshnessLimit('10');
const timestamp = minutes => new Date(now - minutes * 60_000).toISOString();
const square = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 5 }, { x: 0, y: 5 }];
const noVertices = Array.from({ length: 4 }, () => ({ x: 0, y: 0 }));
const zone = (id, fields = {}) => ({
  id, camera_id: 7, capacity: 10, occupied: 3, occupancy_updated_at: timestamp(0), is_active: true,
  image_quad: square, points: square.map(({ x, y }) => ({ x, y, longitude: x, latitude: y })),
  ...fields
});

test('occupancy uses fresh active observations, including observed zero', () => {
  const result = overview.overviewOccupancy([
    zone(1, { occupancy_updated_at: timestamp(10), free_count: 7 }),
    zone(2, { occupied: 10 }),
    zone(3, { occupancy_updated_at: timestamp(11), free_count: 9 }),
    zone(4, { is_active: false }),
    zone(5, { occupancy_updated_at: undefined }),
    zone(6, { occupancy_updated_at: 'malformed' }),
    zone(7, { occupancy_updated_at: timestamp(-1) }),
    zone(8, { free_count: 11, occupied: undefined })
  ], now, maxAge);
  assert.deepEqual(result, { free: 7, capacity: 20, observedZones: 2 });
  assert.equal(overview.freshnessLimit('0'), maxAge);
  assert.equal(overview.freshnessLimit('invalid'), maxAge);
});

test('disabled objects stay out of issue counts and the remaining issues have explicit reasons', () => {
  const issues = overview.overviewIssues([
    { camera_id: 7, title: 'Активная', latitude: NaN, longitude: NaN },
    { camera_id: 8, title: 'Отключённая', latitude: NaN, longitude: NaN, is_active: false }
  ], [
    zone(1, { image_quad: noVertices, occupancy_updated_at: timestamp(12) }),
    zone(2),
    zone(3, { is_active: false, image_quad: noVertices, occupancy_updated_at: undefined })
  ], [{ zone_id: 2, status: 'error' }, { zone_id: 3, status: 'error' }], now, maxAge);
  assert.deepEqual(issues.map(({ id, severity }) => [id, severity]), [
    ['zone-health-2', 'critical'],
    ['camera-coords-7', 'warning'],
    ['zone-data-1', 'warning'],
    ['zone-geometry-1', 'warning']
  ]);
});

test('zone normalization retains incomplete geometry and paginates beyond 100 records', async () => {
  const dto = id => ({ zone_id: id, camera_id: 7, capacity: 10, occupied: null, free_count: null, image_polygon: null });
  const queries = [];
  const { listAllZones, mapZoneFromApi } = loadTypeScript('api/zones.ts', {
    './http': {
      buildQuery: fields => '?' + new URLSearchParams(Object.entries(fields).filter(([, value]) => value !== undefined)),
      request: async (_, url) => {
        const query = new URLSearchParams(url.split('?')[1]);
        queries.push(query.get('offset'));
        assert.equal(query.get('partner_id'), '42');
        return query.get('offset') === '0'
          ? { items: Array.from({ length: 100 }, (_, i) => dto(i + 1)) }
          : [dto(101)];
      }
    }
  });
  const incomplete = mapZoneFromApi(dto(1));
  assert.equal(incomplete.geometry, undefined);
  assert.equal(incomplete.occupied, undefined);
  assert.equal(incomplete.free_count, undefined);
  assert.equal((await listAllZones({ partner_id: 42 })).length, 101);
  assert.deepEqual(queries, ['0', '100']);
});

test('changing zone status does not serialize missing geometry or overwrite occupancy', async () => {
  const { zonesApi } = loadTypeScript('api/zones.ts', {
    './http': {
      request: async (method, path, body) => {
        assert.equal(method, 'PUT');
        assert.equal(path, '/zones/42');
        assert.deepEqual(body, { is_active: false });
        return { zone_id: 42, camera_id: 7, capacity: 10, occupied: 3, is_active: false };
      }
    }
  });
  const zone = await zonesApi.update(42, { is_active: false });
  assert.equal(zone.geometry, undefined);
  assert.equal(zone.is_active, false);
  assert.equal(zone.occupied, 3);
});
