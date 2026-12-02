"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { WorkspaceCard } from "@/components/hr/WorkspaceCard";
import {
  BookOpenCheck,
  CheckCircle2,
  Clock,
  FileCheck2,
  ImageUp,
  PenTool,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
} from "lucide-react";
import SignaturePad from "@/components/disciplinary/SignaturePad";
import {
  DEFAULT_PH_COMPANY_POLICIES,
  type CompanyPoliciesConfig,
} from "@/lib/job-offer-contract-pdf";
import {
  removeHrSignatorySignatureAction,
  saveTenantCompanyPoliciesAction,
  uploadHrSignatorySignatureAction,
} from "@/app/actions/company-policies";

export interface CompanyPoliciesEditorCardProps {
  companyName: string;
  initialPolicies: CompanyPoliciesConfig;
  canEdit: boolean;
  canManageHrSignature?: boolean;
  initialSignaturePreviewUrl?: string | null;
}

const POLICY_SECTIONS: Array<{
  key: keyof Omit<
    CompanyPoliciesConfig,
    | "updated_at"
    | "updated_by"
    | "default_hr_signatory_name"
    | "default_hr_signatory_title"
    | "default_hr_signatory_signature_path"
  >;
  title: string;
  citation: string;
  contractSection: string;
  description: string;
  icon: typeof Clock;
}> = [
  {
    key: "working_hours_and_ot_policy",
    title: "Working Hours, Overtime & Night Shift Differential Policy",
    citation: "Labor Code Arts. 83–91",
    contractSection: "Contract Section 2",
    description:
      "Baseline 8-hour workday, meal/rest periods, overtime approval & premiums (+25% / +30%), and 10% Night Shift Differential.",
    icon: Clock,
  },
  {
    key: "attendance_and_work_setup_policy",
    title: "Attendance, Geofence Timekeeping & Work Setup Policy",
    citation: "Management Prerogative & DOLE Telecommuting Act (R.A. 11165)",
    contractSection: "Contract Section 2",
    description:
      "Rules on Kayod HRIS attendance logging, designated branch geofencing, punctuality, and On-Site / Hybrid / Remote arrangements.",
    icon: UserCheck,
  },
  {
    key: "probationary_standards_policy",
    title: "Probationary Employment & Regularization Baseline Standards",
    citation: "Labor Code Art. 296 [281] (<= 6 Months / 180 Days Cap)",
    contractSection: "Contract Section 1",
    description:
      "Organization-wide probationary evaluation criteria communicated at the time of engagement alongside role-specific KPIs.",
    icon: Sparkles,
  },
  {
    key: "confidentiality_and_ip_policy",
    title: "Confidentiality, Non-Disclosure & Intellectual Property Policy",
    citation: "Intellectual Property Code of the Philippines (R.A. 8293)",
    contractSection: "Contract Section 5",
    description:
      "Baseline protection of company trade secrets, client records, and work-for-hire intellectual property ownership.",
    icon: ShieldCheck,
  },
  {
    key: "code_of_conduct_policy",
    title: "Company Code of Conduct & Administrative Due Process",
    citation: "Labor Code Art. 297 [282] & Safe Spaces Act (R.A. 11313)",
    contractSection: "Contract Section 6",
    description:
      "Workplace ethics, safety compliance, and Philippine statutory twin-notice procedural due process.",
    icon: BookOpenCheck,
  },
];

export default function CompanyPoliciesEditorCard({
  companyName,
  initialPolicies,
  canEdit,
  canManageHrSignature = false,
  initialSignaturePreviewUrl = null,
}: CompanyPoliciesEditorCardProps) {
  const [policies, setPolicies] =
    useState<CompanyPoliciesConfig>(initialPolicies);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string | null>(
    initialSignaturePreviewUrl
  );
  const [signatureMode, setSignatureMode] = useState<"upload" | "draw">("upload");
  const [isEditingSignature, setIsEditingSignature] = useState(
    !initialSignaturePreviewUrl && !initialPolicies.default_hr_signatory_signature_path
  );
  const [drawnSignatureDataUrl, setDrawnSignatureDataUrl] = useState<string | null>(
    null
  );
  const [uploadingSignature, setUploadingSignature] = useState(false);
  const signatureFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFieldChange = (
    key: keyof Omit<CompanyPoliciesConfig, "updated_at" | "updated_by">,
    value: string
  ) => {
    setPolicies((prev) => ({
      ...prev,
      [key]: value,
    }));
    setStatusMessage(null);
  };

  const handleRestoreDefaults = () => {
    setPolicies((prev) => ({
      ...DEFAULT_PH_COMPANY_POLICIES,
      default_hr_signatory_name:
        prev.default_hr_signatory_name ||
        DEFAULT_PH_COMPANY_POLICIES.default_hr_signatory_name,
      default_hr_signatory_title:
        prev.default_hr_signatory_title ||
        DEFAULT_PH_COMPANY_POLICIES.default_hr_signatory_title,
      updated_at: prev.updated_at,
      updated_by: prev.updated_by,
    }));
    toast.info(
      "Restored Philippine Labor Code default clauses. Click Save to apply."
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await saveTenantCompanyPoliciesAction(policies);
      if (!res.success) {
        toast.error(res.error || "Failed to save company policies.");
        return;
      }
      if (res.policies) {
        setPolicies(res.policies);
      }
      setStatusMessage(
        "Tier 1 Company-Wide Policies & Default HR Signatory saved. Applies automatically to all active and future job listings and zero-touch contracts."
      );
      toast.success("Company policies saved");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save company policies."
      );
    } finally {
      setSaving(false);
    }
  };

  const convertFileToPngDataUrl = async (file: File): Promise<string | null> => {
    try {
      const bitmapUrl = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Invalid image"));
        img.src = bitmapUrl;
      });
      const maxWidth = 600;
      const maxHeight = 200;
      const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(bitmapUrl);
        return null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(bitmapUrl);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };

  const handleSignatureFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !canManageHrSignature) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Signature image must be 2 MB or smaller.");
      return;
    }
    setUploadingSignature(true);
    try {
      const fd = new FormData();
      const pngDataUrl = await convertFileToPngDataUrl(file);
      if (pngDataUrl) {
        fd.append("dataUrl", pngDataUrl);
      } else {
        fd.append("file", file);
      }
      const res = await uploadHrSignatorySignatureAction(fd);
      if (!res.success) {
        toast.error(res.error || "Failed to upload HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: res.signaturePath ?? null,
      }));
      setSignaturePreviewUrl(res.previewUrl ?? pngDataUrl);
      setIsEditingSignature(false);
      toast.success("HR Signatory signature saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to upload HR signature."
      );
    } finally {
      setUploadingSignature(false);
      if (signatureFileInputRef.current) {
        signatureFileInputRef.current.value = "";
      }
    }
  };

  const handleSaveDrawnSignature = async () => {
    if (!drawnSignatureDataUrl || !canManageHrSignature) return;
    setUploadingSignature(true);
    try {
      const fd = new FormData();
      fd.append("dataUrl", drawnSignatureDataUrl);
      const res = await uploadHrSignatorySignatureAction(fd);
      if (!res.success) {
        toast.error(res.error || "Failed to save drawn HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: res.signaturePath ?? null,
      }));
      setSignaturePreviewUrl(res.previewUrl ?? drawnSignatureDataUrl);
      setDrawnSignatureDataUrl(null);
      setIsEditingSignature(false);
      toast.success("HR Signatory signature saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save HR signature."
      );
    } finally {
      setUploadingSignature(false);
    }
  };

  const handleRemoveSignature = async () => {
    if (!canManageHrSignature) return;
    setUploadingSignature(true);
    try {
      const res = await removeHrSignatorySignatureAction();
      if (!res.success) {
        toast.error(res.error || "Failed to remove HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: null,
      }));
      setSignaturePreviewUrl(null);
      setIsEditingSignature(true);
      toast.success("HR Signatory signature removed.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to remove HR signature."
      );
    } finally {
      setUploadingSignature(false);
    }
  };

  return (
    <WorkspaceCard
      variant="glass"
      id="company-policies"
      className="p-5 sm:p-6 space-y-6"
    >
      {/* Automatic Inheritance Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          <p className="text-xs sm:text-sm font-bold text-emerald-950">
            Applies automatically to all active and future job listings.
          </p>
        </div>
        <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200">
          Zero-Touch Tier 1 Baseline
        </span>
      </div>

      <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50/80 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#1C1A4E]">
            <FileCheck2 className="h-3.5 w-3.5" />
            Tier 1 — Organization-Wide Contract Baseline
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-[#1C1A4E]">
            Company-Wide Policies ({companyName})
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-3xl">
            Customize your organization-wide Philippine Labor Code baseline
            clauses and authorized Default HR Signatory. Every job listing and
            7-section Employment Contract PDF automatically inherits these Tier
            1 policies alongside Tier 2 Role Clause Tags.
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRestoreDefaults}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore PH Statutory Defaults
            </button>
          </div>
        )}
      </div>

      {statusMessage && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800">
          {statusMessage}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Default HR Signatory for Zero-Touch Contracts */}
        <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/35 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1C1A4E] text-white">
                <PenTool className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#1C1A4E]">
                  Default HR Countersignature (Contract Section 7)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Official HR Admin signature graphic embedded into Section 7
                  when HR Admin clicks Countersign &amp; Confirm Hire after the
                  candidate e-signs.
                </p>
              </div>
            </div>
            <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
              Contract Section 7
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="default_hr_signatory_name"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                Authorized HR Signatory Name
              </label>
              <input
                id="default_hr_signatory_name"
                type="text"
                disabled={!canEdit || saving}
                value={policies.default_hr_signatory_name ?? ""}
                onChange={(e) =>
                  handleFieldChange("default_hr_signatory_name", e.target.value)
                }
                placeholder="e.g., Maria Clara Santos"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none transition-colors focus:border-[#1C1A4E] focus:ring-2 focus:ring-[#1C1A4E]/15 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="default_hr_signatory_title"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                Authorized HR Signatory Title
              </label>
              <input
                id="default_hr_signatory_title"
                type="text"
                disabled={!canEdit || saving}
                value={policies.default_hr_signatory_title ?? ""}
                onChange={(e) =>
                  handleFieldChange(
                    "default_hr_signatory_title",
                    e.target.value
                  )
                }
                placeholder="e.g., Head of People & Human Resources"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none transition-colors focus:border-[#1C1A4E] focus:ring-2 focus:ring-[#1C1A4E]/15 disabled:bg-slate-100"
              />
            </div>
          </div>

          {/* Reusable HR Admin Signature Block */}
          <div className="rounded-xl border border-indigo-200/80 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#1C1A4E]">
                  Authorized HR Countersignature Graphic
                </h4>
                <p className="text-xs text-slate-600 mt-0.5">
                  Embedded into Section 7 when HR Admin clicks{" "}
                  <strong>Countersign &amp; Confirm Hire</strong>. Restricted to{" "}
                  <code>hr_admin</code>.
                </p>
              </div>
              {policies.default_hr_signatory_signature_path ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Signature on File
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                  No Signature on File
                </span>
              )}
            </div>

            {canManageHrSignature ? (
              <div className="space-y-3">
                {signaturePreviewUrl && !isEditingSignature ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex items-center gap-3">
                      <div className="rounded-lg border border-slate-200 bg-white p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={signaturePreviewUrl}
                          alt="Saved HR Admin signature"
                          className="h-14 w-auto max-w-[220px] object-contain"
                        />
                      </div>
                      <div className="text-xs text-slate-600">
                        <p className="font-semibold text-slate-900">
                          {policies.default_hr_signatory_name ||
                            "Authorized HR Signatory"}
                        </p>
                        <p>
                          {policies.default_hr_signatory_title ||
                            "Head of People & Human Resources"}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={uploadingSignature}
                        onClick={() => setIsEditingSignature(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <PenTool className="h-3.5 w-3.5" />
                        Replace Signature
                      </button>
                      <button
                        type="button"
                        disabled={uploadingSignature}
                        onClick={handleRemoveSignature}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove Signature
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => setSignatureMode("upload")}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                            signatureMode === "upload"
                              ? "bg-[#1C1A4E] text-white"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Upload Image (PNG/JPG/WebP)
                        </button>
                        <button
                          type="button"
                          onClick={() => setSignatureMode("draw")}
                          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                            signatureMode === "draw"
                              ? "bg-[#1C1A4E] text-white"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          Draw / Type Signature
                        </button>
                      </div>
                      {signaturePreviewUrl && (
                        <button
                          type="button"
                          onClick={() => setIsEditingSignature(false)}
                          className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    {signatureMode === "upload" ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          ref={signatureFileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={uploadingSignature}
                          onChange={handleSignatureFileSelected}
                          className="hidden"
                          id="hr-signatory-signature-file"
                        />
                        <label
                          htmlFor="hr-signatory-signature-file"
                          className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-indigo-200 bg-white px-4 py-2 text-xs font-bold text-[#1C1A4E] hover:bg-indigo-50"
                        >
                          <ImageUp className="h-4 w-4" />
                          {uploadingSignature
                            ? "Uploading Signature..."
                            : "Choose PNG, JPG, or WebP (max 2MB)"}
                        </label>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <SignaturePad
                          defaultName={policies.default_hr_signatory_name ?? ""}
                          label="Draw or Type HR Admin Signature"
                          compact
                          disabled={uploadingSignature}
                          onChange={setDrawnSignatureDataUrl}
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={!drawnSignatureDataUrl || uploadingSignature}
                            onClick={handleSaveDrawnSignature}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1A4E] px-4 py-2 text-xs font-bold text-white hover:bg-indigo-950 disabled:opacity-50"
                          >
                            <Save className="h-3.5 w-3.5" />
                            {uploadingSignature ? "Saving..." : "Save Signature"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                Configured Signatory:{" "}
                <strong className="text-slate-900">
                  {policies.default_hr_signatory_name ||
                    "Authorized HR Signatory"}
                </strong>{" "}
                (
                {policies.default_hr_signatory_title ||
                  "Head of People & Human Resources"}
                ) —{" "}
                {policies.default_hr_signatory_signature_path
                  ? "Reusable HR Admin signature is on file."
                  : "No HR Admin signature uploaded yet (only an HR Admin can upload or manage this signature)."}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5">
          {POLICY_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const convertFileToPngDataUrl = async (file: File): Promise<string | null> => {
    try {
      const bitmapUrl = URL.createObjectURL(file);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Invalid image"));
        img.src = bitmapUrl;
      });
      const maxWidth = 600;
      const maxHeight = 200;
      const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(bitmapUrl);
        return null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(bitmapUrl);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };

  const handleSignatureFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !canManageHrSignature) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Signature image must be 2 MB or smaller.");
      return;
    }
    setUploadingSignature(true);
    try {
      const fd = new FormData();
      const pngDataUrl = await convertFileToPngDataUrl(file);
      if (pngDataUrl) {
        fd.append("dataUrl", pngDataUrl);
      } else {
        fd.append("file", file);
      }
      const res = await uploadHrSignatorySignatureAction(fd);
      if (!res.success) {
        toast.error(res.error || "Failed to upload HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: res.signaturePath ?? null,
      }));
      setSignaturePreviewUrl(res.previewUrl ?? pngDataUrl);
      setIsEditingSignature(false);
      toast.success("HR Signatory signature saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to upload HR signature."
      );
    } finally {
      setUploadingSignature(false);
      if (signatureFileInputRef.current) {
        signatureFileInputRef.current.value = "";
      }
    }
  };

  const handleSaveDrawnSignature = async () => {
    if (!drawnSignatureDataUrl || !canManageHrSignature) return;
    setUploadingSignature(true);
    try {
      const fd = new FormData();
      fd.append("dataUrl", drawnSignatureDataUrl);
      const res = await uploadHrSignatorySignatureAction(fd);
      if (!res.success) {
        toast.error(res.error || "Failed to save drawn HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: res.signaturePath ?? null,
      }));
      setSignaturePreviewUrl(res.previewUrl ?? drawnSignatureDataUrl);
      setDrawnSignatureDataUrl(null);
      setIsEditingSignature(false);
      toast.success("HR Signatory signature saved.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to save HR signature."
      );
    } finally {
      setUploadingSignature(false);
    }
  };

  const handleRemoveSignature = async () => {
    if (!canManageHrSignature) return;
    setUploadingSignature(true);
    try {
      const res = await removeHrSignatorySignatureAction();
      if (!res.success) {
        toast.error(res.error || "Failed to remove HR signature.");
        return;
      }
      setPolicies((prev) => ({
        ...prev,
        default_hr_signatory_signature_path: null,
      }));
      setSignaturePreviewUrl(null);
      setIsEditingSignature(true);
      toast.success("HR Signatory signature removed.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to remove HR signature."
      );
    } finally {
      setUploadingSignature(false);
    }
  };

  return (
              <div
                key={sec.key}
                className="rounded-2xl border border-slate-200/90 bg-slate-50/50 p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1C1A4E] text-white">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {sec.title}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {sec.description}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-indigo-200 bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1C1A4E]">
                      {sec.contractSection}
                    </span>
                    <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
                      {sec.citation}
                    </span>
                  </div>
                </div>

                <textarea
                  name={sec.key}
                  rows={4}
                  disabled={!canEdit || saving}
                  value={policies[sec.key] ?? ""}
                  onChange={(e) => handleFieldChange(sec.key, e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 leading-relaxed outline-none transition-colors focus:border-[#1C1A4E] focus:ring-2 focus:ring-[#1C1A4E]/15 disabled:bg-slate-100 disabled:text-slate-600"
                />
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="text-xs text-slate-500">
            {policies.updated_at ? (
              <span>
                Last updated:{" "}
                {new Date(policies.updated_at).toLocaleString("en-PH", {
                  timeZone: "Asia/Manila",
                  dateStyle: "medium",
                  timeStyle: "short",
                })}{" "}
                PHT
              </span>
            ) : (
              <span>
                Pre-populated with Philippine Labor Code baseline defaults
              </span>
            )}
          </div>

          {canEdit ? (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-2xl bg-[#1C1A4E] px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors hover:bg-indigo-950 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? "Saving Company Policies..." : "Save Company Policies"}
            </button>
          ) : (
            <span className="text-xs font-medium text-slate-500">
              Read-only view (HR Admin permission required to edit)
            </span>
          )}
        </div>
      </form>
    </WorkspaceCard>
  );
}
