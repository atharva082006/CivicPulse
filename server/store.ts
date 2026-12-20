import fs from 'node:fs';
import path from 'node:path';
import type {
  Issue,
  IssueCategory,
  IssueStatus,
  Report,
  TimelineEntry,
  UserRole,
} from '../src/types.ts';
import {
  CATEGORY_DEFAULT_DEPARTMENT,
  computeAgeDays,
  computeSeverityMetrics,
} from './intelligence.ts';

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  password_hash: string;
  created_at: string;
}

export interface CivicPulseData {
  users: StoredUser[];
  issues: Issue[];
  reports: Report[];
  timelines: Record<string, TimelineEntry[]>;
  affected_by_user?: Record<string, string[]>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'civicpulse.json');

function daysAgoIso(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function createSeedData(): CivicPulseData {
  const seedSpecs: Array<{
    id: string;
    title: string;
    category: IssueCategory;
    status: IssueStatus;
    lat: number;
    lng: number;
    address_hint: string;
    affected_count: number;
    assigned_to: string | null;
    daysAgo: number;
    updatedDaysAgo: number;
    cover_image_url: string | null;
    descriptions: string[];
    timeline: TimelineEntry[];
  }> = [
    {
      id: 'iss-klp-101',
      title: 'Deep crater pothole near Rajarampuri 6th Lane junction',
      category: 'pothole',
      status: 'open',
      lat: 16.6968,
      lng: 74.2442,
      address_hint: 'Rajarampuri 6th Lane, Kolhapur',
      affected_count: 19,
      assigned_to: null,
      daysAgo: 8.5,
      updatedDaysAgo: 0.4,
      cover_image_url: '/src/assets/images/issue_pothole_road_1797575999571.jpg',
      descriptions: [
        'Wide broken asphalt crater right in the middle lane near 6th Lane bus stop causing two-wheelers to swerve.',
        'Rainwater keeps filling the pothole at Rajarampuri 6th Lane corner, impossible to judge depth at night.',
        'Multiple auto-rickshaws bottomed out at the 6th Lane junction crater this morning.',
        'Broken tar edges spreading across the lane outside the grocery row on Rajarampuri 6th Lane.',
        'Severe road cavity near bus sign; urgently needs resurfacing before evening traffic.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Initial citizen report logged at Rajarampuri 6th Lane.',
          at: daysAgoIso(8.5),
          by: 'Citizen Intake',
        },
        {
          status: 'open',
          note: 'Merged 4 duplicate complaints within 180m; severity escalated to critical.',
          at: daysAgoIso(0.4),
          by: 'CivicPulse Deduplication Engine',
        },
      ],
    },
    {
      id: 'iss-klp-102',
      title: 'Burst water supply main pooling across Shahupuri 3rd Lane',
      category: 'water_leak',
      status: 'in_progress',
      lat: 16.7042,
      lng: 74.2385,
      address_hint: 'Shahupuri 3rd Lane, Kolhapur',
      affected_count: 22,
      assigned_to: 'R. Deshmukh (Water Works)',
      daysAgo: 4.2,
      updatedDaysAgo: 0.2,
      cover_image_url: '/src/assets/images/issue_water_leak_1797576001605.jpg',
      descriptions: [
        'Pressurized pipe joint leaking clean drinking water onto the intersection near Shahupuri 3rd Lane.',
        'Continuous water gushing from roadside valve chamber flooding half the road near bank corner.',
        'Morning water pressure dropped in nearby buildings while valve continues overflowing into street.',
        'Muddy puddles forming across Shahupuri crossroad due to broken municipal supply pipe.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported pressurized supply main leak at Shahupuri 3rd Lane.',
          at: daysAgoIso(4.2),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Dispatched to Water Supply emergency valve crew.',
          at: daysAgoIso(2.1),
          by: 'Municipal Control Desk',
        },
        {
          status: 'in_progress',
          note: 'Valve isolation underway; excavation scheduled for flange replacement.',
          at: daysAgoIso(0.2),
          by: 'R. Deshmukh',
        },
      ],
    },
    {
      id: 'iss-klp-103',
      title: 'Overflowing municipal waste bin near Rankala Lake Chowpatty',
      category: 'garbage',
      status: 'assigned',
      lat: 16.6915,
      lng: 74.2128,
      address_hint: 'Rankala Lake Chowpatty, Kolhapur',
      affected_count: 14,
      assigned_to: 'Ward 14 Sanitation Squad',
      daysAgo: 3.6,
      updatedDaysAgo: 0.8,
      cover_image_url:
        '/src/assets/images/issue_garbage_overflow_1797576001459.jpg',
      descriptions: [
        'Blue municipal dumpster overflowing onto footpath near Rankala evening food stalls.',
        'Stray cattle scattering plastic waste from unemptied bin beside brick wall near Rankala.',
        'Foul odor along Rankala walkway because waste container has not been cleared in three days.',
        'Garbage spilling onto carriageway near Rankala gate.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported overflowing container at Rankala Lake Chowpatty.',
          at: daysAgoIso(3.6),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Assigned to Sanitation Ward 14 morning compactor route.',
          at: daysAgoIso(0.8),
          by: 'Sanitation Supervisor',
        },
      ],
    },
    {
      id: 'iss-klp-104',
      title: 'Clogged roadside storm drain grate outside CBS Bus Stand',
      category: 'drainage',
      status: 'open',
      lat: 16.7021,
      lng: 74.2414,
      address_hint: 'Station Road / CBS, Kolhapur',
      affected_count: 11,
      assigned_to: null,
      daysAgo: 6.1,
      updatedDaysAgo: 1.0,
      cover_image_url:
        '/src/assets/images/issue_drainage_clog_1797576001646.jpg',
      descriptions: [
        'Stormwater grate completely blocked with wet leaves and plastic cups outside CBS Station Road.',
        'Stagnant water backing up along Station Road curb blocking pedestrian crossing.',
        'Drain chamber choked near tea stall; water pools onto asphalt every afternoon.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Drainage blockage logged at Station Road / CBS.',
          at: daysAgoIso(6.1),
          by: 'Citizen Intake',
        },
      ],
    },
    {
      id: 'iss-klp-105',
      title: 'Streetlight stretch outage along Tarabai Park Avenue',
      category: 'streetlight',
      status: 'assigned',
      lat: 16.7124,
      lng: 74.2465,
      address_hint: 'Tarabai Park Avenue, Kolhapur',
      affected_count: 9,
      assigned_to: 'M. Kulkarni (Electrical)',
      daysAgo: 4.8,
      updatedDaysAgo: 1.2,
      cover_image_url: null,
      descriptions: [
        'Four consecutive LED street poles dark between Tarabai Park garden and main crossroad.',
        'Evening pedestrians struggling due to zero street illumination near Tarabai Park circle.',
        'Feeder pillar tripping every dusk along Tarabai Park Avenue.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported multi-pole streetlight outage in Tarabai Park.',
          at: daysAgoIso(4.8),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Assigned to Electrical Zone-B bucket van team.',
          at: daysAgoIso(1.2),
          by: 'Electrical Control',
        },
      ],
    },
    {
      id: 'iss-klp-106',
      title: 'Overflowing drain manhole at Ruikar Colony crossroad',
      category: 'drainage',
      status: 'open',
      lat: 16.7085,
      lng: 74.2562,
      address_hint: 'Ruikar Colony, Kolhapur',
      affected_count: 16,
      assigned_to: null,
      daysAgo: 9.0,
      updatedDaysAgo: 0.5,
      cover_image_url: null,
      descriptions: [
        'Main drainage manhole overflowing across Ruikar Colony entrance lane.',
        'Wastewater flowing near residential compound walls in Ruikar Colony.',
        'Severe foul smell and mosquitoes near blocked Ruikar Colony culvert.',
        'Manhole cover displaced slightly while sewage backs up into side gutter.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Logged overflowing manhole at Ruikar Colony.',
          at: daysAgoIso(9.0),
          by: 'Citizen Intake',
        },
      ],
    },
    {
      id: 'iss-klp-107',
      title: 'Choked drainage channel near Mahalaxmi Temple East Gate',
      category: 'drainage',
      status: 'in_progress',
      lat: 16.6948,
      lng: 74.2229,
      address_hint: 'Mahalaxmi Temple East Gate, Kolhapur',
      affected_count: 8,
      assigned_to: 'Jetting Unit 2',
      daysAgo: 5.3,
      updatedDaysAgo: 0.3,
      cover_image_url: null,
      descriptions: [
        'Stone side-gutter blocked near Mahadwar Road east approach.',
        'Pilgrim footpath getting splashed due to backed up drain grate.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported choked gutter near Mahalaxmi East Gate.',
          at: daysAgoIso(5.3),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Assigned to Old City Drainage Jetting Unit 2.',
          at: daysAgoIso(2.0),
          by: 'Ward Officer',
        },
        {
          status: 'in_progress',
          note: 'Desilting and high-pressure jetting currently active on site.',
          at: daysAgoIso(0.3),
          by: 'Jetting Unit 2',
        },
      ],
    },
    {
      id: 'iss-klp-108',
      title: 'Uncollected waste pile near Kasba Bawada market lane',
      category: 'garbage',
      status: 'open',
      lat: 16.7275,
      lng: 74.2448,
      address_hint: 'Kasba Bawada Main Road, Kolhapur',
      affected_count: 12,
      assigned_to: null,
      daysAgo: 7.4,
      updatedDaysAgo: 1.5,
      cover_image_url: null,
      descriptions: [
        'Mixed household and vegetable market waste dumped near Kasba Bawada turn.',
        'Collection tipper skipped Kasba Bawada lane 3 for four days.',
        'Organic waste rotting along road shoulder near school bus stop.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported accumulated waste pile at Kasba Bawada Main Road.',
          at: daysAgoIso(7.4),
          by: 'Citizen Intake',
        },
      ],
    },
    {
      id: 'iss-klp-109',
      title: 'Broken asphalt edge near Nagala Park Collector Road',
      category: 'pothole',
      status: 'open',
      lat: 16.7162,
      lng: 74.2361,
      address_hint: 'Nagala Park Collector Road, Kolhapur',
      affected_count: 5,
      assigned_to: null,
      daysAgo: 3.1,
      updatedDaysAgo: 1.8,
      cover_image_url: null,
      descriptions: [
        'Sunken trench cut after cable work never patched properly near Collector Office.',
        'Loose gravel and pothole right before the speed breaker in Nagala Park.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported unpatched trench pothole in Nagala Park.',
          at: daysAgoIso(3.1),
          by: 'Citizen Intake',
        },
      ],
    },
    {
      id: 'iss-klp-110',
      title: 'Streetlight pole outage near Shivaji University Gate',
      category: 'streetlight',
      status: 'resolved',
      lat: 16.6789,
      lng: 74.2535,
      address_hint: 'Shivaji University Road, Kolhapur',
      affected_count: 7,
      assigned_to: 'S. Patil (Electrical)',
      daysAgo: 10.0,
      updatedDaysAgo: 6.0,
      cover_image_url: null,
      descriptions: [
        'Three streetlights off outside Shivaji University main gate pedestrian crossing.',
        'Dark stretch near bus shelter after 7 PM.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported streetlight outage at Shivaji University Gate.',
          at: daysAgoIso(10.0),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Assigned to South Zone Electrical crew.',
          at: daysAgoIso(8.5),
          by: 'Control Room',
        },
        {
          status: 'in_progress',
          note: 'Replaced damaged underground relay fuse and LED driver.',
          at: daysAgoIso(7.0),
          by: 'S. Patil',
        },
        {
          status: 'resolved',
          note: 'Verified all 3 poles operational during night inspection.',
          at: daysAgoIso(6.0),
          by: 'S. Patil',
        },
      ],
    },
    {
      id: 'iss-klp-111',
      title: 'Low-pressure pipe seepage near Bindu Chowk corner',
      category: 'water_leak',
      status: 'resolved',
      lat: 16.6989,
      lng: 74.2271,
      address_hint: 'Bindu Chowk, Kolhapur',
      affected_count: 6,
      assigned_to: 'V. Jadhav (Water Supply)',
      daysAgo: 12.0,
      updatedDaysAgo: 9.0,
      cover_image_url: null,
      descriptions: [
        'Continuous seepage emerging from stone pavement joint at Bindu Chowk.',
        'Slippery moss forming around leaking service line.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Reported pipe seepage at Bindu Chowk.',
          at: daysAgoIso(12.0),
          by: 'Citizen Intake',
        },
        {
          status: 'assigned',
          note: 'Assigned to Central Ward Water Maintenance.',
          at: daysAgoIso(11.0),
          by: 'Control Room',
        },
        {
          status: 'resolved',
          note: 'Replaced corroded service ferrule and patched road surface.',
          at: daysAgoIso(9.0),
          by: 'V. Jadhav',
        },
      ],
    },
    {
      id: 'iss-klp-112',
      title: 'Road shoulder erosion along Kalamba Lake Road',
      category: 'pothole',
      status: 'open',
      lat: 16.6695,
      lng: 74.2255,
      address_hint: 'Kalamba Lake Road, Kolhapur',
      affected_count: 4,
      assigned_to: null,
      daysAgo: 2.0,
      updatedDaysAgo: 2.0,
      cover_image_url: null,
      descriptions: [
        'Road shoulder crumbling near Kalamba Lake bund curve, dangerous for cyclists.',
      ],
      timeline: [
        {
          status: 'open',
          note: 'Initial report submitted for Kalamba Lake Road.',
          at: daysAgoIso(2.0),
          by: 'Citizen Intake',
        },
      ],
    },
  ];

  const issues: Issue[] = [];
  const reports: Report[] = [];
  const timelines: Record<string, TimelineEntry[]> = {};

  for (const spec of seedSpecs) {
    const createdAt = daysAgoIso(spec.daysAgo);
    const updatedAt = daysAgoIso(spec.updatedDaysAgo);
    const reportCount = spec.descriptions.length;
    const ageDays = computeAgeDays(createdAt);
    const metrics = computeSeverityMetrics({
      category: spec.category,
      report_count: reportCount,
      affected_count: spec.affected_count,
      age_days: ageDays,
      status: spec.status,
    });

    issues.push({
      id: spec.id,
      title: spec.title,
      category: spec.category,
      status: spec.status,
      lat: spec.lat,
      lng: spec.lng,
      address_hint: spec.address_hint,
      severity_score: metrics.severity_score,
      severity_label: metrics.severity_label,
      report_count: reportCount,
      affected_count: spec.affected_count,
      department: CATEGORY_DEFAULT_DEPARTMENT[spec.category],
      assigned_to: spec.assigned_to,
      escalation_level: metrics.escalation_level,
      age_days: ageDays,
      created_at: createdAt,
      updated_at: updatedAt,
      cover_image_url: spec.cover_image_url,
    });

    spec.descriptions.forEach((desc, idx) => {
      const jitterLat = (idx - 1) * 0.00018;
      const jitterLng = (idx % 2 === 0 ? 1 : -1) * 0.00015;
      reports.push({
        id: `rep-${spec.id}-${idx + 1}`,
        issue_id: spec.id,
        description: desc,
        category: spec.category,
        lat: Math.round((spec.lat + jitterLat) * 100000) / 100000,
        lng: Math.round((spec.lng + jitterLng) * 100000) / 100000,
        image_url: idx === 0 ? spec.cover_image_url : null,
        created_at: daysAgoIso(Math.max(0.2, spec.daysAgo - idx * 1.1)),
      });
    });

    timelines[spec.id] = spec.timeline;
  }

  return {
    users: [],
    issues,
    reports,
    timelines,
    affected_by_user: {},
  };
}

let cachedData: CivicPulseData | null = null;

export function loadStore(): CivicPulseData {
  if (cachedData) return cachedData;
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as CivicPulseData;
      if (
        Array.isArray(parsed.issues) &&
        Array.isArray(parsed.reports) &&
        Array.isArray(parsed.users) &&
        parsed.timelines
      ) {
        cachedData = parsed;
        return cachedData;
      }
    }
  } catch (err) {
    console.error('Failed to read CivicPulse data file, re-seeding:', err);
  }
  cachedData = createSeedData();
  saveStore(cachedData);
  return cachedData;
}

export function saveStore(data: CivicPulseData): void {
  cachedData = data;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

export function refreshIssueMetrics(issue: Issue): Issue {
  const age_days = computeAgeDays(issue.created_at);
  const metrics = computeSeverityMetrics({
    category: issue.category,
    report_count: issue.report_count,
    affected_count: issue.affected_count,
    age_days,
    status: issue.status,
  });
  return {
    ...issue,
    age_days,
    severity_score: metrics.severity_score,
    severity_label: metrics.severity_label,
    escalation_level: metrics.escalation_level,
  };
}
