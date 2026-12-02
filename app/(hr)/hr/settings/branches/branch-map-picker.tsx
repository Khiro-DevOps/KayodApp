"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { OfficeBranch } from "@/lib/types";
import { createBranchAction, updateBranchAction } from "./branch-actions";

const Map = dynamic(() => import("./branch-map"), { ssr: false });

interface Props {
  branch: OfficeBranch | null;
  onClose: () => void;
}

export default function BranchMapPicker({ branch, onClose }: Props) {
  const [name, setName] = useState(branch?.name ?? "");
  const [address, setAddress] = useState(branch?.address ?? "");
  const [latitude, setLatitude] = useState(branch?.latitude ?? 12.8797);
  const [longitude, setLongitude] = useState(branch?.longitude ?? 121.774);
  const [radius, setRadius] = useState(branch?.radius_meters ?? 200);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Array<{ lat: string; lon: string; display_name: string }>>([]);
  const [target, setTarget] = useState<[number, number] | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (search.trim().length < 3) { setResults([]); return; }
    const timer = window.setTimeout(() => { void fetch(`/api/geocode/search?q=${encodeURIComponent(search.trim())}`).then((response) => response.ok ? response.json() : null).then((data) => setResults(data?.data ?? [])); }, 500);
    return () => window.clearTimeout(timer);
  }, [search]);

  async function save() {
    if (!name.trim()) return setError("Branch name is required");
    setPending(true);
    setError("");
    const formData = new FormData();
    formData.set("name", name.trim());
    formData.set("address", address.trim());
    formData.set("latitude", latitude.toFixed(6));
    formData.set("longitude", longitude.toFixed(6));
    formData.set("radius_meters", String(radius));
    try {
      if (branch) {
        formData.set("id", branch.id);
        await updateBranchAction(formData);
      } else {
        await createBranchAction(formData);
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save branch");
      setPending(false);
      return;
    }
    setPending(false);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-[#1E1B4B]/40 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100vh-4rem)] w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl rounded-[24px] border border-[#1E1B4B]/10"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#1E1B4B]/[0.08] px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-[#1E1B4B]">{branch ? "Edit Branch" : "Add Branch"}</h2>
            <p className="text-xs text-[#5B5896]">Move the map under the fixed pin or search an address.</p>
          </div>
          <button type="button" onClick={onClose} className="h-8 w-8 rounded-full flex items-center justify-center text-[#5B5896] hover:bg-[#ECEAF9] transition-colors" aria-label="Close modal">
            <span className="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
        
        {/* Map Area */}
        <div className="relative h-[40vh] min-h-[250px] shrink-0 bg-slate-100">
          <Map 
            latitude={latitude} 
            longitude={longitude} 
            radius={radius} 
            target={target} 
            onLocationChange={(lat, lng, nextAddress) => { 
              setLatitude(lat); 
              setLongitude(lng); 
              // Always auto-fill address when pin is moved
              if (nextAddress) setAddress(nextAddress); 
            }} 
          />
          {/* Search bar shifted right to clear map controls */}
          <div className="absolute left-14 right-3 top-3 z-[1001]">
            <div className="flex gap-2">
              <input 
                value={search} 
                onChange={(e) => setSearch(e.target.value)} 
                placeholder="Search Philippine address" 
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-sm text-[#1E1B4B] shadow-sm backdrop-blur-md placeholder:text-slate-400 focus:border-[#4338CA] focus:outline-none focus:ring-2 focus:ring-[#4338CA]/20" 
              />
              <button 
                type="button" 
                onClick={() => navigator.geolocation.getCurrentPosition((position) => { 
                  const next: [number, number] = [position.coords.latitude, position.coords.longitude]; 
                  setTarget(next); 
                  setLatitude(next[0]); 
                  setLongitude(next[1]); 
                }, () => setError("Location permission was denied."))} 
                className="shrink-0 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold text-[#1E1B4B] shadow-sm backdrop-blur-md transition-colors hover:bg-indigo-50/90 hover:text-[#4338CA]"
              >
                Use my location
              </button>
            </div>
            {results.length > 0 && (
              <div className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white/95 shadow-sm backdrop-blur-md">
                {results.map((result) => (
                  <button 
                    key={`${result.lat}-${result.lon}`} 
                    type="button" 
                    onClick={() => { 
                      const next: [number, number] = [Number(result.lat), Number(result.lon)]; 
                      setTarget(next); 
                      setLatitude(next[0]); 
                      setLongitude(next[1]); 
                      setAddress(result.display_name); 
                      setResults([]); 
                      setSearch(""); 
                    }} 
                    className="block w-full border-b border-slate-100 px-3 py-2 text-left text-xs text-[#1E1B4B] last:border-0 hover:bg-indigo-50/70 transition-colors"
                  >
                    {result.display_name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#1E1B4B] shadow-sm backdrop-blur-md">
            Radius: {radius}m
          </div>
        </div>
        
        {/* Form Area */}
        <div className="flex-1 space-y-4 overflow-y-auto border-t border-border bg-white p-4 sm:p-6">
          {error && <p className="text-sm text-error font-medium">{error}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm text-text-main font-medium">
              Branch name
              <input value={name} onChange={(e) => setName(e.target.value)} required className="mt-1 w-full rounded-lg border border-border px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </label>
            <label className="text-sm text-text-main font-medium">
              Address
              <input value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 w-full rounded-lg border border-border px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </label>
          </div>
          <label className="block text-sm text-text-main font-medium">
            Radius: {radius} m
            <input type="range" min={20} max={5000} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="w-full mt-2 accent-primary" />
          </label>
          
          <div className="flex items-center justify-between gap-3 pt-2">
            <span className="text-xs text-text-muted">Pin: {latitude.toFixed(6)}, {longitude.toFixed(6)}</span>
            <button type="button" onClick={() => void save()} disabled={pending} className="rounded-lg bg-primary hover:bg-primary-dark px-6 py-2.5 text-sm font-semibold text-white shadow-sm disabled:opacity-50 transition-colors">
              {pending ? "Saving..." : "Confirm location"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}