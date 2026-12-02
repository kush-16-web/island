import { useCallback, useEffect, useRef, useState } from 'react';

const ASPECT_PRESETS = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
];

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const MIN_CROP = 0.08;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export default function CropZoomStage({
  kind = 'image',
  src,
  rotateDeg = 0,
  crop,
  onCropChange,
  onNaturalSize,
  onDone,
}) {
  const stageRef = useRef(null);
  const zoomTrackRef = useRef(null);
  const gridTimerRef = useRef(null);
  const [aspectId, setAspectId] = useState('free');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [natSize, setNatSize] = useState({ width: 0, height: 0 });
  const [draggingHandle, setDraggingHandle] = useState(null);
  const [draggingZoom, setDraggingZoom] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const dragCtxRef = useRef(null);

  const bumpGrid = useCallback(() => {
    setShowGrid(true);
    if (gridTimerRef.current) clearTimeout(gridTimerRef.current);
    gridTimerRef.current = setTimeout(() => {
      setShowGrid(false);
    }, 2000);
  }, []);

  useEffect(() => {
    bumpGrid();
    return () => {
      if (gridTimerRef.current) clearTimeout(gridTimerRef.current);
    };
  }, [bumpGrid]);

  const box = crop || { x: 0, y: 0, w: 1, h: 1 };

  const applyAspect = (id, ratio) => {
    bumpGrid();
    setAspectId(id);
    if (!ratio || !natSize.width || !natSize.height) return;
    const mediaAspect = natSize.width / natSize.height;
    let w = box.w;
    let h = (w * mediaAspect) / ratio;
    if (h > 1) {
      h = 1;
      w = (h * ratio) / mediaAspect;
    }
    const x = clamp(box.x + (box.w - w) / 2, 0, 1 - w);
    const y = clamp(box.y + (box.h - h) / 2, 0, 1 - h);
    onCropChange({ x, y, w, h });
  };

  const handlePointerDown = (e, mode) => {
    e.preventDefault();
    e.stopPropagation();
    bumpGrid();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    setDraggingHandle(mode);
    dragCtxRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      rect,
      startBox: { ...box },
      startPan: { ...pan },
    };
  };

  const onPointerMove = useCallback((e) => {
    const ctx = dragCtxRef.current;
    if (!ctx) return;

    const dx = (e.clientX - ctx.startX) / (ctx.rect.width * zoom);
    const dy = (e.clientY - ctx.startY) / (ctx.rect.height * zoom);
    const { startBox, mode } = ctx;

    if (mode === 'pan') {
      const maxPan = Math.max(0, (zoom - 1) / 2);
      setPan({
        x: clamp(ctx.startPan.x + (e.clientX - ctx.startX) / ctx.rect.width, -maxPan, maxPan),
        y: clamp(ctx.startPan.y + (e.clientY - ctx.startY) / ctx.rect.height, -maxPan, maxPan),
      });
      return;
    }

    if (mode === 'move') {
      const nx = clamp(startBox.x + dx, 0, 1 - startBox.w);
      const ny = clamp(startBox.y + dy, 0, 1 - startBox.h);
      onCropChange({ ...startBox, x: nx, y: ny });
      return;
    }

    let left = startBox.x;
    let top = startBox.y;
    let right = startBox.x + startBox.w;
    let bottom = startBox.y + startBox.h;

    if (mode.includes('w')) left = clamp(startBox.x + dx, 0, right - MIN_CROP);
    if (mode.includes('e')) right = clamp(startBox.x + startBox.w + dx, left + MIN_CROP, 1);
    if (mode.includes('n')) top = clamp(startBox.y + dy, 0, bottom - MIN_CROP);
    if (mode.includes('s')) bottom = clamp(startBox.y + startBox.h + dy, top + MIN_CROP, 1);

    let nw = right - left;
    let nh = bottom - top;

    const activePreset = ASPECT_PRESETS.find((p) => p.id === aspectId);
    if (activePreset?.ratio && natSize.width && natSize.height) {
      const mediaAspect = natSize.width / natSize.height;
      if (mode === 'n' || mode === 's') {
        nw = clamp((nh * activePreset.ratio) / mediaAspect, MIN_CROP, 1 - left);
        nh = (nw * mediaAspect) / activePreset.ratio;
      } else {
        nh = clamp((nw * mediaAspect) / activePreset.ratio, MIN_CROP, 1 - top);
        nw = (nh * activePreset.ratio) / mediaAspect;
      }
      if (mode.includes('w')) left = clamp(right - nw, 0, 1 - nw);
      if (mode.includes('n')) top = clamp(bottom - nh, 0, 1 - nh);
    }

    onCropChange({ x: left, y: top, w: nw, h: nh });
  }, [aspectId, natSize.height, natSize.width, onCropChange, zoom]);

  const onPointerUp = useCallback(() => {
    dragCtxRef.current = null;
    setDraggingHandle(null);
    bumpGrid();
  }, [bumpGrid]);

  const updateZoomFromClientX = useCallback((clientX) => {
    const rect = zoomTrackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const nextZ = Number((1 + ratio * 2.5).toFixed(2));
    setZoom(nextZ);
    if (nextZ <= 1.01) setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (!draggingZoom) return undefined;
    const onMove = (e) => updateZoomFromClientX(e.clientX);
    const onUp = () => setDraggingZoom(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingZoom, updateZoomFromClientX]);

  useEffect(() => {
    if (!draggingHandle) return undefined;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [draggingHandle, onPointerMove, onPointerUp]);

  const pixelW = natSize.width ? Math.round(box.w * natSize.width) : 0;
  const pixelH = natSize.height ? Math.round(box.h * natSize.height) : 0;

  return (
    <div className="shelf-crop-editor">
      <div className="shelf-crop-topbar">
        <div className="shelf-pills">
          {ASPECT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`shelf-pill${aspectId === p.id ? ' is-active' : ''}`}
              onClick={() => applyAspect(p.id, p.ratio)}
            >
              <span className="shelf-pill__label">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="shelf-toolbar__actions">
          <button
            type="button"
            className="shelf-action-chip"
            onClick={() => {
              setAspectId('free');
              setZoom(1);
              setPan({ x: 0, y: 0 });
              onCropChange({ x: 0, y: 0, w: 1, h: 1 });
            }}
          >
            Reset
          </button>
          <button type="button" className="shelf-capsule-submit" onClick={onDone}>
            Done
          </button>
        </div>
      </div>

      <div
        className="shelf-crop-viewport"
        onWheel={(e) => {
          e.preventDefault();
          bumpGrid();
          setZoom((z) => clamp(Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)), 1, 3.5));
        }}
      >
        <div
          ref={stageRef}
          className={`shelf-crop-media-wrap${!draggingHandle ? ' is-smooth-zoom' : ''}`}
          style={{
            transform: `translate(${pan.x * 100}%, ${pan.y * 100}%) scale(${zoom})`,
          }}
        >
          {kind === 'video' ? (
            <video
              src={src}
              className="shelf-crop-media"
              muted
              loop
              autoPlay
              playsInline
              onLoadedMetadata={(e) => {
                const vw = e.currentTarget.videoWidth || 0;
                const vh = e.currentTarget.videoHeight || 0;
                setNatSize({ width: vw, height: vh });
                onNaturalSize?.({ width: vw, height: vh });
              }}
            />
          ) : (
            <img
              src={src}
              alt=""
              className="shelf-crop-media"
              style={{ transform: `rotate(${rotateDeg}deg)` }}
              onLoad={(e) => {
                const iw = e.currentTarget.naturalWidth || 0;
                const ih = e.currentTarget.naturalHeight || 0;
                const swapped = rotateDeg % 180 !== 0;
                const dims = { width: swapped ? ih : iw, height: swapped ? iw : ih };
                setNatSize(dims);
                onNaturalSize?.(dims);
              }}
            />
          )}

          {/* 8-Handle Crop Box */}
          <div
            className={`shelf-crop-box${draggingHandle ? ' is-dragging' : ''}${showGrid || draggingHandle ? ' is-grid-visible' : ''}`}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
            }}
            onPointerDown={(e) => handlePointerDown(e, zoom > 1 && e.shiftKey ? 'pan' : 'move')}
          >
            <div className="shelf-crop-grid" aria-hidden="true">
              <span className="shelf-crop-grid__v1" />
              <span className="shelf-crop-grid__v2" />
              <span className="shelf-crop-grid__h1" />
              <span className="shelf-crop-grid__h2" />
            </div>
            {HANDLES.map((h) => (
              <span
                key={h}
                className={`shelf-crop-handle shelf-crop-handle--${h}`}
                onPointerDown={(e) => handlePointerDown(e, h)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="shelf-crop-bottom">
        <span className="shelf-selected-row__sub">
          Zoom {zoom.toFixed(1)}×{pixelW > 0 ? ` · ${pixelW}×${pixelH}px` : ''}
        </span>
        <div
          ref={zoomTrackRef}
          className="shelf-zoom-track"
          role="slider"
          aria-label="Zoom"
          aria-valuemin={1}
          aria-valuemax={3.5}
          aria-valuenow={zoom}
          tabIndex={0}
          onPointerDown={(e) => {
            e.preventDefault();
            setDraggingZoom(true);
            updateZoomFromClientX(e.clientX);
          }}
        >
          <div
            className="shelf-zoom-track__fill"
            style={{ width: `${((zoom - 1) / 2.5) * 100}%` }}
          />
          <div
            className="shelf-zoom-track__thumb"
            style={{ left: `${((zoom - 1) / 2.5) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}
