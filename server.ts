import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import type { IssueCategory, IssueStatus } from './src/types.ts';
import {
  type AuthenticatedRequest,
  authenticateOptional,
  isOpenRoleSignupEnabled,
  isValidEmail,
  normalizeEmail,
  requireRole,
  validateFullName,
  validatePassword,
  verifyOfficerSignupCode,
} from './server/auth.ts';
import {
  assignIssue,
  confirmIssueAffected,
  createIssueWithReport,
  findCandidateIssuesAndReports,
  getIssueDetail,
  getOfficerAnalytics,
  getProfile,
  getPublicStats,
  listIssues,
  mergeReportIntoIssue,
  updateIssueStatus,
  upsertProfile,
} from './server/db.ts';
import {
  buildIssueTitle,
  findSimilarIssues,
  resolveKolhapurAddressHint,
  shouldMergeReport,
  VALID_CATEGORIES,
  VALID_STATUSES,
} from './server/intelligence.ts';
import {
  ALLOWED_MIME_TYPES,
  deletePhotos,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_PHOTOS,
  StorageValidationError,
  UPLOADS_DIR,
  uploadPhoto,
  validateImageFile,
} from './server/storage.ts';
import {
  assertRequiredSupabaseEnv,
  getAdminClient,
  getAuthClient,
} from './server/supabase.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('Only JPEG, PNG, and WebP images are supported'));
      return;
    }
    cb(null, true);
  },
});

const ALLOWED_ORIGINS = new Set(
  [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:8000',
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
  ].filter((v): v is string => Boolean(v))
);

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.run.app') ||
        parsed.hostname.endsWith('.aistudio.google.com'))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApiRouter(options?: { disableRateLimit?: boolean }): express.Router {
  const router = express.Router();

  router.use(express.json({ limit: '1mb' }));
  router.use(express.urlencoded({ extended: true }));

  const noopLimiter = (_req: Request, _res: Response, next: NextFunction) => next();

  const authRateLimiter = options?.disableRateLimit
    ? noopLimiter
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          detail: 'Too many authentication attempts. Please try again in 15 minutes.',
        },
      });

  const reportRateLimiter = options?.disableRateLimit
    ? noopLimiter
    : rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 30,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          detail: 'Too many report submissions. Please try again shortly.',
        },
      });

  // GET /api/config/public
  router.get('/config/public', (_req: Request, res: Response) => {
    res.json({ open_role_signup: isOpenRoleSignupEnabled() });
  });

  // POST /api/auth/register
  router.post(
    '/auth/register',
    authRateLimiter,
    asyncHandler(async (req: Request, res: Response) => {
      const { name, email, password, role, officerCode } = req.body ?? {};
      const nameError = validateFullName(name);
      if (nameError) {
        res.status(400).json({ detail: nameError });
        return;
      }
      const normalizedEmail = normalizeEmail(email);
      if (!isValidEmail(normalizedEmail)) {
        res.status(400).json({ detail: 'Valid email address is required' });
        return;
      }
      const passwordError = validatePassword(password);
      if (passwordError) {
        res.status(400).json({ detail: passwordError });
        return;
      }

      let assignedRole: 'citizen' | 'officer' | 'admin' = 'citizen';
      if (isOpenRoleSignupEnabled()) {
        // Open demo mode: allow citizen, officer, or admin with no access code; unknown -> citizen.
        if (role === 'officer' || role === 'admin' || role === 'citizen') {
          assignedRole = role;
        }
      } else {
        // Safe default mode: officer requires valid OFFICER_SIGNUP_CODE; admin/unknown -> citizen.
        if (role === 'officer') {
          const codeStatus = verifyOfficerSignupCode(officerCode);
          if (codeStatus === 'disabled') {
            res.status(403).json({ detail: 'Officer sign-up is not enabled.' });
            return;
          }
          if (codeStatus === 'invalid') {
            res.status(403).json({ detail: 'Invalid officer access code.' });
            return;
          }
          assignedRole = 'officer';
        }
      }

      const fullName = String(name).trim();
      const authClient = getAuthClient();
      const { data, error } = await authClient.auth.signUp({
        email: normalizedEmail,
        password: String(password),
        options: {
          data: { full_name: fullName },
        },
      });

      if (error) {
        const msg = (error.message || '').toLowerCase();
        if (
          msg.includes('already registered') ||
          msg.includes('already exists') ||
          msg.includes('duplicate')
        ) {
          res.status(409).json({
            detail: 'An account with this email already exists',
          });
          return;
        }
        res.status(400).json({
          detail: 'Unable to create account with the provided details.',
        });
        return;
      }

      const authUser = data?.user;
      if (!authUser) {
        res.status(500).json({ detail: 'Unable to create account.' });
        return;
      }

      const profile = await upsertProfile({
        id: authUser.id,
        full_name: fullName,
        role: assignedRole,
      });

      const publicUser = {
        id: authUser.id,
        name: profile.full_name,
        email: authUser.email ?? normalizedEmail,
        role: profile.role,
      };

      const session = data.session ?? null;
      if (!session?.access_token) {
        res.status(201).json({
          token: null,
          refresh_token: null,
          expires_at: null,
          confirmation_required: true,
          user: publicUser,
        });
        return;
      }

      res.status(201).json({
        token: session.access_token,
        refresh_token: session.refresh_token ?? null,
        expires_at: session.expires_at ?? null,
        user: publicUser,
      });
    })
  );

  // POST /api/auth/login
  router.post(
    '/auth/login',
    authRateLimiter,
    asyncHandler(async (req: Request, res: Response) => {
      const { email, password } = req.body ?? {};
      const normalizedEmail = normalizeEmail(email);
      if (!normalizedEmail || typeof password !== 'string' || password.length === 0) {
        res.status(400).json({ detail: 'Email and password are required' });
        return;
      }

      const authClient = getAuthClient();
      const { data, error } = await authClient.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error || !data?.session?.access_token || !data?.user) {
        res.status(401).json({ detail: 'Invalid email or password.' });
        return;
      }

      const profile = await getProfile(data.user.id);
      if (!profile) {
        res.status(401).json({ detail: 'Invalid email or password.' });
        return;
      }

      const publicUser = {
        id: data.user.id,
        name: profile.full_name,
        email: data.user.email ?? normalizedEmail,
        role: profile.role,
      };

      res.json({
        token: data.session.access_token,
        refresh_token: data.session.refresh_token ?? null,
        expires_at: data.session.expires_at ?? null,
        user: publicUser,
      });
    })
  );

  // GET /api/auth/me
  router.get(
    '/auth/me',
    requireRole(['citizen', 'officer', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      res.json({ user: req.user });
    }
  );

  // POST /api/auth/refresh
  router.post(
    '/auth/refresh',
    asyncHandler(async (req: Request, res: Response) => {
      const { refresh_token } = req.body ?? {};
      if (typeof refresh_token !== 'string' || refresh_token.trim().length === 0) {
        res.status(400).json({ detail: 'Refresh token is required' });
        return;
      }

      const authClient = getAuthClient();
      const { data, error } = await authClient.auth.refreshSession({
        refresh_token: refresh_token.trim(),
      });

      if (error || !data?.session?.access_token || !data?.user) {
        res.status(401).json({ detail: 'Invalid or expired refresh token' });
        return;
      }

      const profile = await getProfile(data.user.id);
      if (!profile) {
        res.status(401).json({ detail: 'Invalid or expired refresh token' });
        return;
      }

      res.json({
        token: data.session.access_token,
        refresh_token: data.session.refresh_token ?? null,
        expires_at: data.session.expires_at ?? null,
        user: {
          id: data.user.id,
          name: profile.full_name,
          email: data.user.email ?? '',
          role: profile.role,
        },
      });
    })
  );

  // POST /api/auth/logout
  router.post(
    '/auth/logout',
    authenticateOptional,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      if (req.accessToken) {
        try {
          await getAdminClient().auth.admin.signOut(req.accessToken);
        } catch {
          // Ignore sign-out errors so client can always clear local session
        }
      }
      res.json({ ok: true });
    })
  );

  // GET /api/reports/preview?lat=&lng=&category=&description=
  router.get(
    '/reports/preview',
    asyncHandler(async (req: Request, res: Response) => {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ detail: 'Valid numeric lat and lng are required' });
        return;
      }
      const rawCat =
        typeof req.query.category === 'string' ? req.query.category : '';
      const category = VALID_CATEGORIES.includes(rawCat as IssueCategory)
        ? (rawCat as IssueCategory)
        : undefined;
      const description =
        typeof req.query.description === 'string' ? req.query.description : '';

      const { issues, reportsByIssue } = await findCandidateIssuesAndReports({
        lat,
        lng,
        maxDistanceMeters: 650,
        includeResolved: false,
      });

      const matches = findSimilarIssues({
        issues,
        reportsByIssue,
        lat,
        lng,
        category,
        description,
        maxDistanceMeters: 650,
        includeResolved: false,
      });

      res.json({
        similar_issues: matches.map((m) => m.issue),
      });
    })
  );

  // POST /api/reports (multipart: description, category, lat, lng, image optional; auth optional)
  router.post(
    '/reports',
    reportRateLimiter,
    authenticateOptional,
    (req: Request, res: Response, next: NextFunction) => {
      upload.array('image')(req, res, (err) => {
        if (err) {
          if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              detail: 'Each photo must be 2 MB or smaller.',
            });
            return;
          }
          const message =
            err instanceof Error ? err.message : 'Invalid file upload';
          res.status(400).json({ detail: message });
          return;
        }
        const files = Array.isArray(req.files) ? req.files : [];
        if (files.length > MAX_UPLOAD_PHOTOS) {
          res.status(400).json({
            detail: 'You can attach up to 2 photos.',
          });
          return;
        }
        next();
      });
    },
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body ?? {};
      const description =
        typeof body.description === 'string' ? body.description.trim() : '';
      const category = body.category as IssueCategory;
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (description.length < 8) {
        res.status(400).json({
          detail: 'Please provide a description of at least 8 characters',
        });
        return;
      }
      if (!VALID_CATEGORIES.includes(category)) {
        res.status(400).json({
          detail: `Category must be one of: ${VALID_CATEGORIES.join(', ')}`,
        });
        return;
      }
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        res.status(400).json({ detail: 'Valid numeric lat and lng are required' });
        return;
      }

      const files = Array.isArray(req.files) ? req.files : [];
      try {
        for (const f of files) {
          validateImageFile(f);
        }
      } catch (err) {
        if (err instanceof StorageValidationError) {
          res.status(err.statusCode).json({ detail: err.message });
          return;
        }
        res.status(400).json({ detail: 'Only JPEG, PNG, and WebP images are supported' });
        return;
      }

      const imageUrls: string[] = [];
      const uploadedPaths: string[] = [];
      try {
        for (const f of files) {
          const uploaded = await uploadPhoto(f);
          imageUrls.push(uploaded.url);
          uploadedPaths.push(uploaded.path);
        }
      } catch (err) {
        if (uploadedPaths.length > 0) {
          await deletePhotos(uploadedPaths).catch(() => {});
        }
        if (err instanceof StorageValidationError) {
          res.status(err.statusCode).json({ detail: err.message });
          return;
        }
        res.status(500).json({
          detail: 'Photo upload failed, please try again.',
        });
        return;
      }

      const imageUrl = imageUrls[0] ?? null;
      const actorName = req.user?.name ?? 'Citizen Intake';
      const actorUserId = req.user?.id ?? null;

      try {
        const { issues, reportsByIssue } = await findCandidateIssuesAndReports({
          lat,
          lng,
          maxDistanceMeters: 650,
          includeResolved: false,
        });

        const matches = findSimilarIssues({
          issues,
          reportsByIssue,
          lat,
          lng,
          category,
          description,
          maxDistanceMeters: 650,
          includeResolved: false,
        });

        const topCandidate = matches[0];
        const merged = shouldMergeReport(topCandidate, category);

        let result;
        if (merged && topCandidate) {
          result = await mergeReportIntoIssue({
            existingIssue: topCandidate.issue,
            distanceMeters: topCandidate.distanceMeters,
            description,
            category,
            lat,
            lng,
            imageUrl,
            imageUrls,
            imagePaths: uploadedPaths,
            actorName,
            actorUserId,
          });
        } else {
          const addressHint = resolveKolhapurAddressHint(lat, lng);
          const title = buildIssueTitle(category, description, addressHint);
          result = await createIssueWithReport({
            description,
            category,
            lat,
            lng,
            addressHint,
            title,
            imageUrl,
            imageUrls,
            imagePaths: uploadedPaths,
            actorName,
            actorUserId,
          });
        }

        const similarIssues = matches
          .filter((m) => m.issue.id !== result.issue.id)
          .map((m) => m.issue);

        res.status(201).json({
          report: result.report,
          issue: result.issue,
          merged,
          similar_issues: similarIssues,
        });
      } catch (err) {
        if (uploadedPaths.length > 0) {
          await deletePhotos(uploadedPaths).catch(() => {});
        }
        throw err;
      }
    })
  );

  // GET /api/issues?status=&category=&sort=severity|newest|oldest&lat=&lng=&radius_km=
  router.get(
    '/issues',
    asyncHandler(async (req: Request, res: Response) => {
      const statusParam =
        typeof req.query.status === 'string' ? req.query.status.trim() : '';
      let statusFilter: IssueStatus | undefined;
      if (statusParam) {
        if (!VALID_STATUSES.includes(statusParam as IssueStatus)) {
          res.status(400).json({ detail: 'Invalid status filter' });
          return;
        }
        statusFilter = statusParam as IssueStatus;
      }

      const categoryParam =
        typeof req.query.category === 'string' ? req.query.category.trim() : '';
      let categoryFilter: IssueCategory | undefined;
      if (categoryParam) {
        if (!VALID_CATEGORIES.includes(categoryParam as IssueCategory)) {
          res.status(400).json({ detail: 'Invalid category filter' });
          return;
        }
        categoryFilter = categoryParam as IssueCategory;
      }

      let latFilter: number | undefined;
      let lngFilter: number | undefined;
      let radiusFilter: number | undefined;
      const latRaw = req.query.lat;
      const lngRaw = req.query.lng;
      const radiusRaw = req.query.radius_km;
      if (
        latRaw !== undefined &&
        lngRaw !== undefined &&
        radiusRaw !== undefined &&
        latRaw !== '' &&
        lngRaw !== '' &&
        radiusRaw !== ''
      ) {
        const lat = Number(latRaw);
        const lng = Number(lngRaw);
        const radiusKm = Number(radiusRaw);
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          !Number.isFinite(radiusKm) ||
          radiusKm <= 0
        ) {
          res
            .status(400)
            .json({ detail: 'Valid numeric lat, lng, and positive radius_km required' });
          return;
        }
        latFilter = lat;
        lngFilter = lng;
        radiusFilter = radiusKm;
      }

      const sortParam =
        typeof req.query.sort === 'string' ? req.query.sort : 'severity';
      const sort: 'severity' | 'newest' | 'oldest' =
        sortParam === 'newest' || sortParam === 'oldest' ? sortParam : 'severity';

      const items = await listIssues({
        status: statusFilter,
        category: categoryFilter,
        sort,
        lat: latFilter,
        lng: lngFilter,
        radius_km: radiusFilter,
      });

      res.json({
        items,
        total: items.length,
      });
    })
  );

  // GET /api/issues/:id
  router.get(
    '/issues/:id',
    authenticateOptional,
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const detail = await getIssueDetail(req.params.id, req.user?.id);
      if (!detail) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }
      res.json(detail);
    })
  );

  // POST /api/issues/:id/affected
  router.post(
    '/issues/:id/affected',
    requireRole(['citizen', 'officer', 'admin']),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const result = await confirmIssueAffected(req.params.id, req.user!.id);
      if (!result) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }
      res.json(result);
    })
  );

  // PATCH /api/issues/:id/status (officer/admin)
  router.patch(
    '/issues/:id/status',
    requireRole(['officer', 'admin']),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { status, note } = req.body ?? {};
      if (!VALID_STATUSES.includes(status as IssueStatus)) {
        res.status(400).json({
          detail: `Status must be one of: ${VALID_STATUSES.join(', ')}`,
        });
        return;
      }
      const cleanNote =
        typeof note === 'string' && note.trim().length > 0
          ? note.trim()
          : `Status updated to ${status}`;

      const updated = await updateIssueStatus({
        issueId: req.params.id,
        status: status as IssueStatus,
        note: cleanNote,
        actorName: req.user?.name ?? 'Municipal Officer',
        actorUserId: req.user?.id ?? null,
      });
      if (!updated) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }
      res.json({ issue: updated });
    })
  );

  // POST /api/issues/:id/assign (officer/admin)
  router.post(
    '/issues/:id/assign',
    requireRole(['officer', 'admin']),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const { department, assigned_to } = req.body ?? {};
      if (typeof department !== 'string' || department.trim().length < 2) {
        res.status(400).json({ detail: 'Department name is required' });
        return;
      }
      const cleanAssignee =
        typeof assigned_to === 'string' && assigned_to.trim().length > 0
          ? assigned_to.trim()
          : null;

      const updated = await assignIssue({
        issueId: req.params.id,
        department: department.trim(),
        assignedTo: cleanAssignee,
        actorName: req.user?.name ?? 'Municipal Officer',
        actorUserId: req.user?.id ?? null,
      });
      if (!updated) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }
      res.json({ issue: updated });
    })
  );

  // GET /api/stats/public
  router.get(
    '/stats/public',
    asyncHandler(async (_req: Request, res: Response) => {
      const stats = await getPublicStats();
      res.json(stats);
    })
  );

  // GET /api/analytics/officer (officer/admin)
  router.get(
    '/analytics/officer',
    requireRole(['officer', 'admin']),
    asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
      const analytics = await getOfficerAnalytics();
      res.json(analytics);
    })
  );

  // Unknown API routes -> JSON 404
  router.use((_req: Request, res: Response) => {
    res.status(404).json({ detail: 'API endpoint not found' });
  });

  return router;
}

function attachSharedMiddleware(app: express.Express): void {
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by CORS'));
        }
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const rawName = path.basename(req.params.filename || '');
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).json({ detail: 'Forbidden path' });
      return;
    }
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ detail: 'Upload not found' });
      return;
    }
    res.sendFile(resolved);
  });

  app.use('/api', createApiRouter());

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const errObj = err as { type?: string; status?: number; statusCode?: number } | null;
      if (
        errObj?.type === 'entity.too.large' ||
        errObj?.status === 413 ||
        errObj?.statusCode === 413
      ) {
        res.status(413).json({
          detail: 'Photos are too large. Use up to 2 photos of 2 MB each.',
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Internal server error';
      res.status(500).json({ detail: message });
    }
  );
}

export function createApp(): express.Express {
  try {
    assertRequiredSupabaseEnv();
  } catch (err) {
    console.error(
      '[startup]',
      err instanceof Error ? err.message : err
    );
    throw err;
  }

  const app = express();
  app.set('trust proxy', 1);
  attachSharedMiddleware(app);
  return app;
}

async function startServer(): Promise<void> {
  // Require Supabase environment variables before starting — no local JSON fallback.
  assertRequiredSupabaseEnv();

  const app = express();
  app.set('trust proxy', 1);
  attachSharedMiddleware(app);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const mainPort = Number(process.env.PORT) || 3000;
  app.listen(mainPort, '0.0.0.0', () => {
    console.log(`CivicPulse server running on http://0.0.0.0:${mainPort}`);
  });

  // Also expose API on port 8000 in local dev only (single-port in production / Embarko)
  if (!isProd && mainPort !== 8000 && process.env.CIVICPULSE_DISABLE_SECONDARY_PORT !== '1') {
    const apiOnlyApp = express();
    apiOnlyApp.set('trust proxy', 1);
    attachSharedMiddleware(apiOnlyApp);
    const secondary = apiOnlyApp.listen(8000, '0.0.0.0', () => {
      console.log('CivicPulse API also listening on http://localhost:8000/api');
    });
    secondary.on('error', () => {
      // Port 8000 unavailable in environment; mainPort serves /api
    });
  }
}

function isMainModule(): boolean {
  if (process.env.CIVICPULSE_NO_AUTO_START === '1' || process.env.VERCEL) {
    return false;
  }
  const entry = process.argv[1];
  if (!entry) return false;
  const resolvedEntry = path.resolve(
    entry.startsWith('file://') ? fileURLToPath(entry) : entry
  );
  const currentFile = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32'
    ? resolvedEntry.toLowerCase() === currentFile.toLowerCase()
    : resolvedEntry === currentFile;
}

if (isMainModule()) {
  startServer().catch((err) => {
    console.error('Failed to start CivicPulse server:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
