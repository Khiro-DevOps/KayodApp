import type * as Leaflet from "leaflet";

export type KayodMapPinVariant = "primary" | "branch" | "employee" | "verified";

export const KAYOD_TILE_LAYER = {
  url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "&copy; OpenStreetMap contributors",
  subdomains: "abc",
  maxZoom: 19,
} as const;

export const KAYOD_GEOFENCE_STYLE = {
  default: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
  branch: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
  wfh: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
  workzone: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
  verified: { color: "#059669", fillColor: "#10B981", fillOpacity: 0.14, weight: 2 },
  inside: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
  pending: { color: "#D97706", fillColor: "#F59E0B", fillOpacity: 0.14, weight: 2 },
  outside: { color: "#1E1B4B", fillColor: "#4F46E5", fillOpacity: 0.12, weight: 2, dashArray: "6 6" },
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

/**
 * Creates a crisp circular blue GPS pulse dot DivIcon for the employee's current location.
 * Must be called in a client/browser environment.
 */
export function createKayodGpsDotIcon(): Leaflet.DivIcon {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const L = require("leaflet") as typeof Leaflet;

  return L.divIcon({
    className: "kayod-map-pin",
    html: `
      <div style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center;">
        <span class="animate-ping" style="position: absolute; width: 28px; height: 28px; border-radius: 9999px; background-color: rgba(37, 99, 235, 0.35);"></span>
        <span style="position: relative; width: 16px; height: 16px; border-radius: 9999px; background-color: #2563EB; border: 3px solid #FFFFFF; box-shadow: 0 2px 8px rgba(37, 99, 235, 0.55);"></span>
      </div>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -14],
  });
}

/**
 * Creates a Midnight Indigo (#1E1B4B) Workzone / Building Pin DivIcon.
 * Must be called in a client/browser environment.
 */
export function createKayodWorkzonePinIcon(): Leaflet.DivIcon {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const L = require("leaflet") as typeof Leaflet;

  return L.divIcon({
    className: "kayod-map-pin",
    html: `
      <div style="filter: drop-shadow(0 6px 10px rgba(30, 27, 75, 0.3)); width: 34px; height: 42px;">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 34 42" width="34" height="42" fill="none">
          <path
            d="M17 2C9.268 2 3 8.268 3 16c0 9.625 11.41 21.82 13.19 23.66a1.12 1.12 0 0 0 1.62 0C19.59 37.82 31 25.625 31 16 31 8.268 24.732 2 17 2Z"
            fill="#1E1B4B"
            stroke="#312E81"
            stroke-width="1.5"
          />
          <rect x="11.5" y="10.5" width="11" height="10.5" rx="1.5" fill="#FFFFFF" />
          <rect x="13.5" y="12.5" width="2" height="2" fill="#1E1B4B" />
          <rect x="18.5" y="12.5" width="2" height="2" fill="#1E1B4B" />
          <rect x="15.75" y="16.5" width="2.5" height="4.5" fill="#1E1B4B" />
        </svg>
      </div>
    `,
    iconSize: [34, 42],
    iconAnchor: [17, 42],
    popupAnchor: [0, -38],
  });
}
