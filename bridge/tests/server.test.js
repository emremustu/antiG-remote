import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import {
  isInsideDir,
  safeExtractZip,
  sanitizeFilename,
  timingSafeTokenEqual
} from '../lib/security.js';
import { createBridgeServer, parseConversationsOutput } from '../server.js';

const TEST_SECRET = 'a'.repeat(40);

test('sanitizeFilename strips path traversal and unsafe characters', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFilename('rapor (2026).pdf'), 'rapor__2026_.pdf');
  assert.equal(sanitizeFilename('..'), 'dosya');
});

test('isInsideDir blocks sibling prefix bypass', () => {
  const base = path.resolve('/tmp/workspace');
  assert.equal(isInsideDir(base, path.join(base, 'file.txt')), true);
  assert.equal(isInsideDir(base, path.resolve('/tmp/workspace-evil/file.txt')), false);
});

test('timingSafeTokenEqual validates matching and mismatching tokens', () => {
  assert.equal(timingSafeTokenEqual(TEST_SECRET, TEST_SECRET), true);
  assert.equal(timingSafeTokenEqual(TEST_SECRET, 'b'.repeat(40)), false);
  assert.equal(timingSafeTokenEqual('short', TEST_SECRET), false);
});

test('safeExtractZip extracts valid archive and blocks Zip Slip', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-zip-test-'));
  try {
    const validZipPath = path.join(tmpRoot, 'valid.zip');
    const validZip = new AdmZip();
    validZip.addFile('hello.txt', Buffer.from('merhaba dunya'));
    validZip.writeZip(validZipPath);

    const outDir = path.join(tmpRoot, 'out');
    fs.mkdirSync(outDir);
    const stats = safeExtractZip(validZipPath, outDir);
    assert.equal(stats.entriesCount, 1);
    assert.equal(fs.readFileSync(path.join(outDir, 'hello.txt'), 'utf8'), 'merhaba dunya');

    // Zip Slip archive (force raw entryName with traversal)
    const evilZipPath = path.join(tmpRoot, 'evil.zip');
    const evilZip = new AdmZip();
    evilZip.addFile('evil.txt', Buffer.from('bad'));
    evilZip.getEntries()[0].entryName = '../../evil.txt';
    evilZip.writeZip(evilZipPath);

    assert.throws(() => safeExtractZip(evilZipPath, outDir), /Zip Slip/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('parseConversationsOutput parses agy conversations list table', () => {
  const sample = [
    'Saved conversations: 2 (total 2.7 MB)',
    '',
    'ID                                    SIZE      MODIFIED          STATUS  TITLE',
    '4e5ee0db-ea9f-4c1b-88bd-31d3a570edc9  1.7 MB    2026-12-08 23:59  idle    tarayicidan staj arama',
    '931be979-2a23-4aed-85c9-f858c225cdd1  992.0 KB  2026-12-08 22:16  idle    Google Takvim Ders Etkinligi'
  ].join('\n');

  const parsed = parseConversationsOutput(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, '4e5ee0db-ea9f-4c1b-88bd-31d3a570edc9');
  assert.equal(parsed[0].title, 'tarayicidan staj arama');
  assert.equal(parsed[0].modified, '2026-12-08 23:59');
  assert.equal(parsed[1].title, 'Google Takvim Ders Etkinligi');
});

test('Bridge HTTP endpoints: health, static PWA, auth, and upload', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-test-'));
  const app = await createBridgeServer({
    secret: TEST_SECRET,
    workspaceDir: tmpWorkspace,
    logger: false
  });

  try {
    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json().status, 'ok');

    const indexRes = await app.inject({ method: 'GET', url: '/' });
    assert.equal(indexRes.statusCode, 200);
    assert.match(indexRes.body, /Antigravity Remote/);

    const unauthRes = await app.inject({ method: 'GET', url: '/files' });
    assert.equal(unauthRes.statusCode, 401);

    const unauthModelsRes = await app.inject({ method: 'GET', url: '/models' });
    assert.equal(unauthModelsRes.statusCode, 401);

    const unauthConvRes = await app.inject({ method: 'GET', url: '/conversations' });
    assert.equal(unauthConvRes.statusCode, 401);

    const unauthDelConvRes = await app.inject({ method: 'DELETE', url: '/conversations/abc' });
    assert.equal(unauthDelConvRes.statusCode, 401);

    const badDelConvRes = await app.inject({
      method: 'DELETE',
      url: '/conversations/--help',
      headers: { authorization: `Bearer ${TEST_SECRET}` }
    });
    assert.equal(badDelConvRes.statusCode, 400);

    const badCleanRes = await app.inject({
      method: 'POST',
      url: '/conversations/clean',
      headers: {
        authorization: `Bearer ${TEST_SECRET}`,
        'content-type': 'application/json'
      },
      payload: JSON.stringify({ keepRecent: -1 })
    });
    assert.equal(badCleanRes.statusCode, 400);

    const unauthMsgRes = await app.inject({
      method: 'GET',
      url: '/conversations/4e5ee0db-ea9f-4c1b-88bd-31d3a570edc9/messages'
    });
    assert.equal(unauthMsgRes.statusCode, 401);

    const msgRes = await app.inject({
      method: 'GET',
      url: '/conversations/4e5ee0db-ea9f-4c1b-88bd-31d3a570edc9/messages',
      headers: { authorization: `Bearer ${TEST_SECRET}` }
    });
    assert.equal(msgRes.statusCode, 200);
    assert.deepEqual(msgRes.json(), {
      id: '4e5ee0db-ea9f-4c1b-88bd-31d3a570edc9',
      messages: []
    });

    const unauthDlRes = await app.inject({ method: 'GET', url: '/download?path=test.txt' });
    assert.equal(unauthDlRes.statusCode, 401);

    const filesRes = await app.inject({
      method: 'GET',
      url: '/files',
      headers: { authorization: `Bearer ${TEST_SECRET}` }
    });
    assert.equal(filesRes.statusCode, 200);
    assert.deepEqual(filesRes.json(), { workspace: [], inbox: [] });

    // Multipart upload to agent inbox
    const boundary = '----AgyTestBoundary12345';
    const payload = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="target"',
      '',
      'agent',
      `--${boundary}`,
      'Content-Disposition: form-data; name="files"; filename="notlar.txt"',
      'Content-Type: text/plain',
      '',
      'ornek icerik',
      `--${boundary}--`,
      ''
    ].join('\r\n');

    const uploadRes = await app.inject({
      method: 'POST',
      url: '/upload',
      headers: {
        authorization: `Bearer ${TEST_SECRET}`,
        'content-type': `multipart/form-data; boundary=${boundary}`
      },
      payload
    });

    assert.equal(uploadRes.statusCode, 200);
    const body = uploadRes.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.files.length, 1);
    assert.equal(body.files[0].target, 'agent');
    assert.match(body.files[0].relativePath, /^\.agent-inbox\/\d+_notlar\.txt$/);

    // Download uploaded file securely
    const dlRes = await app.inject({
      method: 'GET',
      url: `/download?path=${encodeURIComponent(body.files[0].relativePath)}`,
      headers: { authorization: `Bearer ${TEST_SECRET}` }
    });
    assert.equal(dlRes.statusCode, 200);
    assert.equal(dlRes.body, 'ornek icerik');

    // Block path traversal on download
    const evilDlRes = await app.inject({
      method: 'GET',
      url: '/download?path=../../etc/passwd',
      headers: { authorization: `Bearer ${TEST_SECRET}` }
    });
    assert.equal(evilDlRes.statusCode, 403);
  } finally {
    await app.close();
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});

test('Bridge WebSocket /ws authenticates via first message', async () => {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-ws-live-'));
  const app = await createBridgeServer({
    secret: TEST_SECRET,
    workspaceDir: tmpWorkspace,
    logger: false
  });

  try {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const wsUrl = address.replace(/^http/, 'ws') + '/ws';

    const result = await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('WebSocket auth timeout'));
      }, 4000);

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token: TEST_SECRET }));
      });

      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'auth_ok') {
          clearTimeout(timer);
          ws.close();
          resolve(msg);
        }
      });

      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(result.type, 'auth_ok');
  } finally {
    await app.close();
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
});
