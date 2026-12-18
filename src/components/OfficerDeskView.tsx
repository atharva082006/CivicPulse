import {
  AlertTriangle,
  BarChart3,
  Columns3,
  GripVertical,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ApiError,
  assignIssue,
  fetchOfficerAnalytics,
  updateIssueStatus,
} from '../api/client.js';
import type {
  Issue,
  IssueCategory,
  IssueStatus,
  OfficerAnalyticsResponse,
  User,
} from '../types.ts';
import {
  CATEGORY_LABELS,
  DEPARTMENTS,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../utils/format.ts';
import { LeafletHotspotMap } from './LeafletHotspotMap.tsx';
import { Badge, Button, Card, Modal, Select, Skeleton } from './ui/index.ts';

interface OfficerDeskViewProps {
  user: User | null;
  token: string | null;
  issues: Issue[];
  onOpenOfficerAuth: () => void;
  onInspectIssue: (issueId: string) => void;
  onIssueUpdated: (issue: Issue) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'error') => void;
}

const STATUS_COLUMNS: IssueStatus[] = [
  'open',
  'assigned',
  'in_progress',
  'resolved',
];

export const OfficerDeskView: React.FC<OfficerDeskViewProps> = ({
  user,
  token,
  issues,
  onOpenOfficerAuth,
  onInspectIssue,
  onIssueUpdated,
  onNotify,
}) => {
  const [analytics, setAnalytics] = useState<OfficerAnalyticsResponse | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sectionTab, setSectionTab] = useState<'operations' | 'analytics'>(
    'operations'
  );
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');

  // Drag-and-drop + Status Modal state
  const [draggedIssueId, setDraggedIssueId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<IssueStatus | null>(
    null
  );
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    issue: Issue;
    targetStatus: IssueStatus;
  } | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [assignBusyId, setAssignBusyId] = useState<string | null>(null);

  const isAuthorized = user?.role === 'officer' || user?.role === 'admin';

  useEffect(() => {
    if (!isAuthorized || !token) {
      setAnalytics(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchOfficerAnalytics(token)
      .then((res) => {
        if (!cancelled) setAnalytics(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Unable to load officer analytics'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthorized, token, issues]);

  const categoryChartData = useMemo(() => {
    return (Object.keys(CATEGORY_LABELS) as IssueCategory[]).map((cat) => {
      const matching = issues.filter((i) => i.category === cat);
      const openCount = matching.filter((i) => i.status !== 'resolved').length;
      const resolvedCount = matching.filter(
        (i) => i.status === 'resolved'
      ).length;
      return {
        category: CATEGORY_LABELS[cat],
        open: openCount,
        resolved: resolvedCount,
        total: matching.length,
      };
    });
  }, [issues]);

  async function handleDepartmentChange(issue: Issue, department: string) {
    if (!token || department === issue.department) return;
    setAssignBusyId(issue.id);
    try {
      const res = await assignIssue(
        issue.id,
        { department, assigned_to: issue.assigned_to },
        token
      );
      onIssueUpdated(res.issue);
      onNotify(`Assigned "${issue.title}" to ${department}.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Failed to assign department',
        'error'
      );
    } finally {
      setAssignBusyId(null);
    }
  }

  function requestStatusChange(issue: Issue, targetStatus: IssueStatus) {
    if (issue.status === targetStatus) return;
    setStatusNote('');
    setPendingStatusChange({ issue, targetStatus });
  }

  async function handleConfirmStatusChange(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingStatusChange || !token) return;
    const cleanNote = statusNote.trim();
    if (cleanNote.length < 3) return;

    setStatusSubmitting(true);
    try {
      const res = await updateIssueStatus(
        pendingStatusChange.issue.id,
        {
          status: pendingStatusChange.targetStatus,
          note: cleanNote,
        },
        token
      );
      onIssueUpdated(res.issue);
      onNotify(
        `Moved issue to ${STATUS_LABELS[res.issue.status]}.`,
        'success'
      );
      setPendingStatusChange(null);
      setStatusNote('');
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Failed to update status',
        'error'
      );
    } finally {
      setStatusSubmitting(false);
    }
  }

  if (!isAuthorized) {
    return (
      <Card
        padding="lg"
        className="max-w-xl mx-auto my-12 text-center space-y-4 animate-fade-in"
      >
        <div className="w-11 h-11 rounded-2xl bg-[#F5F3EC] border border-[#E5E2DC] text-[#57544F] flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <h1 className="text-2xl font-medium text-[#1F1E1D]">
          Officer dashboard
        </h1>
        <p className="text-sm text-[#57544F] leading-relaxed">
          {user
            ? `You are currently signed in as ${user.name} (${user.role}). Triage boards, department dispatching, and analytics are restricted to municipal officer or admin accounts.`
            : 'Triage boards, department dispatching, and municipal analytics require an authenticated officer or admin session.'}
        </p>
        <div className="pt-2">
          <Button onClick={onOpenOfficerAuth}>
            {user ? 'Switch to Officer / Admin Account' : 'Login as Officer'}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-8 animate-fade-in">
      {/* Header & Operations / Analytics Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E2DC] pb-5">
        <div>
          <h1 className="text-3xl font-medium text-[#1F1E1D]">
            Officer dashboard
          </h1>
          <p className="mt-1.5 text-sm text-[#57544F]">
            Signed in as {user.name} ({user.role}). Manage department triage,
            resolution status, and city-wide trends.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F5F3EC] border border-[#E5E2DC] rounded-xl self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setSectionTab('operations')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
              sectionTab === 'operations'
                ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
                : 'text-[#6A665E] hover:text-[#1F1E1D]'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            Triage Board
          </button>
          <button
            type="button"
            onClick={() => setSectionTab('analytics')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
              sectionTab === 'analytics'
                ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
                : 'text-[#6A665E] hover:text-[#1F1E1D]'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Analytics
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 text-sm text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-2xl">
          {error}
        </div>
      )}

      {loading && !analytics ? (
        <div className="space-y-6">
          <Skeleton className="h-44 w-full rounded-2xl" />
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <Skeleton key={n} className="h-72 rounded-2xl" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* OPERATIONS TAB */}
          {sectionTab === 'operations' && (
            <div className="space-y-8 animate-fade-in">
              {/* Highlighted Overdue and Escalated Section */}
              <section className="rounded-2xl border border-[#F2CFC8] bg-[#FCF4F2] p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-[#9E3524] shrink-0" />
                    <h2 className="text-xl font-medium text-[#1F1E1D]">
                      Overdue and escalated (
                      {analytics?.overdue_issues.length ?? 0})
                    </h2>
                  </div>
                  <p className="text-xs text-[#7E3A2D]">
                    Issues open 5+ days or at escalation level 2–3
                  </p>
                </div>

                {!analytics || analytics.overdue_issues.length === 0 ? (
                  <p className="text-sm text-[#57544F]">
                    No overdue or escalated issues require immediate intervention.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {analytics.overdue_issues.map((iss) => (
                      <div
                        key={iss.id}
                        className="p-4 bg-white border border-[#F2CFC8] rounded-xl space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onInspectIssue(iss.id)}
                            className="text-left text-sm font-medium text-[#1F1E1D] hover:text-[#D97757] transition-colors cursor-pointer"
                          >
                            {iss.title}
                          </button>
                          <Badge tone="critical">
                            L{iss.escalation_level} · {Math.round(iss.age_days)}d
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Badge tone={iss.status}>
                            {STATUS_LABELS[iss.status]}
                          </Badge>
                          <Badge tone={iss.severity_label}>
                            {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                            {iss.severity_score}
                          </Badge>
                          <span className="font-mono tabular-nums text-[#757169]">
                            {iss.report_count} reports
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F4E6E2]">
                          <select
                            aria-label={`Assign department for ${iss.title}`}
                            disabled={assignBusyId === iss.id}
                            value={iss.department}
                            onChange={(e) =>
                              handleDepartmentChange(iss, e.target.value)
                            }
                            className="px-2.5 py-1.5 text-xs bg-[#FAF9F5] border border-[#E5E2DC] rounded-lg text-[#1F1E1D] focus:outline-none focus:border-[#D97757]"
                          >
                            {DEPARTMENTS.map((dept) => (
                              <option key={dept} value={dept}>
                                {dept}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center gap-2">
                            {iss.status !== 'in_progress' && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  requestStatusChange(iss, 'in_progress')
                                }
                              >
                                Start Work
                              </Button>
                            )}
                            <Button
                              size="sm"
                              onClick={() =>
                                requestStatusChange(iss, 'resolved')
                              }
                            >
                              Resolve
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Kanban / Table View Header */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-medium text-[#1F1E1D]">
                    All Issues by Status ({issues.length})
                  </h2>
                  <p className="text-xs text-[#757169]">
                    {viewMode === 'kanban'
                      ? 'Drag cards across columns or use status buttons to record a transition note.'
                      : 'Assign departments inline or update status with an inspection note.'}
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-[#F5F3EC] border border-[#E5E2DC] rounded-xl">
                  <button
                    type="button"
                    onClick={() => setViewMode('kanban')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'kanban'
                        ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
                        : 'text-[#6A665E] hover:text-[#1F1E1D]'
                    }`}
                  >
                    <Columns3 className="w-3.5 h-3.5" />
                    Kanban
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'table'
                        ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
                        : 'text-[#6A665E] hover:text-[#1F1E1D]'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    Table
                  </button>
                </div>
              </div>

              {/* KANBAN VIEW */}
              {viewMode === 'kanban' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
                  {STATUS_COLUMNS.map((colStatus) => {
                    const colIssues = issues.filter(
                      (i) => i.status === colStatus
                    );
                    const isDropTarget = dragOverStatus === colStatus;

                    return (
                      <div
                        key={colStatus}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverStatus !== colStatus) {
                            setDragOverStatus(colStatus);
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverStatus === colStatus) {
                            setDragOverStatus(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverStatus(null);
                          const id =
                            e.dataTransfer.getData('text/plain') ||
                            draggedIssueId;
                          setDraggedIssueId(null);
                          if (!id) return;
                          const droppedIssue = issues.find((i) => i.id === id);
                          if (droppedIssue && droppedIssue.status !== colStatus) {
                            requestStatusChange(droppedIssue, colStatus);
                          }
                        }}
                        className={`rounded-2xl border p-3.5 space-y-3 min-h-[340px] transition-colors ${
                          isDropTarget
                            ? 'bg-[#FBF0EC]/60 border-[#D97757]'
                            : 'bg-[#F5F3EC]/70 border-[#E5E2DC]'
                        }`}
                      >
                        <div className="flex items-center justify-between px-1">
                          <Badge tone={colStatus}>
                            {STATUS_LABELS[colStatus]}
                          </Badge>
                          <span className="text-xs font-mono tabular-nums text-[#757169]">
                            {colIssues.length}
                          </span>
                        </div>

                        <div className="space-y-3">
                          {colIssues.length === 0 ? (
                            <p className="py-8 text-center text-xs text-[#8C877E]">
                              Drop an issue here
                            </p>
                          ) : (
                            colIssues.map((iss) => (
                              <div
                                key={iss.id}
                                draggable
                                onDragStart={(e) => {
                                  setDraggedIssueId(iss.id);
                                  e.dataTransfer.setData('text/plain', iss.id);
                                }}
                                onDragEnd={() => {
                                  setDraggedIssueId(null);
                                  setDragOverStatus(null);
                                }}
                                className="p-3.5 bg-white border border-[#E5E2DC] rounded-xl space-y-2.5 hover:border-[#CFC9BC] transition-colors cursor-grab active:cursor-grabbing"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onInspectIssue(iss.id)}
                                    className="text-left text-xs font-medium text-[#1F1E1D] hover:text-[#D97757] transition-colors line-clamp-2 cursor-pointer"
                                  >
                                    {iss.title}
                                  </button>
                                  <GripVertical className="w-3.5 h-3.5 text-[#B8B2A6] shrink-0 mt-0.5" />
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge tone={iss.severity_label}>
                                    {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                                    {iss.severity_score}
                                  </Badge>
                                  <span className="text-[11px] font-mono tabular-nums text-[#757169]">
                                    {iss.report_count}r ·{' '}
                                    {Math.round(iss.age_days)}d
                                  </span>
                                </div>

                                <div className="pt-2 border-t border-[#E5E2DC] space-y-2">
                                  <select
                                    aria-label={`Assign department for ${iss.title}`}
                                    disabled={assignBusyId === iss.id}
                                    value={iss.department}
                                    onChange={(e) =>
                                      handleDepartmentChange(
                                        iss,
                                        e.target.value
                                      )
                                    }
                                    className="w-full px-2 py-1 text-[11px] bg-[#FAF9F5] border border-[#E5E2DC] rounded-lg text-[#1F1E1D] focus:outline-none focus:border-[#D97757]"
                                  >
                                    {DEPARTMENTS.map((dept) => (
                                      <option key={dept} value={dept}>
                                        {dept}
                                      </option>
                                    ))}
                                  </select>

                                  <div className="flex flex-wrap gap-1">
                                    {STATUS_COLUMNS.filter(
                                      (s) => s !== iss.status
                                    ).map((target) => (
                                      <button
                                        key={target}
                                        type="button"
                                        onClick={() =>
                                          requestStatusChange(iss, target)
                                        }
                                        className="px-2 py-0.5 text-[10px] font-medium text-[#57544F] hover:text-[#1F1E1D] bg-[#FAF9F5] hover:bg-[#EFECE5] border border-[#E5E2DC] rounded-md transition-colors cursor-pointer"
                                      >
                                        → {STATUS_LABELS[target]}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* TABLE VIEW */
                <Card padding="none" className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E5E2DC] bg-[#FAF9F5] text-[11px] font-medium text-[#757169]">
                          <th className="py-3 px-5">Issue &amp; Locality</th>
                          <th className="py-3 px-3">Assign Department</th>
                          <th className="py-3 px-3">Status</th>
                          <th className="py-3 px-3 text-right">Reports</th>
                          <th className="py-3 px-3 text-right">Severity</th>
                          <th className="py-3 px-5 text-right">Change Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E2DC] text-xs">
                        {issues.map((iss) => (
                          <tr
                            key={iss.id}
                            className="hover:bg-[#FAF9F5] transition-colors"
                          >
                            <td className="py-3.5 px-5">
                              <button
                                type="button"
                                onClick={() => onInspectIssue(iss.id)}
                                className="text-left font-medium text-[#1F1E1D] hover:text-[#D97757] cursor-pointer"
                              >
                                {iss.title}
                              </button>
                              <p className="text-[11px] text-[#757169]">
                                {iss.address_hint} ·{' '}
                                {CATEGORY_LABELS[iss.category]} ·{' '}
                                {Math.round(iss.age_days)}d old
                              </p>
                            </td>
                            <td className="py-3.5 px-3">
                              <select
                                aria-label={`Assign department for ${iss.title}`}
                                disabled={assignBusyId === iss.id}
                                value={iss.department}
                                onChange={(e) =>
                                  handleDepartmentChange(iss, e.target.value)
                                }
                                className="px-2.5 py-1.5 text-xs bg-white border border-[#E5E2DC] rounded-lg text-[#1F1E1D] focus:outline-none focus:border-[#D97757]"
                              >
                                {DEPARTMENTS.map((dept) => (
                                  <option key={dept} value={dept}>
                                    {dept}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <Badge tone={iss.status}>
                                {STATUS_LABELS[iss.status]}
                              </Badge>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#1F1E1D]">
                              {iss.report_count}
                            </td>
                            <td className="py-3.5 px-3 text-right whitespace-nowrap">
                              <Badge tone={iss.severity_label}>
                                {iss.severity_score} ·{' '}
                                {SEVERITY_LABELS[iss.severity_label]}
                              </Badge>
                            </td>
                            <td className="py-3.5 px-5 text-right whitespace-nowrap">
                              <select
                                aria-label={`Change status for ${iss.title}`}
                                value={iss.status}
                                onChange={(e) =>
                                  requestStatusChange(
                                    iss,
                                    e.target.value as IssueStatus
                                  )
                                }
                                className="px-2.5 py-1.5 text-xs bg-white border border-[#E5E2DC] rounded-lg text-[#1F1E1D] focus:outline-none focus:border-[#D97757]"
                              >
                                {STATUS_COLUMNS.map((st) => (
                                  <option key={st} value={st}>
                                    {STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>
          )}

          {/* ANALYTICS TAB */}
          {sectionTab === 'analytics' && analytics && (
            <div className="space-y-8 animate-fade-in">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Chart 1: Open vs Resolved by Department */}
                <Card className="space-y-4">
                  <div>
                    <h2 className="text-lg font-medium text-[#1F1E1D]">
                      Open vs. Resolved by Department
                    </h2>
                    <p className="text-xs text-[#757169]">
                      Active backlog compared against closed records per unit
                    </p>
                  </div>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analytics.by_department}
                        margin={{ top: 8, right: 12, left: -16, bottom: 20 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#EAE6DC"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="department"
                          tick={{ fontSize: 11, fill: '#57544F' }}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                          height={52}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: '#757169' }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E5E2DC',
                            borderRadius: '12px',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="open"
                          name="Open"
                          fill="#D97757"
                          radius={[6, 6, 0, 0]}
                        />
                        <Bar
                          dataKey="resolved"
                          name="Resolved"
                          fill="#3D7A54"
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Chart 2: Average Resolution Days */}
                <Card className="space-y-4">
                  <div>
                    <h2 className="text-lg font-medium text-[#1F1E1D]">
                      Average Days by Department
                    </h2>
                    <p className="text-xs text-[#757169]">
                      Mean turnaround and active age across departments
                    </p>
                  </div>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analytics.by_department}
                        margin={{ top: 8, right: 12, left: -16, bottom: 20 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#EAE6DC"
                          vertical={false}
                        />
                        <XAxis
                          dataKey="department"
                          tick={{ fontSize: 11, fill: '#57544F' }}
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                          height={52}
                        />
                        <YAxis tick={{ fontSize: 11, fill: '#757169' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E5E2DC',
                            borderRadius: '12px',
                            fontSize: '12px',
                          }}
                        />
                        <Bar
                          dataKey="avg_days"
                          name="Avg Days"
                          fill="#8B6F47"
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Chart 3: Category Breakdown */}
                <Card className="lg:col-span-5 space-y-4">
                  <div>
                    <h2 className="text-lg font-medium text-[#1F1E1D]">
                      Category Breakdown
                    </h2>
                    <p className="text-xs text-[#757169]">
                      Unified issue volume by civic problem type
                    </p>
                  </div>
                  <div className="h-[340px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={categoryChartData}
                        layout="vertical"
                        margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="#EAE6DC"
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: '#757169' }}
                        />
                        <YAxis
                          type="category"
                          dataKey="category"
                          width={90}
                          tick={{ fontSize: 11, fill: '#57544F' }}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E5E2DC',
                            borderRadius: '12px',
                            fontSize: '12px',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="open"
                          name="Open"
                          stackId="a"
                          fill="#D97757"
                          radius={[0, 0, 0, 0]}
                        />
                        <Bar
                          dataKey="resolved"
                          name="Resolved"
                          stackId="a"
                          fill="#3D7A54"
                          radius={[0, 6, 6, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Chart 4: Hotspot Heatmap on the Map */}
                <Card className="lg:col-span-7 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-medium text-[#1F1E1D]">
                        Kolhapur Hotspot Heatmap
                      </h2>
                      <p className="text-xs text-[#757169]">
                        Spatial concentration across {analytics.hotspots.length}{' '}
                        active complaint clusters
                      </p>
                    </div>
                  </div>
                  <LeafletHotspotMap
                    hotspots={analytics.hotspots}
                    issues={issues}
                    onInspectIssue={onInspectIssue}
                    heightClass="h-[340px]"
                  />
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      {/* Required Note Modal for Status Transitions */}
      <Modal
        isOpen={Boolean(pendingStatusChange)}
        onClose={() => {
          setPendingStatusChange(null);
          setStatusNote('');
        }}
        title="Confirm status update"
      >
        {pendingStatusChange && (
          <form onSubmit={handleConfirmStatusChange} className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium text-[#1F1E1D]">
                {pendingStatusChange.issue.title}
              </p>
              <div className="flex items-center gap-2 text-xs">
                <Badge tone={pendingStatusChange.issue.status}>
                  {STATUS_LABELS[pendingStatusChange.issue.status]}
                </Badge>
                <span className="text-[#757169]">→</span>
                <Badge tone={pendingStatusChange.targetStatus}>
                  {STATUS_LABELS[pendingStatusChange.targetStatus]}
                </Badge>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="officer-status-note"
                className="block text-xs font-medium text-[#57544F]"
              >
                Action / Inspection Note (required)
              </label>
              <textarea
                id="officer-status-note"
                rows={3}
                required
                minLength={3}
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder="Explain dispatch action, field inspection outcome, or resolution verification..."
                className="w-full px-3.5 py-2.5 text-sm bg-white text-[#1F1E1D] placeholder:text-[#969188] border border-[#E5E2DC] rounded-xl focus:outline-none focus:border-[#D97757] focus:ring-2 focus:ring-[#D97757]/15"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setPendingStatusChange(null);
                  setStatusNote('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={statusSubmitting || statusNote.trim().length < 3}
              >
                {statusSubmitting ? 'Updating...' : 'Save Status Update'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
