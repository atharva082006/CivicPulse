import type { IssueCategory, IssueStatus, SeverityLabel } from '../types.ts';

export const CATEGORY_LABELS: Record<IssueCategory, string> = {
  pothole: 'Pothole',
  garbage: 'Garbage',
  streetlight: 'Streetlight',
  water_leak: 'Water Leak',
  drainage: 'Drainage',
  other: 'Other',
};

export const STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Open',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  resolved: 'Resolved',
};

export const SEVERITY_LABELS: Record<SeverityLabel, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const DEPARTMENTS = [
  'Public Works',
  'Sanitation',
  'Electrical',
  'Water Supply',
  'Stormwater & Drainage',
  'Civic Operations',
];

export const KOLHAPUR_CENTER = { lat: 16.705, lng: 74.243 };

export const KOLHAPUR_PRESETS = [
  { name: 'Rajarampuri 6th Lane', lat: 16.6968, lng: 74.2442 },
  { name: 'Shahupuri 3rd Lane', lat: 16.7042, lng: 74.2385 },
  { name: 'Station Road / CBS', lat: 16.7021, lng: 74.2414 },
  { name: 'Rankala Lake Chowpatty', lat: 16.6915, lng: 74.2128 },
  { name: 'Tarabai Park Avenue', lat: 16.7124, lng: 74.2465 },
  { name: 'Kasba Bawada Road', lat: 16.7275, lng: 74.2448 },
];

export function severityMarkerColor(
  label: SeverityLabel,
  status: IssueStatus
): string {
  if (status === 'resolved') return '#3D7A54';
  switch (label) {
    case 'critical':
      return '#B54434';
    case 'high':
      return '#D97757';
    case 'medium':
      return '#8B6F47';
    case 'low':
      return '#6F6A61';
  }
}

export function formatRelativeDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}
