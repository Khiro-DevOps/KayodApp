"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import { KAYOD_TILE_LAYER, createKayodMapPinIcon } from "@/lib/kayod-map-theme";

// Dynamically import Leaflet Map to bypass SSR
const MapContainer = dynamic(() => import("react-leaflet").then((m) => m.MapContainer), { ssr: false });
const TileLayer = dynamic(() => import("react-leaflet").then((m) => m.TileLayer), { ssr: false });
const Marker = dynamic(() => import("react-leaflet").then((m) => m.Marker), { ssr: false });
const Popup = dynamic(() => import("react-leaflet").then((m) => m.Popup), { ssr: false });

function useLeafletIcons() {
  const [icons, setIcons] = useState<{
    officeIcon?: Leaflet.DivIcon;
    userIcon?: Leaflet.DivIcon;
  }>({});

  useEffect(() => {
    setIcons({
      officeIcon: createKayodMapPinIcon("branch"),
      userIcon: createKayodMapPinIcon("employee"),
    });
  }, []);

  return icons;
}

interface WorkspaceMapProps {
  targetLocation: { lat: number; lng: number; label: string };
  userLocation: { lat: number; lng: number } | null;
}

export default function WorkspaceMap({ targetLocation, userLocation }: WorkspaceMapProps) {
  const [mounted, setMounted] = useState(false);
  const { officeIcon, userIcon } = useLeafletIcons();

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

  return (
    <div className="relative h-full w-full">
      <MapContainer
        center={mapCenter}
        zoom={15}
        scrollWheelZoom={false}
        className="kayod-leaflet-map z-0 h-full w-full"
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution={KAYOD_TILE_LAYER.attribution}
          url={KAYOD_TILE_LAYER.url}
          subdomains={KAYOD_TILE_LAYER.subdomains}
          maxZoom={KAYOD_TILE_LAYER.maxZoom}
        />

        {/* Workspace / Office Pin */}
        {officeIcon && (
          <Marker position={[targetLocation.lat, targetLocation.lng]} icon={officeIcon}>
            <Popup>
              <div className="text-xs font-semibold text-[#1E1B4B]">{targetLocation.label}</div>
            </Popup>
          </Marker>
        )}

        {/* Current User Pin */}
        {userLocation && userIcon && (
          <Marker position={[userLocation.lat, userLocation.lng]} icon={userIcon}>
            <Popup>
              <div className="text-xs font-semibold text-[#1E1B4B]">Your Current Location</div>
            </Popup>
          </Marker>
        )}
      </MapContainer>
    </div>
  );
}
