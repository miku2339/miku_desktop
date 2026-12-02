import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';

import { Parser } from '../Wallpaper/companion/vendor/libs/mmdparser.module.js';

const source = fs.readFileSync(new URL('../Wallpaper/companion/model-loader.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export async function loadCompanionModel', 'async function loadCompanionModel');

function loadSelection(character, bytes) {
  class LoadingManager {
    itemStart() {}
    itemEnd() { this.onLoad(); }
  }
  class MMDLoader {
    meshBuilder = { build: data => ({ data, userData: {} }) };
  }
  const bindings = {
    THREE: { LoadingManager },
    MMDLoader,
    MMDParser: { Parser },
    globalThis: { crypto: webcrypto },
    applyFaceStyle: (model, options) => { model.faceStyle = options; },
    window: { location: { search: `?character=${character}` } },
    fetch: async () => ({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    })
  };
  const load = Function(...Object.keys(bindings), `${source}\nreturn loadCompanionModel;`)(...Object.values(bindings));
  return load();
}

const v4xPath = process.env.MIKU_V4X_TEST_MODEL_PATH;
test('only the exact author-original PMX shares the built-in V4X profile when imported', { skip: !v4xPath }, async () => {
  const original = fs.readFileSync(v4xPath);
  const changed = Buffer.concat([original, Buffer.from([0])]);
  const [{ model: builtIn }, imported, { model: other }] = await Promise.all([
    loadSelection('tda-v4x', original),
    loadSelection('custom', original),
    loadSelection('custom', changed)
  ]);

  assert.equal(builtIn.userData.isTdaV4X, true);
  assert.equal(imported.url, '../assets/companion-model/custom/miku.pmx');
  assert.equal(imported.model.userData.isTdaV4X, true);
  assert.deepEqual(imported.model.faceStyle, { lowerFaceLift: 0.6 });
  assert.deepEqual(imported.model.data.textures, builtIn.data.textures);
  assert.deepEqual(imported.model.data.materials, builtIn.data.materials);
  assert.equal(other.data.metadata.modelName, builtIn.data.metadata.modelName);
  assert.equal(other.userData.isTdaV4X, undefined);
  assert.equal(other.faceStyle, undefined);
  assert.notDeepEqual(other.data.materials, builtIn.data.materials);
});
