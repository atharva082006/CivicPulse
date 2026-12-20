import {
  ArrowLeft,
  Clock,
  Layers,
  MapPin,
  ShieldAlert,
  ThumbsUp,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  ApiError,
  assignIssue,
  fetchIssueDetail,
  markIssueAffected,
  updateIssueStatus,
} from '../api/client.js';
import type {
  Issue,
  IssueDetailResponse,
  IssueStatus,
  User,
} from '../types.ts';
import {
  CATEGORY_LABELS,
  DEPARTMENTS,
  formatRelativeDate,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../utils/format.ts';
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
  Skeleton,
} from './ui/index.ts';

interface IssueDetailPageProps {
  issueId: string;
  onBack: () => void;
  onIssueUpdated: (issue: Issue) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'error') => void;
  user: User | null;
  token: string | null;
  onOpenAuth: () => void;
  onOpenCitizenAuth?: () => void;
}

function getAgeCounterPresentation(
  ageDays: number,
  escalationLevel: number,
  status: IssueStatus
): { label: string; className: string } {
  const roundedDays = Math.round(ageDays);
  const dayText =
    roundedDays === 0
      ? 'less than 1 day'
      : roundedDays === 1
      ? '1 day'
      : `${roundedDays} days`;

  if (status === 'resolved') {
    return {
      label: `Resolved · ${dayText} total span`,
      className: 'bg-[#EBF4EE] text-[#2F6844] border-[#CFE3D6]',
    };
  }

  if (escalationLevel >= 2) {
    return {
      label: `Open for ${dayText}`,
      className: 'bg-[#FCECE9] text-[#9E3524] border-[#F2CFC8]',
    };
  }

  if (escalationLevel === 1) {
    return {
      label: `Open for ${dayText}`,
      className: 'bg-[#FBF1E3] text-[#8F5519] border-[#EFE0C5]',
    };
  }

  return {
    label: `Open for ${dayText}`,
    className: 'bg-[#F5F3EC] text-[#57544F] border-[#E5E2DC]',
  };
}

export const IssueDetailPage: React.FC<IssueDetailPageProps> = ({
  issueId,
  onBack,
  onIssueUpdated,
  onNotify,
  user,
  token,
  onOpenAuth,
  onOpenCitizenAuth,
}) => {
  const [detail, setDetail] = useState<IssueDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const [nextStatus, setNextStatus] = useState<IssueStatus>('open');
  const [statusNote, setStatusNote] = useState('');
  const [department, setDepartment] = useState('Public Works');
  const [assignedTo, setAssignedTo] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCoverFailed(false);

    fetchIssueDetail(issueId, token)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setNextStatus(res.issue.status);
        setDepartment(res.issue.department);
        setAssignedTo(res.issue.assigned_to ?? '');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof ApiError ? err.message : 'Could not load issue details'
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [issueId, token]);

  const isOfficer = user?.role === 'officer' || user?.role === 'admin';

  async function handleAffectedClick() {
    if (!detail) return;
    if (!user || !token) {
      (onOpenCitizenAuth ?? onOpenAuth)();
      return;
    }
    if (detail.affected_by_me) return;
    setActionBusy(true);
    try {
      const res = await markIssueAffected(detail.issue.id, token);
      setDetail({ ...detail, issue: res.issue, affected_by_me: true });
      onIssueUpdated(res.issue);
      if (!res.already_affected) {
        onNotify('Confirmation recorded. Severity score recalculated.', 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Could not update affected count',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !token) return;
    setActionBusy(true);
    try {
      const res = await assignIssue(
        detail.issue.id,
        { department, assigned_to: assignedTo.trim() || null },
        token
      );
      const refreshed = await fetchIssueDetail(detail.issue.id, token);
      setDetail(refreshed);
      setNextStatus(res.issue.status);
      onIssueUpdated(res.issue);
      onNotify(`Routed to ${res.issue.department}.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Assignment failed',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleStatusSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !token) return;
    setActionBusy(true);
    try {
      const res = await updateIssueStatus(
        detail.issue.id,
        {
          status: nextStatus,
          note:
            statusNote.trim() ||
            `Updated status to ${STATUS_LABELS[nextStatus]}`,
        },
        token
      );
      const refreshed = await fetchIssueDetail(detail.issue.id, token);
      setDetail(refreshed);
      setStatusNote('');
      onIssueUpdated(res.issue);
      onNotify(
        `Status updated to ${STATUS_LABELS[res.issue.status]}.`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Status update failed',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  }

  const evidencePhotos = detail
    ? Array.from(
        new Set(
          [
            detail.issue.cover_image_url,
            ...detail.reports.flatMap((r) =>
              r.image_urls && r.image_urls.length > 0
                ? r.image_urls
                : r.image_url
                ? [r.image_url]
                : []
            ),
          ].filter((u): u is string => Boolean(u))
        )
      )
    : [];

  return (
    <div className="max-w-5xl mx-auto space-y-8 animate-fade-in">
      <div className="flex items-center justify-between gap-4">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="w-4 h-4" />
          Back to Public map
        </Button>
        <span className="text-xs font-mono tabular-nums text-[#757169]">
          Issue #{issueId}
        </span>
      </div>

      {loading && (
        <div className="space-y-6">
          <Skeleton className="h-64 w-full rounded-2xl" />
          <Skeleton className="h-10 w-3/4" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <Skeleton className="lg:col-span-7 h-72 rounded-2xl" />
            <Skeleton className="lg:col-span-5 h-72 rounded-2xl" />
          </div>
        </div>
      )}

      {error && (
        <div className="p-5 text-sm text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-2xl">
          {error}
        </div>
      )}

      {detail && !loading && (
        <>
          {/* Hero Header & Cover Image */}
          <Card padding="none" className="overflow-hidden">
            {detail.issue.cover_image_url && !coverFailed ? (
              <div className="relative h-60 sm:h-72 bg-[#F5F3EC] border-b border-[#E5E2DC]">
                <img
                  src={detail.issue.cover_image_url}
                  alt={detail.issue.title}
                  referrerPolicy="no-referrer"
                  onError={() => setCoverFailed(true)}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="px-6 py-5 bg-[#F5F3EC] border-b border-[#E5E2DC] flex items-center justify-between text-xs text-[#57544F]">
                <span>
                  {CATEGORY_LABELS[detail.issue.category]} ·{' '}
                  {detail.issue.address_hint}
                </span>
                <span className="font-mono tabular-nums">
                  {detail.issue.lat.toFixed(5)}, {detail.issue.lng.toFixed(5)}
                </span>
              </div>
            )}

            <div className="p-6 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={detail.issue.status}>
                    {STATUS_LABELS[detail.issue.status]}
                  </Badge>
                  <Badge tone={detail.issue.severity_label}>
                    {SEVERITY_LABELS[detail.issue.severity_label]} ·{' '}
                    <span className="ml-1 font-mono tabular-nums">
                      {detail.issue.severity_score}/100
                    </span>
                  </Badge>
                  <Badge tone="neutral">
                    {CATEGORY_LABELS[detail.issue.category]}
                  </Badge>
                </div>

                {/* Escalation-tinted age counter */}
                {(() => {
                  const ageUi = getAgeCounterPresentation(
                    detail.issue.age_days,
                    detail.issue.escalation_level,
                    detail.issue.status
                  );
                  return (
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-full border font-mono tabular-nums ${ageUi.className}`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      {ageUi.label}
                    </span>
                  );
                })()}
              </div>

              <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
                <div className="space-y-2 max-w-2xl">
                  <h1 className="text-2xl sm:text-3xl font-medium text-[#1F1E1D] leading-snug">
                    {detail.issue.title}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#57544F]">
                    <MapPin className="w-3.5 h-3.5 text-[#D97757] shrink-0" />
                    <span>{detail.issue.address_hint}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {detail.issue.lat.toFixed(5)},{' '}
                      {detail.issue.lng.toFixed(5)}
                    </span>
                  </div>
                </div>

                <Button
                  size="lg"
                  onClick={handleAffectedClick}
                  disabled={actionBusy || detail.affected_by_me}
                >
                  <ThumbsUp className="w-4 h-4" />
                  {detail.affected_by_me
                    ? `You're affected (${detail.issue.affected_count})`
                    : `I'm affected too (${detail.issue.affected_count})`}
                </Button>
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E2DC] border border-[#E5E2DC] rounded-2xl bg-[#FAF9F5]">
                <div className="p-4">
                  <p className="text-[11px] text-[#757169]">Reports Merged</p>
                  <p className="mt-1 text-xl font-medium font-mono tabular-nums text-[#1F1E1D]">
                    {detail.issue.report_count} reports
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] text-[#757169]">
                    Citizens Affected
                  </p>
                  <p className="mt-1 text-xl font-medium font-mono tabular-nums text-[#D97757]">
                    {detail.issue.affected_count}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] text-[#757169]">Department</p>
                  <p className="mt-1 text-sm font-medium text-[#1F1E1D]">
                    {detail.issue.department}
                  </p>
                  <p className="text-[11px] text-[#757169] truncate">
                    {detail.issue.assigned_to ?? 'Awaiting officer'}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] text-[#757169]">Escalation Level</p>
                  <p className="mt-1 text-sm font-medium font-mono tabular-nums text-[#1F1E1D] inline-flex items-center gap-1.5">
                    <ShieldAlert
                      className={`w-4 h-4 ${
                        detail.issue.escalation_level >= 2
                          ? 'text-[#9E3524]'
                          : detail.issue.escalation_level === 1
                          ? 'text-[#8F5519]'
                          : 'text-[#757169]'
                      }`}
                    />
                    Level {detail.issue.escalation_level} / 3
                  </p>
                </div>
              </div>
            </div>
          </Card>

          {/* Main 2-Column Detail Body */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left: Evidence Gallery + Merged Reports */}
            <div className="lg:col-span-7 space-y-6">
              {evidencePhotos.length > 0 && (
                <Card className="space-y-4">
                  <h2 className="text-lg font-medium text-[#1F1E1D]">
                    Evidence Photo Gallery ({evidencePhotos.length})
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {evidencePhotos.map((src, idx) => (
                      <button
                        key={`${src}-${idx}`}
                        type="button"
                        onClick={() => setLightboxImage(src)}
                        className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-[#E5E2DC] bg-[#F5F3EC] cursor-pointer"
                      >
                        <img
                          src={src}
                          alt={`Evidence submission ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      </button>
                    ))}
                  </div>
                </Card>
              )}

              <Card padding="none" className="overflow-hidden">
                <div className="px-6 py-4 border-b border-[#E5E2DC] flex items-center justify-between">
                  <h2 className="text-lg font-medium text-[#1F1E1D] flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#D97757]" />
                    Merged Citizen Complaints ({detail.reports.length})
                  </h2>
                </div>
                <div className="divide-y divide-[#E5E2DC]">
                  {detail.reports.map((rep) => (
                    <div key={rep.id} className="p-5 space-y-2">
                      <p className="text-sm text-[#1F1E1D] leading-relaxed">
                        {rep.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-[#757169]">
                        <span>{rep.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {rep.lat.toFixed(4)}, {rep.lng.toFixed(4)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(rep.created_at)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            {/* Right: Vertical Status Timeline + Officer Triage */}
            <div className="lg:col-span-5 space-y-6">
              <Card className="space-y-5">
                <h2 className="text-lg font-medium text-[#1F1E1D]">
                  Status Timeline
                </h2>

                <ol className="relative pl-6 space-y-6 before:content-[''] before:absolute before:left-[9px] before:top-2 before:bottom-2 before:w-px before:bg-[#E5E2DC]">
                  {detail.timeline.map((entry, idx) => {
                    const dotColor =
                      entry.status === 'resolved'
                        ? 'bg-[#3D7A54]'
                        : entry.status === 'in_progress'
                        ? 'bg-[#D97757]'
                        : entry.status === 'assigned'
                        ? 'bg-[#8F5519]'
                        : 'bg-[#757169]';
                    return (
                      <li key={`${entry.at}-${idx}`} className="relative">
                        <span
                          className={`absolute -left-6 top-1.5 w-[18px] h-[18px] rounded-full border-4 border-white ${dotColor}`}
                        />
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={entry.status}>
                              {STATUS_LABELS[entry.status]}
                            </Badge>
                            <span className="text-[11px] font-mono tabular-nums text-[#757169]">
                              {formatRelativeDate(entry.at)}
                            </span>
                          </div>
                          <p className="text-sm text-[#1F1E1D] leading-snug">
                            {entry.note}
                          </p>
                          <p className="text-[11px] text-[#757169]">
                            By {entry.by}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </Card>

              <Card className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-medium text-[#1F1E1D]">
                    Department Triage
                  </h2>
                  {!isOfficer && (
                    <button
                      type="button"
                      onClick={onOpenAuth}
                      className="text-xs font-medium text-[#D97757] hover:underline cursor-pointer"
                    >
                      Officer login
                    </button>
                  )}
                </div>

                {isOfficer ? (
                  <div className="space-y-5">
                    <form onSubmit={handleAssignSubmit} className="space-y-3">
                      <Select
                        label="Assign Department"
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </Select>
                      <Input
                        type="text"
                        value={assignedTo}
                        onChange={(e) => setAssignedTo(e.target.value)}
                        placeholder="Assignee name or crew (optional)"
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        size="sm"
                        disabled={actionBusy}
                        className="w-full"
                      >
                        Save Assignment
                      </Button>
                    </form>

                    <form
                      onSubmit={handleStatusSubmit}
                      className="space-y-3 pt-4 border-t border-[#E5E2DC]"
                    >
                      <Select
                        label="Update Resolution Status"
                        value={nextStatus}
                        onChange={(e) =>
                          setNextStatus(e.target.value as IssueStatus)
                        }
                      >
                        <option value="open">Open</option>
                        <option value="assigned">Assigned</option>
                        <option value="in_progress">In Progress</option>
                        <option value="resolved">Resolved</option>
                      </Select>
                      <Input
                        type="text"
                        value={statusNote}
                        onChange={(e) => setStatusNote(e.target.value)}
                        placeholder="Inspection or resolution note"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={actionBusy}
                        className="w-full"
                      >
                        Update Status
                      </Button>
                    </form>
                  </div>
                ) : (
                  <p className="text-xs text-[#57544F] leading-relaxed">
                    Assigned to{' '}
                    <strong className="text-[#1F1E1D]">
                      {detail.issue.department}
                    </strong>
                    {detail.issue.assigned_to
                      ? ` (${detail.issue.assigned_to})`
                      : ' (pending field officer dispatch)'}
                    .
                  </p>
                )}
              </Card>
            </div>
          </div>
        </>
      )}

      <Modal
        isOpen={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        title="Evidence Photo"
        maxWidthClass="max-w-2xl"
      >
        {lightboxImage && (
          <img
            src={lightboxImage}
            alt="Full evidence attachment"
            referrerPolicy="no-referrer"
            className="w-full max-h-[70vh] object-contain rounded-xl bg-[#FAF9F5]"
          />
        )}
      </Modal>
    </div>
  );
};
