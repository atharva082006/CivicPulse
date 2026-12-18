import L from 'leaflet';
import React, { useEffect, useRef } from 'react';
import type { HotspotPoint, Issue } from '../types.ts';
import {
  KOLHAPUR_CENTER,
  severityMarkerColor,
} from '../utils/format.ts';

interface LeafletHotspotMapProps {
  hotspots: HotspotPoint[];
  issues: Issue[];
  onInspectIssue: (issueId: string) => void;
  heightClass?: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export const LeafletHotspotMap: React.FC<LeafletHotspotMapProps> = ({
  hotspots,
  issues,
  onInspectIssue,
  heightClass = 'h-[380px]',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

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

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const maxCount = Math.max(1, ...hotspots.map((h) => h.count));

    // Concentric heat zones for each hotspot cluster
    for (const spot of hotspots) {
      const intensity = spot.count / maxCount;
      const baseRadius = 260 + intensity * 380;

      // Outer soft wash
      L.circle([spot.lat, spot.lng], {
        radius: baseRadius * 1.45,
        stroke: false,
        fillColor: '#D97757',
        fillOpacity: 0.14 + intensity * 0.12,
      }).addTo(layer);

      // Middle heat ring
      L.circle([spot.lat, spot.lng], {
        radius: baseRadius * 0.9,
        stroke: false,
        fillColor: '#C8583B',
        fillOpacity: 0.22 + intensity * 0.16,
      }).addTo(layer);

      // Core hotspot point
      const core = L.circle([spot.lat, spot.lng], {
        radius: baseRadius * 0.42,
        color: '#9E3524',
        weight: 1,
        fillColor: '#B54434',
        fillOpacity: 0.45,
      });

      core.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px;">
          <strong>Hotspot cluster</strong><br/>
          <span style="font-family:'JetBrains Mono',monospace;">${spot.count} merged complaints</span>
        </div>`,
        { direction: 'top' }
      );
      core.addTo(layer);
    }

    // Active issue markers on top of heatmap
    for (const iss of issues) {
      if (iss.status === 'resolved') continue;
      const color = severityMarkerColor(iss.severity_label, iss.status);
      const dot = L.circleMarker([iss.lat, iss.lng], {
        radius: 5.5,
        color: '#FAF9F5',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.95,
      });
      dot.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px;">
          <strong>${escapeHtml(iss.title)}</strong><br/>
          <span>${iss.report_count} reports · ${escapeHtml(iss.department)}</span>
        </div>`,
        { direction: 'top' }
      );
      dot.on('click', () => onInspectIssue(iss.id));
      dot.addTo(layer);
    }
  }, [hotspots, issues, onInspectIssue]);

  return (
    <div className="relative rounded-2xl border border-[#E5E2DC] overflow-hidden bg-[#F5F3EC]">
      <div
        ref={containerRef}
        className={`w-full ${heightClass} z-0`}
        aria-label="Kolhapur complaint hotspot heatmap"
      />
      <div className="absolute bottom-3 left-3 z-[400] flex items-center gap-3 px-3 py-1.5 bg-[#FAF9F5]/95 border border-[#E5E2DC] rounded-xl text-[11px] text-[#57544F]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#D97757]/40 border border-[#B54434]" />
          Complaint density heat
        </span>
        <span className="text-[#B8B2A6]">·</span>
        <span>Click any pin to inspect</span>
      </div>
    </div>
  );
};
