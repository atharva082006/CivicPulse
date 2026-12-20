import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import type {
  DepartmentAnalytics,
  Issue,
  IssueCategory,
  IssueStatus,
  Report,
  UserRole,
} from './src/types.ts';
import {
  type AuthenticatedRequest,
  authenticateOptional,
  hashPassword,
  requireRole,
  signToken,
  verifyPassword,
} from './server/auth.ts';
import {
  buildIssueTitle,
  CATEGORY_DEFAULT_DEPARTMENT,
  computeHotspots,
  computeSeverityMetrics,
  findSimilarIssues,
  haversineDistanceMeters,
  resolveKolhapurAddressHint,
  shouldMergeReport,
  VALID_CATEGORIES,
  VALID_STATUSES,
} from './server/intelligence.ts';
import { loadStore, refreshIssueMetrics, saveStore } from './server/store.ts';

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.jpg';
      cb(null, `report-${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 2 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('Only JPEG, PNG, and WebP images are supported'));
      return;
    }
    cb(null, true);
  },
});

function cleanupUploadedFiles(req: Request): void {
  const files = Array.isArray(req.files)
    ? req.files
    : req.file
    ? [req.file]
    : [];
  for (const f of files) {
    fs.unlink(f.path, () => {});
  }
}

const ALLOWED_ORIGINS = new Set(
  [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:8000',
    process.env.APP_URL,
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

function createApiRouter(): express.Router {
  const router = express.Router();

  router.use(express.json({ limit: '1mb' }));
  router.use(express.urlencoded({ extended: true }));

  // POST /api/auth/register
  router.post('/auth/register', (req: Request, res: Response) => {
    const { name, email, password, role } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ detail: 'Name must be at least 2 characters' });
      return;
    }
    if (
      typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
      res.status(400).json({ detail: 'Valid email address is required' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6) {
      res
        .status(400)
        .json({ detail: 'Password must be at least 6 characters' });
      return;
    }

    const requestedRole: UserRole =
      role === 'officer' || role === 'admin' || role === 'citizen'
        ? role
        : 'citizen';
    if (
      role !== undefined &&
      role !== 'citizen' &&
      role !== 'officer' &&
      role !== 'admin'
    ) {
      res.status(400).json({ detail: 'Invalid role specified' });
      return;
    }

    const store = loadStore();
    const normalizedEmail = email.trim().toLowerCase();
    const exists = store.users.some((u) => u.email === normalizedEmail);
    if (exists) {
      res.status(409).json({ detail: 'An account with this email already exists' });
      return;
    }

    const newUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim(),
      email: normalizedEmail,
      role: requestedRole,
      password_hash: hashPassword(password),
      created_at: new Date().toISOString(),
    };

    store.users.push(newUser);
    saveStore(store);

    const publicUser = {
      id: newUser.id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
    };
    const token = signToken(publicUser);
    res.status(201).json({ token, user: publicUser });
  });

  // POST /api/auth/login
  router.post('/auth/login', (req: Request, res: Response) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ detail: 'Email and password are required' });
      return;
    }
    const store = loadStore();
    const normalizedEmail = email.trim().toLowerCase();
    const found = store.users.find((u) => u.email === normalizedEmail);
    if (!found || !verifyPassword(password, found.password_hash)) {
      res.status(401).json({ detail: 'Invalid email or password' });
      return;
    }

    const publicUser = {
      id: found.id,
      name: found.name,
      email: found.email,
      role: found.role,
    };
    const token = signToken(publicUser);
    res.json({ token, user: publicUser });
  });

  // GET /api/reports/preview?lat=&lng=&category=&description=
  router.get('/reports/preview', (req: Request, res: Response) => {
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

    const store = loadStore();
    const refreshedIssues = store.issues.map(refreshIssueMetrics);
    const reportsByIssue = new Map<string, Report[]>();
    for (const rep of store.reports) {
      const list = reportsByIssue.get(rep.issue_id) ?? [];
      list.push(rep);
      reportsByIssue.set(rep.issue_id, list);
    }

    const matches = findSimilarIssues({
      issues: refreshedIssues,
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
  });

  // POST /api/reports (multipart: description, category, lat, lng, image optional; auth optional)
  router.post(
    '/reports',
    authenticateOptional,
    (req: Request, res: Response, next: NextFunction) => {
      upload.array('image')(req, res, (err) => {
        if (err) {
          cleanupUploadedFiles(req);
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
        if (files.length > 2) {
          cleanupUploadedFiles(req);
          res.status(400).json({
            detail: 'You can attach up to 2 photos.',
          });
          return;
        }
        next();
      });
    },
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body ?? {};
      const description =
        typeof body.description === 'string' ? body.description.trim() : '';
      const category = body.category as IssueCategory;
      const lat = Number(body.lat);
      const lng = Number(body.lng);

      if (description.length < 8) {
        cleanupUploadedFiles(req);
        res.status(400).json({
          detail: 'Please provide a description of at least 8 characters',
        });
        return;
      }
      if (!VALID_CATEGORIES.includes(category)) {
        cleanupUploadedFiles(req);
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
        cleanupUploadedFiles(req);
        res.status(400).json({ detail: 'Valid numeric lat and lng are required' });
        return;
      }

      const files = Array.isArray(req.files) ? req.files : [];
      const imageUrls = files.map((f) => `/uploads/${f.filename}`);
      const imageUrl = imageUrls[0] ?? null;
      const store = loadStore();
      const nowIso = new Date().toISOString();

      const reportsByIssue = new Map<string, Report[]>();
      for (const rep of store.reports) {
        const list = reportsByIssue.get(rep.issue_id) ?? [];
        list.push(rep);
        reportsByIssue.set(rep.issue_id, list);
      }

      const refreshedIssues = store.issues.map(refreshIssueMetrics);
      const matches = findSimilarIssues({
        issues: refreshedIssues,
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

      let targetIssue: Issue;

      if (merged && topCandidate) {
        const idx = store.issues.findIndex((i) => i.id === topCandidate.issue.id);
        const existing = store.issues[idx];
        const nextReportCount = existing.report_count + 1;
        const nextAffectedCount = existing.affected_count + 1;
        const ageDays = existing.age_days;
        const metrics = computeSeverityMetrics({
          category: existing.category,
          report_count: nextReportCount,
          affected_count: nextAffectedCount,
          age_days: ageDays,
          status: existing.status,
        });

        targetIssue = refreshIssueMetrics({
          ...existing,
          report_count: nextReportCount,
          affected_count: nextAffectedCount,
          severity_score: metrics.severity_score,
          severity_label: metrics.severity_label,
          escalation_level: metrics.escalation_level,
          updated_at: nowIso,
          cover_image_url: existing.cover_image_url ?? imageUrl,
        });

        store.issues[idx] = targetIssue;
        const actor = req.user?.name ?? 'Citizen Intake';
        const timeline = store.timelines[targetIssue.id] ?? [];
        timeline.push({
          status: targetIssue.status,
          note: `Merged citizen complaint #${nextReportCount} within ${Math.round(topCandidate.distanceMeters)}m (${actor}).`,
          at: nowIso,
          by: 'CivicPulse Deduplication Engine',
        });
        store.timelines[targetIssue.id] = timeline;
      } else {
        const issueId = `iss-${crypto.randomUUID().slice(0, 8)}`;
        const addressHint = resolveKolhapurAddressHint(lat, lng);
        const title = buildIssueTitle(category, description, addressHint);
        const metrics = computeSeverityMetrics({
          category,
          report_count: 1,
          affected_count: 1,
          age_days: 0,
          status: 'open',
        });

        targetIssue = {
          id: issueId,
          title,
          category,
          status: 'open',
          lat: Math.round(lat * 100000) / 100000,
          lng: Math.round(lng * 100000) / 100000,
          address_hint: addressHint,
          severity_score: metrics.severity_score,
          severity_label: metrics.severity_label,
          report_count: 1,
          affected_count: 1,
          department: CATEGORY_DEFAULT_DEPARTMENT[category],
          assigned_to: null,
          escalation_level: metrics.escalation_level,
          age_days: 0,
          created_at: nowIso,
          updated_at: nowIso,
          cover_image_url: imageUrl,
        };

        store.issues.unshift(targetIssue);
        store.timelines[issueId] = [
          {
            status: 'open',
            note: `New trackable issue created at ${addressHint}.`,
            at: nowIso,
            by: req.user?.name ?? 'Citizen Intake',
          },
        ];
      }

      const newReport: Report = {
        id: `rep-${crypto.randomUUID().slice(0, 8)}`,
        issue_id: targetIssue.id,
        description,
        category,
        lat: Math.round(lat * 100000) / 100000,
        lng: Math.round(lng * 100000) / 100000,
        image_url: imageUrl,
        image_urls: imageUrls,
        created_at: nowIso,
      };
      store.reports.unshift(newReport);
      saveStore(store);

      const similarIssues = matches
        .filter((m) => m.issue.id !== targetIssue.id)
        .map((m) => m.issue);

      res.status(201).json({
        report: newReport,
        issue: targetIssue,
        merged,
        similar_issues: similarIssues,
      });
    }
  );

  // GET /api/issues?status=&category=&sort=severity|newest|oldest&lat=&lng=&radius_km=
  router.get('/issues', (req: Request, res: Response) => {
    const store = loadStore();
    let items = store.issues.map(refreshIssueMetrics);

    const statusParam =
      typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (statusParam) {
      if (!VALID_STATUSES.includes(statusParam as IssueStatus)) {
        res.status(400).json({ detail: 'Invalid status filter' });
        return;
      }
      items = items.filter((i) => i.status === statusParam);
    }

    const categoryParam =
      typeof req.query.category === 'string' ? req.query.category.trim() : '';
    if (categoryParam) {
      if (!VALID_CATEGORIES.includes(categoryParam as IssueCategory)) {
        res.status(400).json({ detail: 'Invalid category filter' });
        return;
      }
      items = items.filter((i) => i.category === categoryParam);
    }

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
      const maxMeters = radiusKm * 1000;
      items = items.filter(
        (i) => haversineDistanceMeters(lat, lng, i.lat, i.lng) <= maxMeters
      );
    }

    const sortParam =
      typeof req.query.sort === 'string' ? req.query.sort : 'severity';
    if (sortParam === 'newest') {
      items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    } else if (sortParam === 'oldest') {
      items.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    } else {
      items.sort((a, b) => b.severity_score - a.severity_score);
    }

    res.json({
      items,
      total: items.length,
    });
  });

  // GET /api/issues/:id
  router.get(
    '/issues/:id',
    authenticateOptional,
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const issue = store.issues.find((i) => i.id === req.params.id);
      if (!issue) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }

      const reports = store.reports
        .filter((r) => r.issue_id === issue.id)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .map((r) => ({
          ...r,
          image_urls: Array.isArray(r.image_urls)
            ? r.image_urls
            : r.image_url
            ? [r.image_url]
            : [],
        }));
      const timeline = store.timelines[issue.id] ?? [];
      const affectedUsers = store.affected_by_user?.[issue.id] ?? [];
      const affected_by_me = Boolean(
        req.user && affectedUsers.includes(req.user.id)
      );

      res.json({
        issue: refreshIssueMetrics(issue),
        reports,
        timeline,
        affected_by_me,
      });
    }
  );

  // POST /api/issues/:id/affected
  router.post(
    '/issues/:id/affected',
    requireRole(['citizen', 'officer', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const idx = store.issues.findIndex((i) => i.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }

      const existing = store.issues[idx];
      const userId = req.user!.id;
      const affectedByUser = (store.affected_by_user ??= {});
      const affectedUsers = (affectedByUser[existing.id] ??= []);

      if (affectedUsers.includes(userId)) {
        res.json({ issue: existing, already_affected: true });
        return;
      }

      affectedUsers.push(userId);
      const updated = refreshIssueMetrics({
        ...existing,
        affected_count: existing.affected_count + 1,
        updated_at: new Date().toISOString(),
      });
      store.issues[idx] = updated;
      saveStore(store);

      res.json({ issue: updated, already_affected: false });
    }
  );

  // PATCH /api/issues/:id/status (officer/admin)
  router.patch(
    '/issues/:id/status',
    requireRole(['officer', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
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

      const store = loadStore();
      const idx = store.issues.findIndex((i) => i.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }

      const nowIso = new Date().toISOString();
      const existing = store.issues[idx];
      const updated = refreshIssueMetrics({
        ...existing,
        status: status as IssueStatus,
        updated_at: nowIso,
      });
      store.issues[idx] = updated;

      const timeline = store.timelines[updated.id] ?? [];
      timeline.push({
        status: updated.status,
        note: cleanNote,
        at: nowIso,
        by: req.user?.name ?? 'Municipal Officer',
      });
      store.timelines[updated.id] = timeline;
      saveStore(store);

      res.json({ issue: updated });
    }
  );

  // POST /api/issues/:id/assign (officer/admin)
  router.post(
    '/issues/:id/assign',
    requireRole(['officer', 'admin']),
    (req: AuthenticatedRequest, res: Response) => {
      const { department, assigned_to } = req.body ?? {};
      if (typeof department !== 'string' || department.trim().length < 2) {
        res.status(400).json({ detail: 'Department name is required' });
        return;
      }

      const store = loadStore();
      const idx = store.issues.findIndex((i) => i.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ detail: 'Issue not found' });
        return;
      }

      const nowIso = new Date().toISOString();
      const existing = store.issues[idx];
      const nextStatus: IssueStatus =
        existing.status === 'open' ? 'assigned' : existing.status;
      const cleanAssignee =
        typeof assigned_to === 'string' && assigned_to.trim().length > 0
          ? assigned_to.trim()
          : null;

      const updated = refreshIssueMetrics({
        ...existing,
        department: department.trim(),
        assigned_to: cleanAssignee,
        status: nextStatus,
        updated_at: nowIso,
      });
      store.issues[idx] = updated;

      const timeline = store.timelines[updated.id] ?? [];
      timeline.push({
        status: updated.status,
        note: cleanAssignee
          ? `Assigned to ${cleanAssignee} (${updated.department}).`
          : `Routed to ${updated.department} department.`,
        at: nowIso,
        by: req.user?.name ?? 'Municipal Officer',
      });
      store.timelines[updated.id] = timeline;
      saveStore(store);

      res.json({ issue: updated });
    }
  );

  // GET /api/stats/public
  router.get('/stats/public', (_req: Request, res: Response) => {
    const store = loadStore();
    const issues = store.issues.map(refreshIssueMetrics);
    const total_issues = issues.length;
    const resolved = issues.filter((i) => i.status === 'resolved');
    const resolved_issues = resolved.length;

    let resolutionDaysSum = 0;
    for (const iss of resolved) {
      const created = Date.parse(iss.created_at);
      const updated = Date.parse(iss.updated_at);
      const diff = Math.max(0.5, (updated - created) / (1000 * 60 * 60 * 24));
      resolutionDaysSum += diff;
    }
    const avg_resolution_days =
      resolved.length > 0
        ? Math.round((resolutionDaysSum / resolved.length) * 10) / 10
        : 0;

    const open_by_category: Record<IssueCategory, number> = {
      pothole: 0,
      garbage: 0,
      streetlight: 0,
      water_leak: 0,
      drainage: 0,
      other: 0,
    };

    for (const iss of issues) {
      if (iss.status !== 'resolved') {
        open_by_category[iss.category] =
          (open_by_category[iss.category] ?? 0) + 1;
      }
    }

    res.json({
      total_issues,
      resolved_issues,
      avg_resolution_days,
      open_by_category,
    });
  });

  // GET /api/analytics/officer (officer/admin)
  router.get(
    '/analytics/officer',
    requireRole(['officer', 'admin']),
    (_req: AuthenticatedRequest, res: Response) => {
      const store = loadStore();
      const issues = store.issues.map(refreshIssueMetrics);

      const deptMap = new Map<
        string,
        { open: number; resolved: number; daysSum: number }
      >();

      for (const iss of issues) {
        const entry = deptMap.get(iss.department) ?? {
          open: 0,
          resolved: 0,
          daysSum: 0,
        };
        if (iss.status === 'resolved') {
          entry.resolved += 1;
          const diff = Math.max(
            0.5,
            (Date.parse(iss.updated_at) - Date.parse(iss.created_at)) /
              (1000 * 60 * 60 * 24)
          );
          entry.daysSum += diff;
        } else {
          entry.open += 1;
          entry.daysSum += iss.age_days;
        }
        deptMap.set(iss.department, entry);
      }

      const by_department: DepartmentAnalytics[] = Array.from(
        deptMap.entries()
      ).map(([department, stats]) => {
        const totalDept = stats.open + stats.resolved;
        return {
          department,
          open: stats.open,
          resolved: stats.resolved,
          avg_days:
            totalDept > 0
              ? Math.round((stats.daysSum / totalDept) * 10) / 10
              : 0,
        };
      });

      const overdue_issues = issues
        .filter(
          (i) =>
            i.status !== 'resolved' &&
            (i.age_days >= 5 || i.escalation_level >= 2)
        )
        .sort((a, b) => b.severity_score - a.severity_score);

      const hotspots = computeHotspots(issues);

      res.json({
        by_department,
        overdue_issues,
        hotspots,
      });
    }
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
      const message =
        err instanceof Error ? err.message : 'Internal server error';
      res.status(500).json({ detail: message });
    }
  );
}

async function startServer(): Promise<void> {
  // Warm initial store on boot
  loadStore();

  const app = express();
  app.set('trust proxy', 1);
  attachSharedMiddleware(app);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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

  // Also expose API on port 8000 if available for contract compatibility
  if (mainPort !== 8000) {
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

startServer().catch((err) => {
  console.error('Failed to start CivicPulse server:', err);
  process.exit(1);
});
