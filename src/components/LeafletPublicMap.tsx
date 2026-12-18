import L from 'leaflet';
import { LocateFixed } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { Issue, IssueStatus, SeverityLabel } from '../types.ts';
import {
  CATEGORY_LABELS,
  KOLHAPUR_CENTER,
  SEVERITY_LABELS,
  severityMarkerColor,
  STATUS_LABELS,
} from '../utils/format.ts';

interface LeafletPublicMapProps {
  issues: Issue[];
  selectedIssueId?: string | null;
  onSelectIssue: (issue: Issue) => void;
  heightClass?: string;
}

const SEVERITY_RANK: Record<SeverityLabel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createIssueMarkerIcon(
  issue: Issue,
  isSelected: boolean
): L.DivIcon {
  const color = severityMarkerColor(issue.severity_label, issue.status);
  const size = Math.min(34, 22 + issue.report_count * 2);
  const ring = isSelected ? 'box-shadow:0 0 0 3px #1F1E1D;' : 'box-shadow:0 2px 6px rgba(31,30,29,0.22);';
  const label = issue.report_count > 1 ? String(issue.report_count) : '';

  return L.divIcon({
    className: 'civicpulse-issue-pin',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:2px solid #FAF9F5;${ring}display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:600;cursor:pointer;">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createClusterIcon(
  count: number,
  totalReports: number,
  worstSeverity: SeverityLabel,
  allResolved: boolean
): L.DivIcon {
  const status: IssueStatus = allResolved ? 'resolved' : 'open';
  const color = severityMarkerColor(worstSeverity, status);
  const size = Math.min(46, 32 + count * 2);

  return L.divIcon({
    className: 'civicpulse-cluster-pin',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:3px solid #FAF9F5;box-shadow:0 2px 10px rgba(31,30,29,0.26);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#FFFFFF;font-family:'JetBrains Mono',monospace;line-height:1;cursor:pointer;">
      <span style="font-size:12px;font-weight:600;">${count}</span>
      <span style="font-size:9px;opacity:0.9;">${totalReports}r</span>
    </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

export const LeafletPublicMap: React.FC<LeafletPublicMapProps> = ({
  issues,
  selectedIssueId,
  onSelectIssue,
  heightClass = 'h-[480px] lg:h-[580px]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [zoomLevel, setZoomLevel] = useState(13);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [KOLHAPUR_CENTER.lat, KOLHAPUR_CENTER.lng],
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const layer = L.layerGroup().addTo(map);
    layerRef.current = layer;

    map.on('zoomend', () => {
      setZoomLevel(map.getZoom());
    });

    mapRef.current = map;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // Recompute pixel-clustered markers whenever issues, zoom, or selection change
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (issues.length === 0) return;

    // Cluster issues within ~42px at zoom < 15; render individuals at street zoom >= 15
    const shouldCluster = zoomLevel < 15;
    const pixelThreshold = 42;

    interface ClusterGroup {
      items: Issue[];
      latSum: number;
      lngSum: number;
      anchorPoint: L.Point;
    }

    const clusters: ClusterGroup[] = [];

    for (const issue of issues) {
      const pt = map.latLngToContainerPoint([issue.lat, issue.lng]);
      let placed = false;

      if (shouldCluster) {
        for (const group of clusters) {
          if (pt.distanceTo(group.anchorPoint) <= pixelThreshold) {
            group.items.push(issue);
            group.latSum += issue.lat;
            group.lngSum += issue.lng;
            placed = true;
            break;
          }
        }
      }

      if (!placed) {
        clusters.push({
          items: [issue],
          latSum: issue.lat,
          lngSum: issue.lng,
          anchorPoint: pt,
        });
      }
    }

    for (const group of clusters) {
      if (group.items.length === 1) {
        const issue = group.items[0];
        const marker = L.marker([issue.lat, issue.lng], {
          icon: createIssueMarkerIcon(issue, issue.id === selectedIssueId),
        });

        marker.bindTooltip(
          `<div style="font-family:Inter,sans-serif;font-size:12px;line-height:1.4;">
            <strong style="color:#1F1E1D;">${escapeHtml(issue.title)}</strong><br/>
            <span style="color:#57544F;">${escapeHtml(
              CATEGORY_LABELS[issue.category]
            )} · ${escapeHtml(STATUS_LABELS[issue.status])} · ${escapeHtml(
              SEVERITY_LABELS[issue.severity_label]
            )} (${issue.severity_score})</span><br/>
            <span style="color:#757169;font-family:'JetBrains Mono',monospace;font-size:11px;">${
              issue.report_count
            } reports · ${issue.affected_count} affected</span>
          </div>`,
          { direction: 'top', offset: [0, -10] }
        );

        marker.on('click', () => {
          onSelectIssue(issue);
        });

        marker.addTo(layer);
      } else {
        const avgLat = group.latSum / group.items.length;
        const avgLng = group.lngSum / group.items.length;
        let worstSeverity: SeverityLabel = 'low';
        let totalReports = 0;
        let allResolved = true;

        for (const item of group.items) {
          totalReports += item.report_count;
          if (item.status !== 'resolved') allResolved = false;
          if (SEVERITY_RANK[item.severity_label] > SEVERITY_RANK[worstSeverity]) {
            worstSeverity = item.severity_label;
          }
        }

        const clusterMarker = L.marker([avgLat, avgLng], {
          icon: createClusterIcon(
            group.items.length,
            totalReports,
            worstSeverity,
            allResolved
          ),
        });

        clusterMarker.bindTooltip(
          `<div style="font-family:Inter,sans-serif;font-size:12px;">
            <strong>${group.items.length} unified issues</strong> (${totalReports} reports)<br/>
            <span style="color:#57544F;">Click to zoom into this neighborhood cluster</span>
          </div>`,
          { direction: 'top', offset: [0, -12] }
        );

        clusterMarker.on('click', () => {
          const bounds = L.latLngBounds(
            group.items.map((i) => [i.lat, i.lng] as [number, number])
          );
          map.fitBounds(bounds, { padding: [60, 60], maxZoom: 16 });
        });

        clusterMarker.addTo(layer);
      }
    }
  }, [issues, zoomLevel, selectedIssueId, onSelectIssue]);

  function handleResetCenter() {
    mapRef.current?.setView([KOLHAPUR_CENTER.lat, KOLHAPUR_CENTER.lng], 13, {
      animate: true,
    });
  }

  return (
    <div className="relative flex flex-col bg-white border border-[#E5E2DC] rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-[#E5E2DC] bg-[#FAF9F5]">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-semibold text-[#1F1E1D] whitespace-nowrap">
            Kolhapur OpenStreetMap
          </span>
          <span className="text-xs text-[#757169] truncate">
            Clustered by proximity · Click a cluster to zoom or a pin to open
          </span>
        </div>
        <button
          type="button"
          onClick={handleResetCenter}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#57544F] hover:text-[#1F1E1D] bg-white border border-[#E5E2DC] rounded-lg transition-colors cursor-pointer shrink-0"
          title="Center on Kolhapur"
        >
          <LocateFixed className="w-3.5 h-3.5" />
          Center
        </button>
      </div>

      <div className={`relative w-full ${heightClass} bg-[#F5F3EC]`}>
        <div
          ref={containerRef}
          className="w-full h-full z-0"
          aria-label="Kolhapur public civic issues map"
        />

        {/* Severity Legend Overlay */}
        <div className="absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-3 px-3.5 py-2 bg-[#FAF9F5]/95 border border-[#E5E2DC] rounded-xl text-[11px] text-[#57544F]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#B54434]" />
            Critical
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D97757]" />
            High
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8B6F47]" />
            Medium
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#6F6A61]" />
            Low
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#3D7A54]" />
            Resolved
          </span>
        </div>
      </div>
    </div>
  );
};
