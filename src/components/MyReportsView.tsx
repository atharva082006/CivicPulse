import { FileText, Plus } from 'lucide-react';
import React from 'react';
import type { Issue } from '../types.ts';
import {
  CATEGORY_LABELS,
  formatRelativeDate,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../utils/format.ts';
import { Badge, Button, Card } from './ui/index.ts';

export interface MyReportEntry {
  reportId: string;
  issueId: string;
  description: string;
  merged: boolean;
  submittedAt: string;
}

interface MyReportsViewProps {
  myReports: MyReportEntry[];
  affectedIssueIds: string[];
  allIssues: Issue[];
  onInspectIssue: (issueId: string) => void;
  onReportClick: () => void;
}

export const MyReportsView: React.FC<MyReportsViewProps> = ({
  myReports,
  affectedIssueIds,
  allIssues,
  onInspectIssue,
  onReportClick,
}) => {
  const issueMap = new Map(allIssues.map((i) => [i.id, i]));
  const followedIssues = affectedIssueIds
    .map((id) => issueMap.get(id))
    .filter((i): i is Issue => Boolean(i));

  return (
    <div className="space-y-8 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E2DC] pb-5">
        <div>
          <h1 className="text-3xl font-medium text-[#1F1E1D]">My reports</h1>
          <p className="mt-1.5 text-sm text-[#57544F] max-w-2xl">
            Track civic complaints you submitted or confirmed in this session,
            including merged status and municipal progress.
          </p>
        </div>
        <Button onClick={onReportClick}>
          <Plus className="w-4 h-4" />
          Report a problem
        </Button>
      </div>

      {myReports.length === 0 && followedIssues.length === 0 ? (
        <Card padding="lg" className="text-center max-w-xl mx-auto my-8 space-y-4">
          <div className="w-11 h-11 rounded-2xl bg-[#F5F3EC] border border-[#E5E2DC] text-[#57544F] flex items-center justify-center mx-auto">
            <FileText className="w-5 h-5" />
          </div>
          <h2 className="text-xl font-medium text-[#1F1E1D]">
            No reports logged in this session yet
          </h2>
          <p className="text-sm text-[#57544F] leading-relaxed">
            Submit a new issue or click &ldquo;I&apos;m affected too&rdquo; on
            any Kolhapur issue to track its resolution here.
          </p>
          <div className="pt-1">
            <Button onClick={onReportClick}>Report a problem</Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-8">
          {myReports.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xl font-medium text-[#1F1E1D]">
                Submitted Complaints ({myReports.length})
              </h2>
              <Card padding="none" className="divide-y divide-[#E5E2DC]">
                {myReports.map((entry) => {
                  const issue = issueMap.get(entry.issueId);
                  return (
                    <div
                      key={entry.reportId}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FAF9F5] transition-colors"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={entry.merged ? 'accent' : 'neutral'}>
                            {entry.merged
                              ? 'Merged into existing issue'
                              : 'New issue created'}
                          </Badge>
                          {issue && (
                            <Badge tone={issue.status}>
                              {STATUS_LABELS[issue.status]}
                            </Badge>
                          )}
                          {issue && (
                            <Badge tone={issue.severity_label}>
                              {SEVERITY_LABELS[issue.severity_label]} ·{' '}
                              {issue.severity_score}
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm font-medium text-[#1F1E1D]">
                          {issue?.title ?? entry.issueId}
                        </p>
                        <p className="text-xs text-[#57544F] line-clamp-2">
                          {entry.description}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-[#757169]">
                          {entry.reportId} · {formatRelativeDate(entry.submittedAt)}
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onInspectIssue(entry.issueId)}
                      >
                        Inspect Issue
                      </Button>
                    </div>
                  );
                })}
              </Card>
            </section>
          )}

          {followedIssues.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xl font-medium text-[#1F1E1D]">
                Issues You Confirmed ({followedIssues.length})
              </h2>
              <Card padding="none" className="divide-y divide-[#E5E2DC]">
                {followedIssues.map((iss) => (
                  <div
                    key={iss.id}
                    className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FAF9F5] transition-colors"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={iss.status}>
                          {STATUS_LABELS[iss.status]}
                        </Badge>
                        <Badge tone={iss.severity_label}>
                          {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                          {iss.severity_score}
                        </Badge>
                        <span className="text-xs text-[#757169]">
                          {CATEGORY_LABELS[iss.category]} · {iss.address_hint}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-[#1F1E1D]">
                        {iss.title}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-[#757169]">
                        {iss.report_count} reports · {iss.affected_count} affected ·{' '}
                        {iss.department}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onInspectIssue(iss.id)}
                    >
                      Inspect Issue
                    </Button>
                  </div>
                ))}
              </Card>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
