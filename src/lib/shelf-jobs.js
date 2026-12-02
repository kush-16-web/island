import { useSyncExternalStore } from 'react';
import { generateShareCode, startP2PSend, startP2PReceive } from './p2p-share';

const DONE_BANNER_MS = 2800;

export function cleanErrorMessage(errOrMsg, fallback = 'Something went wrong') {
  const raw = typeof errOrMsg === 'string' ? errOrMsg : errOrMsg?.message;
  const cleaned = String(raw || '')
    .replace(/^Error invoking remote method\s+'[^']+'\s*:\s*/i, '')
    .replace(/^Error invoking remote method[^:]*:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/^ERROR:\s*/i, '')
    .trim();
  if (/Unsupported URL/i.test(cleaned)) {
    return 'This site hides its player or uses an embedded stream. Paste a direct .mp4 / .m3u8 link, or a YouTube, Reels, X, or Reddit URL.';
  }
  return cleaned || fallback;
}

export function parseEtaSeconds(etaStr) {
  const txt = String(etaStr || '').trim();
  if (!txt || /unknown/i.test(txt)) return 0;
  const parts = txt.split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function formatHumanEta(etaStr) {
  const secs = parseEtaSeconds(etaStr);
  if (!secs) return '';
  if (secs < 60) return `~${secs}s left`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `~${hrs}h ${mins % 60}m left`;
  }
  return rem > 0 ? `~${mins}m ${rem}s left` : `~${mins}m left`;
}

let state = {
  items: [],
  subTab: 'clips', // 'clips' | 'convert' | 'share' | 'download'
  pinned: false,
  convFile: null,
  convInfo: { kind: 'unsupported', targets: [] },
  targetFmt: '',
  convQuality: 92,
  convWidth: 0,
  convRotate: 0,
  convCrop: null,
  convCropOpen: false,
  convNaturalSize: { width: 0, height: 0 },
  convRemoveBg: false,
  convBgPreviewUrl: null,
  convBgBusy: false,
  convBgCachePath: null,
  convHasRevert: false,
  convOverlayText: '',
  convOverlayX: 0.5,
  convOverlayY: 0.84,
  convOverlayPos: 'bottom', // 'top' | 'center' | 'bottom'
  convOverlayStyle: 'pill', // 'pill' | 'clean'
  convRunning: false,
  convProgress: 0,
  convResult: null,
  convError: '',
  shareMode: 'lan', // 'lan' | 'p2p'
  shareFile: null,
  lanStatus: null,
  lanBusy: false,
  p2pDirection: 'send', // 'send' | 'receive'
  p2pRoomInput: '',
  p2pSession: null,
  p2pStatusText: '',
  p2pProgress: 0,
  p2pCompleted: null,
  dlUrl: '',
  dlFetching: false,
  dlMeta: null,
  dlFormatId: '',
  dlRunning: false,
  dlPhase: '',
  dlProgress: 0,
  dlSpeed: '',
  dlEta: '',
  dlResult: null,
  dlError: '',
  recentDone: null, // { id, kind, label, subTab, ts }
};

let p2pController = null;
let doneTimer = null;
let initialized = false;
const listeners = new Set();

function emit() {
  for (const l of listeners) l();
}

function setState(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  emit();
}

function showRecentDone(kind, label, subTab) {
  if (doneTimer) clearTimeout(doneTimer);
  const entry = { id: Date.now(), kind, label, subTab, ts: Date.now() };
  setState({ recentDone: entry });
  doneTimer = setTimeout(() => {
    setState((prev) => (prev.recentDone?.id === entry.id ? { recentDone: null } : {}));
  }, DONE_BANNER_MS);
}

async function inspectConvFile(file) {
  if (!file?.filePath) {
    setState({ convInfo: { kind: 'unsupported', targets: [] }, targetFmt: '' });
    return;
  }
  setState({ convResult: null, convError: '', convProgress: 0 });
  try {
    const info = await window.island?.converter?.inspect?.(file.filePath);
    const nextInfo = info || { kind: 'unsupported', targets: [] };
    setState({
      convInfo: nextInfo,
      targetFmt: nextInfo.targets?.[0] || '',
      convHasRevert: Boolean(nextInfo.hasRevert),
    });
  } catch {
    setState({ convInfo: { kind: 'unsupported', targets: [] }, targetFmt: '' });
  }
}

export function initShelfJobsStore() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.island?.shelf?.list?.().then((list) => {
    if (Array.isArray(list)) setState({ items: list });
  }).catch(() => { });

  window.island?.share?.getLanStatus?.().then((st) => {
    if (st) setState({ lanStatus: st });
  }).catch(() => { });

  if (window.island?.on) {
    window.island.on('shelf:changed', (list) => {
      if (Array.isArray(list)) setState({ items: list });
    });
    window.island.on('convert:progress', (data) => {
      if (Number.isFinite(data?.progress)) {
        setState({ convProgress: data.progress });
      }
    });
    window.island.on('share:lan-status', (st) => {
      setState({ lanStatus: st || null });
    });
    window.island.on('download:progress', (data) => {
      if (!data) return;
      setState({
        dlPhase: data.phase || 'downloading',
        dlProgress: Number.isFinite(data.progress) ? data.progress : state.dlProgress,
        dlSpeed: data.speed || '',
        dlEta: data.eta || '',
      });
    });
  }
}

export const shelfActions = {
  setSubTab(subTab) {
    setState({ subTab });
  },

  setPinned(pinned) {
    setState({ pinned: Boolean(pinned) });
  },

  togglePinned() {
    setState((prev) => ({ pinned: !prev.pinned }));
  },

  applyDroppedFile(item) {
    if (!item) return;
    if (item.filePath) {
      setState({
        convFile: item,
        shareFile: item,
        convRotate: 0,
        convCrop: null,
        convCropOpen: false,
        convRemoveBg: false,
        convBgPreviewUrl: null,
        convBgBusy: false,
        convBgCachePath: null,
        convOverlayText: '',
        convOverlayX: 0.5,
        convOverlayY: 0.84,
      });
      inspectConvFile(item);
    }
  },

  selectConvFile(item) {
    setState({
      convFile: item || null,
      convRotate: 0,
      convCrop: null,
      convCropOpen: false,
      convRemoveBg: false,
      convBgPreviewUrl: null,
      convBgBusy: false,
      convBgCachePath: null,
      convOverlayText: '',
      convOverlayX: 0.5,
      convOverlayY: 0.84,
    });
    inspectConvFile(item);
  },

  selectShareFile(item) {
    setState({ shareFile: item || null });
  },

  setTargetFmt(targetFmt) {
    setState({ targetFmt, convResult: null, convError: '' });
  },

  setConvQuality(convQuality) {
    setState({ convQuality });
  },

  setConvWidth(convWidth) {
    setState({ convWidth });
  },

  rotateConvImage() {
    setState((prev) => ({ convRotate: (prev.convRotate + 90) % 360, convResult: null }));
  },

  setConvCrop(convCrop) {
    setState({ convCrop, convResult: null });
  },

  setConvCropOpen(convCropOpen) {
    setState({ convCropOpen: Boolean(convCropOpen) });
  },

  setConvNaturalSize(convNaturalSize) {
    setState({ convNaturalSize });
  },

  async toggleConvRemoveBg() {
    const cur = state;
    const next = !cur.convRemoveBg;
    const forcePng = next && cur.targetFmt === 'jpg' ? 'png' : cur.targetFmt;
    setState({ convRemoveBg: next, targetFmt: forcePng, convResult: null, convError: '' });

    const filePath = cur.convFile?.filePath;
    if (!next || !filePath) return;
    if (cur.convBgCachePath === filePath && cur.convBgPreviewUrl) return;
    if (!window.island?.converter?.bgPreview) return;

    setState({ convBgBusy: true });
    try {
      const res = await window.island.converter.bgPreview(filePath);
      if (state.convFile?.filePath === filePath && res?.ok && res.previewUrl) {
        setState({
          convBgPreviewUrl: res.previewUrl,
          convBgCachePath: filePath,
          convBgBusy: false,
        });
      } else {
        setState({ convBgBusy: false });
      }
    } catch (err) {
      const cleanMsg = String(err?.message || 'Background removal failed')
        .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
      setState({
        convBgBusy: false,
        convError: cleanMsg,
      });
    }
  },

  setConvOverlayXY(x, y) {
    setState({ convOverlayX: x, convOverlayY: y, convResult: null });
  },

  setConvOverlayText(convOverlayText) {
    setState({ convOverlayText, convResult: null });
  },

  setConvOverlayPos(convOverlayPos) {
    setState({ convOverlayPos, convResult: null });
  },

  setConvOverlayStyle(convOverlayStyle) {
    setState({ convOverlayStyle, convResult: null });
  },

  async pickFile() {
    const added = await window.island?.shelf?.pickFiles?.();
    if (Array.isArray(added) && added[0]) {
      shelfActions.applyDroppedFile(added[0]);
      return added[0];
    }
    return null;
  },

  async dropFiles(paths = [], text = '') {
    if (paths.length > 0 && window.island?.shelf?.addFile) {
      let lastAdded = null;
      for (const fp of paths) {
        const res = await window.island.shelf.addFile(fp);
        if (res) lastAdded = res;
      }
      if (lastAdded) shelfActions.applyDroppedFile(lastAdded);
      return lastAdded;
    }
    if (text && window.island?.shelf?.addText) {
      return window.island.shelf.addText(text);
    }
    return null;
  },

  async runConvert(saveMode = 'copy') {
      const {
        convFile,
        targetFmt,
        convRunning,
        convQuality,
        convWidth,
        convRotate,
        convCrop,
        convNaturalSize,
        convRemoveBg,
        convOverlayText,
        convOverlayX,
        convOverlayY,
        convOverlayPos,
        convOverlayStyle,
        convInfo,
      } = state;
      if (!convFile?.filePath || !targetFmt || convRunning) return null;
      setState({ convRunning: true, convProgress: 6, convResult: null, convError: '' });
      try {
        const res = await window.island.converter.run({
          inputPath: convFile.filePath,
          targetFormat: targetFmt,
          quality: convQuality,
          maxWidth: convInfo.kind === 'image' ? convWidth : 0,
          rotateDeg: convInfo.kind === 'image' ? convRotate : 0,
          crop: (convInfo.kind === 'image' || convInfo.kind === 'video') ? convCrop : null,
          naturalWidth: convNaturalSize.width || 0,
          naturalHeight: convNaturalSize.height || 0,
          removeBg: convInfo.kind === 'image' ? convRemoveBg : false,
          saveMode,
          textOverlay: convInfo.kind === 'image' && convOverlayText.trim()
              ? {
                text: convOverlayText.trim(),
                x: convOverlayX,
                y: convOverlayY,
                position: convOverlayPos,
                style: convOverlayStyle,
                size: 'md',
              }
              : null,
        });
        setState({
          convResult: res,
          convProgress: 100,
          convRunning: false,
          convHasRevert: Boolean(res?.hasRevert || state.convHasRevert),
        });
        showRecentDone('convert', `Saved .${String(res.targetFormat || targetFmt).toUpperCase()}`, 'convert');
        return res;
      } catch (err) {
        setState({ convError: cleanErrorMessage(err, 'Conversion failed'), convRunning: false });
        return null;
      }
    },

  async revertConvFile() {
      const { convFile, convRunning } = state;
      if (!convFile?.filePath || convRunning) return null;
      try {
        const res = await window.island.converter.revert(convFile.filePath);
        setState({
          convHasRevert: false,
          convResult: null,
          convRotate: 0,
          convCrop: null,
          convRemoveBg: false,
          convOverlayText: '',
        });
        showRecentDone('convert', 'Reverted to Original', 'convert');
        return res;
      } catch (err) {
        setState({ convError: cleanErrorMessage(err, 'Could not revert file') });
        return null;
      }
    },

    setShareMode(shareMode) {
      setState({ shareMode });
    },

    setP2pDirection(p2pDirection) {
      setState({ p2pDirection });
    },

    setP2pRoomInput(p2pRoomInput) {
      setState({ p2pRoomInput });
    },

  async startLanShare() {
      const { shareFile, lanBusy } = state;
      if (!shareFile?.filePath || lanBusy) return null;
      setState({ lanBusy: true });
      try {
        const st = await window.island.share.startLan(shareFile.filePath);
        setState({ lanStatus: st, lanBusy: false });
        return st;
      } catch {
        setState({ lanBusy: false });
        return null;
      }
    },

  async stopLanShare() {
      await window.island?.share?.stopLan?.();
      setState({ lanStatus: null });
    },

  async startP2PSend() {
      const { shareFile } = state;
      if (!shareFile?.filePath) return;
      p2pController?.stop?.();
      setState({ p2pProgress: 0, p2pCompleted: null, p2pStatusText: 'Starting room…' });
      try {
        const code = generateShareCode();
        const ctrl = await startP2PSend({
          filePath: shareFile.filePath,
          roomCode: code,
          onStatus: (txt) => setState({ p2pStatusText: txt }),
          onProgress: (pct) => setState({ p2pProgress: pct }),
          onDone: () => {
            setState({ p2pCompleted: { ok: true } });
            showRecentDone('p2p', 'File Sent!', 'share');
          },
        });
        p2pController = ctrl;
        setState({ p2pSession: ctrl });
      } catch (err) {
        setState({ p2pStatusText: err?.message || 'Failed to start P2P room' });
      }
    },

    startP2PReceive() {
      const { p2pRoomInput } = state;
      if (!p2pRoomInput.trim()) return;
      p2pController?.stop?.();
      setState({ p2pProgress: 0, p2pCompleted: null, p2pStatusText: 'Connecting…' });
      try {
        const ctrl = startP2PReceive({
          roomCode: p2pRoomInput,
          onStatus: (txt) => setState({ p2pStatusText: txt }),
          onProgress: (pct) => setState({ p2pProgress: pct }),
          onComplete: (res) => {
            setState({ p2pCompleted: res });
            showRecentDone('p2p', 'File Received!', 'clips');
          },
        });
        p2pController = ctrl;
        setState({ p2pSession: ctrl });
      } catch (err) {
        setState({ p2pStatusText: err?.message || 'Invalid room code' });
      }
    },

    stopP2P() {
      p2pController?.stop?.();
      p2pController = null;
      setState({ p2pSession: null, p2pStatusText: '', p2pProgress: 0 });
    },

    setDlUrl(dlUrl) {
      setState({ dlUrl, dlError: '' });
    },

    setDlFormatId(dlFormatId) {
      setState({ dlFormatId, dlResult: null, dlError: '' });
    },

  async inspectDownloadUrl(overrideUrl = null) {
      const urlToUse = String(overrideUrl !== null ? overrideUrl : state.dlUrl || '').trim();
      if (!urlToUse) return null;
      setState({
        dlUrl: urlToUse,
        dlFetching: true,
        dlMeta: null,
        dlFormatId: '',
        dlResult: null,
        dlError: '',
        dlPhase: 'inspect',
        dlProgress: 0,
      });
      try {
        const meta = await window.island.downloader.inspect(urlToUse);
        setState({
          dlFetching: false,
          dlMeta: meta,
          dlFormatId: meta?.formats?.[0]?.id || '',
          dlPhase: '',
          dlProgress: 0,
        });
        return meta;
      } catch (err) {
        setState({
          dlFetching: false,
          dlPhase: '',
          dlError: cleanErrorMessage(err, 'Could not fetch this link'),
        });
        return null;
      }
    },

  async startDownload() {
      const { dlMeta, dlFormatId, dlRunning } = state;
      if (!dlMeta?.url || dlRunning) return null;
      const fmt = (dlMeta.formats || []).find((f) => f.id === dlFormatId) || dlMeta.formats?.[0];
      if (!fmt) return null;

      setState({
        dlRunning: true,
        dlPhase: 'downloading',
        dlProgress: 2,
        dlSpeed: '',
        dlEta: '',
        dlResult: null,
        dlError: '',
      });
      try {
        const res = await window.island.downloader.start({
          url: dlMeta.url,
          formatExpr: fmt.formatExpr,
          mode: fmt.mode,
          ext: fmt.ext,
          referer: dlMeta.referer || '',
          userAgent: dlMeta.userAgent || '',
        });
        setState({ dlRunning: false, dlPhase: 'done', dlProgress: 100, dlResult: res });
        showRecentDone('download', `Saved .${String(fmt.ext || 'MP4').toUpperCase()}`, 'download');
        return res;
      } catch (err) {
        setState({
          dlRunning: false,
          dlPhase: '',
          dlError: cleanErrorMessage(err, 'Download failed'),
        });
        return null;
      }
    },

  async cancelDownload() {
      await window.island?.downloader?.cancel?.();
      setState({ dlRunning: false, dlPhase: '', dlProgress: 0, dlSpeed: '', dlEta: '' });
    },
  };

  export function useShelfJobs() {
    initShelfJobsStore();
return useSyncExternalStore(
  (cb) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  () => state,
  () => state
);
}

/**
 * Pure metadata selector for adaptive Clipboard hub heights.
 */
export function getClipboardLayoutMeta(s) {
  return {
    subTab: s.subTab,
    itemCount: s.items.length,
    hasConvFile: Boolean(s.convFile),
    isImageConv: s.convInfo?.kind === 'image',
    isVideoConv: s.convInfo?.kind === 'video',
    convCropOpen: Boolean(s.convCropOpen),
    hasShareFile: Boolean(s.shareFile),
    shareMode: s.shareMode,
    lanActive: Boolean(s.lanStatus?.active),
    hasP2pSession: Boolean(s.p2pSession),
    dlHasMeta: Boolean(s.dlMeta),
    dlHasError: Boolean(s.dlError),
  };
}

/**
 * Returns reactive CompanionEyes mood based on background/foreground shelf activity.
 */
export function getShelfCompanionMood(s) {
  if (!s) return null;
  if (s.dlFetching || s.convRunning) return 'working';
  if (s.dlRunning) {
    const secs = parseEtaSeconds(s.dlEta);
    return secs >= 60 ? 'patient' : 'working';
  }
  if (s.p2pSession && s.p2pProgress > 0 && s.p2pProgress < 100 && !s.p2pCompleted) {
    return 'working';
  }
  if (s.recentDone) return 'happy';
  return null;
}

/**
 * Computes the highest-priority background Live Activity for the compact notch.
 */
export function getCompactLiveActivity(s) {
  if (!s) return null;
  if (s.dlRunning) {
    return {
      kind: 'download',
      label: s.dlPhase === 'merging' ? 'Merging…' : 'Downloading',
      progress: Math.max(2, Math.min(99, Number(s.dlProgress) || 0)),
      subTab: 'download',
    };
  }
  if (s.convRunning) {
    return {
      kind: 'convert',
      label: `Converting .${String(s.targetFmt || '').toUpperCase()}`,
      progress: Math.max(5, Math.min(99, Number(s.convProgress) || 0)),
      subTab: 'convert',
    };
  }
  if (s.p2pSession && s.p2pProgress > 0 && s.p2pProgress < 100 && !s.p2pCompleted) {
    return {
      kind: 'p2p',
      label: s.p2pDirection === 'send' ? 'Sending P2P' : 'Receiving P2P',
      progress: s.p2pProgress,
      subTab: 'share',
    };
  }
  if (s.p2pSession && !s.p2pCompleted) {
    return {
      kind: 'p2p_wait',
      label: s.p2pSession.roomCode || 'P2P Ready',
      progress: null,
      subTab: 'share',
    };
  }
  if (s.lanStatus?.active) {
    const dl = s.lanStatus.downloads || 0;
    return {
      kind: 'lan',
      label: dl > 0 ? `Wi-Fi · ${dl} DL` : 'Wi-Fi QR Live',
      progress: null,
      subTab: 'share',
    };
  }
  if (s.recentDone) {
    return {
      kind: 'done',
      label: s.recentDone.label,
      progress: 100,
      subTab: s.recentDone.subTab || 'clips',
    };
  }
  return null;
}
