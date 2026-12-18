import type {
  HotspotPoint,
  Issue,
  IssueCategory,
  IssueStatus,
  Report,
  SeverityLabel,
} from '../src/types.ts';

export const KOLHAPUR_CENTER = { lat: 16.705, lng: 74.243 };

export const VALID_CATEGORIES: IssueCategory[] = [
  'pothole',
  'garbage',
  'streetlight',
  'water_leak',
  'drainage',
  'other',
];

export const VALID_STATUSES: IssueStatus[] = [
  'open',
  'assigned',
  'in_progress',
  'resolved',
];

export const CATEGORY_DEFAULT_DEPARTMENT: Record<IssueCategory, string> = {
  pothole: 'Public Works',
  garbage: 'Sanitation',
  streetlight: 'Electrical',
  water_leak: 'Water Supply',
  drainage: 'Stormwater & Drainage',
  other: 'Civic Operations',
};

const KOLHAPUR_LOCALITIES = [
  { name: 'Rajarampuri 6th Lane', lat: 16.6968, lng: 74.2442 },
  { name: 'Shahupuri 3rd Lane', lat: 16.7042, lng: 74.2385 },
  { name: 'Station Road / CBS', lat: 16.7021, lng: 74.2414 },
  { name: 'Rankala Lake Chowpatty', lat: 16.6915, lng: 74.2128 },
  { name: 'Mahalaxmi Temple East Gate', lat: 16.6948, lng: 74.2229 },
  { name: 'Tarabai Park Avenue', lat: 16.7124, lng: 74.2465 },
  { name: 'Nagala Park Collector Road', lat: 16.7162, lng: 74.2361 },
  { name: 'Shivaji University Road', lat: 16.6789, lng: 74.2535 },
  { name: 'Kasba Bawada Main Road', lat: 16.7275, lng: 74.2448 },
  { name: 'Bindu Chowk', lat: 16.6989, lng: 74.2271 },
  { name: 'Kalamba Lake Road', lat: 16.6695, lng: 74.2255 },
  { name: 'Ruikar Colony', lat: 16.7085, lng: 74.2562 },
  { name: 'Udyam Nagar', lat: 16.6922, lng: 74.2478 },
  { name: 'Laxmipuri Market', lat: 16.7005, lng: 74.2328 },
  { name: 'Mangalwar Peth', lat: 16.6935, lng: 74.2295 },
  { name: 'New Palace Road', lat: 16.7192, lng: 74.2314 },
];

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function resolveKolhapurAddressHint(lat: number, lng: number): string {
  let nearest = KOLHAPUR_LOCALITIES[0];
  let bestDist = Infinity;
  for (const loc of KOLHAPUR_LOCALITIES) {
    const dist = haversineDistanceMeters(lat, lng, loc.lat, loc.lng);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = loc;
    }
  }
  if (bestDist < 120) {
    return `${nearest.name}, Kolhapur`;
  }
  return `Near ${nearest.name}, Kolhapur`;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'near',
  'road',
  'street',
  'area',
  'very',
  'there',
  'have',
  'been',
  'since',
  'into',
  'onto',
  'also',
  'please',
  'issue',
  'problem',
  'kolhapur',
]);

function tokenize(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replaceAll(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(cleaned);
}

export function computeTextSimilarity(a: string, b: string): number {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function computeAgeDays(createdAtIso: string, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdAtIso);
  if (Number.isNaN(createdMs)) return 0;
  const diffDays = (nowMs - createdMs) / (1000 * 60 * 60 * 24);
  return Math.max(0, Math.round(diffDays * 10) / 10);
}

export function computeSeverityMetrics(params: {
  category: IssueCategory;
  report_count: number;
  affected_count: number;
  age_days: number;
  status: IssueStatus;
}): {
  severity_score: number;
  severity_label: SeverityLabel;
  escalation_level: number;
} {
  const baseByCategory: Record<IssueCategory, number> = {
    water_leak: 35,
    drainage: 32,
    pothole: 30,
    streetlight: 24,
    garbage: 22,
    other: 20,
  };

  const base = baseByCategory[params.category] ?? 20;
  const reportBoost = Math.min(35, params.report_count * 7);
  const affectedBoost = Math.min(20, params.affected_count * 1.5);
  const ageBoost = Math.min(15, params.age_days * 1.5);

  const rawScore = Math.round(base + reportBoost + affectedBoost + ageBoost);
  const severity_score = Math.max(0, Math.min(100, rawScore));

  let severity_label: SeverityLabel = 'low';
  if (severity_score >= 80) severity_label = 'critical';
  else if (severity_score >= 60) severity_label = 'high';
  else if (severity_score >= 35) severity_label = 'medium';

  let escalation_level = 0;
  if (params.status !== 'resolved') {
    if (severity_score >= 85 || params.age_days >= 12 || params.report_count >= 8) {
      escalation_level = 3;
    } else if (
      severity_score >= 70 ||
      params.age_days >= 7 ||
      params.report_count >= 5
    ) {
      escalation_level = 2;
    } else if (severity_score >= 50 || params.age_days >= 4) {
      escalation_level = 1;
    }
  }

  return { severity_score, severity_label, escalation_level };
}

export function buildIssueTitle(
  category: IssueCategory,
  description: string,
  addressHint: string
): string {
  const categoryLabel: Record<IssueCategory, string> = {
    pothole: 'Road Surface / Pothole',
    garbage: 'Waste & Sanitation',
    streetlight: 'Streetlight Outage',
    water_leak: 'Water Pipe Leakage',
    drainage: 'Drainage Blockage',
    other: 'Civic Infrastructure',
  };
  const trimmed = description.trim().replace(/\s+/g, ' ');
  const firstClause = trimmed.split(/[.!?\n]/)[0]?.trim() ?? '';
  const shortLocality = addressHint.replace(', Kolhapur', '');
  if (firstClause.length >= 12 && firstClause.length <= 58) {
    const capitalized =
      firstClause.charAt(0).toUpperCase() + firstClause.slice(1);
    return `${capitalized} (${shortLocality})`;
  }
  return `${categoryLabel[category]} at ${shortLocality}`;
}

export interface SimilarIssueMatch {
  issue: Issue;
  distanceMeters: number;
  textSimilarity: number;
  matchScore: number;
}

export function findSimilarIssues(params: {
  issues: Issue[];
  reportsByIssue: Map<string, Report[]>;
  lat: number;
  lng: number;
  category?: IssueCategory;
  description?: string;
  maxDistanceMeters?: number;
  includeResolved?: boolean;
}): SimilarIssueMatch[] {
  const maxDist = params.maxDistanceMeters ?? 650;
  const desc = params.description ?? '';
  const matches: SimilarIssueMatch[] = [];

  for (const issue of params.issues) {
    if (!params.includeResolved && issue.status === 'resolved') continue;
    const distanceMeters = haversineDistanceMeters(
      params.lat,
      params.lng,
      issue.lat,
      issue.lng
    );
    if (distanceMeters > maxDist) continue;

    const categoryMatch = !params.category || issue.category === params.category;
    if (params.category && !categoryMatch && distanceMeters > 180) continue;

    const issueReports = params.reportsByIssue.get(issue.id) ?? [];
    const combinedText = [
      issue.title,
      issue.address_hint,
      ...issueReports.map((r) => r.description),
    ].join(' ');
    const textSimilarity = desc.trim()
      ? computeTextSimilarity(desc, combinedText)
      : 0;

    const spatialScore = Math.max(0, 1 - distanceMeters / maxDist);
    const catBonus = categoryMatch ? 0.4 : 0;
    const matchScore = spatialScore * 0.55 + textSimilarity * 0.35 + catBonus;

    matches.push({
      issue,
      distanceMeters,
      textSimilarity,
      matchScore,
    });
  }

  matches.sort((a, b) => b.matchScore - a.matchScore);
  return matches.slice(0, 5);
}

export function shouldMergeReport(
  candidate: SimilarIssueMatch | undefined,
  category: IssueCategory
): boolean {
  if (!candidate) return false;
  if (candidate.issue.status === 'resolved') return false;
  if (candidate.issue.category !== category) return false;
  if (candidate.distanceMeters <= 250) return true;
  if (candidate.distanceMeters <= 420 && candidate.textSimilarity >= 0.2) {
    return true;
  }
  return false;
}

export function computeHotspots(issues: Issue[]): HotspotPoint[] {
  const active = issues.filter((i) => i.status !== 'resolved');
  const clusters: { latSum: number; lngSum: number; count: number; items: number }[] =
    [];

  for (const issue of active) {
    let assigned = false;
    for (const c of clusters) {
      const centerLat = c.latSum / c.items;
      const centerLng = c.lngSum / c.items;
      if (
        haversineDistanceMeters(issue.lat, issue.lng, centerLat, centerLng) <=
        450
      ) {
        c.latSum += issue.lat;
        c.lngSum += issue.lng;
        c.items += 1;
        c.count += issue.report_count;
        assigned = true;
        break;
      }
    }
    if (!assigned) {
      clusters.push({
        latSum: issue.lat,
        lngSum: issue.lng,
        items: 1,
        count: issue.report_count,
      });
    }
  }

  return clusters
    .map((c) => ({
      lat: Math.round((c.latSum / c.items) * 10000) / 10000,
      lng: Math.round((c.lngSum / c.items) * 10000) / 10000,
      count: c.count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}
