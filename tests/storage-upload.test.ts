import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import sharp from 'sharp';
import { createApiRouter } from '../server.ts';
import {
  resetStorageStateForTesting,
  setSupabaseClientForTesting,
  type SupabaseStorageClientLike,
  UPLOADS_DIR,
} from '../server/storage.ts';
import {
  resetSupabaseClientsForTesting,
  setSupabaseClientsForTesting,
} from '../server/supabase.ts';
import { createMockSupabaseEnvironment } from './helpers/mock-supabase.ts';

interface MockUploadCall {
  objectPath: string;
  body: Buffer;
  options: { contentType: string; upsert: boolean };
}

function createMockStorage(options?: { failOnUploadCall?: number }) {
  const uploads: MockUploadCall[] = [];
  const removed: string[][] = [];
  let uploadCount = 0;

  const client: SupabaseStorageClientLike = {
    storage: {
      from(bucket: string) {
        return {
          async upload(objectPath, body, opts) {
            uploadCount += 1;
            if (options?.failOnUploadCall === uploadCount) {
              return { data: null, error: { message: 'Simulated bucket outage' } };
            }
            uploads.push({ objectPath, body, options: opts });
            return { data: { path: objectPath }, error: null };
          },
          getPublicUrl(objectPath) {
            return {
              data: {
                publicUrl: `https://mock-project.supabase.co/storage/v1/object/public/${bucket}/${objectPath}`,
              },
            };
          },
          async remove(paths) {
            removed.push([...paths]);
            return { data: paths, error: null };
          },
        };
      },
    },
  };

  return { client, uploads, removed };
}

async function makeJpegWithExif(): Promise<Buffer> {
  return sharp({
    create: {
      width: 32,
      height: 32,
      channels: 3,
      background: { r: 200, g: 100, b: 50 },
    },
  })
    .withMetadata({
      exif: {
        IFD0: { Make: 'CivicPulseTestCam' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '16/1 42/1 0/1',
          GPSLongitudeRef: 'E',
          GPSLongitude: '74/1 14/1 0/1',
        },
      },
    })
    .jpeg()
    .toBuffer();
}

async function makePng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 24,
      height: 24,
      channels: 4,
      background: { r: 20, g: 140, b: 220, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
}

async function makeWebp(): Promise<Buffer> {
  return sharp({
    create: {
      width: 24,
      height: 24,
      channels: 3,
      background: { r: 40, g: 180, b: 90 },
    },
  })
    .webp()
    .toBuffer();
}

async function postReport(
  baseUrl: string,
  fields: Record<string, string>,
  files: Array<{ name: string; filename: string; contentType: string; content: Buffer }>
): Promise<{ status: number; body: any }> {
  const formData = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    formData.append(k, v);
  }
  for (const f of files) {
    const blob = new Blob([new Uint8Array(f.content)], { type: f.contentType });
    formData.append(f.name, blob, f.filename);
  }
  const res = await fetch(`${baseUrl}/api/reports`, {
    method: 'POST',
    body: formData,
  });
  const body = await res.json();
  return { status: res.status, body };
}

const VALID_REPORT_FIELDS = {
  description: 'Deep pothole blocking traffic near test junction',
  category: 'pothole',
  lat: '16.705',
  lng: '74.243',
};

describe('POST /api/reports photo storage integration', () => {
  let server: http.Server;
  let baseUrl: string;
  let dbMock: ReturnType<typeof createMockSupabaseEnvironment>;
  const createdLocalFiles: string[] = [];
  const origEnv = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    SUPABASE_BUCKET: process.env.SUPABASE_BUCKET,
  };

  before(async () => {
    const app = express();
    app.use('/api', createApiRouter({ disableRateLimit: true }));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    resetStorageStateForTesting();
    resetSupabaseClientsForTesting();
    dbMock = createMockSupabaseEnvironment();
    setSupabaseClientsForTesting({ admin: dbMock.admin, auth: dbMock.auth });
  });

  afterEach(() => {
    resetStorageStateForTesting();
    resetSupabaseClientsForTesting();
    for (const key of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_BUCKET'] as const) {
      if (origEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = origEnv[key];
      }
    }
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const filePath of createdLocalFiles) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
  });

  it('uploads one valid JPEG photo, strips EXIF GPS, and stores URL and path', async () => {
    const mock = createMockStorage();
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const jpeg = await makeJpegWithExif();
    const inputMeta = await sharp(jpeg).metadata();
    assert(inputMeta.exif, 'Expected fixture JPEG to contain EXIF metadata');

    const { status, body } = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'my-secret-phone-photo.jpg', contentType: 'image/jpeg', content: jpeg },
    ]);

    assert.equal(status, 201);
    assert.equal(mock.uploads.length, 1);

    const uploaded = mock.uploads[0];
    assert.match(uploaded.objectPath, /^reports\/\d{4}\/[0-9a-f-]+\.jpg$/);
    assert.equal(uploaded.objectPath.includes('my-secret-phone-photo'), false);
    assert.equal(uploaded.options.contentType, 'image/jpeg');
    assert.equal(uploaded.options.upsert, false);

    const outputMeta = await sharp(uploaded.body).metadata();
    assert.equal(outputMeta.exif, undefined, 'Expected EXIF metadata to be stripped');

    assert.equal(body.report.image_url, body.report.image_urls[0]);
    assert.equal(body.report.image_urls.length, 1);
    assert.deepEqual(body.report.image_paths, [uploaded.objectPath]);
    assert(body.report.image_url.startsWith('https://mock-project.supabase.co/'));
  });

  it('uploads two valid photos (PNG and WebP) and preserves order', async () => {
    const mock = createMockStorage();
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const [png, webp] = await Promise.all([makePng(), makeWebp()]);
    const { status, body } = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'first.png', contentType: 'image/png', content: png },
      { name: 'image', filename: 'second.webp', contentType: 'image/webp', content: webp },
    ]);

    assert.equal(status, 201);
    assert.equal(mock.uploads.length, 2);
    assert.equal(mock.uploads[0].options.contentType, 'image/png');
    assert.match(mock.uploads[0].objectPath, /\.png$/);
    assert.equal(mock.uploads[1].options.contentType, 'image/webp');
    assert.match(mock.uploads[1].objectPath, /\.webp$/);

    assert.equal(body.report.image_urls.length, 2);
    assert.equal(body.report.image_url, body.report.image_urls[0]);
    assert.deepEqual(body.report.image_paths, [
      mock.uploads[0].objectPath,
      mock.uploads[1].objectPath,
    ]);
  });

  it('rejects three photos with 400 and does not upload or create a report', async () => {
    const mock = createMockStorage();
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const png = await makePng();
    const { status, body } = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: '1.png', contentType: 'image/png', content: png },
      { name: 'image', filename: '2.png', contentType: 'image/png', content: png },
      { name: 'image', filename: '3.png', contentType: 'image/png', content: png },
    ]);

    assert.equal(status, 400);
    assert.equal(body.detail, 'You can attach up to 2 photos.');
    assert.equal(mock.uploads.length, 0);
    assert.equal((dbMock.tables.get('reports') ?? []).length, 0);
  });

  it('rejects a file over 2 MB with 413 and does not upload or create a report', async () => {
    const mock = createMockStorage();
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const oversized = Buffer.alloc(2 * 1024 * 1024 + 1024, 0xff);
    const { status, body } = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'big.jpg', contentType: 'image/jpeg', content: oversized },
    ]);

    assert.equal(status, 413);
    assert.equal(body.detail, 'Each photo must be 2 MB or smaller.');
    assert.equal(mock.uploads.length, 0);
    assert.equal((dbMock.tables.get('reports') ?? []).length, 0);
  });

  it('rejects non-image files (wrong MIME and spoofed magic bytes) with 400', async () => {
    const mock = createMockStorage();
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const textPayload = Buffer.from('not really an image', 'utf8');
    const wrongMime = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'notes.txt', contentType: 'text/plain', content: textPayload },
    ]);
    assert.equal(wrongMime.status, 400);
    assert.equal(wrongMime.body.detail, 'Only JPEG, PNG, and WebP images are supported');

    const spoofedMime = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'fake.jpg', contentType: 'image/jpeg', content: textPayload },
    ]);
    assert.equal(spoofedMime.status, 400);
    assert.equal(spoofedMime.body.detail, 'Only JPEG, PNG, and WebP images are supported');

    assert.equal(mock.uploads.length, 0);
    assert.equal((dbMock.tables.get('reports') ?? []).length, 0);
  });

  it('cleans up earlier uploads and creates no report when a later upload fails', async () => {
    const mock = createMockStorage({ failOnUploadCall: 2 });
    setSupabaseClientForTesting(mock.client, 'civicpulse-photos');

    const [png, webp] = await Promise.all([makePng(), makeWebp()]);
    const { status, body } = await postReport(baseUrl, VALID_REPORT_FIELDS, [
      { name: 'image', filename: 'first.png', contentType: 'image/png', content: png },
      { name: 'image', filename: 'second.webp', contentType: 'image/webp', content: webp },
    ]);

    assert.equal(status, 500);
    assert.equal(body.detail, 'Photo upload failed, please try again.');
    assert.equal(mock.uploads.length, 1);
    assert.equal(mock.removed.length, 1);
    assert.deepEqual(mock.removed[0], [mock.uploads[0].objectPath]);
    assert.equal((dbMock.tables.get('reports') ?? []).length, 0);
  });

  it('falls back to local uploads/ storage with one warning when Supabase storage env vars are missing', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_BUCKET;

    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const png = await makePng();
      const first = await postReport(baseUrl, VALID_REPORT_FIELDS, [
        { name: 'image', filename: 'local1.png', contentType: 'image/png', content: png },
      ]);
      const second = await postReport(baseUrl, VALID_REPORT_FIELDS, [
        { name: 'image', filename: 'local2.png', contentType: 'image/png', content: png },
      ]);

      assert.equal(first.status, 201);
      assert.equal(second.status, 201);
      assert.equal(warnings.length, 1, 'Expected exactly one missing-keys warning');
      assert.match(first.body.report.image_url, /^\/uploads\/report-[0-9a-f-]+\.png$/);
      assert.equal(first.body.report.image_paths.length, 1);

      for (const p of [...first.body.report.image_paths, ...second.body.report.image_paths]) {
        const fullPath = path.join(UPLOADS_DIR, path.basename(p));
        assert.equal(fs.existsSync(fullPath), true);
        createdLocalFiles.push(fullPath);
      }
    } finally {
      console.warn = origWarn;
    }
  });
});
