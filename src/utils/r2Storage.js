import { randomUUID } from 'crypto';
import path from 'path';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand
} from '@aws-sdk/client-s3';
import { AppError } from './errors.js';

/**
 * Cloudflare R2 storage (S3-compatible).
 * Credentials live in backend/.env only and never leave the server.
 *
 * Public objects (opportunity banners, guide documents) are served from R2_PUBLIC_URL.
 * Private objects (application documents) are stored under the `private/` prefix and are
 * only ever streamed through authenticated API routes; their key/URL is never sent to clients.
 */

// Read lazily: dotenv may load after this module is first imported.
const publicBase = () => (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
const bucket = () => process.env.R2_BUCKET_NAME;

let client = null;

export const isR2Configured = () =>
  Boolean(
    process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    bucket() &&
    publicBase()
  );

const getClient = () => {
  if (!isR2Configured()) {
    throw new AppError('File storage is not configured on the server.', 500);
  }
  if (!client) {
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
      }
    });
  }
  return client;
};

/** Make a filename safe for use inside an object key. */
export const safeFileName = (name = 'file') => {
  const ext = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
  const base = path
    .basename(name, path.extname(name))
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
    .toLowerCase();
  return `${base || 'file'}${ext}`;
};

/** Build a unique key: `<folder>/<uuid>-<safe-filename>`. */
export const buildKey = (folder, originalName) => {
  const cleanFolder = String(folder || 'misc').replace(/[^a-zA-Z0-9/_-]/g, '').replace(/^\/+|\/+$/g, '');
  return `${cleanFolder}/${randomUUID()}-${safeFileName(originalName)}`;
};

export const publicUrlForKey = (key) => `${publicBase()}/${key.split('/').map(encodeURIComponent).join('/')}`;

/**
 * Upload a buffer to R2.
 * @returns {Promise<{ key: string, url: string, size: number, contentType: string }>}
 */
export const uploadBuffer = async ({ buffer, folder, fileName, contentType }) => {
  const key = buildKey(folder, fileName);
  const type = contentType || 'application/octet-stream';
  await getClient().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: buffer,
      ContentType: type,
      ContentLength: buffer.length,
      ContentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(fileName || 'file')}`,
      CacheControl: 'public, max-age=31536000, immutable'
    })
  );
  return { key, url: publicUrlForKey(key), size: buffer.length, contentType: type };
};

/** Upload a multer memory-storage file. */
export const uploadMulterFile = (file, folder) =>
  uploadBuffer({ buffer: file.buffer, folder, fileName: file.originalname, contentType: file.mimetype });

/** Fetch an object (for authenticated streaming of private files). Returns the SDK response; Body is a stream. */
export const getObject = (key) => getClient().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));

/** Delete an object by key. Never throws: a failed cleanup must not break the request. */
export const deleteObject = async (key) => {
  if (!key || !isR2Configured()) return false;
  try {
    await getClient().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    return true;
  } catch (error) {
    console.warn(`R2 delete failed for ${key}:`, error?.message || error);
    return false;
  }
};

/** If `url` points into our public R2 domain, return its object key; otherwise null. */
export const keyFromPublicUrl = (url) => {
  const base = publicBase();
  if (typeof url !== 'string' || !base || !url.startsWith(`${base}/`)) return null;
  try {
    return decodeURIComponent(url.slice(base.length + 1).split('?')[0]);
  } catch {
    return null;
  }
};

/** Delete an object given its public URL (no-op for URLs that are not ours). */
export const deleteByPublicUrl = (url) => {
  const key = keyFromPublicUrl(url);
  return key ? deleteObject(key) : Promise.resolve(false);
};

const DATA_URL_RE = /^data:([a-zA-Z0-9.+/-]+)?(;[^,]*)?,(.*)$/s;

export const isDataUrl = (value) => typeof value === 'string' && value.startsWith('data:');

/** Decode a data: URL into { buffer, contentType }. */
export const decodeDataUrl = (dataUrl) => {
  const match = DATA_URL_RE.exec(dataUrl);
  if (!match) throw new AppError('Invalid embedded file data.', 400);
  const contentType = match[1] || 'application/octet-stream';
  const isBase64 = (match[2] || '').includes(';base64');
  const buffer = isBase64 ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
  return { buffer, contentType };
};
