"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  KAYOD_GEOFENCE_STYLE,
  createKayodGpsDotIcon,
  createKayodWorkzonePinIcon,
} from "@/lib/kayod-map-theme";

// Dynamically import Leaflet Map to bypass SSR
const MapContainer = dynamic(() => import("react-leaflet").then((m) => m.MapContainer), { ssr: false });
const KayodTileLayer = dynamic(() => import("@/components/maps/KayodTileLayer"), { ssr: false });
const FitWorkzoneBounds = dynamic(() => import("@/components/maps/FitWorkzoneBounds"), { ssr: false });
const Circle = dynamic(() => import("react-leaflet").then((m) => m.Circle), { ssr: false });
const Marker = dynamic(() => import("react-leaflet").then((m) => m.Marker), { ssr: false });
const Popup = dynamic(() => import("react-leaflet").then((m) => m.Popup), { ssr: false });

function useLeafletIcons() {
  const [icons, setIcons] = useState<{
    workzoneIcon?: Leaflet.DivIcon;
    gpsDotIcon?: Leaflet.DivIcon;
  }>({});

  useEffect(() => {
    setIcons({
      workzoneIcon: createKayodWorkzonePinIcon(),
      gpsDotIcon: createKayodGpsDotIcon(),
    });
  }, []);

  return icons;
}

interface WorkspaceMapProps {
  targetLocation: { lat: number; lng: number; label: string };
  userLocation: { lat: number; lng: number } | null;
  allowedRadiusMeters?: number;
}

export default function WorkspaceMap({
  targetLocation,
  userLocation,
  allowedRadiusMeters,
}: WorkspaceMapProps) {
  const [mounted, setMounted] = useState(false);
  const { workzoneIcon, gpsDotIcon } = useLeafletIcons();

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-2xl bg-slate-100 text-xs text-slate-500">
        Loading Map Viewport...
      </div>
    );
  }

  const mapCenter: [number, number] = [targetLocation.lat, targetLocation.lng];
  const radiusMeters = allowedRadiusMeters || 200;

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={mapCenter}
        zoom={15}
        scrollWheelZoom={false}
        className="kayod-leaflet-map z-0 h-full w-full"
        style={{ height: "100%", width: "100%" }}
      >
        <KayodTileLayer />
        <FitWorkzoneBounds
          workLat={targetLocation.lat}
          workLng={targetLocation.lng}
          radiusMeters={radiusMeters}
          userLat={userLocation?.lat ?? null}
          userLng={userLocation?.lng ?? null}
        />

        {/* Workzone Geofence Boundary */}
        <Circle
          center={[targetLocation.lat, targetLocation.lng]}
          radius={radiusMeters}
          pathOptions={KAYOD_GEOFENCE_STYLE.workzone}
        />

        {/* Assigned Workzone / Office / Residence Center Pin */}
        {workzoneIcon && (
          <Marker
            position={[targetLocation.lat, targetLocation.lng]}
            icon={workzoneIcon}
            zIndexOffset={-100}
          >
            <Popup>
              <div className="text-xs font-sans">
                <p className="font-bold text-[#1E1B4B]">Assigned Workzone Center</p>
                <p className="text-slate-600">{targetLocation.label}</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Current User Blue GPS Circle Dot */}
        {userLocation && gpsDotIcon && (
          <Marker
            position={[userLocation.lat, userLocation.lng]}
            icon={gpsDotIcon}
            zIndexOffset={200}
          >
            <Popup>
              <div className="text-xs font-semibold text-[#1E1B4B]">Your Current Location</div>
            </Popup>
          </Marker>
        )}
      </MapContainer>
    </div>
  );
}
