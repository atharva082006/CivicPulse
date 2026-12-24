import type {
  Issue,
  IssueCategory,
  IssueDetailResponse,
  IssueStatus,
  OfficerAnalyticsResponse,
  PublicStatsResponse,
  SubmitReportResponse,
  User,
  UserRole,
} from '../types.ts';

export const API_BASE_URL: string;
export const USE_MOCK: boolean;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string);
}

export function fetchPublicConfig(): Promise<{ open_role_signup: boolean }>;

export function registerUser(payload: {
  name: string;
  email: string;
  password: string;
  role?: UserRole;
  officerCode?: string;
}): Promise<{
  token: string | null;
  refresh_token?: string | null;
  expires_at?: number | null;
  confirmation_required?: boolean;
  user: User;
}>;

export function loginUser(payload: {
  email: string;
  password: string;
}): Promise<{
  token: string;
  refresh_token?: string | null;
  expires_at?: number | null;
  user: User;
}>;

export function refreshSession(refreshToken: string): Promise<{
  token: string;
  refresh_token?: string | null;
  expires_at?: number | null;
  user: User;
}>;

export function logoutUser(token?: string | null): Promise<{ ok: boolean }>;

export function fetchIssues(params?: {
  status?: IssueStatus | '';
  category?: IssueCategory | '';
  sort?: 'severity' | 'newest' | 'oldest';
  lat?: number;
  lng?: number;
  radius_km?: number;
}): Promise<{ items: Issue[]; total: number }>;

export function fetchIssueDetail(
  id: string,
  token?: string | null
): Promise<IssueDetailResponse>;

export function previewSimilarReports(params: {
  lat: number;
  lng: number;
  category?: IssueCategory | '';
  description?: string;
}): Promise<{ similar_issues: Issue[] }>;

export function submitReport(
  payload: {
    description: string;
    category: IssueCategory;
    lat: number;
    lng: number;
    image?: File | null;
    images?: File[];
  },
  token?: string | null
): Promise<SubmitReportResponse>;

export function markIssueAffected(
  id: string,
  token?: string | null
): Promise<{ issue: Issue; already_affected: boolean }>;

export function updateIssueStatus(
  id: string,
  payload: { status: IssueStatus; note: string },
  token: string
): Promise<{ issue: Issue }>;

export function assignIssue(
  id: string,
  payload: { department: string; assigned_to?: string | null },
  token: string
): Promise<{ issue: Issue }>;

export function fetchPublicStats(): Promise<PublicStatsResponse>;

export function fetchOfficerAnalytics(
  token: string
): Promise<OfficerAnalyticsResponse>;

export const reports: {
  preview: typeof previewSimilarReports;
  submit: typeof submitReport;
};

