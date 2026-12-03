import type * as Leaflet from "leaflet";

export type KayodMapPinVariant = "primary" | "branch" | "employee" | "verified";

export const KAYOD_TILE_LAYER = {
  url: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  subdomains: "abcd",
  maxZoom: 20,
} as const;

export const KAYOD_GEOFENCE_STYLE = {
  default: { color: "#1E1B4B", fillColor: "#1E1B4B", fillOpacity: 0.1, weight: 2 },
  branch: { color: "#1E1B4B", fillColor: "#1E1B4B", fillOpacity: 0.1, weight: 2 },
  wfh: { color: "#1E1B4B", fillColor: "#1E1B4B", fillOpacity: 0.1, weight: 2 },
  verified: { color: "#059669", fillColor: "#10B981", fillOpacity: 0.14, weight: 2 },
  inside: { color: "#059669", fillColor: "#10B981", fillOpacity: 0.14, weight: 2 },
  pending: { color: "#D97706", fillColor: "#F59E0B", fillOpacity: 0.14, weight: 2 },
  outside: { color: "#D97706", fillColor: "#F59E0B", fillOpacity: 0.14, weight: 2 },
} as const;

const PIN_GRADIENTS: Record<KayodMapPinVariant, { start: string; end: string; stroke: string }> = {
  primary: { start: "#4338CA", end: "#1E1B4B", stroke: "#312E81" },
  branch: { start: "#4338CA", end: "#1E1B4B", stroke: "#312E81" },
  employee: { start: "#6366F1", end: "#4338CA", stroke: "#3730A3" },
  verified: { start: "#10B981", end: "#059669", stroke: "#047857" },
};

/**
 * Creates a crisp Kayod-themed SVG teardrop Leaflet DivIcon.
 * Must be called in a client/browser environment.
 */
export function createKayodMapPinIcon(
  variant: KayodMapPinVariant = "primary",
): Leaflet.DivIcon {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const L = require("leaflet") as typeof Leaflet;
  const { start, end, stroke } = PIN_GRADIENTS[variant];
  const gradientId = `kayod-pin-grad-${variant}`;

  return L.divIcon({
    className: "kayod-map-pin",
    html: `
      <div style="filter: drop-shadow(0 6px 10px rgba(30, 27, 75, 0.28)); width: 34px; height: 42px;">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 42" width="34" height="42" fill="none">
          <defs>
            <linearGradient id="${gradientId}" x1="17" y1="2" x2="17" y2="40" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="${start}" />
              <stop offset="100%" stop-color="${end}" />
            </linearGradient>
          </defs>
          <path
            d="M17 2C9.268 2 3 8.268 3 16c0 9.625 11.41 21.82 13.19 23.66a1.12 1.12 0 0 0 1.62 0C19.59 37.82 31 25.625 31 16 31 8.268 24.732 2 17 2Z"
            fill="url(#${gradientId})"
            stroke="${stroke}"
            stroke-width="1.5"
          />
          <circle cx="17" cy="15.5" r="5.5" fill="#FFFFFF" />
          <circle cx="17" cy="15.5" r="2.25" fill="${end}" />
        </svg>
      </div>
    `,
    iconSize: [34, 42],
    iconAnchor: [17, 42],
    popupAnchor: [0, -38],
  });
}
