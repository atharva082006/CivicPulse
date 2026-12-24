import { ArrowRight, Search, ThumbsUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  fetchIssues,
  fetchPublicStats,
  logoutUser,
  markIssueAffected,
  refreshSession,
} from './api/client.js';
import { AuthModal } from './components/AuthModal.tsx';
import { IssueDetailPage } from './components/IssueDetailPage.tsx';
import { LeafletPublicMap } from './components/LeafletPublicMap.tsx';
import {
  type MyReportEntry,
  MyReportsView,
} from './components/MyReportsView.tsx';
import { OfficerDeskView } from './components/OfficerDeskView.tsx';
import { PublicStatsView } from './components/PublicStatsView.tsx';
import { ReportFormView } from './components/ReportFormView.tsx';
import {
  Badge,
  Button,
  Card,
  Input,
  Skeleton,
  ToastContainer,
  type ToastItem,
} from './components/ui/index.ts';
import type {
  Issue,
  IssueCategory,
  IssueStatus,
  PublicStatsResponse,
  SubmitReportResponse,
  User,
  UserRole,
} from './types.ts';
import {
  CATEGORY_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from './utils/format.ts';

type WorkspaceTab =
  | 'home'
  | 'report'
  | 'map'
  | 'my-reports'
  | 'officer'
  | 'detail';

function getProtectedPathFromUrl(): 'report' | 'my-reports' | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === '/report') return 'report';
  if (path === '/my-reports') return 'my-reports';
  return null;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('home');
  const [returnTab, setReturnTab] = useState<Exclude<WorkspaceTab, 'detail'>>(
    'map'
  );

  // Auth token kept strictly in React memory
  const [token, setToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [tokenExpiresAt, setTokenExpiresAt] = useState<number | null>(null);
  const [user, setUser] = useState<User | null>(null);

  // Sign out cleanly if any authenticated request returns 401
  useEffect(() => {
    const handleUnauthorized = () => {
      setToken(null);
      setRefreshToken(null);
      setTokenExpiresAt(null);
      setUser(null);
    };
    window.addEventListener('civicpulse:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('civicpulse:unauthorized', handleUnauthorized);
  }, []);

  // Refresh Supabase access token shortly before expiry
  useEffect(() => {
    if (!refreshToken || !tokenExpiresAt) return;
    const msUntilRefresh = tokenExpiresAt * 1000 - Date.now() - 60_000;
    const delay = Math.max(5_000, msUntilRefresh);
    const timer = window.setTimeout(async () => {
      try {
        const refreshed = await refreshSession(refreshToken);
        setToken(refreshed.token);
        setRefreshToken(refreshed.refresh_token ?? refreshToken);
        setTokenExpiresAt(refreshed.expires_at ?? null);
        setUser(refreshed.user);
      } catch {
        setToken(null);
        setRefreshToken(null);
        setTokenExpiresAt(null);
        setUser(null);
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [refreshToken, tokenExpiresAt]);
  const [authModalOpen, setAuthModalOpen] = useState(
    () => getProtectedPathFromUrl() !== null
  );
  const [pendingTab, setPendingTab] = useState<'report' | 'my-reports' | null>(
    () => getProtectedPathFromUrl()
  );
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>(
    'login'
  );
  const [authDefaultRole, setAuthDefaultRole] = useState<UserRole>('citizen');

  // Issues & stats
  const [issues, setIssues] = useState<Issue[]>([]);
  const [allIssuesCache, setAllIssuesCache] = useState<Issue[]>([]);
  const [publicStats, setPublicStats] = useState<PublicStatsResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Public map filters + search
  const [statusFilter, setStatusFilter] = useState<IssueStatus | ''>('');
  const [categoryFilter, setCategoryFilter] = useState<IssueCategory | ''>('');
  const [sortBy, setSortBy] = useState<'severity' | 'newest' | 'oldest'>(
    'severity'
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Session report tracking for "My reports"
  const [myReports, setMyReports] = useState<MyReportEntry[]>([]);
  const [affectedIssueIds, setAffectedIssueIds] = useState<string[]>([]);

  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);
  const [affectingId, setAffectingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback(
    (message: string, tone: 'success' | 'info' | 'error' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev, { id, message, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  const loadWorkspaceData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [filteredRes, allRes, statsRes] = await Promise.all([
        fetchIssues({
          status: statusFilter,
          category: categoryFilter,
          sort: sortBy,
        }),
        fetchIssues({ sort: 'severity' }),
        fetchPublicStats(),
      ]);
      setIssues(filteredRes.items);
      setAllIssuesCache(allRes.items);
      setPublicStats(statsRes);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load CivicPulse issues'
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, sortBy]);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  function openProtectedTab(tab: 'report' | 'my-reports') {
    if (!user) {
      setPendingTab(tab);
      setAuthModalMode('login');
      setAuthDefaultRole('citizen');
      setAuthModalOpen(true);
      return;
    }
    setActiveTab(tab);
  }

  function openIssueDetail(issueId: string, fromTab?: Exclude<WorkspaceTab, 'detail'>) {
    setSelectedIssueId(issueId);
    if (fromTab) {
      setReturnTab(fromTab);
    } else if (activeTab !== 'detail') {
      setReturnTab(activeTab);
    }
    setActiveTab('detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleIssueUpdated(updated: Issue) {
    setIssues((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
    setAllIssuesCache((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
    setAffectedIssueIds((prev) =>
      prev.includes(updated.id) ? prev : [updated.id, ...prev]
    );
    fetchPublicStats()
      .then(setPublicStats)
      .catch(() => {});
  }

  function handleReportSubmitted(res: SubmitReportResponse) {
    setMyReports((prev) => [
      {
        reportId: res.report.id,
        issueId: res.issue.id,
        description: res.report.description,
        merged: res.merged,
        submittedAt: res.report.created_at,
      },
      ...prev,
    ]);
    loadWorkspaceData();
  }

  async function handleQuickAffected(issueId: string) {
    setAffectingId(issueId);
    try {
      const res = await markIssueAffected(issueId);
      handleIssueUpdated(res.issue);
      pushToast('Added your confirmation to this issue.', 'success');
    } catch {
      pushToast('Could not record confirmation.', 'error');
    } finally {
      setAffectingId(null);
    }
  }

  const searchedIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return issues;
    return issues.filter(
      (iss) =>
        iss.title.toLowerCase().includes(q) ||
        iss.address_hint.toLowerCase().includes(q) ||
        iss.category.toLowerCase().includes(q) ||
        iss.department.toLowerCase().includes(q) ||
        iss.id.toLowerCase().includes(q)
    );
  }, [issues, searchQuery]);

  const totalComplaintsMerged = allIssuesCache.reduce(
    (sum, i) => sum + i.report_count,
    0
  );

  const featuredIssues = allIssuesCache.slice(0, 3);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F5] text-[#1F1E1D]">
      {/* Warm editorial top navigation bar */}
      <header className="bg-[#FAF9F5]/95 backdrop-blur-sm border-b border-[#E5E2DC] sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="font-serif text-xl font-medium tracking-tight text-[#1F1E1D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            CivicPulse
          </button>

          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-6 overflow-x-auto text-sm"
          >
            {(
              [
                ['report', 'Report an issue'],
                ['map', 'Public map'],
                ...(!user || user.role === 'citizen'
                  ? ([['my-reports', 'My reports']] as const)
                  : []),
                ...(user && (user.role === 'officer' || user.role === 'admin')
                  ? ([['officer', 'Officer dashboard']] as const)
                  : []),
              ] as const
            ).map(([tabKey, label]) => {
              const isCurrent =
                activeTab === tabKey ||
                (activeTab === 'detail' && returnTab === tabKey);
              return (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => {
                    if (tabKey === 'report' || tabKey === 'my-reports') {
                      openProtectedTab(tabKey);
                    } else {
                      setActiveTab(tabKey);
                    }
                  }}
                  className={`py-1.5 whitespace-nowrap shrink-0 border-b transition-colors cursor-pointer ${
                    isCurrent
                      ? 'border-[#D97757] text-[#1F1E1D] font-medium'
                      : 'border-transparent text-[#6A665E] hover:text-[#1F1E1D]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            {user ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const prevToken = token;
                  setToken(null);
                  setRefreshToken(null);
                  setTokenExpiresAt(null);
                  setUser(null);
                  if (prevToken) {
                    logoutUser(prevToken).catch(() => {});
                  }
                  if (activeTab === 'report' || activeTab === 'my-reports') {
                    setActiveTab('home');
                  }
                  pushToast('Signed out of CivicPulse.');
                }}
              >
                {user.name} · Logout
              </Button>
            ) : (
              <Button
                size="lg"
                onClick={() => {
                  setPendingTab(null);
                  setAuthModalMode('login');
                  setAuthDefaultRole('citizen');
                  setAuthModalOpen(true);
                }}
              >
                Login
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 py-10">
        {activeTab === 'home' && (
          <div className="space-y-16 animate-fade-in">
            {/* Calm Hero Landing */}
            <section className="pt-8 pb-6 sm:pt-14 sm:pb-10 max-w-3xl space-y-6">
              <p className="text-xs font-medium text-[#757169]">
                Kolhapur Municipal Problem Intelligence
              </p>
              <h1 className="text-4xl sm:text-5xl font-normal leading-[1.15] text-[#1F1E1D] text-balance">
                Every citizen complaint, thoughtfully grouped into one trackable
                civic record.
              </h1>
              <p className="text-base sm:text-lg text-[#57544F] leading-relaxed max-w-2xl">
                When neighbors report the same pothole, water leak, or blocked
                drainage in Kolhapur, CivicPulse merges duplicate reports
                automatically—raising collective severity without cluttering
                city desks.
              </p>
              <div className="flex flex-wrap items-center gap-5 pt-2">
                <Button size="lg" onClick={() => openProtectedTab('report')}>
                  Report a problem
                </Button>
                <button
                  type="button"
                  onClick={() => setActiveTab('map')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#57544F] hover:text-[#1F1E1D] transition-colors cursor-pointer"
                >
                  Explore public map
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>

            <section className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E2DC] bg-white border border-[#E5E2DC] rounded-2xl">
                <div className="p-6">
                  <p className="text-xs text-[#757169]">Unified Issues</p>
                  <p className="mt-1.5 text-2xl font-medium font-mono tabular-nums text-[#1F1E1D]">
                    {publicStats?.total_issues ?? allIssuesCache.length}
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#757169]">
                    Complaints Consolidated
                  </p>
                  <p className="mt-1.5 text-2xl font-medium font-mono tabular-nums text-[#D97757]">
                    {totalComplaintsMerged}
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#757169]">Resolved Cases</p>
                  <p className="mt-1.5 text-2xl font-medium font-mono tabular-nums text-[#2F6844]">
                    {publicStats?.resolved_issues ?? 0}
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#757169]">Avg Resolution Time</p>
                  <p className="mt-1.5 text-2xl font-medium font-mono tabular-nums text-[#1F1E1D]">
                    {publicStats?.avg_resolution_days ?? 0}d
                  </p>
                </div>
              </div>
            </section>

            <section className="space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-medium text-[#1F1E1D]">
                  Active high-priority clusters in Kolhapur
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('map')}
                  className="text-xs font-medium text-[#D97757] hover:underline cursor-pointer"
                >
                  View all {allIssuesCache.length} issues
                </button>
              </div>

              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {[1, 2, 3].map((n) => (
                    <Skeleton key={n} className="h-44 rounded-2xl" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {featuredIssues.map((iss) => (
                    <Card
                      key={iss.id}
                      className="flex flex-col justify-between gap-4 hover:border-[#D6D2C9] transition-colors"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={iss.status}>
                            {STATUS_LABELS[iss.status]}
                          </Badge>
                          <Badge tone={iss.severity_label}>
                            {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                            <span className="ml-1 font-mono tabular-nums">
                              {iss.severity_score}
                            </span>
                          </Badge>
                        </div>
                        <button
                          type="button"
                          onClick={() => openIssueDetail(iss.id, 'home')}
                          className="text-left text-base font-medium text-[#1F1E1D] hover:text-[#D97757] transition-colors line-clamp-2 cursor-pointer"
                        >
                          {iss.title}
                        </button>
                        <p className="text-xs text-[#757169]">
                          {iss.address_hint} · {CATEGORY_LABELS[iss.category]}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-[#E5E2DC] flex items-center justify-between text-xs">
                        <span className="font-mono tabular-nums text-[#57544F]">
                          {iss.report_count} reports · {iss.affected_count}{' '}
                          affected
                        </span>
                        <button
                          type="button"
                          onClick={() => openIssueDetail(iss.id, 'home')}
                          className="font-medium text-[#D97757] hover:underline cursor-pointer"
                        >
                          Inspect
                        </button>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'map' && (
          <div className="space-y-6 animate-fade-in">
            {/* Page Title & Top Public Stats Strip */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 border-b border-[#E5E2DC] pb-5">
              <div>
                <h1 className="text-3xl font-medium text-[#1F1E1D]">
                  Public map
                </h1>
                <p className="mt-1.5 text-sm text-[#57544F] max-w-2xl">
                  Clustered civic issues across Kolhapur. Click any marker or
                  list card to inspect merged reports and timeline.
                </p>
              </div>

              {/* Compact /stats/public strip */}
              <div className="grid grid-cols-3 divide-x divide-[#E5E2DC] bg-white border border-[#E5E2DC] rounded-2xl shrink-0">
                <div className="px-4 py-2.5">
                  <p className="text-[11px] text-[#757169]">Total</p>
                  <p className="text-base font-medium font-mono tabular-nums text-[#1F1E1D]">
                    {publicStats?.total_issues ?? allIssuesCache.length}
                  </p>
                </div>
                <div className="px-4 py-2.5">
                  <p className="text-[11px] text-[#757169]">Resolved</p>
                  <p className="text-base font-medium font-mono tabular-nums text-[#2F6844]">
                    {publicStats?.resolved_issues ?? 0}
                  </p>
                </div>
                <div className="px-4 py-2.5">
                  <p className="text-[11px] text-[#757169]">Avg resolve</p>
                  <p className="text-base font-medium font-mono tabular-nums text-[#1F1E1D]">
                    {publicStats?.avg_resolution_days ?? 0}d
                  </p>
                </div>
              </div>
            </div>

            {/* Soft Pill Filters: Status, Category, Sort */}
            <Card padding="sm" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Status Pill Group */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[#757169] mr-1">
                    Status:
                  </span>
                  {(
                    [
                      ['', 'All'],
                      ['open', 'Open'],
                      ['assigned', 'Assigned'],
                      ['in_progress', 'In Progress'],
                      ['resolved', 'Resolved'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setStatusFilter(value)}
                      className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        statusFilter === value
                          ? 'bg-[#D97757] text-white border-[#D97757]'
                          : 'bg-[#FAF9F5] text-[#57544F] border-[#E5E2DC] hover:text-[#1F1E1D] hover:border-[#D6D2C9]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Sort Pill Group */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[#757169] mr-1">
                    Sort:
                  </span>
                  {(
                    [
                      ['severity', 'Severity'],
                      ['newest', 'Newest'],
                      ['oldest', 'Oldest'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setSortBy(value)}
                      className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        sortBy === value
                          ? 'bg-[#1F1E1D] text-white border-[#1F1E1D]'
                          : 'bg-[#FAF9F5] text-[#57544F] border-[#E5E2DC] hover:text-[#1F1E1D] hover:border-[#D6D2C9]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Pill Group */}
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E5E2DC]">
                <span className="text-[11px] font-medium text-[#757169] mr-1">
                  Category:
                </span>
                <button
                  type="button"
                  onClick={() => setCategoryFilter('')}
                  className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === ''
                      ? 'bg-[#D97757] text-white border-[#D97757]'
                      : 'bg-[#FAF9F5] text-[#57544F] border-[#E5E2DC] hover:text-[#1F1E1D] hover:border-[#D6D2C9]'
                  }`}
                >
                  All
                </button>
                {(Object.keys(CATEGORY_LABELS) as IssueCategory[]).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1 text-xs font-medium rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        categoryFilter === cat
                          ? 'bg-[#D97757] text-white border-[#D97757]'
                          : 'bg-[#FAF9F5] text-[#57544F] border-[#E5E2DC] hover:text-[#1F1E1D] hover:border-[#D6D2C9]'
                      }`}
                    >
                      {CATEGORY_LABELS[cat]}
                    </button>
                  )
                )}
              </div>
            </Card>

            {error && (
              <div className="p-4 text-sm text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-2xl">
                {error}
              </div>
            )}

            {/* Main Map + Searchable Side Panel */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7">
                <LeafletPublicMap
                  issues={searchedIssues}
                  selectedIssueId={selectedIssueId}
                  onSelectIssue={(iss) => openIssueDetail(iss.id, 'map')}
                  heightClass="h-[460px] lg:h-[580px]"
                />
              </div>

              <Card
                padding="none"
                className="lg:col-span-5 flex flex-col overflow-hidden h-[520px] lg:h-[630px]"
              >
                <div className="p-4 border-b border-[#E5E2DC] space-y-3 shrink-0 bg-[#FAF9F5]">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-medium text-[#1F1E1D]">
                      Issues in Kolhapur
                    </h2>
                    <span className="text-xs font-mono tabular-nums text-[#757169]">
                      {searchedIssues.length} shown
                    </span>
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#757169] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      type="search"
                      aria-label="Search issues"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by title, locality, or department..."
                      className="pl-9 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-[#E5E2DC]">
                  {loading ? (
                    <div className="p-5 space-y-4">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Skeleton key={n} className="h-20 rounded-xl" />
                      ))}
                    </div>
                  ) : searchedIssues.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <p className="text-sm font-medium text-[#1F1E1D]">
                        No issues match your search or filters
                      </p>
                      <p className="text-xs text-[#757169]">
                        Try clearing the search query or switching filters.
                      </p>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setStatusFilter('');
                          setCategoryFilter('');
                          setSearchQuery('');
                        }}
                      >
                        Reset Filters
                      </Button>
                    </div>
                  ) : (
                    searchedIssues.map((iss) => (
                      <div
                        key={iss.id}
                        onClick={() => openIssueDetail(iss.id, 'map')}
                        className="p-4 hover:bg-[#FAF9F5] transition-colors cursor-pointer"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-sans text-sm font-medium text-[#1F1E1D] line-clamp-2">
                              {iss.title}
                            </h3>
                            <p className="mt-1 text-xs text-[#757169]">
                              {iss.address_hint} ·{' '}
                              {CATEGORY_LABELS[iss.category]}
                            </p>
                          </div>
                          <Badge tone={iss.severity_label}>
                            <span className="font-mono tabular-nums">
                              {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                              {iss.severity_score}
                            </span>
                          </Badge>
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-3 text-xs">
                          <div className="flex flex-wrap items-center gap-2 text-[#57544F] font-mono tabular-nums">
                            <Badge tone={iss.status}>
                              {STATUS_LABELS[iss.status]}
                            </Badge>
                            <span>{iss.report_count} reports</span>
                            <span>·</span>
                            <span>{Math.round(iss.age_days)}d</span>
                          </div>

                          <button
                            type="button"
                            disabled={affectingId === iss.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickAffected(iss.id);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#D97757] hover:text-[#B85838] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                            Affected ({iss.affected_count})
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </Card>
            </div>

            <PublicStatsView
              issues={allIssuesCache}
              onInspectIssue={(id) => openIssueDetail(id, 'map')}
            />
          </div>
        )}

        {activeTab === 'report' && user && (
          <ReportFormView
            existingIssues={allIssuesCache}
            token={token}
            onReportSubmitted={handleReportSubmitted}
            onIssueAffected={handleIssueUpdated}
            onInspectIssue={(id) => openIssueDetail(id, 'report')}
            onNotify={pushToast}
          />
        )}

        {activeTab === 'my-reports' && user && user.role === 'citizen' && (
          <MyReportsView
            myReports={myReports}
            affectedIssueIds={affectedIssueIds}
            allIssues={allIssuesCache}
            onInspectIssue={(id) => openIssueDetail(id, 'my-reports')}
            onReportClick={() => setActiveTab('report')}
          />
        )}

        {activeTab === 'officer' && (
          <OfficerDeskView
            user={user}
            token={token}
            issues={allIssuesCache}
            onOpenOfficerAuth={() => {
              setAuthModalMode('register');
              setAuthDefaultRole('officer');
              setAuthModalOpen(true);
            }}
            onInspectIssue={(id) => openIssueDetail(id, 'officer')}
            onIssueUpdated={handleIssueUpdated}
            onNotify={pushToast}
          />
        )}

        {activeTab === 'detail' && selectedIssueId && (
          <IssueDetailPage
            issueId={selectedIssueId}
            onBack={() => setActiveTab(returnTab)}
            onIssueUpdated={handleIssueUpdated}
            onNotify={pushToast}
            user={user}
            token={token}
            onOpenAuth={() => {
              setPendingTab(null);
              setAuthModalMode('register');
              setAuthDefaultRole('officer');
              setAuthModalOpen(true);
            }}
            onOpenCitizenAuth={() => {
              setPendingTab(null);
              setAuthModalMode('login');
              setAuthDefaultRole('citizen');
              setAuthModalOpen(true);
            }}
          />
        )}
      </main>

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingTab(null);
        }}
        onSuccess={(newToken, newUser, session) => {
          setToken(newToken);
          setRefreshToken(session?.refreshToken ?? null);
          setTokenExpiresAt(session?.expiresAt ?? null);
          setUser(newUser);
          if (
            pendingTab === 'report' ||
            (pendingTab === 'my-reports' && newUser.role === 'citizen')
          ) {
            setActiveTab(pendingTab);
          }
          setPendingTab(null);
          pushToast(
            `Signed in as ${newUser.name} (${newUser.role}).`,
            'success'
          );
        }}
        initialMode={authModalMode}
        defaultRole={authDefaultRole}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) =>
          setToasts((prev) => prev.filter((t) => t.id !== id))
        }
      />
    </div>
  );
}
