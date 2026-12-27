import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validDesign, saveDesign } from './save-design.mjs';

const layout = { slotCardWidth: 68, slotOverlap: 22, slotGap: 12, backWidth: 44, backSpread: 144, handSpread: 100, handLift: 100 };

test('design saves editable CSS and layout code to the project', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rami-design-'));
  try {
    await fs.mkdir(path.join(root, 'app'));
    await saveDesign(root, { css: '.chip { opacity: .8; }', layout, config: { visuals: {}, editor: {} } });
    assert.match(await fs.readFile(path.join(root, 'app/table-design.css'), 'utf8'), /opacity: .8/);
    const js = await fs.readFile(path.join(root, 'app/table-design.js'), 'utf8');
    assert.match(js, /export default/);
    assert.match(js, /"slotCardWidth": 68/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('rejects external CSS resources and invalid layout values', () => {
  assert.equal(validDesign({ css: '.x { background: url(https://example.com); }', layout }), null);
  assert.equal(validDesign({ css: '', layout: { ...layout, slotCardWidth: 999 } }), null);
});
