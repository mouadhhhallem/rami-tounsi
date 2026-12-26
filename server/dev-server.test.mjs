import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

async function withServer(env, check) {
  const child = spawn(process.execPath, ['server/dev-server.mjs', '0'], {
    env: { ...process.env, NODE_ENV: 'development', RAMI_DEVTOOLS: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const [chunk] = await once(child.stdout, 'data');
    const origin = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(origin, 'server announces its address');
    await check(origin);
  } finally { child.kill(); }
}

test('development server injects tools only through the development route', async () => {
  await withServer({}, async origin => {
    for (const path of ['/', '/app/']) {
      const response = await fetch(origin + path);
      assert.match(await response.text(), /\/__dev\/bootstrap\.js/);
    }
    assert.equal((await fetch(origin + '/__dev/panel.js')).status, 200);
    assert.equal((await fetch(origin + '/__dev/editor.js')).status, 200);
    for (const path of ['/devtools/panel.js', '/.git/config']) {
      assert.equal((await fetch(origin + path)).status, 404);
    }
    assert.equal((await fetch(origin + '/app/..%2fdevtools/panel.js')).status, 403);
  });
});

test('production and explicit opt-out disable developer tools', async () => {
  for (const env of [{ NODE_ENV: 'production' }, { RAMI_DEVTOOLS: '0' }]) {
    await withServer(env, async origin => {
      assert.doesNotMatch(await (await fetch(origin + '/app/')).text(), /\/__dev\//);
      assert.equal((await fetch(origin + '/__dev/bootstrap.js')).status, 404);
      assert.equal((await fetch(origin + '/devtools/panel.js')).status, 404);
    });
  }
});
