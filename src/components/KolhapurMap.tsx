import { LocateFixed, Minus, Plus } from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import type { HotspotPoint, Issue } from '../types.ts';
import {
  CATEGORY_LABELS,
  SEVERITY_LABELS,
  severityMarkerColor,
  STATUS_LABELS,
} from '../utils/format.ts';

interface KolhapurMapProps {
  issues: Issue[];
  selectedIssueId?: string | null;
  onSelectIssue?: (issue: Issue) => void;
  pickedPoint?: { lat: number; lng: number } | null;
  onPickCoordinates?: (lat: number, lng: number) => void;
  radiusFilter?: { lat: number; lng: number; radiusKm: number } | null;
  hotspots?: HotspotPoint[];
  heightClass?: string;
  caption?: string;
}

const VIEW_WIDTH = 840;
const VIEW_HEIGHT = 560;

const BASE_MIN_LAT = 16.663;
const BASE_MAX_LAT = 16.737;
const BASE_MIN_LNG = 74.202;
const BASE_MAX_LNG = 74.268;

function project(lat: number, lng: number): { x: number; y: number } {
  const x =
    ((lng - BASE_MIN_LNG) / (BASE_MAX_LNG - BASE_MIN_LNG)) * VIEW_WIDTH;
  const y =
    ((BASE_MAX_LAT - lat) / (BASE_MAX_LAT - BASE_MIN_LAT)) * VIEW_HEIGHT;
  return { x, y };
}

function unproject(x: number, y: number): { lat: number; lng: number } {
  const lng =
    BASE_MIN_LNG + (x / VIEW_WIDTH) * (BASE_MAX_LNG - BASE_MIN_LNG);
  const lat =
    BASE_MAX_LAT - (y / VIEW_HEIGHT) * (BASE_MAX_LAT - BASE_MIN_LAT);
  return {
    lat: Math.round(lat * 100000) / 100000,
    lng: Math.round(lng * 100000) / 100000,
  };
}

function kmToPixels(km: number): number {
  const metersPerDegLng =
    111320 * Math.cos(((BASE_MIN_LAT + BASE_MAX_LAT) / 2) * (Math.PI / 180));
  const totalLngMeters = (BASE_MAX_LNG - BASE_MIN_LNG) * metersPerDegLng;
  return ((km * 1000) / totalLngMeters) * VIEW_WIDTH;
}

const NEIGHBORHOOD_LABELS = [
  { name: 'Kasba Bawada', lat: 16.7295, lng: 74.244 },
  { name: 'Nagala Park', lat: 16.718, lng: 74.234 },
  { name: 'Tarabai Park', lat: 16.7145, lng: 74.248 },
  { name: 'Ruikar Colony', lat: 16.7105, lng: 74.258 },
  { name: 'Shahupuri', lat: 16.7062, lng: 74.238 },
  { name: 'CBS / Station Rd', lat: 16.7015, lng: 74.2425 },
  { name: 'Bindu Chowk', lat: 16.6992, lng: 74.2275 },
  { name: 'Mahalaxmi', lat: 16.6948, lng: 74.221 },
  { name: 'Rankala Lake', lat: 16.6902, lng: 74.2108 },
  { name: 'Rajarampuri', lat: 16.696, lng: 74.2455 },
  { name: 'Udyam Nagar', lat: 16.6915, lng: 74.249 },
  { name: 'Shivaji Univ.', lat: 16.6785, lng: 74.2545 },
  { name: 'Kalamba', lat: 16.6695, lng: 74.2245 },
];

const ARTERIAL_ROADS: Array<Array<[number, number]>> = [
  [
    [16.7025, 74.228],
    [16.7021, 74.2414],
    [16.6968, 74.2442],
    [16.688, 74.248],
    [16.6789, 74.2535],
  ],
  [
    [16.6915, 74.2128],
    [16.6948, 74.2229],
    [16.6989, 74.2271],
    [16.7021, 74.2414],
    [16.7124, 74.2465],
    [16.7275, 74.2448],
  ],
  [
    [16.7042, 74.2385],
    [16.7162, 74.2361],
    [16.7245, 74.239],
    [16.7295, 74.2455],
  ],
  [
    [16.6989, 74.2271],
    [16.7042, 74.2385],
    [16.7085, 74.2562],
  ],
  [
    [16.6915, 74.2128],
    [16.6805, 74.221],
    [16.6695, 74.2255],
    [16.682, 74.245],
    [16.6922, 74.2478],
  ],
];

const PANCHGANGA_RIVER: Array<[number, number]> = [
  [16.722, 74.203],
  [16.7245, 74.214],
  [16.721, 74.226],
  [16.7265, 74.238],
  [16.7335, 74.249],
  [16.7355, 74.265],
];

export const KolhapurMap: React.FC<KolhapurMapProps> = ({
  issues,
  selectedIssueId,
  onSelectIssue,
  pickedPoint,
  onPickCoordinates,
  radiusFilter,
  hotspots,
  heightClass = 'h-[480px] lg:h-[560px]',
  caption,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(
    null
  );
  const [hoveredIssue, setHoveredIssue] = useState<Issue | null>(null);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number }>(
    { lat: 16.705, lng: 74.243 }
  );

  const viewBox = useMemo(() => {
    const w = VIEW_WIDTH / zoom;
    const h = VIEW_HEIGHT / zoom;
    const cx = VIEW_WIDTH / 2 + pan.x;
    const cy = VIEW_HEIGHT / 2 + pan.y;
    const minX = Math.max(-80, Math.min(VIEW_WIDTH - w + 80, cx - w / 2));
    const minY = Math.max(-80, Math.min(VIEW_HEIGHT - h + 80, cy - h / 2));
    return { minX, minY, w, h };
  }, [zoom, pan]);

  function clientToSvgPoint(clientX: number, clientY: number) {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const normX = (clientX - rect.left) / rect.width;
    const normY = (clientY - rect.top) / rect.height;
    return {
      x: viewBox.minX + normX * viewBox.w,
      y: viewBox.minY + normY * viewBox.h,
    };
  }

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>) {
    dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false };
    setIsDragging(true);
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const svgPt = clientToSvgPoint(e.clientX, e.clientY);
    if (svgPt) {
      setCursorCoords(unproject(svgPt.x, svgPt.y));
    }

    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (Math.hypot(dx, dy) > 4) {
      dragStartRef.current.moved = true;
    }
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const scaleX = viewBox.w / rect.width;
    const scaleY = viewBox.h / rect.height;
    setPan((prev) => ({
      x: Math.max(-320, Math.min(320, prev.x - dx * scaleX)),
      y: Math.max(-240, Math.min(240, prev.y - dy * scaleY)),
    }));
    dragStartRef.current.x = e.clientX;
    dragStartRef.current.y = e.clientY;
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>) {
    const wasMoved = dragStartRef.current?.moved ?? false;
    setIsDragging(false);
    dragStartRef.current = null;

    if (!wasMoved && onPickCoordinates) {
      const svgPt = clientToSvgPoint(e.clientX, e.clientY);
      if (svgPt) {
        const coords = unproject(svgPt.x, svgPt.y);
        onPickCoordinates(coords.lat, coords.lng);
      }
    }
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  const riverPath = useMemo(() => {
    return PANCHGANGA_RIVER.map(([lat, lng], idx) => {
      const p = project(lat, lng);
      return `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }).join(' ');
  }, []);

  const rankalaCenter = project(16.6902, 74.2108);
  const kalambaCenter = project(16.6665, 74.2215);

  const radiusCircle = useMemo(() => {
    if (!radiusFilter) return null;
    const center = project(radiusFilter.lat, radiusFilter.lng);
    const r = kmToPixels(radiusFilter.radiusKm);
    return { ...center, r };
  }, [radiusFilter]);

  const pickedPos = useMemo(() => {
    if (!pickedPoint) return null;
    return project(pickedPoint.lat, pickedPoint.lng);
  }, [pickedPoint]);

  return (
    <div className="relative flex flex-col bg-white border border-[#E5E2DC] rounded-2xl overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-[#E5E2DC] bg-[#FAF9F5]">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-semibold text-[#1F1E1D] whitespace-nowrap shrink-0">
            Kolhapur City Grid
          </span>
          <span className="text-xs text-[#757169] truncate">
            {caption ??
              (onPickCoordinates
                ? 'Click anywhere on the map to set exact report coordinates'
                : 'Click a marker to inspect merged reports and timeline')}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline font-mono tabular-nums text-[11px] text-[#757169]">
            {cursorCoords.lat.toFixed(4)}, {cursorCoords.lng.toFixed(4)}
          </span>
          <div className="flex items-center border border-[#E5E2DC] rounded-xl bg-white overflow-hidden">
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.max(1, Math.round((z - 0.35) * 100) / 100))
              }
              className="p-1.5 text-[#57544F] hover:text-[#1F1E1D] hover:bg-[#F5F3EC] transition-colors cursor-pointer"
              aria-label="Zoom out"
              title="Zoom out"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetView}
              className="p-1.5 text-[#57544F] hover:text-[#1F1E1D] hover:bg-[#F5F3EC] border-x border-[#E5E2DC] transition-colors cursor-pointer"
              aria-label="Reset map center"
              title="Reset view to Kolhapur center"
            >
              <LocateFixed className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(3.5, Math.round((z + 0.35) * 100) / 100))
              }
              className="p-1.5 text-[#57544F] hover:text-[#1F1E1D] hover:bg-[#F5F3EC] transition-colors cursor-pointer"
              aria-label="Zoom in"
              title="Zoom in"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div className={`relative w-full ${heightClass} bg-[#F5F3EC] select-none`}>
        <svg
          ref={svgRef}
          viewBox={`${viewBox.minX} ${viewBox.minY} ${viewBox.w} ${viewBox.h}`}
          className={`w-full h-full ${
            onPickCoordinates
              ? 'cursor-crosshair'
              : 'cursor-grab active:cursor-grabbing'
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            setIsDragging(false);
            dragStartRef.current = null;
          }}
        >
          <defs>
            <pattern
              id="klp-grid"
              width="60"
              height="60"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 60 0 L 0 0 0 60"
                fill="none"
                stroke="#EAE6DC"
                strokeWidth="0.8"
              />
            </pattern>
          </defs>
          <rect
            x="-200"
            y="-200"
            width={VIEW_WIDTH + 400}
            height={VIEW_HEIGHT + 400}
            fill="#FAF9F5"
          />
          <rect
            x="-200"
            y="-200"
            width={VIEW_WIDTH + 400}
            height={VIEW_HEIGHT + 400}
            fill="url(#klp-grid)"
          />

          <ellipse
            cx={project(16.701, 74.237).x}
            cy={project(16.701, 74.237).y}
            rx="260"
            ry="175"
            fill="#F4F1E9"
            stroke="#E5E2DC"
            strokeWidth="1"
          />

          {/* Panchganga River */}
          <path
            d={riverPath}
            fill="none"
            stroke="#D6E3EB"
            strokeWidth="18"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={riverPath}
            fill="none"
            stroke="#AFC8D8"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeDasharray="6 6"
          />

          {/* Rankala & Kalamba Lakes */}
          <ellipse
            cx={rankalaCenter.x}
            cy={rankalaCenter.y}
            rx="38"
            ry="24"
            fill="#DCE8EF"
            stroke="#B4CEDD"
            strokeWidth="1.5"
          />
          <ellipse
            cx={kalambaCenter.x}
            cy={kalambaCenter.y}
            rx="26"
            ry="18"
            fill="#DCE8EF"
            stroke="#B4CEDD"
            strokeWidth="1.5"
          />

          {/* Arterial Roads */}
          {ARTERIAL_ROADS.map((road, idx) => {
            const d = road
              .map(([lat, lng], pIdx) => {
                const p = project(lat, lng);
                return `${pIdx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
              })
              .join(' ');
            return (
              <g key={idx}>
                <path
                  d={d}
                  fill="none"
                  stroke="#DDD8CD"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={d}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Neighborhood Labels */}
          {NEIGHBORHOOD_LABELS.map((loc) => {
            const p = project(loc.lat, loc.lng);
            return (
              <text
                key={loc.name}
                x={p.x}
                y={p.y + 14}
                textAnchor="middle"
                fill="#757169"
                fontSize={10 / Math.sqrt(zoom)}
                fontWeight="500"
                style={{ pointerEvents: 'none' }}
              >
                {loc.name}
              </text>
            );
          })}

          {/* Hotspots */}
          {hotspots?.map((spot, i) => {
            const p = project(spot.lat, spot.lng);
            const radius = Math.min(48, 18 + spot.count * 3);
            return (
              <g key={`hs-${i}`} style={{ pointerEvents: 'none' }}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={radius}
                  fill="#D97757"
                  fillOpacity="0.12"
                  stroke="#D97757"
                  strokeOpacity="0.45"
                  strokeWidth="1.2"
                  strokeDasharray="4 3"
                />
              </g>
            );
          })}

          {/* Proximity Radius Filter */}
          {radiusCircle && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={radiusCircle.x}
                cy={radiusCircle.y}
                r={radiusCircle.r}
                fill="#D97757"
                fillOpacity="0.08"
                stroke="#D97757"
                strokeWidth="1.5"
                strokeDasharray="5 4"
              />
            </g>
          )}

          {/* Issue Markers */}
          {issues.map((issue) => {
            const p = project(issue.lat, issue.lng);
            const isSelected = issue.id === selectedIssueId;
            const color = severityMarkerColor(
              issue.severity_label,
              issue.status
            );
            const baseR = Math.min(16, 8 + issue.report_count * 1.1);
            const r = baseR / Math.pow(zoom, 0.45);

            return (
              <g
                key={issue.id}
                transform={`translate(${p.x}, ${p.y})`}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectIssue?.(issue);
                }}
                onPointerEnter={() => setHoveredIssue(issue)}
                onPointerLeave={() =>
                  setHoveredIssue((curr) =>
                    curr?.id === issue.id ? null : curr
                  )
                }
              >
                {isSelected && (
                  <circle
                    r={r + 5 / Math.pow(zoom, 0.45)}
                    fill="none"
                    stroke="#1F1E1D"
                    strokeWidth={2 / Math.pow(zoom, 0.45)}
                  />
                )}
                <circle
                  r={r}
                  fill={color}
                  stroke="#FAF9F5"
                  strokeWidth={2 / Math.pow(zoom, 0.45)}
                />
                {issue.report_count > 1 && (
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#FFFFFF"
                    fontSize={10 / Math.pow(zoom, 0.45)}
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                    style={{ pointerEvents: 'none' }}
                  >
                    {issue.report_count}
                  </text>
                )}
              </g>
            );
          })}

          {/* Picked Report Coordinate Crosshair */}
          {pickedPos && (
            <g
              transform={`translate(${pickedPos.x}, ${pickedPos.y})`}
              style={{ pointerEvents: 'none' }}
            >
              <circle
                r={14 / Math.pow(zoom, 0.45)}
                fill="#D97757"
                fillOpacity="0.18"
                stroke="#D97757"
                strokeWidth={1.5 / Math.pow(zoom, 0.45)}
              />
              <circle
                r={5 / Math.pow(zoom, 0.45)}
                fill="#D97757"
                stroke="#FAF9F5"
                strokeWidth={2 / Math.pow(zoom, 0.45)}
              />
            </g>
          )}
        </svg>

        {/* Legend Strip */}
        <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-3 px-3.5 py-2 bg-[#FAF9F5]/95 border border-[#E5E2DC] rounded-xl text-[11px] text-[#57544F]">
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
            <span className="w-2.5 h-2.5 rounded-full bg-[#3D7A54]" />
            Resolved
          </span>
          <span className="text-[#B8B2A6]">·</span>
          <span>Number in pin = merged reports</span>
        </div>

        {/* Hover Preview Tooltip */}
        {hoveredIssue && (
          <div className="absolute top-3 left-3 max-w-xs px-4 py-3 bg-white border border-[#E5E2DC] rounded-xl pointer-events-none animate-fade-in">
            <p className="text-xs font-medium text-[#1F1E1D] line-clamp-2">
              {hoveredIssue.title}
            </p>
            <p className="mt-1 text-[11px] text-[#57544F] font-mono tabular-nums">
              {CATEGORY_LABELS[hoveredIssue.category]} ·{' '}
              {STATUS_LABELS[hoveredIssue.status]} ·{' '}
              {SEVERITY_LABELS[hoveredIssue.severity_label]} (
              {hoveredIssue.severity_score})
            </p>
            <p className="mt-0.5 text-[11px] text-[#757169] font-mono tabular-nums">
              {hoveredIssue.report_count} reports ·{' '}
              {hoveredIssue.affected_count} affected ·{' '}
              {hoveredIssue.address_hint}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
