"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type ImageCropperProps = {
  aspect: number; // width / height
  targetWidth: number;
  targetHeight: number;
  value?: string | null; // initial image URL
  onChange: (dataUrl: string) => void;
  label?: string;
};

export function ImageCropper(props: ImageCropperProps) {
  const { aspect, targetWidth, targetHeight, value, onChange, label } = props;
  const [imgUrl, setImgUrl] = useState<string | null>(value ?? null);
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);

  // transform state
  const [zoom, setZoom] = useState(1); // 1..3
  const [offset, setOffset] = useState({ x: 0, y: 0 }); // px relative to frame center
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 2;

  useEffect(() => { setImgUrl(value ?? null); }, [value]);

  useEffect(() => {
    if (!imgUrl) { setImgEl(null); setReady(false); return; }
    const img = new Image();
    img.crossOrigin = "anonymous"; // try to avoid taint, may still fail for some origins
    img.onload = () => { setImgEl(img); setReady(true); fitToFrame(); };
    img.onerror = () => { setImgEl(null); setReady(false); };
    img.src = imgUrl;
    // reset transform when source changes
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, [imgUrl]);

  function fitToFrame() {
    // no-op placeholder; offsets are centered by default
  }

  const frameSize = useMemo(() => {
    // Compute a friendly preview size within dialog
    const maxW = 360; // px
    const w = maxW;
    const h = Math.round(w / aspect);
    return { w, h };
  }, [aspect]);

  const baseScale = useMemo(() => {
    if (!imgEl) return 1;
    const s = Math.max(frameSize.w / imgEl.naturalWidth, frameSize.h / imgEl.naturalHeight);
    return s;
  }, [imgEl, frameSize.w, frameSize.h]);

  const displayed = useMemo(() => {
    if (!imgEl) return { w: 0, h: 0, s: 1 } as const;
    const s = baseScale * zoom;
    return { w: imgEl.naturalWidth * s, h: imgEl.naturalHeight * s, s } as const;
  }, [imgEl, baseScale, zoom]);

  function clampOffset(nx: number, ny: number) {
    const dw = imgEl ? imgEl.naturalWidth * displayed.s : 0;
    const dh = imgEl ? imgEl.naturalHeight * displayed.s : 0;
    const maxX = Math.max(0, (dw - frameSize.w) / 2);
    const maxY = Math.max(0, (dh - frameSize.h) / 2);
    return { x: Math.max(-maxX, Math.min(maxX, nx)), y: Math.max(-maxY, Math.min(maxY, ny)) };
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!ready) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!dragging || !dragStart.current) return;
    const dx = e.clientX - dragStart.current.x;
    const dy = e.clientY - dragStart.current.y;
    const next = clampOffset(dragStart.current.ox + dx, dragStart.current.oy + dy);
    setOffset(next);
  }
  function onPointerUp() {
    setDragging(false);
    dragStart.current = null;
  }

  function getFramePoint(e: { clientX: number; clientY: number }) {
    const el = frameRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function setZoomAround(point: { x: number; y: number }, nextZoom: number) {
    if (!imgEl) { setZoom(nextZoom); return; }
    const sOld = displayed.s;
    const sNew = baseScale * nextZoom;
    // Current scaled size and top-left
    const scaledWOld = imgEl.naturalWidth * sOld;
    const scaledHOld = imgEl.naturalHeight * sOld;
    const txOld = frameSize.w / 2 + offset.x - scaledWOld / 2;
    const tyOld = frameSize.h / 2 + offset.y - scaledHOld / 2;
    // Image-space coord under cursor
    const u = (point.x - txOld) / sOld;
    const v = (point.y - tyOld) / sOld;
    // New scaled size and required top-left to keep (u,v) under cursor
    const scaledWNew = imgEl.naturalWidth * sNew;
    const scaledHNew = imgEl.naturalHeight * sNew;
    const txNew = point.x - u * sNew;
    const tyNew = point.y - v * sNew;
    // Convert txNew,tyNew to offset
    const offX = txNew - frameSize.w / 2 + scaledWNew / 2;
    const offY = tyNew - frameSize.h / 2 + scaledHNew / 2;
    const clamped = clampOffset(offX, offY);
    setOffset(clamped);
    setZoom(nextZoom);
  }

  function onWheel(e: React.WheelEvent<HTMLDivElement>) {
    if (!ready) return;
    e.preventDefault();
    const p = getFramePoint(e);
    const factor = Math.exp(-(e.deltaY || 0) * 0.002);
    const target = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor));
    setZoomAround(p, target);
  }

  async function exportCropped() {
    if (!imgEl) return;
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

  const s = displayed.s;
  // Compute scaled image top-left in frame coordinates
  const scaledW = imgEl.naturalWidth * s;
  const scaledH = imgEl.naturalHeight * s;
  const tx = frameSize.w / 2 + offset.x - scaledW / 2;
  const ty = frameSize.h / 2 + offset.y - scaledH / 2;

  // Visible frame [0,0,frameW,frameH] -> image source rect (in natural pixels)
  const sx = (0 - tx) / s;
  const sy = (0 - ty) / s;
  const sw = frameSize.w / s;
  const sh = frameSize.h / s;

    try {
  // Fill white background to avoid black when exporting JPEG with transparent source
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
      onChange(dataUrl);
  } catch {
      toast.error("导出失败，可能因图片跨域限制，请改用本地上传文件。");
    }
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    setImgUrl(url);
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground">{label ?? "上传并裁剪图片"}（支持 JPG/PNG/WebP；导出为规范尺寸 {targetWidth}×{targetHeight}）</div>
      <div className="flex gap-3 items-center">
        <Input type="file" accept="image/*" onChange={onFileChange} />
        <Button variant="secondary" type="button" onClick={() => setImgUrl(value ?? null)}>重置</Button>
      </div>
      <div
        ref={frameRef}
        className="relative rounded overflow-hidden bg-black/40"
        style={{ width: frameSize.w, height: frameSize.h }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
  onPointerLeave={onPointerUp}
  onWheel={onWheel}
      >
        {imgEl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imgUrl!}
            alt="preview"
            draggable={false}
            style={{
              position: "absolute",
              left: frameSize.w / 2 + offset.x - (imgEl.naturalWidth * displayed.s) / 2,
              top: frameSize.h / 2 + offset.y - (imgEl.naturalHeight * displayed.s) / 2,
              width: imgEl.naturalWidth,
              height: imgEl.naturalHeight,
              maxWidth: 'none',
              maxHeight: 'none',
              transform: `scale(${displayed.s})`,
              transformOrigin: 'top left',
              userSelect: "none",
              cursor: dragging ? "grabbing" : "grab",
            }}
          />
        ) : (
          <div className="w-full h-full grid place-items-center text-xs text-muted-foreground">选择图片以开始裁剪</div>
        )}
        {/* frame mask could be added here if needed */}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs w-14 text-muted-foreground">缩放</span>
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.01}
          value={zoom}
          onChange={(e) => {
            const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(e.target.value)));
            // Zoom around center when using slider
            setZoomAround({ x: frameSize.w / 2, y: frameSize.h / 2 }, nz);
          }}
          className="flex-1"
        />
        <span className="text-xs w-10">{zoom.toFixed(2)}</span>
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={exportCropped} disabled={!imgEl}>保存裁剪</Button>
      </div>
    </div>
  );
}
