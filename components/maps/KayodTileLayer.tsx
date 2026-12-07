"use client";

import { TileLayer } from "react-leaflet";
import { KAYOD_TILE_LAYER } from "@/lib/kayod-map-theme";

/**
 * Shared Leaflet TileLayer using detailed OpenStreetMap tiles
 * styled via .kayod-leaflet-map .leaflet-tile-pane in globals.css.
 */
export default function KayodTileLayer() {
  return (
    <TileLayer
      attribution={KAYOD_TILE_LAYER.attribution}
      url={KAYOD_TILE_LAYER.url}
      subdomains={KAYOD_TILE_LAYER.subdomains}
      maxZoom={KAYOD_TILE_LAYER.maxZoom}
    />
  );
}
