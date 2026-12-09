const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(name, dependencies, globals) {
  const exports = {};
  const source = ts.transpileModule(readFileSync(`${__dirname}/../src/api/${name}.ts`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  vm.runInNewContext(source, { exports, require: key => dependencies[key], ...globals });
  return exports;
}

function setup(items = [{ detection_run_id: 42, camera_id: 7 }], detail = {}) {
  const calls = [];
  class ApiRequestError extends Error {}
  const analytics = { analyticsApi: {
    cameraDetections: async (id, query) => {
      calls.push(['list', id, query.limit]);
      return { items };
    },
    detection: async id => {
      calls.push(['detail', id]);
      if (detail instanceof Error) throw detail;
      return { detection_run_id: 42, camera_id: 7, started_at: '2026-10-19T10:00:00Z', ...detail };
    }
  } };
  const artifacts = load('detectionArtifacts', { './analytics': analytics }, { URL, fetch: () => assert.fail('unnecessary binary fetch') });
  const { camerasApi } = load('cameras', {
    './analytics': analytics, './detectionArtifacts': artifacts,
    './http': {
      ApiRequestError,
      requestBlob: async path => {
        calls.push(['live', path]);
        return { blob: 'live-blob', headers: new Map() };
      }
    }
  }, { URL: { createObjectURL: blob => { calls.push(['objectURL', blob]); return 'blob:live'; } } });
  return { api: camerasApi, calls };
}

for (const [mode, field, variant] of [
  ['detection', 'raw_snapshot_url', 'raw'],
  ['annotated', 'annotated_snapshot_url', 'annotated']
]) {
  test(`${mode} uses the exact published list URL even for canonical detections`, async () => {
    const url = `https://storage.example/snapshots/${variant}.jpg?signature=abc%2Fdef&expires=42`;
    const { api, calls } = setup([{ detection_run_id: 42, canonical_detection_run_id: 42, camera_id: 7,
      observed_at: '2026-10-19T10:00:00Z', [field]: url }], new Error('unnecessary details'));
    const result = await api.getSnapshot(7, mode);
    assert.equal(result.image_url, url);
    assert.equal(result.variant, variant);
    assert.equal(result.captured_at, '2026-10-19T10:00:00Z');
    assert.deepEqual(calls, [['list', 7, 1]]);
  });
}

test('missing list URL can use a published detail URL from metadata', async () => {
  const { api, calls } = setup([{ detection_run_id: 3, canonical_detection_run_id: 42, camera_id: 7, has_raw_snapshot: true }], {
    canonical_detection_run_id: 42, raw_snapshot_url: 'https://storage.example/raw.jpg'
  });
  assert.equal((await api.getSnapshot(7, 'detection')).image_url, 'https://storage.example/raw.jpg');
  assert.deepEqual(calls, [['list', 7, 1], ['detail', 42]]);
});

test('annotated does not fall back to raw', async () => {
  const { api } = setup(undefined, { raw_snapshot_url: 'https://s3.example/raw', annotated_snapshot_url: null });
  await assert.rejects(api.getSnapshot(7, 'annotated'), /нет размеченного снимка/);
});

test('obsolete artifact endpoints and invalid URLs are never used', async () => {
  for (const raw_snapshot_url of [null, undefined, '  ', '/api/v1/admin/analytics/detections/42/snapshot?variant=raw',
    'https://api.example/api/v1/admin/analytics/detections/42/snapshot?variant=raw', 'data:image/png;base64,x', 'javascript:void(0)']) {
    const { api, calls } = setup([{ detection_run_id: 42, camera_id: 7, has_raw_snapshot: true, raw_snapshot_url }], { raw_snapshot_url });
    await assert.rejects(api.getSnapshot(7, 'detection'), /нет исходного снимка/);
    assert.deepEqual(calls, [['list', 7, 1], ['detail', 42]]);
  }
});

test('empty list does not request details', async () => {
  const { api, calls } = setup([]);
  await assert.rejects(api.getSnapshot(7, 'detection'), /нет сохранённых распознаваний/);
  assert.deepEqual(calls, [['list', 7, 1]]);
});

test('mismatched camera or detection metadata is rejected', async () => {
  await assert.rejects(setup([{ detection_run_id: 42, camera_id: 8, raw_snapshot_url: 'https://storage.example/raw' }]).api.getSnapshot(7, 'detection'), /другой камеры/);
  for (const detail of [{ camera_id: 8 }, { detection_run_id: 43 }]) {
    await assert.rejects(setup(undefined, detail).api.getSnapshot(7, 'detection'), /другого распознавания/);
  }
});

test('detail HTTP errors propagate', async () => {
  await assert.rejects(setup(undefined, new Error('HTTP 403')).api.getSnapshot(7, 'detection'), /HTTP 403/);
});

test('live uses camera snapshot endpoint and creates only a live object URL', async () => {
  const { api, calls } = setup();
  assert.equal((await api.getSnapshot(7)).image_url, 'blob:live');
  assert.deepEqual(calls, [['live', '/admin/cameras/7/snapshot'], ['objectURL', 'live-blob']]);
});
