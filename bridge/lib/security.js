import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import AdmZip from 'adm-zip';

const DEFAULT_MAX_UNCOMPRESSED = 200 * 1024 * 1024; // 200 MB
const DEFAULT_MAX_ENTRIES = 2000;

/**
 * Constant-time token comparison to prevent timing side-channel leaks.
 */
export function timingSafeTokenEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const bufA = Buffer.from(provided, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Extracts and verifies Bearer token from Authorization header.
 */
export function isAuthorizedHeader(authHeader, expectedSecret) {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  return timingSafeTokenEqual(token, expectedSecret);
}

/**
 * Checks whether targetPath resolves strictly inside baseDir (or equals baseDir).
 */
export function isInsideDir(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

/**
 * Sanitizes an incoming filename against path traversal and special characters.
 */
export function sanitizeFilename(filename) {
  const base = path.basename(String(filename || 'dosya'));
  if (!base || base === '.' || base === '..') {
    return 'dosya';
  }
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned === '_') {
    return 'dosya';
  }
  return cleaned;
}

/**
 * Safely extracts a ZIP archive into targetDir with Zip Slip and Zip Bomb protections.
 */
export function safeExtractZip(zipPath, targetDir, options = {}) {
  const maxUncompressed = options.maxUncompressed ?? DEFAULT_MAX_UNCOMPRESSED;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const resolvedTargetDir = path.resolve(targetDir);

  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();

  if (entries.length > maxEntries) {
    throw new Error(`Arsiv izin verilen maksimum dosya sayisini (${maxEntries}) asiyor.`);
  }

  let totalUncompressed = 0;

  for (const entry of entries) {
    // Reject symlinks (Unix mode 0o120000 in upper 16 bits of externalFileAttr)
    const unixMode = (entry.header.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error('Guvenlik ihlali: Arsiv icinde sembolik baglanti (symlink) yasaktir.');
    }

    const entrySize = Number(entry.header.size || 0);
    if (entrySize < 0) {
      throw new Error('Gecersiz arsiv girisi boyutu.');
    }
    totalUncompressed += entrySize;
    if (totalUncompressed > maxUncompressed) {
      throw new Error('Arsiv acildiginda izin verilen boyut sinirini asiyor (Zip Bomb korumasi).');
    }

    const resolvedEntry = path.resolve(resolvedTargetDir, entry.entryName);
    if (!isInsideDir(resolvedTargetDir, resolvedEntry) || resolvedEntry === resolvedTargetDir) {
      if (!entry.isDirectory || resolvedEntry !== resolvedTargetDir) {
        throw new Error('Guvenlik ihlali: Arsiv icinde gecersiz dosya yolu (Zip Slip).');
      }
    }
  }

  zip.extractAllTo(resolvedTargetDir, true);
  return { entriesCount: entries.length, totalUncompressed };
}

/**
 * Saves an uploaded file buffer to either inboxDir ('agent') or workspaceDir ('workspace'),
 * automatically extracting .zip archives safely.
 */
export function saveIncomingFile(buffer, originalName, targetMode, workspaceDir, inboxDir) {
  const mode = targetMode === 'workspace' ? 'workspace' : 'agent';
  const safeName = sanitizeFilename(originalName);
  const baseDest = mode === 'agent' ? inboxDir : workspaceDir;
  const finalName = mode === 'agent' ? `${Date.now()}_${safeName}` : safeName;
  const destPath = path.join(baseDest, finalName);

  if (!isInsideDir(workspaceDir, destPath)) {
    throw new Error('Gecersiz hedef dizin.');
  }

  fs.mkdirSync(baseDest, { recursive: true });
  fs.writeFileSync(destPath, buffer);

  const info = {
    name: finalName,
    target: mode,
    relativePath: path.relative(workspaceDir, destPath).replace(/\\/g, '/'),
    size: buffer.length,
    extracted: false
  };

  if (safeName.toLowerCase().endsWith('.zip')) {
    const folderName = path.parse(finalName).name || 'extracted';
    const extractFolder = path.join(baseDest, folderName);
    if (!isInsideDir(workspaceDir, extractFolder)) {
      throw new Error('Gecersiz cikartma dizini.');
    }
    fs.mkdirSync(extractFolder, { recursive: true });
    const stats = safeExtractZip(destPath, extractFolder);
    info.extracted = true;
    info.extractedPath = path.relative(workspaceDir, extractFolder).replace(/\\/g, '/');
    info.entriesCount = stats.entriesCount;
  }

  return info;
}
