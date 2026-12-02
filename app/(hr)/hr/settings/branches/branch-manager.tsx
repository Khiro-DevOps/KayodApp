"use client";

import { useState } from "react";
import { Building2, Plus } from "lucide-react";
import type { OfficeBranch } from "@/lib/types";
import { WorkspaceCard, WorkspaceIconBadge } from "@/components/hr/WorkspaceCard";
import { createBranchAction, updateBranchAction, deleteBranchAction } from "./branch-actions";
import BranchMapPicker from "./branch-map-picker";

interface BranchManagerProps {
  initialBranches: OfficeBranch[];
}

export default function BranchManager({ initialBranches }: BranchManagerProps) {
  const [branches, setBranches] = useState<OfficeBranch[]>(initialBranches);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<OfficeBranch | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsPending(true);
    const formData = new FormData(e.currentTarget);
    try {
      if (editingBranch) {
        formData.append("id", editingBranch.id);
        await updateBranchAction(formData);
      } else {
        await createBranchAction(formData);
      }
      setIsModalOpen(false);
      setEditingBranch(null);
      // Let server revalidation handle the refresh
      window.location.reload();
    } catch (err: any) {
      alert(err.message || "Failed to save branch");
    } finally {
      setIsPending(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Are you sure you want to delete this branch?")) return;
    setIsPending(true);
    const formData = new FormData();
    formData.append("id", id);
    try {
      await deleteBranchAction(formData);
      window.location.reload();
    } catch (err: any) {
      alert(err.message || "Failed to delete branch");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <WorkspaceCard variant="glass" className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E1B4B]/[0.08] pb-4">
          <div className="flex items-center gap-3">
            <WorkspaceIconBadge tone="indigo">
              <Building2 className="h-4 w-4" />
            </WorkspaceIconBadge>
            <div>
              <h2 className="text-base font-bold text-[#1E1B4B]">
                Designated Office Branches
              </h2>
              <p className="text-xs text-[#5B5896]">
                Configure geofenced office locations for onsite and hybrid attendance verification.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E1B4B] text-white px-4 py-2.5 text-xs font-semibold hover:bg-[#1E1B4B]/90 transition-colors shadow-xs whitespace-nowrap"
            onClick={() => {
              setEditingBranch(null);
              setIsModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Branch
          </button>
        </div>

        <div className="overflow-x-auto rounded-[18px] border border-[#1E1B4B]/[0.08] bg-white">
          <table className="min-w-full text-sm text-left">
            <thead className="bg-[#F8F9FC] border-b border-[#1E1B4B]/[0.08] text-xs font-semibold uppercase tracking-wider text-[#5B5896]">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Address</th>
                <th className="px-5 py-3">Coordinates</th>
                <th className="px-5 py-3">Radius (m)</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1B4B]/[0.06] bg-white">
              {branches.map((branch) => (
                <tr key={branch.id} className="hover:bg-[#F8F9FC]/70 transition-colors">
                  <td className="px-5 py-4 text-[#1E1B4B] font-semibold">{branch.name}</td>
                  <td className="px-5 py-4 text-[#5B5896] truncate max-w-xs">{branch.address}</td>
                  <td className="px-5 py-4 text-[#5B5896] tabular-nums">
                    {branch.latitude.toFixed(4)}, {branch.longitude.toFixed(4)}
                  </td>
                  <td className="px-5 py-4 text-[#1E1B4B] font-medium tabular-nums">
                    {branch.radius_meters}m
                  </td>
                  <td className="px-5 py-4 text-right">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        className="rounded-lg border border-[#1E1B4B]/10 bg-[#F8F9FC] px-3 py-1 text-xs font-semibold text-[#1E1B4B] hover:bg-[#ECEAF9] transition-colors"
                        onClick={() => {
                          setEditingBranch(branch);
                          setIsModalOpen(true);
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors"
                        onClick={() => handleDelete(branch.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {branches.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-xs text-[#5B5896]">
                    No branches configured.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </WorkspaceCard>

      {isModalOpen && (
        <BranchMapPicker branch={editingBranch} onClose={() => { setIsModalOpen(false); setEditingBranch(null); }} />
      )}
      {false && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-[90vw] min-w-[320px] sm:w-full max-w-lg bg-white p-6 rounded-2xl shadow-xl mx-auto space-y-4 z-50 text-slate-900">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-h3 text-xl font-bold text-text-main">
                {editingBranch ? "Edit Branch" : "Add Branch"}
              </h3>
              <button
                type="button"
                className="text-text-muted hover:text-text-main"
                onClick={() => setIsModalOpen(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-text-main">Branch Name</label>
                <input
                  name="name"
                  required
                  defaultValue={editingBranch?.name || ""}
                  placeholder="e.g. Makati HQ"
                  className="w-full rounded-lg border border-border bg-surface-bg px-3 py-2 text-sm text-text-main focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-sm font-medium text-text-main">Address</label>
                <textarea
                  name="address"
                  required
                  defaultValue={editingBranch?.address || ""}
                  rows={2}
                  className="w-full rounded-lg border border-border bg-surface-bg px-3 py-2 text-sm text-text-main focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-sm font-medium text-text-main">Latitude</label>
                  <input
                    name="latitude"
                    type="number"
                    step="any"
                    required
                    defaultValue={editingBranch?.latitude || ""}
                    className="w-full rounded-lg border border-border bg-surface-bg px-3 py-2 text-sm text-text-main focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium text-text-main">Longitude</label>
                  <input
                    name="longitude"
                    type="number"
                    step="any"
                    required
                    defaultValue={editingBranch?.longitude || ""}
                    className="w-full rounded-lg border border-border bg-surface-bg px-3 py-2 text-sm text-text-main focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-sm font-medium text-text-main">Geofence Radius (meters)</label>
                <input
                  name="radius_meters"
                  type="number"
                  required
                  min={1}
                  defaultValue={editingBranch?.radius_meters || 200}
                  className="w-full rounded-lg border border-border bg-surface-bg px-3 py-2 text-sm text-text-main focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-border">
                <button
                  type="button"
                  className="px-4 py-2 rounded-lg text-sm font-medium text-text-muted hover:bg-surface-bg"
                  onClick={() => setIsModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-dark disabled:opacity-50"
                >
                  {isPending ? "Saving..." : "Save Branch"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
