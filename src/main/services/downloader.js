import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const { default: got } = await import('got');
const unzipper = await import('unzipper');

const DEFAULT_SETTINGS = {
  downloadRoot: '',
  concurrency: 4,
  unzipEnabled: true,
  structureTemplate: '{artist}/{title}/{kind}',
  sidecarsEnabled: true,
  strictSSL: true
};

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0',
  Accept: 'application/octet-stream,video/*;q=0.9,audio/*;q=0.8,*/*;q=0.7',
  Connection: 'keep-alive'
};

class DownloadRootError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DownloadRootError';
    this.code = 'DOWNLOAD_ROOT_INVALID';
  }
}

const WINDOWS_RESERVED_RX = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function sanitizeSegment(value, fallback) {
  let str = String(value ?? '').replace(/[\\/:*?"<>|]/g, '_').trim();
  str = str.replace(/[.\s]+$/g, '');
  if (!str) return fallback;
  if (WINDOWS_RESERVED_RX.test(str)) {
    str = `${str}_`;
  }
  return str;
}

function sanitizeFilename(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'download';
  const lastDot = raw.lastIndexOf('.');
  if (lastDot <= 0) return sanitizeSegment(raw, 'download');
  const base = raw.slice(0, lastDot);
  const ext = raw.slice(lastDot + 1);
  const sanitizedBase = sanitizeSegment(base, 'download');
  const sanitizedExt = ext.replace(/[^0-9A-Za-z]/g, '').toLowerCase();
  return sanitizedExt ? `${sanitizedBase}.${sanitizedExt}` : sanitizedBase;
}

function resolveStructureSegments(template, job) {
  const kindLabel = job.isZip ? 'Stems' : 'Files';
  const tokens = {
    artist: sanitizeSegment(job.meta?.artist || 'Unknown Artist', 'Unknown Artist'),
    title: sanitizeSegment(job.meta?.title || `Upload ${job.uploadId || ''}`, 'Untitled'),
    kind: sanitizeSegment(kindLabel, kindLabel)
  };

  const segments = [];
  const trackSegments = [];
  const parts = (template || DEFAULT_SETTINGS.structureTemplate).split('/');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const containsKind = trimmed.includes('{kind}');
    const replaced = trimmed.replace(/\{(artist|title|kind)\}/g, (_, key) => tokens[key] || '');
    const sanitized = sanitizeSegment(replaced, containsKind ? tokens.kind : tokens.title);
    if (!sanitized) continue;
    segments.push(sanitized);
    if (!containsKind) {
      trackSegments.push(sanitized);
    }
  }
  if (!trackSegments.length) {
    trackSegments.push(...segments);
  }
  return { segments, trackSegments };
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function getFileSize(file) {
  try {
    const stats = await fsp.stat(file);
    return stats.size;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

async function assertRootAvailable(root) {
  const result = await validateDownloadRoot(root);
  if (!result.valid) {
    throw new DownloadRootError(result.reason || 'Download folder is invalid');
  }
}

function isDownloadRootError(error) {
  return Boolean(error && (error.code === 'DOWNLOAD_ROOT_INVALID' || error instanceof DownloadRootError));
}

function parseContentRangeTotal(headerValue) {
  if (!headerValue) return null;
  const match = String(headerValue).match(/\/(\d+)$/);
  return match ? Number.parseInt(match[1], 10) : null;
}

async function streamAttempt(url, tmpPath, headers, existingBytes, onProgress, strictSSL) {
  return await new Promise((resolve, reject) => {
    let writeStream = null;
    let settled = false;
    let effectiveExisting = existingBytes;
    let expectedTotal = null;
    let statusCode = null;
    let downloadedBytes = 0;

    const finish = (err, meta) => {
      if (settled) return;
      settled = true;
      if (err) {
        if (writeStream && !writeStream.destroyed) {
          writeStream.destroy();
        }
        reject(err);
      } else {
        resolve(meta);
      }
    };

    const reqStream = got.stream(url, {
      headers,
      timeout: { request: 60000 },
      https: { rejectUnauthorized: strictSSL },
      throwHttpErrors: true
    });

    reqStream.on('response', (response) => {
      statusCode = response.statusCode;
      const contentLengthHeader = response.headers?.['content-length'];
      const contentLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : null;

      if (existingBytes > 0 && statusCode === 200) {
        // Server ignored Range header; restart cleanly instead of appending.
        effectiveExisting = 0;
        expectedTotal = Number.isFinite(contentLength) ? contentLength : null;
      } else if (statusCode === 206) {
        const rangeTotal = parseContentRangeTotal(response.headers?.['content-range']);
        expectedTotal = Number.isFinite(rangeTotal)
          ? rangeTotal
          : (Number.isFinite(contentLength) ? effectiveExisting + contentLength : null);
      } else {
        expectedTotal = Number.isFinite(contentLength) ? effectiveExisting + contentLength : null;
      }

      const flags = effectiveExisting > 0 ? 'a' : 'w';
      writeStream = fs.createWriteStream(tmpPath, { flags });
      writeStream.on('error', (err) => {
        reqStream.destroy();
        finish(err);
      });
      writeStream.on('finish', () => {
        const finalBytes = effectiveExisting + downloadedBytes;
        if (expectedTotal !== null && finalBytes < expectedTotal) {
          finish(new Error(`Incomplete download: received ${finalBytes} of ${expectedTotal} bytes`));
          return;
        }
        finish(null, { statusCode, expectedTotal, finalBytes });
      });

      reqStream.on('data', (chunk) => {
        downloadedBytes += chunk.length;
      });
      reqStream.pipe(writeStream);
    });

    let lastProgressAt = 0;
    reqStream.on('downloadProgress', (progress) => {
      const received = effectiveExisting + progress.transferred;
      const total = expectedTotal ?? (progress.total ? effectiveExisting + progress.total : undefined);
      if (typeof onProgress === 'function') {
        const now = Date.now();
        const percent = total ? Math.min(100, Math.round((received / total) * 100)) : undefined;
        if (percent === 100 || now - lastProgressAt >= 150) {
          lastProgressAt = now;
          onProgress({ received, total, percent });
        }
      }
    });

    reqStream.on('error', (err) => {
      finish(err);
    });
  });
}

async function streamWithResume(url, tmpPath, referer, onProgress, strictSSL = true) {
  let attemptUrl = url;
  let httpFallbackUsed = false;
  let rangeResetUsed = false;
  let existingBytes = await getFileSize(tmpPath);

  while (true) {
    const headers = { ...BROWSER_HEADERS };
    if (referer) headers.Referer = referer;
    if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

    try {
      await streamAttempt(attemptUrl, tmpPath, headers, existingBytes, onProgress, strictSSL);
      break;
    } catch (error) {
      const status = error?.response?.statusCode;

      if (!rangeResetUsed && status === 416 && existingBytes > 0) {
        rangeResetUsed = true;
        await fsp.rm(tmpPath, { force: true });
        existingBytes = 0;
        continue;
      }

      if (!httpFallbackUsed && status === 403 && attemptUrl.startsWith('https://')) {
        httpFallbackUsed = true;
        attemptUrl = `http://${attemptUrl.slice('https://'.length)}`;
        await fsp.rm(tmpPath, { force: true });
        existingBytes = 0;
        continue;
      }

      throw error;
    }
  }

  if (typeof onProgress === 'function') {
    const finalSize = await getFileSize(tmpPath);
    onProgress({ received: finalSize, total: finalSize, percent: 100 });
  }

  return { finalUrl: attemptUrl };
}

async function isValidZipFile(filePath) {
  let handle;
  try {
    handle = await fsp.open(filePath, 'r');
    const buf = Buffer.alloc(4);
    const { bytesRead } = await handle.read(buf, 0, 4, 0);
    if (bytesRead < 4) return false;
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

async function unzipTo(zipPath, targetDir) {
  const validZip = await isValidZipFile(zipPath);
  if (!validZip) {
    throw new Error(`Downloaded file is not a valid ZIP archive: ${path.basename(zipPath)}`);
  }
  await ensureDir(targetDir);
  await pipeline(
    fs.createReadStream(zipPath),
    unzipper.Extract({ path: targetDir })
  );
}

const sidecarLocks = new Map();

async function writeFileAtomic(filePath, content) {
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  await fsp.writeFile(tmpPath, content, 'utf-8');
  await fsp.rename(tmpPath, filePath);
}

async function writeSidecars(trackDir, meta) {
  const prev = sidecarLocks.get(trackDir) || Promise.resolve();
  const task = prev
    .catch(() => {})
    .then(async () => {
      await ensureDir(trackDir);
      const attribution = [
        `Title: ${meta.title || ''}`,
        `Artist: ${meta.artist || ''}`,
        `URL: ${meta.pageUrl || ''}`,
        `License: ${meta.licenseName || ''}`,
        `License URL: ${meta.licenseUrl || ''}`,
        'Downloaded via ccMixter Downloader'
      ].join('\n') + '\n';

      const licenseContent = [meta.licenseName || '', meta.licenseUrl || ''].filter(Boolean).join(' - ') + '\n';

      await writeFileAtomic(path.join(trackDir, 'ATTRIBUTION.txt'), attribution);
      await writeFileAtomic(path.join(trackDir, 'LICENSE.txt'), licenseContent);
    });
  sidecarLocks.set(trackDir, task);
  try {
    await task;
  } finally {
    if (sidecarLocks.get(trackDir) === task) {
      sidecarLocks.delete(trackDir);
    }
  }
}

async function preparePaths(job, settings) {
  const root = settings.downloadRoot || '';
  await assertRootAvailable(root);

  const { segments, trackSegments } = resolveStructureSegments(settings.structureTemplate, job);
  const jobDir = segments.length ? path.join(root, ...segments) : root;
  const trackDir = trackSegments.length ? path.join(root, ...trackSegments) : jobDir;
  const finalPath = path.join(jobDir, sanitizeFilename(job.filename));
  const tmpPath = `${finalPath}.part`;
  return { jobDir, trackDir, finalPath, tmpPath };
}

async function downloadJob(job, settings, onProgress) {
  const paths = await preparePaths(job, settings);
  await ensureDir(paths.jobDir);

  const referer = job.meta?.pageUrl || '';
  await streamWithResume(job.url, paths.tmpPath, referer, onProgress, settings.strictSSL);

  await fsp.rm(paths.finalPath, { force: true });
  await fsp.rename(paths.tmpPath, paths.finalPath);

  if (job.isZip && settings.unzipEnabled) {
    await unzipTo(paths.finalPath, paths.jobDir);
  }

  if (settings.sidecarsEnabled !== false) {
    await writeSidecars(paths.trackDir, job.meta || {});
  }

  return { finalPath: paths.finalPath };
}

export async function validateDownloadRoot(dir) {
  if (!dir) {
    return { valid: false, reason: 'Choose a download folder before starting.' };
  }
  try {
    const stats = await fsp.stat(dir);
    if (!stats.isDirectory()) {
      return { valid: false, reason: 'Download folder is not a directory.' };
    }
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { valid: false, reason: 'Download folder does not exist.' };
    }
    return { valid: false, reason: error.message };
  }

  const probe = path.join(dir, `.ccmixter-probe-${randomUUID()}`);
  try {
    await fsp.writeFile(probe, 'probe');
    await fsp.rm(probe, { force: true });
  } catch (error) {
    return { valid: false, reason: 'Download folder is not writable.' };
  }

  return { valid: true, reason: null };
}

export function createDownloadQueue(initialSettings = {}) {
  const emitter = new EventEmitter();
  const pending = [];
  const inFlightKeys = new Set();
  const pendingKeys = new Set();
  let active = 0;
  let paused = false;
  let settings = { ...DEFAULT_SETTINGS, ...initialSettings };

  function jobKey(job) {
    return job?.id || job?.url || '';
  }

  function setSettings(next) {
    if (!next) return;
    settings = {
      ...settings,
      ...next,
      concurrency: Math.max(1, Number.parseInt(next.concurrency ?? settings.concurrency, 10) || 1),
      unzipEnabled: next.unzipEnabled ?? settings.unzipEnabled,
      structureTemplate: next.structureTemplate ?? settings.structureTemplate,
      sidecarsEnabled: next.sidecarsEnabled ?? settings.sidecarsEnabled,
      strictSSL: next.strictSSL ?? settings.strictSSL,
      downloadRoot: next.downloadRoot ?? settings.downloadRoot
    };
  }

  async function runJob(job) {
    const key = jobKey(job);
    const currentSettings = { ...settings };
    try {
      await downloadJob(job, currentSettings, (progress) => {
        emitter.emit('job-progress', {
          jobId: job.id,
          uploadId: job.uploadId,
          url: job.url,
          filename: job.filename,
          progress
        });
      });
      emitter.emit('job-done', {
        jobId: job.id,
        uploadId: job.uploadId,
        url: job.url,
        filename: job.filename
      });
    } catch (error) {
      if (isDownloadRootError(error)) {
        paused = true;
        // Re-queue so resume retries this job once a valid download root is selected.
        if (key && !pendingKeys.has(key)) {
          pending.unshift(job);
          pendingKeys.add(key);
        }
        emitter.emit('queue-root-invalid', {
          reason: error.message,
          jobId: job.id,
          uploadId: job.uploadId,
          url: job.url
        });
      }
      emitter.emit('job-error', {
        jobId: job.id,
        uploadId: job.uploadId,
        url: job.url,
        filename: job.filename,
        error: error instanceof Error ? error.message : String(error)
      });
    } finally {
      if (key) inFlightKeys.delete(key);
      active -= 1;
      schedule();
    }
  }

  function schedule() {
    if (paused) return;
    while (active < settings.concurrency && pending.length) {
      const nextJob = pending.shift();
      const key = jobKey(nextJob);
      if (key) {
        pendingKeys.delete(key);
        inFlightKeys.add(key);
      }
      active += 1;
      runJob(nextJob);
    }
    if (!pending.length && active === 0) {
      emitter.emit('queue-idle');
    }
  }

  function enqueue(jobs, enqueueSettings = {}) {
    if (!Array.isArray(jobs) || jobs.length === 0) {
      return { enqueued: 0 };
    }
    setSettings(enqueueSettings);
    let enqueued = 0;
    for (const job of jobs) {
      const key = jobKey(job);
      if (!key || pendingKeys.has(key) || inFlightKeys.has(key)) {
        continue;
      }
      pending.push(job);
      pendingKeys.add(key);
      enqueued += 1;
    }
    schedule();
    return { enqueued };
  }

  function pause() {
    paused = true;
    emitter.emit('queue-paused');
  }

  function resume() {
    if (!paused) return;
    paused = false;
    emitter.emit('queue-resumed');
    schedule();
  }

  function configure(next) {
    setSettings(next);
    schedule();
  }

  return Object.assign(emitter, {
    enqueue,
    pause,
    resume,
    configure,
    pendingCount: () => pending.length
  });
}

