"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, ImageUp, PenTool, Trash2, Type } from "lucide-react";

export interface SignaturePadValidationResult {
  valid: boolean;
  reason?: string;
}

export interface SignaturePadProps {
  /** Pre-filled full name for the Type Signature mode (e.g. HR Admin or Employee name) */
  defaultName?: string;
  /** Optional field label above the signature pad */
  label?: string;
  /** Explicit legal disclaimer shown beneath the signature canvas */
  disclaimer?: string;
  /** Emits a transparent PNG data URL when signed and valid, or null when cleared/invalid */
  onChange: (dataUrl: string | null) => void;
  /** Optional callback reporting live complexity validation state */
  onValidationChange?: (result: SignaturePadValidationResult) => void;
  /** Compact height for dense HR modals */
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}

const MIN_CUMULATIVE_DISTANCE_PX = 120;
const MIN_BOUNDING_WIDTH_PX = 60;
const MIN_BOUNDING_HEIGHT_PX = 20;
const MIN_INKED_PIXELS = 150;
const ALPHA_THRESHOLD = 20;

/**
 * Scales an uploaded signature image onto an offscreen canvas (max 480x160, min 160x56),
 * removes white/light paper backgrounds (r,g,b > 215 -> alpha = 0), and sharpens
 * dark ink strokes to crisp #0f172a while preserving smooth anti-aliased edges.
 */
async function processUploadedSignatureToTransparentPng(
  file: File
): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not decode image file."));
      img.src = objectUrl;
    });

    const maxWidth = 480;
    const maxHeight = 160;
    const scale = Math.min(maxWidth / img.width, maxHeight / img.height, 1);
    const drawW = Math.max(1, Math.round(img.width * scale));
    const drawH = Math.max(1, Math.round(img.height * scale));

    // Ensure final PNG canvas meets server minimum dimensions (>= 100x40)
    const canvasW = Math.max(200, drawW);
    const canvasH = Math.max(64, drawH);
    const offsetX = Math.floor((canvasW - drawW) / 2);
    const offsetY = Math.floor((canvasH - drawH) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");

    ctx.clearRect(0, 0, canvasW, canvasH);
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

    const imageData = ctx.getImageData(0, 0, canvasW, canvasH);
    const px = imageData.data;

    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      const a = px[i + 3];

      if (a <= ALPHA_THRESHOLD) {
        px[i + 3] = 0;
        continue;
      }

      if (r > 215 && g > 215 && b > 215) {
        px[i + 3] = 0;
        continue;
      }

      // Luminance-to-alpha pass for smooth anti-aliased ink edges & crisp #0f172a ink
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 215) {
        px[i + 3] = 0;
      } else {
        const edgeAlpha =
          lum > 155 ? Math.round(((215 - lum) / 60) * a) : a;
        px[i] = 15; // #0f
        px[i + 1] = 23; // #17
        px[i + 2] = 42; // #2a
        px[i + 3] = Math.min(255, Math.max(0, edgeAlpha));
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return exportTrimmedSignaturePng(canvas);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Scans ImageData (alpha > 15) to find the tight inked bounding box, crops with
 * a 12px transparent margin (clamped to canvas bounds), and exports a trimmed PNG.
 */
function exportTrimmedSignaturePng(
  sourceCanvas: HTMLCanvasElement,
  paddingPx = 12
): string {
  const ctx = sourceCanvas.getContext("2d");
  if (!ctx || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) {
    return sourceCanvas.toDataURL("image/png");
  }

  const { width, height } = sourceCanvas;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 15) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return sourceCanvas.toDataURL("image/png");
  }

  const cropX = Math.max(0, minX - paddingPx);
  const cropY = Math.max(0, minY - paddingPx);
  const cropRight = Math.min(width, maxX + 1 + paddingPx);
  const cropBottom = Math.min(height, maxY + 1 + paddingPx);
  const cropW = Math.max(1, cropRight - cropX);
  const cropH = Math.max(1, cropBottom - cropY);

  // Ensure minimum 100x40 PNG dimensions so server IHDR check always passes
  const outW = Math.max(100, cropW);
  const outH = Math.max(40, cropH);
  const offsetX = Math.floor((outW - cropW) / 2);
  const offsetY = Math.floor((outH - cropH) / 2);

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) {
    return sourceCanvas.toDataURL("image/png");
  }

  outCtx.clearRect(0, 0, outW, outH);
  outCtx.drawImage(
    sourceCanvas,
    cropX,
    cropY,
    cropW,
    cropH,
    offsetX,
    offsetY,
    cropW,
    cropH
  );

  return outCanvas.toDataURL("image/png");
}

function computeStrokeDistance(strokes: Array<Array<{ x: number; y: number }>>): number {
  let total = 0;
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i += 1) {
      const dx = stroke[i].x - stroke[i - 1].x;
      const dy = stroke[i].y - stroke[i - 1].y;
      total += Math.hypot(dx, dy);
    }
  }
  return total;
}

function evaluateDrawnSignatureComplexity(
  canvas: HTMLCanvasElement,
  strokes: Array<Array<{ x: number; y: number }>>
): SignaturePadValidationResult & { inkedPixels: number } {
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) {
    return { valid: false, inkedPixels: 0 };
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  let inkedPixels = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > ALPHA_THRESHOLD) {
        inkedPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (inkedPixels === 0) {
    return { valid: false, inkedPixels: 0 };
  }

  const cumulativeDistance = computeStrokeDistance(strokes);
  const boundingWidth = maxX >= minX ? (maxX - minX + 1) / dpr : 0;
  const boundingHeight = maxY >= minY ? (maxY - minY + 1) / dpr : 0;

  if (
    cumulativeDistance < MIN_CUMULATIVE_DISTANCE_PX ||
    inkedPixels < MIN_INKED_PIXELS ||
    boundingWidth < MIN_BOUNDING_WIDTH_PX ||
    boundingHeight < MIN_BOUNDING_HEIGHT_PX
  ) {
    return {
      valid: false,
      inkedPixels,
      reason: "Signature is too short — please draw your full signature.",
    };
  }

  return { valid: true, inkedPixels };
}

type SignatureMode = "draw" | "type" | "upload";

const INK_COLOR = "#1C1A4E";

/**
 * Renders a typed full-name signature onto an offscreen transparent PNG canvas
 * so both Draw and Type modes produce a uniform PNG data URL for pdf-lib embedding.
 */
function renderTypedSignatureToPng(name: string, width = 560, height = 140): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2 || typeof document === "undefined") {
    return null;
  }

  const canvas = document.createElement("canvas");
  const dpr = Math.min(window.devicePixelRatio || 2, 2);
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  // Fit font size dynamically to canvas width
  let fontSize = 52;
  const maxTextWidth = width - 24;
  const fontFamily = '"Brush Script MT", "Segoe Script", "Apple Chancery", Georgia, serif';

  ctx.font = `italic 600 ${fontSize}px ${fontFamily}`;
  while (ctx.measureText(trimmed).width > maxTextWidth && fontSize > 24) {
    fontSize -= 2;
    ctx.font = `italic 600 ${fontSize}px ${fontFamily}`;
  }

  ctx.fillStyle = INK_COLOR;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(trimmed, width / 2, height / 2);

  return exportTrimmedSignaturePng(canvas);
}

export default function SignaturePad({
  defaultName = "",
  label = "Digital Signature",
  disclaimer,
  onChange,
  onValidationChange,
  compact = false,
  disabled = false,
  className = "",
}: SignaturePadProps) {
  const [mode, setMode] = useState<SignatureMode>("draw");
  const [typedName, setTypedName] = useState(defaultName);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(
    null
  );
  const [uploadingFile, setUploadingFile] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const strokesRef = useRef<Array<Array<{ x: number; y: number }>>>([]);

  const canvasHeight = compact ? 116 : 144;

  // Keep typedName synced if defaultName updates before user edits
  useEffect(() => {
    if (defaultName && !typedName) {
      setTypedName(defaultName);
    }
  }, [defaultName, typedName]);

  const redrawStrokes = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const logicalWidth = canvas.width / dpr;
    const logicalHeight = canvas.height / dpr;

    ctx.clearRect(0, 0, logicalWidth, logicalHeight);
    ctx.strokeStyle = INK_COLOR;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const stroke of strokesRef.current) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      if (stroke.length === 1) {
        ctx.lineTo(stroke[0].x + 0.1, stroke[0].y + 0.1);
      } else {
        for (let i = 1; i < stroke.length; i += 1) {
          ctx.lineTo(stroke[i].x, stroke[i].y);
        }
      }
      ctx.stroke();
    }
  }, []);

  // ResizeObserver keeps canvas crisp on desktop and 375px+ mobile viewports
  useEffect(() => {
    if (mode !== "draw") return;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const syncSize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.floor(rect.width * dpr);
      const targetH = Math.floor(canvasHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        redrawStrokes();
      }
    };

    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [mode, canvasHeight, redrawStrokes]);

  const evaluateAndEmitDraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!hasDrawn || !canvas) {
      setValidationMessage(null);
      onValidationChange?.({ valid: false });
      onChange(null);
      return;
    }

    const res = evaluateDrawnSignatureComplexity(canvas, strokesRef.current);
    if (!res.valid) {
      const reason =
        res.inkedPixels > 0
          ? res.reason ?? "Signature is too short — please draw your full signature."
          : null;
      setValidationMessage(reason);
      onValidationChange?.({ valid: false, reason: reason ?? undefined });
      onChange(null);
      return;
    }

    setValidationMessage(null);
    onValidationChange?.({ valid: true });
    onChange(exportTrimmedSignaturePng(canvas));
  }, [hasDrawn, onChange, onValidationChange]);

  // Emit PNG dataUrl whenever mode or typedName changes
  useEffect(() => {
    if (mode === "upload") {
      if (!uploadedPreviewUrl) {
        setValidationMessage(null);
        onValidationChange?.({ valid: false });
        onChange(null);
      } else {
        setValidationMessage(null);
        onValidationChange?.({ valid: true });
        onChange(uploadedPreviewUrl);
      }
      return;
    }

    if (mode === "type") {
      const nonWhitespaceCount = typedName.replace(/\s+/g, "").length;
      if (nonWhitespaceCount < 2) {
        const msg =
          typedName.length > 0
            ? "Please enter at least 2 characters for your signature."
            : null;
        setValidationMessage(msg);
        onValidationChange?.({ valid: false, reason: msg ?? undefined });
        onChange(null);
        return;
      }
      setValidationMessage(null);
      onValidationChange?.({ valid: true });
      onChange(renderTypedSignatureToPng(typedName));
    } else {
      evaluateAndEmitDraw();
    }
  }, [
    mode,
    typedName,
    hasDrawn,
    uploadedPreviewUrl,
    onChange,
    onValidationChange,
    evaluateAndEmitDraw,
  ]);

  const getLocalCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getLocalCoords(e);
    isDrawingRef.current = true;
    lastPointRef.current = pt;
    strokesRef.current.push([pt]);

    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) {
      ctx.strokeStyle = INK_COLOR;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
      ctx.stroke();
    }
    if (!hasDrawn) setHasDrawn(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || disabled) return;
    e.preventDefault();
    const pt = getLocalCoords(e);
    const prev = lastPointRef.current;
    const ctx = canvasRef.current?.getContext("2d");

    if (ctx && prev) {
      ctx.strokeStyle = INK_COLOR;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }

    const currentStroke = strokesRef.current[strokesRef.current.length - 1];
    if (currentStroke) currentStroke.push(pt);
    lastPointRef.current = pt;
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (canvasRef.current && strokesRef.current.length > 0) {
      setHasDrawn(true);
      const res = evaluateDrawnSignatureComplexity(
        canvasRef.current,
        strokesRef.current
      );
      if (!res.valid) {
        const reason =
          res.inkedPixels > 0
            ? res.reason ?? "Signature is too short — please draw your full signature."
            : null;
        setValidationMessage(reason);
        onValidationChange?.({ valid: false, reason: reason ?? undefined });
        onChange(null);
      } else {
        setValidationMessage(null);
        onValidationChange?.({ valid: true });
        onChange(exportTrimmedSignaturePng(canvasRef.current));
      }
    }
  };

  const handleUploadFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || disabled) return;

    if (file.size > 2 * 1024 * 1024) {
      setValidationMessage("Signature image must be 2 MB or smaller.");
      onValidationChange?.({
        valid: false,
        reason: "Signature image must be 2 MB or smaller.",
      });
      return;
    }

    const allowed = ["image/png", "image/jpeg", "image/jpg", "image/webp"];
    if (!allowed.includes(file.type)) {
      setValidationMessage("Please upload a PNG, JPG, or WebP signature image.");
      onValidationChange?.({
        valid: false,
        reason: "Please upload a PNG, JPG, or WebP signature image.",
      });
      return;
    }

    setUploadingFile(true);
    setValidationMessage(null);
    try {
      const cleanPngDataUrl = await processUploadedSignatureToTransparentPng(file);
      setUploadedPreviewUrl(cleanPngDataUrl);
      onValidationChange?.({ valid: true });
      onChange(cleanPngDataUrl);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to process signature image.";
      setValidationMessage(msg);
      onValidationChange?.({ valid: false, reason: msg });
      onChange(null);
    } finally {
      setUploadingFile(false);
      if (uploadInputRef.current) {
        uploadInputRef.current.value = "";
      }
    }
  };

  const handleClear = () => {
    if (disabled) return;
    setValidationMessage(null);
    onValidationChange?.({ valid: false });
    if (mode === "upload") {
      setUploadedPreviewUrl(null);
      if (uploadInputRef.current) {
        uploadInputRef.current.value = "";
      }
      onChange(null);
    } else if (mode === "draw") {
      strokesRef.current = [];
      setHasDrawn(false);
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      }
      onChange(null);
    } else {
      setTypedName("");
      onChange(null);
    }
  };

  return (
    <div className={`space-y-2.5 ${className}`}>
      {/* Header Row: Label + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
          {label}
        </span>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-0.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("draw")}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              mode === "draw"
                ? "bg-white text-[#1C1A4E] shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <PenTool className="h-3.5 w-3.5" />
            Draw
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("type")}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              mode === "type"
                ? "bg-white text-[#1C1A4E] shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Type className="h-3.5 w-3.5" />
            Type
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setMode("upload")}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              mode === "upload"
                ? "bg-white text-[#1C1A4E] shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ImageUp className="h-3.5 w-3.5" />
            Upload
          </button>
        </div>
      </div>

      {/* Canvas / Type / Upload Surface */}
      {mode === "upload" ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <input
            ref={uploadInputRef}
            id="applicant-signature-upload-input"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={disabled || uploadingFile}
            onChange={handleUploadFileSelected}
            className="hidden"
          />
          {uploadedPreviewUrl ? (
            <div className="space-y-3">
              <div
                style={{
                  backgroundImage:
                    "linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)",
                  backgroundSize: "16px 16px",
                  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
                }}
                className="flex h-[112px] items-center justify-center rounded-xl border border-slate-200 bg-white p-3"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={uploadedPreviewUrl}
                  alt="Transparent signature preview"
                  className="max-h-[88px] w-auto object-contain"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-emerald-700">
                  Background removed — ready to embed transparently on Section 7.
                </span>
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="applicant-signature-upload-input"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ImageUp className="h-3.5 w-3.5" />
                    Choose Different Image
                  </label>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={handleClear}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <label
              htmlFor="applicant-signature-upload-input"
              className="flex h-[120px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 px-4 text-center transition hover:border-[#1C1A4E]/40 hover:bg-indigo-50/30"
            >
              <ImageUp className="h-6 w-6 text-[#1C1A4E]" />
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-slate-800">
                  {uploadingFile
                    ? "Removing background..."
                    : "Upload Signature Image (PNG, JPG, or WebP)"}
                </p>
                <p className="text-[11px] text-slate-500">
                  White paper backgrounds are automatically removed (max 2 MB).
                </p>
              </div>
            </label>
          )}
        </div>
      ) : mode === "draw" ? (
        <div
          ref={containerRef}
          className="relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-inner"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            style={{ height: `${canvasHeight}px` }}
            className={`block w-full touch-none select-none ${
              disabled ? "cursor-not-allowed opacity-60" : "cursor-crosshair"
            }`}
          />

          {/* Baseline guide */}
          <div className="pointer-events-none absolute inset-x-5 bottom-6 border-b border-dashed border-slate-200" />

          {!hasDrawn && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-slate-400">
              Sign here with mouse or finger
            </span>
          )}

          {hasDrawn && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-2 top-2 inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-slate-600 shadow-xs transition hover:border-slate-300 hover:text-slate-900"
            >
              <Eraser className="h-3 w-3" />
              Clear
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={typedName}
              disabled={disabled}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder="Type your full name"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1C1A4E] focus:bg-white focus:outline-none"
            />
            {typedName && !disabled && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <Eraser className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>

          <div
            style={{ height: `${compact ? 72 : 88}px` }}
            className="flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4"
          >
            {typedName.trim().length >= 2 ? (
              <span
                style={{
                  fontFamily:
                    '"Brush Script MT", "Segoe Script", "Apple Chancery", Georgia, serif',
                }}
                className="truncate text-2xl font-semibold italic text-[#1C1A4E] sm:text-3xl"
              >
                {typedName.trim()}
              </span>
            ) : (
              <span className="text-xs text-slate-400">
                Electronic signature preview
              </span>
            )}
          </div>
        </div>
      )}

      {validationMessage && (
        <p
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800"
        >
          {validationMessage}
        </p>
      )}

      {disclaimer && (
        <p className="rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
          {disclaimer}
        </p>
      )}
    </div>
  );
}
