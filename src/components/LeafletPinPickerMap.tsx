import L from 'leaflet';
import { Crosshair, MapPin } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import type { Issue } from '../types.ts';
import {
  CATEGORY_LABELS,
  KOLHAPUR_PRESETS,
  severityMarkerColor,
} from '../utils/format.ts';
import { Button } from './ui/index.ts';

interface LeafletPinPickerMapProps {
  lat: number;
  lng: number;
  onChangeCoordinates: (lat: number, lng: number) => void;
  existingIssues: Issue[];
  onNotify?: (message: string, tone?: 'success' | 'info' | 'error') => void;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'civicpulse-leaflet-pin',
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:#D97757;border:3px solid #FAF9F5;box-shadow:0 2px 8px rgba(31,30,29,0.28);display:flex;align-items:center;justify-content:center;">
      <div style="width:7px;height:7px;border-radius:9999px;background:#FAF9F5;"></div>
    </div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export const LeafletPinPickerMap: React.FC<LeafletPinPickerMapProps> = ({
  lat,
  lng,
  onChangeCoordinates,
  existingIssues,
  onNotify,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const radiusRef = useRef<L.Circle | null>(null);
  const issuesLayerRef = useRef<L.LayerGroup | null>(null);

  const [locating, setLocating] = useState(false);

  // Initialize Leaflet + OpenStreetMap map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lat, lng],
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const issuesLayer = L.layerGroup().addTo(map);
    issuesLayerRef.current = issuesLayer;

    const circle = L.circle([lat, lng], {
      radius: 250,
      color: '#D97757',
      weight: 1.5,
      dashArray: '5 5',
      fillColor: '#D97757',
      fillOpacity: 0.08,
    }).addTo(map);
    radiusRef.current = circle;

    const marker = L.marker([lat, lng], {
      icon: createPinIcon(),
      draggable: true,
    }).addTo(map);
    markerRef.current = marker;

    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      onChangeCoordinates(
        Math.round(pos.lat * 100000) / 100000,
        Math.round(pos.lng * 100000) / 100000
      );
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      onChangeCoordinates(
        Math.round(e.latlng.lat * 100000) / 100000,
        Math.round(e.latlng.lng * 100000) / 100000
      );
    });

    mapRef.current = map;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      radiusRef.current = null;
      issuesLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync marker & 250m circle position when lat/lng props change
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const circle = radiusRef.current;
    if (!map || !marker || !circle) return;

    const nextLatLng = L.latLng(lat, lng);
    marker.setLatLng(nextLatLng);
    circle.setLatLng(nextLatLng);
    map.panTo(nextLatLng, { animate: true, duration: 0.3 });
  }, [lat, lng]);

  // Sync nearby existing issues overlay
  useEffect(() => {
    const layer = issuesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const iss of existingIssues) {
      if (iss.status === 'resolved') continue;
      const color = severityMarkerColor(iss.severity_label, iss.status);
      const circleMarker = L.circleMarker([iss.lat, iss.lng], {
        radius: Math.min(11, 5 + iss.report_count),
        color: '#FAF9F5',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.85,
      });

      const safeTitle = escapeHtml(iss.title);
      const safeCat = escapeHtml(CATEGORY_LABELS[iss.category]);
      circleMarker.bindTooltip(
        `${safeTitle} (${safeCat} · ${iss.report_count} reports)`,
        { direction: 'top' }
      );
      circleMarker.addTo(layer);
    }
  }, [existingIssues]);

  function handleUseMyLocation() {
    if (!navigator.geolocation) {
      onNotify?.('Geolocation is not supported in this browser.', 'error');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Math.round(pos.coords.latitude * 100000) / 100000;
        const nextLng = Math.round(pos.coords.longitude * 100000) / 100000;
        onChangeCoordinates(nextLat, nextLng);
        mapRef.current?.setView([nextLat, nextLng], 15, { animate: true });
        setLocating(false);
        onNotify?.('Pinned to your current device location.', 'success');
      },
      () => {
        setLocating(false);
        onNotify?.(
          'Location permission unavailable. Click the map or pick a Kolhapur landmark.',
          'info'
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-[#57544F]">
          <MapPin className="w-3.5 h-3.5 text-[#D97757]" />
          <span>Click map or drag the pin · 250m merge zone shown</span>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleUseMyLocation}
          disabled={locating}
        >
          <Crosshair className="w-3.5 h-3.5" />
          {locating ? 'Locating...' : 'Use my location'}
        </Button>
      </div>

      <div className="border border-[#E5E2DC] rounded-2xl overflow-hidden bg-[#F5F3EC]">
        <div
          ref={containerRef}
          className="w-full h-[340px] sm:h-[380px] z-0"
          aria-label="Kolhapur OpenStreetMap pin picker"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {KOLHAPUR_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => {
                onChangeCoordinates(preset.lat, preset.lng);
                mapRef.current?.setView([preset.lat, preset.lng], 15, {
                  animate: true,
                });
              }}
              className="px-2.5 py-1 text-[11px] font-medium text-[#57544F] hover:text-[#1F1E1D] bg-white border border-[#E5E2DC] hover:border-[#D6D2C9] rounded-lg transition-colors cursor-pointer"
            >
              {preset.name}
            </button>
          ))}
        </div>

        <span className="text-[11px] font-mono tabular-nums text-[#757169]">
          {lat.toFixed(5)}, {lng.toFixed(5)}
        </span>
      </div>
    </div>
  );
};
