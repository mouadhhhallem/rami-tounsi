import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validDesign, saveDesign } from './save-design.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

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

test('local saves update project files and notify other tables', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rami-live-design-'));
  let child, stream;
  try {
    await fs.mkdir(path.join(root, 'app'));
    await fs.mkdir(path.join(root, 'server'));
    for (const name of ['dev-server.mjs', 'save-design.mjs']) {
      await fs.copyFile(fileURLToPath(new URL(name, import.meta.url)), path.join(root, 'server', name));
    }
    child = spawn(process.execPath, [path.join(root, 'server/dev-server.mjs'), '0'], {
      env: { ...process.env, NODE_ENV: 'development', RAMI_DEVTOOLS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const [chunk] = await once(child.stdout, 'data');
    const origin = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(origin);
    stream = new AbortController();
    const events = await fetch(origin + '/__dev/design-events', { signal: stream.signal });
    const reader = events.body.getReader();
    await reader.read();
    const payload = { css: '.chip { rotate: 15deg; }', layout, clientId: 'test', config: { visuals: {}, editor: {} } };
    assert.equal((await fetch(origin + '/__dev/save-design', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(payload),
    })).status, 200);
    const event = new TextDecoder().decode((await reader.read()).value);
    assert.match(event, /"clientId":"test"/);
    assert.match(await fs.readFile(path.join(root, 'app/table-design.css'), 'utf8'), /rotate: 15deg/);
  } finally {
    stream?.abort();
    if (child) { child.kill(); if (child.exitCode === null) await once(child, 'exit'); }
    await fs.rm(root, { recursive: true, force: true });
  }
});
