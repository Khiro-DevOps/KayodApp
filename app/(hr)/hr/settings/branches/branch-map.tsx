"use client";

import { Circle, MapContainer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useState } from "react";
import { KAYOD_GEOFENCE_STYLE } from "@/lib/kayod-map-theme";
import KayodTileLayer from "@/components/maps/KayodTileLayer";

const NOMINATIM_HEADERS = { "User-Agent": "Kayod HR branch picker/1.0 (support@kayod.app)" };

function MapEvents({
  onLocationChange,
  radius,
  target,
  disabled = false,
}: {
  onLocationChange: (lat: number, lng: number, address: string) => void;
  radius: number;
  target: [number, number] | null;
  disabled?: boolean;
}) {
  const map = useMap();
  const [center, setCenter] = useState(map.getCenter());

  useMapEvents({
    click: (event) => {
      if (disabled) return;
      map.panTo(event.latlng);
    },
    moveend: () => {
      if (disabled) return;
      const next = map.getCenter();
      setCenter(next);
      void fetch(`/api/geocode/reverse?lat=${next.lat}&lon=${next.lng}`, {
        headers: NOMINATIM_HEADERS,
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => onLocationChange(next.lat, next.lng, data?.display_name ?? ""));
    },
  });

  useEffect(() => {
    const container = map.getContainer();
    const refreshSize = () => {
      try {
        map.invalidateSize({ animate: false });
      } catch {
        // Ignore if map was unmounted
      }
    };

    refreshSize();
    const t1 = window.setTimeout(refreshSize, 150);
    const t2 = window.setTimeout(refreshSize, 400);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && container) {
      observer = new ResizeObserver(() => {
        refreshSize();
      });
      observer.observe(container);
    }

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      observer?.disconnect();
    };
  }, [map]);

  useEffect(() => {
    if (target) map.flyTo(target, Math.max(map.getZoom(), 15));
  }, [map, target]);

  return (
    <Circle
      center={center}
      radius={radius}
      pathOptions={KAYOD_GEOFENCE_STYLE.branch}
    />
  );
}

export default function BranchMap({
  latitude,
  longitude,
  radius,
  target,
  onLocationChange,
  disabled = false,
}: {
  latitude: number;
  longitude: number;
  radius: number;
  target: [number, number] | null;
  onLocationChange: (lat: number, lng: number, address: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className={`relative h-full w-full ${disabled ? "pointer-events-none opacity-80" : ""}`}>
      <MapContainer
        center={[latitude, longitude]}
        zoom={latitude === 12.8797 ? 6 : 15}
        dragging={!disabled}
        scrollWheelZoom={!disabled}
        doubleClickZoom={!disabled}
        touchZoom={!disabled}
        boxZoom={!disabled}
        keyboard={!disabled}
        zoomControl={!disabled}
        className="kayod-leaflet-map z-0 h-full w-full"
        style={{ height: "100%", width: "100%" }}
      >
        <KayodTileLayer />
        <MapEvents
          onLocationChange={onLocationChange}
          radius={radius}
          target={target}
          disabled={disabled}
        />
      </MapContainer>

      {/* Fixed Kayod Center Pin */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 z-[1000] -translate-x-1/2 -translate-y-full drop-shadow-[0_6px_10px_rgba(30,27,75,0.28)]">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 42" width="34" height="42" fill="none">
          <defs>
            <linearGradient id="kayod-center-pin-grad" x1="17" y1="2" x2="17" y2="40" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4338CA" />
              <stop offset="100%" stopColor="#1E1B4B" />
            </linearGradient>
          </defs>
          <path
            d="M17 2C9.268 2 3 8.268 3 16c0 9.625 11.41 21.82 13.19 23.66a1.12 1.12 0 0 0 1.62 0C19.59 37.82 31 25.625 31 16 31 8.268 24.732 2 17 2Z"
            fill="url(#kayod-center-pin-grad)"
            stroke="#312E81"
            strokeWidth="1.5"
          />
          <circle cx="17" cy="15.5" r="5.5" fill="#FFFFFF" />
          <circle cx="17" cy="15.5" r="2.25" fill="#1E1B4B" />
        </svg>
      </div>
    </div>
  );
}
