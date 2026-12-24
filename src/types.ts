export type IssueCategory =
  | 'pothole'
  | 'garbage'
  | 'streetlight'
  | 'water_leak'
  | 'drainage'
  | 'other';

export type IssueStatus = 'open' | 'assigned' | 'in_progress' | 'resolved';

export type SeverityLabel = 'low' | 'medium' | 'high' | 'critical';

export type UserRole = 'citizen' | 'officer' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface Issue {
  id: string;
  title: string;
  category: IssueCategory;
  status: IssueStatus;
  lat: number;
  lng: number;
  address_hint: string;
  severity_score: number;
  severity_label: SeverityLabel;
  report_count: number;
  affected_count: number;
  department: string;
  assigned_to: string | null;
  escalation_level: number;
  age_days: number;
  created_at: string;
  updated_at: string;
  cover_image_url: string | null;
}

export interface Report {
  id: string;
  issue_id: string;
  description: string;
  category: IssueCategory;
  lat: number;
  lng: number;
  image_url: string | null;
  image_urls?: string[];
  image_paths?: string[];
  created_at: string;
}

export interface TimelineEntry {
  status: IssueStatus;
  note: string;
  at: string;
  by: string;
}

export interface IssueDetailResponse {
  issue: Issue;
  reports: Report[];
  timeline: TimelineEntry[];
  affected_by_me: boolean;
}

export interface SubmitReportResponse {
  report: Report;
  issue: Issue;
  merged: boolean;
  similar_issues: Issue[];
}

export interface PublicStatsResponse {
  total_issues: number;
  resolved_issues: number;
  avg_resolution_days: number;
  open_by_category: Record<IssueCategory, number>;
}

export interface DepartmentAnalytics {
  department: string;
  open: number;
  resolved: number;
  avg_days: number;
}

export interface HotspotPoint {
  lat: number;
  lng: number;
  count: number;
}

export interface OfficerAnalyticsResponse {
  by_department: DepartmentAnalytics[];
  overdue_issues: Issue[];
  hotspots: HotspotPoint[];
}
