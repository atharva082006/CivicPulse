import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_UPLOAD_PHOTOS = 2;

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MIME_TO_EXT: Record<AllowedImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

export class StorageValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'StorageValidationError';
    this.statusCode = statusCode;
  }
}

export interface UploadInputFile {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export interface UploadedPhoto {
  url: string;
  path: string;
}

interface SupabaseStorageBucketLike {
  upload(
    objectPath: string,
    body: Buffer,
    options: { contentType: string; upsert: boolean }
  ): Promise<{ data: unknown; error: { message?: string } | null }>;
  getPublicUrl(objectPath: string): { data: { publicUrl: string } };
  remove(
    paths: string[]
  ): Promise<{ data: unknown; error: { message?: string } | null }>;
}

export interface SupabaseStorageClientLike {
  storage: {
    from(bucket: string): SupabaseStorageBucketLike;
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';
let overrideClient: SupabaseStorageClientLike | null = null;
let overrideBucket: string | null = null;
let warnedMissingConfig = false;

export function setSupabaseClientForTesting(
  client: SupabaseStorageClientLike | null,
  bucket = 'test-bucket'
): void {
  overrideClient = client;
  overrideBucket = client ? bucket : null;
}

export function resetStorageStateForTesting(): void {
  overrideClient = null;
  overrideBucket = null;
  cachedClient = null;
  cachedKey = '';
  warnedMissingConfig = false;
}

function getSupabaseStorage(): {
  client: SupabaseStorageClientLike;
  bucket: string;
} | null {
  if (overrideClient && overrideBucket) {
    return { client: overrideClient, bucket: overrideBucket };
  }

  const url = process.env.SUPABASE_URL?.trim() ?? '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const bucket = process.env.SUPABASE_BUCKET?.trim() ?? '';

  if (!url || !serviceRoleKey || !bucket) {
    if (!warnedMissingConfig) {
      warnedMissingConfig = true;
      console.warn(
        '[storage] Supabase environment variables (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET) are not all set. Falling back to local uploads/ storage.'
      );
    }
    return null;
  }

  const configKey = `${url}\0${bucket}`;
  if (!cachedClient || cachedKey !== configKey) {
    cachedClient = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedKey = configKey;
  }

  return { client: cachedClient, bucket };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseStorage() !== null;
}

export function detectImageMimeFromBytes(
  buffer: Buffer
): AllowedImageMime | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateImageFile(file: UploadInputFile): AllowedImageMime {
  if (file.size > MAX_UPLOAD_BYTES || file.buffer.length > MAX_UPLOAD_BYTES) {
    throw new StorageValidationError(
      'Each photo must be 2 MB or smaller.',
      413
    );
  }
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw new StorageValidationError(
      'Only JPEG, PNG, and WebP images are supported',
      400
    );
  }
  const detectedMime = detectImageMimeFromBytes(file.buffer);
  if (!detectedMime || detectedMime !== file.mimetype) {
    throw new StorageValidationError(
      'Only JPEG, PNG, and WebP images are supported',
      400
    );
  }
  return detectedMime;
}

export async function stripExifAndReencode(
  buffer: Buffer,
  mimeType: AllowedImageMime
): Promise<Buffer> {
  // Lazy-load sharp so startup memory stays small in constrained containers.
  const { default: sharp } = await import('sharp');
  // sharp drops EXIF/GPS/IPTC/XMP metadata by default unless withMetadata() is called.
  const runEncode = async (quality?: number, palette = false): Promise<Buffer> => {
    const pipeline = sharp(buffer).rotate();
    if (mimeType === 'image/jpeg') {
      return pipeline.jpeg({ quality: quality ?? 82, mozjpeg: true }).toBuffer();
    }
    if (mimeType === 'image/webp') {
      return pipeline.webp({ quality: quality ?? 82 }).toBuffer();
    }
    return pipeline
      .png({ compressionLevel: 9, palette })
      .toBuffer();
  };

  let output: Buffer;
  try {
    if (mimeType === 'image/png') {
      output = await runEncode();
      if (output.length > MAX_UPLOAD_BYTES) {
        output = await runEncode(undefined, true);
      }
    } else {
      output = await runEncode(82);
      for (const q of [70, 55, 40]) {
        if (output.length <= MAX_UPLOAD_BYTES) break;
        output = await runEncode(q);
      }
    }
  } catch {
    throw new StorageValidationError(
      'Only JPEG, PNG, and WebP images are supported',
      400
    );
  }

  if (output.length > MAX_UPLOAD_BYTES) {
    throw new StorageValidationError(
      'Each photo must be 2 MB or smaller.',
      413
    );
  }
  return output;
}

export async function uploadPhoto(
  file: UploadInputFile
): Promise<UploadedPhoto> {
  const mimeType = validateImageFile(file);
  const processedBuffer = await stripExifAndReencode(file.buffer, mimeType);
  const ext = MIME_TO_EXT[mimeType];
  const supabase = getSupabaseStorage();

  if (supabase) {
    const year = new Date().getUTCFullYear();
    const objectPath = `reports/${year}/${crypto.randomUUID()}.${ext}`;
    const bucketRef = supabase.client.storage.from(supabase.bucket);

    const { error } = await bucketRef.upload(objectPath, processedBuffer, {
      contentType: mimeType,
      upsert: false,
    });

    if (error) {
      throw new Error('Photo upload failed, please try again.');
    }

    const { data } = bucketRef.getPublicUrl(objectPath);
    if (!data?.publicUrl) {
      await bucketRef.remove([objectPath]).catch(() => {});
      throw new Error('Photo upload failed, please try again.');
    }

    return {
      url: data.publicUrl,
      path: objectPath,
    };
  }

  // Local fallback when Supabase env vars are missing
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  const filename = `report-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, processedBuffer);
  return {
    url: `/uploads/${filename}`,
    path: filename,
  };
}

export async function deletePhotos(paths: string[]): Promise<void> {
  if (!paths.length) return;

  const supabase = getSupabaseStorage();
  if (supabase) {
    const remotePaths = paths.filter((p) => p && !p.startsWith('/'));
    if (remotePaths.length > 0) {
      const { error } = await supabase.client.storage
        .from(supabase.bucket)
        .remove(remotePaths);
      if (error) {
        console.error('[storage] Failed to remove uploaded photos from bucket.');
      }
    }
    return;
  }

  for (const p of paths) {
    const rawName = path.basename(p || '');
    if (!rawName) continue;
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) continue;
    fs.unlink(resolved, () => {});
  }
}
