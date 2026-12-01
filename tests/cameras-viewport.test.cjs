const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const source = readFileSync(`${__dirname}/../src/components/CamerasPage.tsx`, 'utf8');
const viewportEffect = source.match(/useEffect\(\(\) => \{\r?\n    if \(!map\) return;\r?\n    const previous = viewport.current;[\s\S]+?\}, \[map, cameras, selectedId, selectedCamera\]\);/);

test('registry map keeps the manual viewport after refresh and focuses a new selection', () => {
  assert.ok(viewportEffect, 'Camera map viewport effect must be present');
  const { outputText } = ts.transpileModule(viewportEffect[0], {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  });
  const moves = [];
  const viewport = {};
  const map = { setCenter: (point, zoom) => moves.push([point, zoom]) };
  const render = (selectedId, point) => {
    const selectedCamera = { point };
    runInNewContext(outputText, {
      useEffect: effect => effect(),
      viewport, map, selectedId, selectedCamera, cameras: [selectedCamera],
      cameraMapPoint: camera => camera?.point,
      fitYandexMap: (...args) => moves.push(args)
    });
  };
  render(1, [55, 37]);
  render(1, [55.1, 37]);
  assert.equal(moves.length, 1);
  render(2, undefined);
  assert.equal(moves.length, 1);
  render(3, [59, 30]);
  assert.equal(moves.length, 2);
  assert.deepEqual(moves[1], [[59, 30], 17]);
});
