"use client";

import React, { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, Marker, Circle, Popup } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  KAYOD_GEOFENCE_STYLE,
  KAYOD_TILE_LAYER,
  createKayodMapPinIcon,
} from "@/lib/kayod-map-theme";

interface OutsideZoneMapProps {
  work_lat: number;
  work_lng: number;
  work_radius_m: number;
  current_lat: number;
  current_lng: number;
  isWithinZone: boolean;
}

export default function OutsideZoneMap({
  work_lat,
  work_lng,
  work_radius_m,
  current_lat,
  current_lng,
  isWithinZone,
}: OutsideZoneMapProps) {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const employeeIcon = useMemo(
    () => (isMounted ? createKayodMapPinIcon(isWithinZone ? "verified" : "employee") : undefined),
    [isMounted, isWithinZone],
  );

  if (!isMounted || typeof window === "undefined") return null;

  const geofenceStyle = isWithinZone ? KAYOD_GEOFENCE_STYLE.inside : KAYOD_GEOFENCE_STYLE.outside;

  return (
    <div className="relative h-full min-h-[300px] w-full overflow-hidden rounded-2xl border border-slate-200/90 shadow-sm">
      <MapContainer
        center={[work_lat, work_lng]}
        zoom={16}
        scrollWheelZoom={false}
        className="kayod-leaflet-map z-0 h-full w-full"
      >
        <TileLayer
          attribution={KAYOD_TILE_LAYER.attribution}
          url={KAYOD_TILE_LAYER.url}
          subdomains={KAYOD_TILE_LAYER.subdomains}
          maxZoom={KAYOD_TILE_LAYER.maxZoom}
        />

        {/* Work Site Boundary */}
        <Circle
          center={[work_lat, work_lng]}
          radius={work_radius_m}
          pathOptions={{
            ...geofenceStyle,
            dashArray: isWithinZone ? undefined : "5, 10",
          }}
        />

        {/* Work Site Center */}
        <Circle
          center={[work_lat, work_lng]}
          radius={5}
          pathOptions={{ color: "#1E1B4B", fillColor: "#4338CA", fillOpacity: 1, weight: 2 }}
        />

        {/* Employee Current Position */}
        {employeeIcon && (
          <Marker position={[current_lat, current_lng]} icon={employeeIcon}>
            <Popup>
              <div className="font-sans text-xs">
                <p className="font-bold text-[#1E1B4B]">Current Position</p>
                <p className="text-slate-600">
                  {isWithinZone ? "Inside Geofence" : "Outside Geofence"}
                </p>
              </div>
            </Popup>
          </Marker>
        )}
      </MapContainer>

      {/* Legend Overlay */}
      <div className="absolute bottom-4 right-4 z-[1000] space-y-2 rounded-xl border border-slate-200 bg-white/95 p-3 text-[10px] font-bold uppercase tracking-wider text-[#1E1B4B] shadow-sm backdrop-blur-md">
        <div className="flex items-center gap-2">
          <div className="h-3 w-3 rounded-full" style={{ backgroundColor: geofenceStyle.color }} />
          <span>{isWithinZone ? "Compliant" : "Outside Zone"}</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-3 w-3 rounded-full bg-[#1E1B4B]" />
          <span>Registered Site</span>
        </div>
      </div>
    </div>
  );
}
