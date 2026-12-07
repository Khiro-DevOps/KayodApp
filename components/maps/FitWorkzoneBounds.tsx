"use client";

import { useEffect } from "react";
import { useMap } from "react-leaflet";
import * as L from "leaflet";

interface FitWorkzoneBoundsProps {
  workLat: number;
  workLng: number;
  radiusMeters: number;
  userLat?: number | null;
  userLng?: number | null;
}

/**
 * Automatically fits the Leaflet viewport around the workzone geofence circle
 * and the employee's current GPS position on initial load and coordinate updates.
 */
export default function FitWorkzoneBounds({
  workLat,
  workLng,
  radiusMeters,
  userLat,
  userLng,
}: FitWorkzoneBoundsProps) {
  const map = useMap();

  useEffect(() => {
    const safeRadius = radiusMeters > 0 ? radiusMeters : 200;
    const bounds = L.latLng(workLat, workLng).toBounds(safeRadius * 2);

    if (typeof userLat === "number" && typeof userLng === "number") {
      bounds.extend([userLat, userLng]);
    }

    map.invalidateSize();
    map.fitBounds(bounds, {
      padding: [28, 28],
      maxZoom: 16,
      animate: false,
    });
  }, [map, workLat, workLng, radiusMeters, userLat, userLng]);

  return null;
}
