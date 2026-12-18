import React, { useEffect, useState } from 'react';
import { ApiError, fetchPublicStats } from '../api/client.js';
import type { Issue, IssueCategory, PublicStatsResponse } from '../types.ts';
import {
  CATEGORY_LABELS,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../utils/format.ts';
import { Badge, Card, Skeleton } from './ui/index.ts';

interface PublicStatsViewProps {
  issues: Issue[];
  onInspectIssue: (issueId: string) => void;
}

export const PublicStatsView: React.FC<PublicStatsViewProps> = ({
  issues,
  onInspectIssue,
}) => {
  const [stats, setStats] = useState<PublicStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchPublicStats()
      .then((res) => {
        if (!cancelled) setStats(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Failed to load public statistics'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [issues]);

  const openCategoryEntries = stats
    ? (
        Object.entries(stats.open_by_category) as Array<[IssueCategory, number]>
      ).sort((a, b) => b[1] - a[1])
    : [];
  const maxCatCount = Math.max(
    1,
    ...openCategoryEntries.map(([, count]) => count)
  );

  const highImpactIssues = [...issues]
    .sort((a, b) => b.severity_score - a.severity_score)
    .slice(0, 6);

  return (
    <div className="space-y-6 pt-4">
      {error && (
        <div className="p-4 text-sm text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-2xl">
          {error}
        </div>
      )}

      {loading && !stats ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-5 h-64 rounded-2xl" />
          <Skeleton className="lg:col-span-7 h-64 rounded-2xl" />
        </div>
      ) : (
        stats && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <Card className="lg:col-span-5 space-y-4">
              <h2 className="text-lg font-medium text-[#1F1E1D]">
                Active Open Issues by Category
              </h2>
              <div className="space-y-3.5">
                {openCategoryEntries.map(([cat, count]) => {
                  const pct = Math.round((count / maxCatCount) * 100);
                  return (
                    <div key={cat} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#57544F]">
                          {CATEGORY_LABELS[cat]}
                        </span>
                        <span className="font-mono tabular-nums text-[#1F1E1D] font-medium">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-[#EFECE5] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#D97757] rounded-full transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card padding="none" className="lg:col-span-7 overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E5E2DC]">
                <h2 className="text-lg font-medium text-[#1F1E1D]">
                  Highest Severity Unified Issues
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E2DC] bg-[#FAF9F5] text-[11px] font-medium text-[#757169]">
                      <th className="py-3 px-5">Issue &amp; Locality</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3 text-right">Reports</th>
                      <th className="py-3 px-5 text-right">Severity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E2DC] text-xs">
                    {highImpactIssues.map((iss) => (
                      <tr
                        key={iss.id}
                        onClick={() => onInspectIssue(iss.id)}
                        className="hover:bg-[#FAF9F5] cursor-pointer transition-colors"
                      >
                        <td className="py-3.5 px-5">
                          <p className="font-medium text-[#1F1E1D] line-clamp-1">
                            {iss.title}
                          </p>
                          <p className="text-[11px] text-[#757169]">
                            {iss.address_hint} · {CATEGORY_LABELS[iss.category]}
                          </p>
                        </td>
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <Badge tone={iss.status}>
                            {STATUS_LABELS[iss.status]}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#1F1E1D]">
                          {iss.report_count}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <Badge tone={iss.severity_label}>
                            {iss.severity_score} ·{' '}
                            {SEVERITY_LABELS[iss.severity_label]}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        )
      )}
    </div>
  );
};
