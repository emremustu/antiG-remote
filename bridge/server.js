import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import {
  isAuthorizedHeader,
  isInsideDir,
  saveIncomingFile,
  timingSafeTokenEqual
} from './lib/security.js';

const execFileAsync = promisify(execFile);
const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{1,100}$/;
const CONVERSATION_ID_REGEX = /^[a-zA-Z0-9._:-]{1,128}$/;

export function parseConversationsOutput(rawOutput) {
  const clean = String(rawOutput || '').replace(/\x1b\[[0-9;]*m/g, '');
  const conversations = [];
  const seen = new Set();

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const tableMatch = line.match(
      /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+([\d.]+\s*(?:B|KB|MB|GB))\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(\S+)\s+(.+)$/i
    );
    if (tableMatch) {
      const [, id, size, modified, status, title] = tableMatch;
      if (!seen.has(id)) {
        seen.add(id);
        conversations.push({
          id,
          size: size.trim(),
          modified: modified.trim(),
          status: status.trim(),
          title: title.trim(),
          label: `${title.trim()} (${modified.trim()})`
        });
      }
      continue;
    }

    const uuidOnly = line.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*(.*)$/i);
    if (uuidOnly && !seen.has(uuidOnly[1])) {
      const id = uuidOnly[1];
      const title = (uuidOnly[2] || id).trim();
      seen.add(id);
      conversations.push({ id, title, label: title });
    }
  }

  return conversations.sort((a, b) => (b.modified || '').localeCompare(a.modified || ''));
}

function parseModelsOutput(rawOutput) {
  const clean = String(rawOutput || '').replace(/\x1b\[[0-9;]*m/g, '');
  const models = [];
  const seen = new Set();

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^[-=─│┌┐└┘]+$/.test(line)) continue;
    const firstToken = line.split(/\s+/)[0];
    if (!firstToken || /^(id|name|model|available|models:?)$/i.test(firstToken)) continue;
    if (!MODEL_NAME_REGEX.test(firstToken) || seen.has(firstToken)) continue;
    seen.add(firstToken);
    models.push({ id: firstToken, label: line });
  }
  return models;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

export async function createBridgeServer(customConfig = {}) {
  const API_SECRET = customConfig.secret ?? process.env.AGENT_SECRET;
  const WORKSPACE_DIR = path.resolve(
    customConfig.workspaceDir ?? process.env.WORKSPACE_DIR ?? '/home/agentuser/workspace'
  );
  const INBOX_DIR = path.join(WORKSPACE_DIR, '.agent-inbox');
  const AGY_CMD = customConfig.agyCmd ?? process.env.AGY_CMD ?? 'agy';
  const DISPLAY_ENV = customConfig.display ?? process.env.DISPLAY ?? ':99';
  const ALLOWED_ORIGINS = (customConfig.allowedOrigins ?? process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!API_SECRET || API_SECRET.length < 32) {
    throw new Error('AGENT_SECRET en az 32 karakter olmalidir.');
  }

  fs.mkdirSync(INBOX_DIR, { recursive: true });

  const app = Fastify({ logger: customConfig.logger ?? true });

  await app.register(cors, {
    origin: ALLOWED_ORIGINS.length > 0 ? ALLOWED_ORIGINS : true
  });

  await app.register(websocket);

  await app.register(multipart, {
    limits: {
      fileSize: 50 * 1024 * 1024, // Maksimum 50 MB
      files: 5
    }
  });

  const pwaDir = path.resolve(__dirname, '../pwa');
  if (fs.existsSync(pwaDir)) {
    await app.register(fastifyStatic, {
      root: pwaDir,
      prefix: '/'
    });
  }

  // Healthcheck endpoint (public, no secret info)
  app.get('/health', async () => ({
    status: 'ok',
    service: 'antigravity-bridge'
  }));

  // List available models from `agy models`
  app.get('/models', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }
    try {
      const { stdout } = await execFileAsync(AGY_CMD, ['models'], { timeout: 10000 });
      return { models: parseModelsOutput(stdout) };
    } catch (err) {
      return { models: [], error: err.message };
    }
  });

  // List saved conversations from `agy conversations list`
  app.get('/conversations', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }
    try {
      const { stdout } = await execFileAsync(AGY_CMD, ['conversations', 'list'], {
        cwd: WORKSPACE_DIR,
        timeout: 10000
      });
      return { conversations: parseConversationsOutput(stdout) };
    } catch (err) {
      return { conversations: [], error: err.message };
    }
  });

  // Delete a specific conversation via `agy conversations clean --yes <id>`
  app.delete('/conversations/:id', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }
    const id = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
    if (!id || !CONVERSATION_ID_REGEX.test(id) || id.startsWith('-')) {
      return reply.code(400).send({ error: 'Gecersiz sohbet kimligi.' });
    }
    try {
      const { stdout } = await execFileAsync(AGY_CMD, ['conversations', 'clean', '--yes', id], {
        cwd: WORKSPACE_DIR,
        timeout: 10000
      });
      return { status: 'ok', id, output: stdout.trim() };
    } catch (err) {
      return reply.code(500).send({ error: err.message });
    }
  });

  // Clean old conversations keeping the N most recent
  app.post('/conversations/clean', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }
    const keepRecent = Number(req.body?.keepRecent ?? 5);
    if (!Number.isInteger(keepRecent) || keepRecent < 0 || keepRecent > 100) {
      return reply.code(400).send({ error: 'Gecersiz keepRecent degeri (0-100).' });
    }
    try {
      const { stdout } = await execFileAsync(
        AGY_CMD,
        ['conversations', 'clean', '--yes', '--keep-recent', String(keepRecent)],
        { cwd: WORKSPACE_DIR, timeout: 15000 }
      );
      return { status: 'ok', keepRecent, output: stdout.trim() };
    } catch (err) {
      return reply.code(500).send({ error: err.message });
    }
  });

  // List files in workspace and .agent-inbox (recursive up to depth 3)
  app.get('/files', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }

    const collectFiles = (dir, depth = 0, acc = []) => {
      if (depth > 3 || acc.length >= 200 || !fs.existsSync(dir)) return acc;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (acc.length >= 200) break;
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (dir === WORKSPACE_DIR && entry.name === '.agent-inbox') continue;
          collectFiles(full, depth + 1, acc);
        } else if (entry.isFile()) {
          const stat = fs.statSync(full);
          acc.push({
            name: entry.name,
            relativePath: path.relative(WORKSPACE_DIR, full).replace(/\\/g, '/'),
            size: stat.size,
            mtimeMs: stat.mtimeMs
          });
        }
      }
      return acc;
    };

    return {
      workspace: collectFiles(WORKSPACE_DIR).sort((a, b) => b.mtimeMs - a.mtimeMs),
      inbox: collectFiles(INBOX_DIR).sort((a, b) => b.mtimeMs - a.mtimeMs)
    };
  });

  // Securely download a file from workspace or .agent-inbox
  app.get('/download', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }

    const rel = typeof req.query?.path === 'string' ? req.query.path.trim() : '';
    if (!rel) {
      return reply.code(400).send({ error: 'Dosya yolu gerekli.' });
    }

    const fullPath = path.resolve(WORKSPACE_DIR, rel);
    if (!isInsideDir(WORKSPACE_DIR, fullPath) || fullPath === WORKSPACE_DIR) {
      return reply.code(403).send({ error: 'Gecersiz dosya yolu.' });
    }
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return reply.code(404).send({ error: 'Dosya bulunamadi.' });
    }

    const safeDownloadName = path.basename(fullPath).replace(/["\r\n]/g, '_');
    reply.header('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    reply.type('application/octet-stream');
    return reply.send(fs.createReadStream(fullPath));
  });

  // Upload endpoint for documents & ZIP archives
  app.post('/upload', async (req, reply) => {
    if (!isAuthorizedHeader(req.headers['authorization'], API_SECRET)) {
      return reply.code(401).send({ error: 'Yetkisiz erisim' });
    }

    const parts = req.parts();
    let targetMode = req.query?.target === 'workspace' ? 'workspace' : 'agent';
    const uploadedFiles = [];

    try {
      for await (const part of parts) {
        if (part.type === 'field' && part.fieldname === 'target') {
          targetMode = part.value === 'workspace' ? 'workspace' : 'agent';
        } else if (part.type === 'file') {
          const buffer = await part.toBuffer();
          const info = saveIncomingFile(buffer, part.filename, targetMode, WORKSPACE_DIR, INBOX_DIR);
          uploadedFiles.push(info);
        }
      }
      return { status: 'ok', files: uploadedFiles };
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Live WebSocket bridge for Antigravity CLI (`agy`)
  app.get('/ws', { websocket: true }, (socket, req) => {
    // Support both header-based auth (CLI/native clients) and first-message auth (browser PWA)
    let authenticated = isAuthorizedHeader(req.headers['authorization'], API_SECRET);
    let activeProc = null;

    const sendJson = (payload) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(payload));
      }
    };

    const pingInterval = setInterval(() => {
      if (socket.readyState === 1) {
        socket.ping();
      }
    }, 25000);

    if (authenticated) {
      sendJson({ type: 'auth_ok' });
    }

    // Require auth within 10 seconds if not already authenticated via header
    const authTimer = authenticated
      ? null
      : setTimeout(() => {
          if (!authenticated) {
            sendJson({ type: 'err', data: 'Kimlik dogrulama zaman asimi.' });
            socket.close(1008, 'Yetkisiz erisim');
          }
        }, 10000);

    socket.on('close', () => {
      clearInterval(pingInterval);
      if (authTimer) clearTimeout(authTimer);
      if (activeProc && !activeProc.killed) {
        activeProc.kill('SIGTERM');
      }
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());

        // 1. Handle first-message auth from browser WebSocket
        if (!authenticated) {
          if (msg.type === 'auth' && timingSafeTokenEqual(msg.token, API_SECRET)) {
            authenticated = true;
            if (authTimer) clearTimeout(authTimer);
            sendJson({ type: 'auth_ok' });
          } else {
            sendJson({ type: 'err', data: 'Gecersiz veya eksik erisim anahtari.' });
            socket.close(1008, 'Yetkisiz erisim');
          }
          return;
        }

        // 2. Handle interactive stdin forwarding (e.g. y/n approvals)
        if (msg.type === 'stdin') {
          if (activeProc && !activeProc.killed && activeProc.stdin.writable) {
            activeProc.stdin.write(String(msg.data ?? ''));
          } else {
            sendJson({ type: 'err', data: 'Aktif bir ajan sureci yok.' });
          }
          return;
        }

        // 3. Handle process cancellation
        if (msg.type === 'cancel') {
          if (activeProc && !activeProc.killed) {
            activeProc.kill('SIGTERM');
            sendJson({ type: 'log', data: '\n[Islem kullanici tarafindan durduruldu]\n' });
          }
          return;
        }

        // 4. Handle prompt execution
        const promptText = typeof msg.prompt === 'string' ? msg.prompt.trim() : '';
        if (!promptText) return;

        if (activeProc && !activeProc.killed) {
          sendJson({
            type: 'err',
            data: 'Su anda calisan bir gorev var. Bitmesini bekleyin veya durdurun.'
          });
          return;
        }

        let finalPrompt = promptText;
        if (Array.isArray(msg.attachedFiles) && msg.attachedFiles.length > 0) {
          const validPaths = msg.attachedFiles
            .map((p) => path.resolve(WORKSPACE_DIR, String(p)))
            .filter((full) => isInsideDir(WORKSPACE_DIR, full) && fs.existsSync(full))
            .map((full) => path.relative(WORKSPACE_DIR, full).replace(/\\/g, '/'));

          if (validPaths.length > 0) {
            finalPrompt = `[Eklenen Belgeler: ${validPaths.join(', ')}]\n\n${finalPrompt}`;
          }
        }

        const selectedModel =
          typeof msg.model === 'string' && MODEL_NAME_REGEX.test(msg.model.trim())
            ? msg.model.trim()
            : '';

        const convId = typeof msg.conversationId === 'string' ? msg.conversationId.trim() : '';
        const agyArgs = [];
        if (selectedModel) {
          agyArgs.push('--model', selectedModel);
        }
        if (convId === '__continue__') {
          agyArgs.push('--continue');
        } else if (convId && CONVERSATION_ID_REGEX.test(convId)) {
          agyArgs.push('--conversation', convId);
        }
        agyArgs.push('-p', finalPrompt);

        sendJson({ type: 'start', prompt: promptText, model: selectedModel || undefined });

        const proc = spawn(AGY_CMD, agyArgs, {
          cwd: WORKSPACE_DIR,
          env: { ...process.env, DISPLAY: DISPLAY_ENV }
        });

        activeProc = proc;

        proc.stdout.on('data', (data) => {
          sendJson({ type: 'log', data: data.toString() });
        });

        proc.stderr.on('data', (data) => {
          sendJson({ type: 'err', data: data.toString() });
        });

        proc.on('error', (err) => {
          activeProc = null;
          sendJson({ type: 'err', data: `Ajan baslatilamadi: ${err.message}` });
          sendJson({ type: 'done', code: 1 });
        });

        proc.on('close', (code) => {
          activeProc = null;
          sendJson({ type: 'done', code: code ?? 0 });
        });
      } catch (err) {
        sendJson({ type: 'err', data: `Gecersiz mesaj: ${err.message}` });
      }
    });
  });

  return app;
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8080);
  try {
    const app = await createBridgeServer();
    await app.listen({ port, host });
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}
