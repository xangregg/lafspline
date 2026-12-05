// tools/serve.py, the dev server behind npm run serve and the page checks. (Regression: python3 -m http.server's
// backlog of 5 reset connections when the page's modules were requested at once on a busy machine, so the app
// never started and check:ui failed now and then.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 8092; // away from 8000–8002, which the related projects' servers use
const ROUNDS = 50; // bursts
const WIDTH = 60; // simultaneous requests per burst; python3 -m http.server reset about a third of them
const START_TIMEOUT = 5000; // ms
const PATHS = ['/index.html', '/styles.css', '/src/ui/main.js', '/src/core/fit.js'];

const hasPython = spawnSync('python3', ['--version']).status === 0;

function get(path) {
    return new Promise(resolve => {
        const req = http.get({ host: '127.0.0.1', port: PORT, path, agent: false }, res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', e => resolve(e.code));
    });
}

async function waitForServer() {
    const deadline = Date.now() + START_TIMEOUT;
    while (Date.now() < deadline) {
        if (await get('/index.html') === 200)
            return;
        await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('tools/serve.py did not start');
}

test('serve.py: bursts of simultaneous requests are all answered', { skip: !hasPython && 'no python3' }, async () => {
    const server = spawn('python3', ['tools/serve.py', String(PORT)], { stdio: 'ignore' });
    try {
        await waitForServer();
        const outcomes = {};
        for (let r = 0; r < ROUNDS; r++) {
            const codes = await Promise.all(Array.from({ length: WIDTH }, (_, i) => get(PATHS[i % PATHS.length])));
            for (const c of codes)
                outcomes[c] = (outcomes[c] ?? 0) + 1;
        }
        assert.deepEqual(outcomes, { 200: ROUNDS * WIDTH });
    }
    finally {
        server.kill();
    }
});

function put(path, body, headers = {}) {
    return new Promise(resolve => {
        const req = http.request({ host: '127.0.0.1', port: PORT, path, method: 'PUT', agent: false,
            headers: { 'Content-Length': Buffer.byteLength(body), ...headers } }, res => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
        });
        req.on('error', e => resolve(e.code));
        req.end(body);
    });
}

// The server listens on every interface, so its one write (the target editor's save) must refuse everything but
// a target put by a page it served itself.
test('serve.py: a target is saved only from its own page, into targets/ or localdata/targets/, with a matching id',
    { skip: !hasPython && 'no python3' }, async () => {
        // served from an empty directory, so the test writes nothing into the project
        const dir = mkdtempSync(join(tmpdir(), 'lafspline-serve-'));
        const script = fileURLToPath(new URL('../tools/serve.py', import.meta.url));
        const server = spawn('python3', [script, String(PORT)], { stdio: 'ignore', cwd: dir });
        const origin = { Origin: `http://localhost:${PORT}` };
        const target = JSON.stringify({ id: 'nile-flow', reviewed: false, features: [] });
        try {
            const deadline = Date.now() + START_TIMEOUT;
            while (await get('/') !== 200) {
                if (Date.now() > deadline)
                    throw new Error('tools/serve.py did not start');
                await new Promise(r => setTimeout(r, 100));
            }
            assert.equal(await put('/targets/nile-flow.json', target), 403); // no Origin: not a page
            assert.equal(await put('/targets/nile-flow.json', target, { Origin: 'http://example.com' }), 403);
            assert.equal(await put('/index.html', target, origin), 403);
            assert.equal(await put('/targets/../nile-flow.json', target, origin), 403);
            assert.equal(await put('/targets/index.json', '{"id":"index","features":[]}', origin), 403);
            assert.equal(await put('/targets/step.json', target, origin), 400); // the id is another file's
            assert.equal(await put('/targets/nile-flow.json', 'not json', origin), 400);
            assert.equal(await put('/targets/nile-flow.json', '{"id":"nile-flow"}', origin), 400);
            assert.equal(existsSync(join(dir, 'targets')), false);
            assert.equal(await put('/targets/nile-flow.json', target, origin), 204);
            assert.equal(readFileSync(join(dir, 'targets', 'nile-flow.json'), 'utf8'), target);
            assert.deepEqual(JSON.parse(readFileSync(join(dir, 'targets', 'index.json'), 'utf8')), ['nile-flow']);
            // a local data set's target goes beside its data, with an index of its own; nothing else in localdata/
            assert.equal(await put('/localdata/nile-flow.json', target, origin), 403);
            assert.equal(await put('/localdata/targets/sub/nile-flow.json', target, origin), 403);
            assert.equal(await put('/localdata/targets/nile-flow.json', target), 403);
            assert.equal(existsSync(join(dir, 'localdata')), false);
            assert.equal(await put('/localdata/targets/nile-flow.json', target, origin), 204);
            assert.equal(readFileSync(join(dir, 'localdata', 'targets', 'nile-flow.json'), 'utf8'), target);
            assert.deepEqual(JSON.parse(readFileSync(join(dir, 'localdata', 'targets', 'index.json'), 'utf8')),
                ['nile-flow']);
            assert.deepEqual(JSON.parse(readFileSync(join(dir, 'targets', 'index.json'), 'utf8')), ['nile-flow']);
        }
        finally {
            server.kill();
            rmSync(dir, { recursive: true, force: true });
        }
    });
