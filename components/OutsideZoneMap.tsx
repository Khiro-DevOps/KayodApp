"use client";

import React, { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, Circle, Popup } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  KAYOD_GEOFENCE_STYLE,
  createKayodGpsDotIcon,
  createKayodWorkzonePinIcon,
} from "@/lib/kayod-map-theme";
import KayodTileLayer from "@/components/maps/KayodTileLayer";
import FitWorkzoneBounds from "@/components/maps/FitWorkzoneBounds";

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

  const gpsDotIcon = useMemo(
    () => (isMounted ? createKayodGpsDotIcon() : undefined),
    [isMounted],
  );
  const workzoneIcon = useMemo(
    () => (isMounted ? createKayodWorkzonePinIcon() : undefined),
    [isMounted],
  );

  if (!isMounted || typeof window === "undefined") return null;

  const geofenceStyle = isWithinZone ? KAYOD_GEOFENCE_STYLE.inside : KAYOD_GEOFENCE_STYLE.outside;
  const radiusMeters = work_radius_m || 200;

  return (
    <div className="relative h-full min-h-[300px] w-full overflow-hidden rounded-2xl border border-slate-200/90 shadow-sm">
      <MapContainer
        center={[work_lat, work_lng]}
        zoom={16}
        scrollWheelZoom={false}
        className="kayod-leaflet-map z-0 h-full w-full"
      >
        <KayodTileLayer />
        <FitWorkzoneBounds
          workLat={work_lat}
          workLng={work_lng}
          radiusMeters={radiusMeters}
          userLat={current_lat}
          userLng={current_lng}
        />

        {/* Work Site Boundary */}
        <Circle
          center={[work_lat, work_lng]}
          radius={radiusMeters}
          pathOptions={KAYOD_GEOFENCE_STYLE.workzone}
        />

        {/* Assigned Workzone Center Pin */}
        {workzoneIcon && (
          <Marker position={[work_lat, work_lng]} icon={workzoneIcon} zIndexOffset={-100}>
            <Popup>
              <div className="font-sans text-xs">
                <p className="font-bold text-[#1E1B4B]">Assigned Workzone Center</p>
                <p className="text-slate-600">{radiusMeters}m Geofence</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Employee Current Position (Blue GPS Dot) */}
        {gpsDotIcon && (
          <Marker position={[current_lat, current_lng]} icon={gpsDotIcon} zIndexOffset={200}>
            <Popup>
              <div className="font-sans text-xs">
                <p className="font-bold text-[#1E1B4B]">Your Current Location</p>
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
