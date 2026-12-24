import { MOCK_ISSUES, MOCK_REPORTS, MOCK_TIMELINES } from './mockData.js';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '') || '/api';

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Mutable in-memory mock store used when USE_MOCK = true or backend is offline
const mockState = {
  issues: MOCK_ISSUES.map((i) => ({ ...i })),
  reports: MOCK_REPORTS.map((r) => ({ ...r })),
  timelines: Object.fromEntries(
    Object.entries(MOCK_TIMELINES).map(([k, v]) => [k, v.map((e) => ({ ...e }))])
  ),
  users: [],
  affectedByUser: {},
};

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function recalcSeverity(issue) {
  const baseMap = {
    water_leak: 35,
    drainage: 32,
    pothole: 30,
    streetlight: 24,
    garbage: 22,
    other: 20,
  };
  const score = Math.min(
    100,
    Math.round(
      (baseMap[issue.category] || 20) +
        Math.min(35, issue.report_count * 7) +
        Math.min(20, issue.affected_count * 1.5) +
        Math.min(15, issue.age_days * 1.5)
    )
  );
  const label =
    score >= 80
      ? 'critical'
      : score >= 60
      ? 'high'
      : score >= 35
      ? 'medium'
      : 'low';
  const escalation =
    issue.status === 'resolved'
      ? 0
      : score >= 85
      ? 3
      : score >= 70
      ? 2
      : score >= 50
      ? 1
      : 0;
  return {
    ...issue,
    severity_score: score,
    severity_label: label,
    escalation_level: escalation,
  };
}

async function requestJson(path, options = {}, token = null, mockFallback = null) {
  if (USE_MOCK && mockFallback) {
    return mockFallback();
  }

  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? await res.json()
      : null;

    if (!res.ok) {
      const detail =
        data && typeof data.detail === 'string'
          ? data.detail
          : res.status === 413
          ? 'Photos are too large. Use up to 2 photos of 2 MB each.'
          : `Request failed with status ${res.status}`;
      if (res.status === 401 && token && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('civicpulse:unauthorized'));
      }
      throw new ApiError(res.status, detail);
    }

    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (mockFallback) {
      return mockFallback();
    }
    throw new ApiError(503, 'Unable to reach CivicPulse API server');
  }
}

export async function refreshSession(refreshToken) {
  return requestJson(
    '/auth/refresh',
    {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken }),
    },
    null,
    null
  );
}

export async function logoutUser(token = null) {
  return requestJson('/auth/logout', { method: 'POST' }, token, () => ({ ok: true }));
}

export async function fetchPublicConfig() {
  return requestJson('/config/public', {}, null, () => ({ open_role_signup: false }));
}

export async function registerUser({ name, email, password, role = 'citizen', officerCode }) {
  return requestJson(
    '/auth/register',
    {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
        role,
        ...(role === 'officer' && officerCode !== undefined ? { officerCode } : {}),
      }),
    },
    null,
    () => {
      const user = {
        id: `usr-${Date.now().toString(36)}`,
        name,
        email: email.toLowerCase(),
        role,
      };
      mockState.users.push({ ...user, password });
      return { token: `mock-token-${user.id}-${user.role}`, user };
    }
  );
}

export async function loginUser({ email, password }) {
  return requestJson(
    '/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    },
    null,
    () => {
      const found = mockState.users.find(
        (u) => u.email === email.toLowerCase() && u.password === password
      );
      if (!found) {
        throw new ApiError(401, 'Invalid email or password');
      }
      const user = {
        id: found.id,
        name: found.name,
        email: found.email,
        role: found.role,
      };
      return { token: `mock-token-${user.id}-${user.role}`, user };
    }
  );
}

export async function fetchIssues({
  status = '',
  category = '',
  sort = 'severity',
  lat,
  lng,
  radius_km,
} = {}) {
  const qs = new URLSearchParams();
  if (status) qs.set('status', status);
  if (category) qs.set('category', category);
  if (sort) qs.set('sort', sort);
  if (lat !== undefined && lng !== undefined && radius_km !== undefined) {
    qs.set('lat', String(lat));
    qs.set('lng', String(lng));
    qs.set('radius_km', String(radius_km));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';

  return requestJson(`/issues${suffix}`, {}, null, () => {
    let items = mockState.issues.map(recalcSeverity);
    if (status) items = items.filter((i) => i.status === status);
    if (category) items = items.filter((i) => i.category === category);
    if (lat !== undefined && lng !== undefined && radius_km !== undefined) {
      items = items.filter(
        (i) => haversineMeters(lat, lng, i.lat, i.lng) <= radius_km * 1000
      );
    }
    if (sort === 'newest') {
      items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    } else if (sort === 'oldest') {
      items.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    } else {
      items.sort((a, b) => b.severity_score - a.severity_score);
    }
    return { items, total: items.length };
  });
}

export async function fetchIssueDetail(id, token = null) {
  return requestJson(`/issues/${encodeURIComponent(id)}`, {}, token, () => {
    const issue = mockState.issues.find((i) => i.id === id);
    if (!issue) throw new ApiError(404, 'Issue not found');
    const affectedUsers = mockState.affectedByUser[id] || [];
    return {
      issue: recalcSeverity(issue),
      reports: mockState.reports.filter((r) => r.issue_id === id),
      timeline: mockState.timelines[id] || [],
      affected_by_me: Boolean(token && affectedUsers.includes(token)),
    };
  });
}

export async function previewSimilarReports({
  lat,
  lng,
  category = '',
  description = '',
}) {
  const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  if (category) qs.set('category', category);
  if (description) qs.set('description', description);

  return requestJson(`/reports/preview?${qs.toString()}`, {}, null, () => {
    const similar = mockState.issues
      .filter((i) => i.status !== 'resolved')
      .filter((i) => !category || i.category === category)
      .filter((i) => haversineMeters(lat, lng, i.lat, i.lng) <= 650)
      .slice(0, 5);
    return { similar_issues: similar };
  });
}

export async function submitReport(
  { description, category, lat, lng, image = null, images = [] },
  token = null
) {
  const form = new FormData();
  form.append('description', description);
  form.append('category', category);
  form.append('lat', String(lat));
  form.append('lng', String(lng));
  const files = images && images.length > 0 ? images : image ? [image] : [];
  for (const file of files) {
    form.append('image', file);
  }

  return requestJson(
    '/reports',
    { method: 'POST', body: form },
    token,
    () => {
      const now = new Date().toISOString();
      const candidates = mockState.issues.filter(
        (i) =>
          i.status !== 'resolved' &&
          i.category === category &&
          haversineMeters(lat, lng, i.lat, i.lng) <= 250
      );
      let issue;
      let merged = false;
      if (candidates.length > 0) {
        merged = true;
        const target = candidates[0];
        target.report_count += 1;
        target.affected_count += 1;
        target.updated_at = now;
        issue = recalcSeverity(target);
        Object.assign(target, issue);
        mockState.timelines[target.id] = [
          ...(mockState.timelines[target.id] || []),
          {
            status: target.status,
            note: `Merged citizen complaint #${target.report_count}.`,
            at: now,
            by: 'CivicPulse Deduplication Engine',
          },
        ];
      } else {
        const id = `iss-klp-${Math.floor(200 + Math.random() * 700)}`;
        const deptMap = {
          pothole: 'Public Works',
          garbage: 'Sanitation',
          streetlight: 'Electrical',
          water_leak: 'Water Supply',
          drainage: 'Stormwater & Drainage',
          other: 'Civic Operations',
        };
        issue = recalcSeverity({
          id,
          title: description.slice(0, 56),
          category,
          status: 'open',
          lat,
          lng,
          address_hint: 'Kolhapur Municipal Area',
          report_count: 1,
          affected_count: 1,
          department: deptMap[category] || 'Civic Operations',
          assigned_to: null,
          age_days: 0,
          created_at: now,
          updated_at: now,
          cover_image_url: null,
        });
        mockState.issues.unshift(issue);
        mockState.timelines[id] = [
          {
            status: 'open',
            note: 'New trackable issue created.',
            at: now,
            by: 'Citizen Intake',
          },
        ];
      }
      const report = {
        id: `rep-${Date.now().toString(36)}`,
        issue_id: issue.id,
        description,
        category,
        lat,
        lng,
        image_url: null,
        image_urls: [],
        created_at: now,
      };
      mockState.reports.unshift(report);
      return { report, issue, merged, similar_issues: candidates.slice(1) };
    }
  );
}

export async function markIssueAffected(id, token = null) {
  return requestJson(
    `/issues/${encodeURIComponent(id)}/affected`,
    { method: 'POST' },
    token,
    () => {
      if (!token) throw new ApiError(401, 'Authentication required');
      const target = mockState.issues.find((i) => i.id === id);
      if (!target) throw new ApiError(404, 'Issue not found');
      const affectedUsers = (mockState.affectedByUser[id] ??= []);
      if (affectedUsers.includes(token)) {
        return { issue: { ...target }, already_affected: true };
      }
      affectedUsers.push(token);
      target.affected_count += 1;
      target.updated_at = new Date().toISOString();
      const updated = recalcSeverity(target);
      Object.assign(target, updated);
      return { issue: updated, already_affected: false };
    }
  );
}

export async function updateIssueStatus(id, { status, note }, token) {
  return requestJson(
    `/issues/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    },
    token,
    () => {
      const target = mockState.issues.find((i) => i.id === id);
      if (!target) throw new ApiError(404, 'Issue not found');
      target.status = status;
      target.updated_at = new Date().toISOString();
      const updated = recalcSeverity(target);
      Object.assign(target, updated);
      mockState.timelines[id] = [
        ...(mockState.timelines[id] || []),
        {
          status,
          note: note || `Status updated to ${status}`,
          at: target.updated_at,
          by: 'Municipal Officer',
        },
      ];
      return { issue: updated };
    }
  );
}

export async function assignIssue(id, { department, assigned_to = null }, token) {
  return requestJson(
    `/issues/${encodeURIComponent(id)}/assign`,
    {
      method: 'POST',
      body: JSON.stringify({ department, assigned_to }),
    },
    token,
    () => {
      const target = mockState.issues.find((i) => i.id === id);
      if (!target) throw new ApiError(404, 'Issue not found');
      target.department = department;
      target.assigned_to = assigned_to || null;
      if (target.status === 'open') target.status = 'assigned';
      target.updated_at = new Date().toISOString();
      const updated = recalcSeverity(target);
      Object.assign(target, updated);
      mockState.timelines[id] = [
        ...(mockState.timelines[id] || []),
        {
          status: target.status,
          note: `Assigned to ${assigned_to || department}`,
          at: target.updated_at,
          by: 'Municipal Officer',
        },
      ];
      return { issue: updated };
    }
  );
}

export async function fetchPublicStats() {
  return requestJson('/stats/public', {}, null, () => {
    const issues = mockState.issues;
    const resolved = issues.filter((i) => i.status === 'resolved');
    const open_by_category = {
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
          (open_by_category[iss.category] || 0) + 1;
      }
    }
    return {
      total_issues: issues.length,
      resolved_issues: resolved.length,
      avg_resolution_days: 3.5,
      open_by_category,
    };
  });
}

export async function fetchOfficerAnalytics(token) {
  return requestJson('/analytics/officer', {}, token, () => {
    const byDeptMap = new Map();
    for (const iss of mockState.issues) {
      const curr = byDeptMap.get(iss.department) || {
        department: iss.department,
        open: 0,
        resolved: 0,
        daysSum: 0,
      };
      if (iss.status === 'resolved') curr.resolved += 1;
      else curr.open += 1;
      curr.daysSum += iss.age_days;
      byDeptMap.set(iss.department, curr);
    }
    const by_department = Array.from(byDeptMap.values()).map((d) => ({
      department: d.department,
      open: d.open,
      resolved: d.resolved,
      avg_days: Math.round((d.daysSum / (d.open + d.resolved)) * 10) / 10,
    }));
    const overdue_issues = mockState.issues
      .filter((i) => i.status !== 'resolved' && i.age_days >= 5)
      .sort((a, b) => b.severity_score - a.severity_score);
    const hotspots = mockState.issues
      .filter((i) => i.status !== 'resolved')
      .slice(0, 6)
      .map((i) => ({ lat: i.lat, lng: i.lng, count: i.report_count }));
    return { by_department, overdue_issues, hotspots };
  });
}

export const reports = {
  preview: previewSimilarReports,
  submit: submitReport,
};

