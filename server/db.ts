import crypto from 'node:crypto';
import type {
  DepartmentAnalytics,
  Issue,
  IssueCategory,
  IssueStatus,
  OfficerAnalyticsResponse,
  PublicStatsResponse,
  Report,
  SeverityLabel,
  TimelineEntry,
  UserRole,
} from '../src/types.ts';
import {
  CATEGORY_DEFAULT_DEPARTMENT,
  computeAgeDays,
  computeHotspots,
  computeSeverityMetrics,
  haversineDistanceMeters,
} from './intelligence.ts';
import { getAdminClient } from './supabase.ts';

const PAGE_SIZE = 1000;

export interface ProfileRow {
  id: string;
  full_name: string;
  role: UserRole;
  created_at: string;
}

export interface IssueRow {
  id: string;
  title: string;
  category: IssueCategory;
  status: IssueStatus;
  latitude: number;
  longitude: number;
  address_hint: string;
  severity_score: number;
  severity_label: SeverityLabel;
  report_count: number;
  affected_count: number;
  department: string;
  assigned_to: string | null;
  escalation_level: number;
  age_days: number;
  cover_image_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportRow {
  id: string;
  issue_id: string;
  description: string;
  category: IssueCategory;
  latitude: number;
  longitude: number;
  image_url: string | null;
  image_urls: string[] | null;
  image_paths: string[] | null;
  reporter_user_id: string | null;
  created_at: string;
}

export interface TimelineEventRow {
  id: string;
  issue_id: string;
  status: IssueStatus;
  note: string;
  actor_name: string;
  actor_user_id: string | null;
  created_at: string;
}

function rowToIssue(row: IssueRow): Issue {
  const age_days = computeAgeDays(row.created_at);
  const metrics = computeSeverityMetrics({
    category: row.category,
    report_count: Number(row.report_count),
    affected_count: Number(row.affected_count),
    age_days,
    status: row.status,
  });
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    status: row.status,
    lat: Number(row.latitude),
    lng: Number(row.longitude),
    address_hint: row.address_hint,
    severity_score: metrics.severity_score,
    severity_label: metrics.severity_label,
    report_count: Number(row.report_count),
    affected_count: Number(row.affected_count),
    department: row.department,
    assigned_to: row.assigned_to ?? null,
    escalation_level: metrics.escalation_level,
    age_days,
    created_at: row.created_at,
    updated_at: row.updated_at,
    cover_image_url: row.cover_image_url ?? null,
  };
}

function rowToReport(row: ReportRow): Report {
  const urls = Array.isArray(row.image_urls) && row.image_urls.length > 0
    ? row.image_urls
    : row.image_url
    ? [row.image_url]
    : [];
  const paths = Array.isArray(row.image_paths) ? row.image_paths : [];
  return {
    id: row.id,
    issue_id: row.issue_id,
    description: row.description,
    category: row.category,
    lat: Number(row.latitude),
    lng: Number(row.longitude),
    image_url: row.image_url ?? urls[0] ?? null,
    image_urls: urls,
    ...(paths.length > 0 ? { image_paths: paths } : {}),
    created_at: row.created_at,
  };
}

function rowToTimeline(row: TimelineEventRow): TimelineEntry {
  return {
    status: row.status,
    note: row.note,
    at: row.created_at,
    by: row.actor_name,
  };
}

/**
 * Fetches all rows from a paginated Supabase query (handling the 1000-row default limit).
 */
async function fetchAllPages<T>(
  buildPageQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const results: T[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await buildPageQuery(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Database query failed: ${error.message}`);
    }
    const batch = data ?? [];
    results.push(...batch);
    if (batch.length < PAGE_SIZE) {
      break;
    }
    offset += PAGE_SIZE;
  }
  return results;
}

export async function getProfile(userId: string): Promise<ProfileRow | null> {
  const client = getAdminClient();
  const { data, error } = await client
    .from('profiles')
    .select('id, full_name, role, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load profile: ${error.message}`);
  }
  return (data as ProfileRow | null) ?? null;
}

export async function upsertProfile(params: {
  id: string;
  full_name: string;
  role: UserRole;
}): Promise<ProfileRow> {
  const client = getAdminClient();
  const { data, error } = await client
    .from('profiles')
    .upsert(
      {
        id: params.id,
        full_name: params.full_name,
        role: params.role,
      },
      { onConflict: 'id' }
    )
    .select('id, full_name, role, created_at')
    .single();
  if (error) {
    throw new Error(`Failed to upsert profile: ${error.message}`);
  }
  return data as ProfileRow;
}

export async function listIssues(params: {
  status?: IssueStatus;
  category?: IssueCategory;
  sort?: 'severity' | 'newest' | 'oldest';
  lat?: number;
  lng?: number;
  radius_km?: number;
}): Promise<Issue[]> {
  const client = getAdminClient();

  const rows = await fetchAllPages<IssueRow>((from, to) => {
    let query = client
      .from('issues')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (params.status) {
      query = query.eq('status', params.status);
    }
    if (params.category) {
      query = query.eq('category', params.category);
    }
    if (
      params.lat !== undefined &&
      params.lng !== undefined &&
      params.radius_km !== undefined
    ) {
      const latDelta = params.radius_km / 111.32;
      const cosLat = Math.max(0.01, Math.cos((params.lat * Math.PI) / 180));
      const lngDelta = params.radius_km / (111.32 * cosLat);
      query = query
        .gte('latitude', params.lat - latDelta)
        .lte('latitude', params.lat + latDelta)
        .gte('longitude', params.lng - lngDelta)
        .lte('longitude', params.lng + lngDelta);
    }
    return query;
  });

  let items = rows.map(rowToIssue);

  if (
    params.lat !== undefined &&
    params.lng !== undefined &&
    params.radius_km !== undefined
  ) {
    const maxMeters = params.radius_km * 1000;
    items = items.filter(
      (i) => haversineDistanceMeters(params.lat!, params.lng!, i.lat, i.lng) <= maxMeters
    );
  }

  const sort = params.sort ?? 'severity';
  if (sort === 'newest') {
    items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  } else if (sort === 'oldest') {
    items.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  } else {
    items.sort((a, b) => b.severity_score - a.severity_score);
  }

  return items;
}

export async function getIssueById(issueId: string): Promise<Issue | null> {
  const client = getAdminClient();
  const { data, error } = await client
    .from('issues')
    .select('*')
    .eq('id', issueId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load issue: ${error.message}`);
  }
  return data ? rowToIssue(data as IssueRow) : null;
}

export async function getIssueDetail(
  issueId: string,
  userId?: string
): Promise<{
  issue: Issue;
  reports: Report[];
  timeline: TimelineEntry[];
  affected_by_me: boolean;
} | null> {
  const client = getAdminClient();
  const issue = await getIssueById(issueId);
  if (!issue) return null;

  const [reportRows, timelineRows, affectedResult] = await Promise.all([
    fetchAllPages<ReportRow>((from, to) =>
      client
        .from('reports')
        .select('*')
        .eq('issue_id', issueId)
        .order('created_at', { ascending: false })
        .range(from, to)
    ),
    fetchAllPages<TimelineEventRow>((from, to) =>
      client
        .from('timeline_events')
        .select('*')
        .eq('issue_id', issueId)
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
    userId
      ? client
          .from('affected_confirmations')
          .select('issue_id')
          .eq('issue_id', issueId)
          .eq('user_id', userId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (affectedResult.error) {
    throw new Error(`Failed to check affected confirmation: ${affectedResult.error.message}`);
  }

  return {
    issue,
    reports: reportRows.map(rowToReport),
    timeline: timelineRows.map(rowToTimeline),
    affected_by_me: Boolean(affectedResult.data),
  };
}

export async function findCandidateIssuesAndReports(params: {
  lat: number;
  lng: number;
  maxDistanceMeters?: number;
  includeResolved?: boolean;
}): Promise<{ issues: Issue[]; reportsByIssue: Map<string, Report[]> }> {
  const client = getAdminClient();
  const maxMeters = params.maxDistanceMeters ?? 650;
  const radiusKm = maxMeters / 1000;
  const latDelta = radiusKm / 111.32 + 0.001;
  const cosLat = Math.max(0.01, Math.cos((params.lat * Math.PI) / 180));
  const lngDelta = radiusKm / (111.32 * cosLat) + 0.001;

  const issueRows = await fetchAllPages<IssueRow>((from, to) => {
    let q = client
      .from('issues')
      .select('*')
      .gte('latitude', params.lat - latDelta)
      .lte('latitude', params.lat + latDelta)
      .gte('longitude', params.lng - lngDelta)
      .lte('longitude', params.lng + lngDelta)
      .range(from, to);
    if (!params.includeResolved) {
      q = q.neq('status', 'resolved');
    }
    return q;
  });

  const issues = issueRows.map(rowToIssue);
  const reportsByIssue = new Map<string, Report[]>();

  if (issues.length > 0) {
    const issueIds = issues.map((i) => i.id);
    const reportRows = await fetchAllPages<ReportRow>((from, to) =>
      client
        .from('reports')
        .select('*')
        .in('issue_id', issueIds)
        .range(from, to)
    );
    for (const r of reportRows) {
      const mapped = rowToReport(r);
      const list = reportsByIssue.get(mapped.issue_id) ?? [];
      list.push(mapped);
      reportsByIssue.set(mapped.issue_id, list);
    }
  }

  return { issues, reportsByIssue };
}

export async function createIssueWithReport(params: {
  description: string;
  category: IssueCategory;
  lat: number;
  lng: number;
  addressHint: string;
  title: string;
  imageUrl: string | null;
  imageUrls: string[];
  imagePaths: string[];
  actorName: string;
  actorUserId?: string | null;
  nowIso?: string;
}): Promise<{ issue: Issue; report: Report }> {
  const client = getAdminClient();
  const nowIso = params.nowIso ?? new Date().toISOString();
  const roundedLat = Math.round(params.lat * 100000) / 100000;
  const roundedLng = Math.round(params.lng * 100000) / 100000;
  const issueId = `iss-${crypto.randomUUID().slice(0, 8)}`;
  const reportId = `rep-${crypto.randomUUID().slice(0, 8)}`;
  const timelineId = `tl-${crypto.randomUUID().slice(0, 12)}`;

  const metrics = computeSeverityMetrics({
    category: params.category,
    report_count: 1,
    affected_count: 1,
    age_days: 0,
    status: 'open',
  });

  const issueInsert: IssueRow = {
    id: issueId,
    title: params.title,
    category: params.category,
    status: 'open',
    latitude: roundedLat,
    longitude: roundedLng,
    address_hint: params.addressHint,
    severity_score: metrics.severity_score,
    severity_label: metrics.severity_label,
    report_count: 1,
    affected_count: 1,
    department: CATEGORY_DEFAULT_DEPARTMENT[params.category],
    assigned_to: null,
    escalation_level: metrics.escalation_level,
    age_days: 0,
    cover_image_url: params.imageUrl,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const { data: issueData, error: issueErr } = await client
    .from('issues')
    .insert(issueInsert)
    .select('*')
    .single();
  if (issueErr) {
    throw new Error(`Failed to create issue: ${issueErr.message}`);
  }

  const reportInsert: ReportRow = {
    id: reportId,
    issue_id: issueId,
    description: params.description,
    category: params.category,
    latitude: roundedLat,
    longitude: roundedLng,
    image_url: params.imageUrl,
    image_urls: params.imageUrls,
    image_paths: params.imagePaths,
    reporter_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  };

  const { data: reportData, error: reportErr } = await client
    .from('reports')
    .insert(reportInsert)
    .select('*')
    .single();
  if (reportErr) {
    await client.from('issues').delete().eq('id', issueId);
    throw new Error(`Failed to create report: ${reportErr.message}`);
  }

  const timelineInsert: TimelineEventRow = {
    id: timelineId,
    issue_id: issueId,
    status: 'open',
    note: `New trackable issue created at ${params.addressHint}.`,
    actor_name: params.actorName,
    actor_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  };

  const { error: tlErr } = await client
    .from('timeline_events')
    .insert(timelineInsert);
  if (tlErr) {
    throw new Error(`Failed to create timeline event: ${tlErr.message}`);
  }

  return {
    issue: rowToIssue(issueData as IssueRow),
    report: rowToReport(reportData as ReportRow),
  };
}

export async function mergeReportIntoIssue(params: {
  existingIssue: Issue;
  distanceMeters: number;
  description: string;
  category: IssueCategory;
  lat: number;
  lng: number;
  imageUrl: string | null;
  imageUrls: string[];
  imagePaths: string[];
  actorName: string;
  actorUserId?: string | null;
  nowIso?: string;
}): Promise<{ issue: Issue; report: Report }> {
  const client = getAdminClient();
  const nowIso = params.nowIso ?? new Date().toISOString();
  const roundedLat = Math.round(params.lat * 100000) / 100000;
  const roundedLng = Math.round(params.lng * 100000) / 100000;
  const reportId = `rep-${crypto.randomUUID().slice(0, 8)}`;
  const timelineId = `tl-${crypto.randomUUID().slice(0, 12)}`;

  const nextReportCount = params.existingIssue.report_count + 1;
  const nextAffectedCount = params.existingIssue.affected_count + 1;
  const ageDays = computeAgeDays(params.existingIssue.created_at);
  const metrics = computeSeverityMetrics({
    category: params.existingIssue.category,
    report_count: nextReportCount,
    affected_count: nextAffectedCount,
    age_days: ageDays,
    status: params.existingIssue.status,
  });

  const { data: issueData, error: issueErr } = await client
    .from('issues')
    .update({
      report_count: nextReportCount,
      affected_count: nextAffectedCount,
      severity_score: metrics.severity_score,
      severity_label: metrics.severity_label,
      escalation_level: metrics.escalation_level,
      age_days: ageDays,
      updated_at: nowIso,
      cover_image_url: params.existingIssue.cover_image_url ?? params.imageUrl,
    })
    .eq('id', params.existingIssue.id)
    .select('*')
    .single();
  if (issueErr) {
    throw new Error(`Failed to update merged issue: ${issueErr.message}`);
  }

  const reportInsert: ReportRow = {
    id: reportId,
    issue_id: params.existingIssue.id,
    description: params.description,
    category: params.category,
    latitude: roundedLat,
    longitude: roundedLng,
    image_url: params.imageUrl,
    image_urls: params.imageUrls,
    image_paths: params.imagePaths,
    reporter_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  };

  const { data: reportData, error: reportErr } = await client
    .from('reports')
    .insert(reportInsert)
    .select('*')
    .single();
  if (reportErr) {
    throw new Error(`Failed to create merged report: ${reportErr.message}`);
  }

  const timelineInsert: TimelineEventRow = {
    id: timelineId,
    issue_id: params.existingIssue.id,
    status: params.existingIssue.status,
    note: `Merged citizen complaint #${nextReportCount} within ${Math.round(params.distanceMeters)}m (${params.actorName}).`,
    actor_name: 'CivicPulse Deduplication Engine',
    actor_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  };

  const { error: tlErr } = await client
    .from('timeline_events')
    .insert(timelineInsert);
  if (tlErr) {
    throw new Error(`Failed to create merge timeline event: ${tlErr.message}`);
  }

  return {
    issue: rowToIssue(issueData as IssueRow),
    report: rowToReport(reportData as ReportRow),
  };
}

export async function confirmIssueAffected(
  issueId: string,
  userId: string
): Promise<{ issue: Issue; already_affected: boolean } | null> {
  const client = getAdminClient();
  const existing = await getIssueById(issueId);
  if (!existing) return null;

  const { error: insertErr } = await client
    .from('affected_confirmations')
    .insert({
      issue_id: issueId,
      user_id: userId,
    });

  if (insertErr) {
    // Postgres unique violation -> already confirmed once by this user
    if (insertErr.code === '23505') {
      return { issue: existing, already_affected: true };
    }
    throw new Error(`Failed to record confirmation: ${insertErr.message}`);
  }

  const nextAffected = existing.affected_count + 1;
  const ageDays = computeAgeDays(existing.created_at);
  const metrics = computeSeverityMetrics({
    category: existing.category,
    report_count: existing.report_count,
    affected_count: nextAffected,
    age_days: ageDays,
    status: existing.status,
  });
  const nowIso = new Date().toISOString();

  const { data: updatedData, error: updateErr } = await client
    .from('issues')
    .update({
      affected_count: nextAffected,
      severity_score: metrics.severity_score,
      severity_label: metrics.severity_label,
      escalation_level: metrics.escalation_level,
      age_days: ageDays,
      updated_at: nowIso,
    })
    .eq('id', issueId)
    .select('*')
    .single();
  if (updateErr) {
    throw new Error(`Failed to update issue affected count: ${updateErr.message}`);
  }

  return {
    issue: rowToIssue(updatedData as IssueRow),
    already_affected: false,
  };
}

export async function updateIssueStatus(params: {
  issueId: string;
  status: IssueStatus;
  note: string;
  actorName: string;
  actorUserId?: string | null;
}): Promise<Issue | null> {
  const client = getAdminClient();
  const existing = await getIssueById(params.issueId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const ageDays = computeAgeDays(existing.created_at);
  const metrics = computeSeverityMetrics({
    category: existing.category,
    report_count: existing.report_count,
    affected_count: existing.affected_count,
    age_days: ageDays,
    status: params.status,
  });

  const { data: updatedData, error: updateErr } = await client
    .from('issues')
    .update({
      status: params.status,
      severity_score: metrics.severity_score,
      severity_label: metrics.severity_label,
      escalation_level: metrics.escalation_level,
      age_days: ageDays,
      updated_at: nowIso,
    })
    .eq('id', params.issueId)
    .select('*')
    .single();
  if (updateErr) {
    throw new Error(`Failed to update issue status: ${updateErr.message}`);
  }

  const { error: tlErr } = await client.from('timeline_events').insert({
    id: `tl-${crypto.randomUUID().slice(0, 12)}`,
    issue_id: params.issueId,
    status: params.status,
    note: params.note,
    actor_name: params.actorName,
    actor_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  });
  if (tlErr) {
    throw new Error(`Failed to add status timeline event: ${tlErr.message}`);
  }

  return rowToIssue(updatedData as IssueRow);
}

export async function assignIssue(params: {
  issueId: string;
  department: string;
  assignedTo: string | null;
  actorName: string;
  actorUserId?: string | null;
}): Promise<Issue | null> {
  const client = getAdminClient();
  const existing = await getIssueById(params.issueId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const nextStatus: IssueStatus =
    existing.status === 'open' ? 'assigned' : existing.status;
  const ageDays = computeAgeDays(existing.created_at);
  const metrics = computeSeverityMetrics({
    category: existing.category,
    report_count: existing.report_count,
    affected_count: existing.affected_count,
    age_days: ageDays,
    status: nextStatus,
  });

  const { data: updatedData, error: updateErr } = await client
    .from('issues')
    .update({
      department: params.department,
      assigned_to: params.assignedTo,
      status: nextStatus,
      severity_score: metrics.severity_score,
      severity_label: metrics.severity_label,
      escalation_level: metrics.escalation_level,
      age_days: ageDays,
      updated_at: nowIso,
    })
    .eq('id', params.issueId)
    .select('*')
    .single();
  if (updateErr) {
    throw new Error(`Failed to assign issue: ${updateErr.message}`);
  }

  const note = params.assignedTo
    ? `Assigned to ${params.assignedTo} (${params.department}).`
    : `Routed to ${params.department} department.`;

  const { error: tlErr } = await client.from('timeline_events').insert({
    id: `tl-${crypto.randomUUID().slice(0, 12)}`,
    issue_id: params.issueId,
    status: nextStatus,
    note,
    actor_name: params.actorName,
    actor_user_id: params.actorUserId ?? null,
    created_at: nowIso,
  });
  if (tlErr) {
    throw new Error(`Failed to add assignment timeline event: ${tlErr.message}`);
  }

  return rowToIssue(updatedData as IssueRow);
}

export async function getPublicStats(): Promise<PublicStatsResponse> {
  const issues = await listIssues({});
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
      open_by_category[iss.category] = (open_by_category[iss.category] ?? 0) + 1;
    }
  }

  return {
    total_issues,
    resolved_issues,
    avg_resolution_days,
    open_by_category,
  };
}

export async function getOfficerAnalytics(): Promise<OfficerAnalyticsResponse> {
  const issues = await listIssues({});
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

  const by_department: DepartmentAnalytics[] = Array.from(deptMap.entries()).map(
    ([department, stats]) => {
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
    }
  );

  const overdue_issues = issues
    .filter(
      (i) =>
        i.status !== 'resolved' &&
        (i.age_days >= 5 || i.escalation_level >= 2)
    )
    .sort((a, b) => b.severity_score - a.severity_score);

  const hotspots = computeHotspots(issues);

  return {
    by_department,
    overdue_issues,
    hotspots,
  };
}
