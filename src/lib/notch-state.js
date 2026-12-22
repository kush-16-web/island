/**
 * Island AI — Explicit Notch State Machine & Geometry Calculator (Phase 1B)
 *
 * Single predictable source of truth for the three notch interaction states:
 * - compact: Resting top-attached notch (~190–220px × 36–38px)
 * - hoverPreview: Intentional pointer hover context preview (~292–336px × 76–92px)
 * - expanded: Full control center (Hub, 468px × dynamic height)
 *
 * Also computes top-attached corner radii (flat top edge, rounded bottom corners)
 * and visibility state for Always Visible, Smart Hide, and Peek modes.
 */

export const NOTCH_STATES = {
  COMPACT: 'compact',
  HOVER_PREVIEW: 'hoverPreview',
  EXPANDED: 'expanded',
};

export const NOTCH_EVENTS = {
  POINTER_ENTER_READY: 'POINTER_ENTER_READY',
  POINTER_LEAVE_READY: 'POINTER_LEAVE_READY',
  CLICK: 'CLICK',
  SHORTCUT_OPEN: 'SHORTCUT_OPEN',
  SHORTCUT_TOGGLE: 'SHORTCUT_TOGGLE',
  COLLAPSE: 'COLLAPSE',
  ESCAPE: 'ESCAPE',
  BLUR: 'BLUR',
  OUTSIDE_CLICK: 'OUTSIDE_CLICK',
};

export const HUB_W = 468;

/**
 * Pure state machine reducer for notch interaction state.
 * Guarantees deterministic transitions and prevents invalid states.
 */
export function transitionNotchState(currentState, event) {
  switch (event) {
    case NOTCH_EVENTS.POINTER_ENTER_READY:
      if (currentState === NOTCH_STATES.COMPACT) {
        return NOTCH_STATES.HOVER_PREVIEW;
      }
      return currentState;

    case NOTCH_EVENTS.POINTER_LEAVE_READY:
      if (currentState === NOTCH_STATES.HOVER_PREVIEW) {
        return NOTCH_STATES.COMPACT;
      }
      return currentState;

    case NOTCH_EVENTS.CLICK:
    case NOTCH_EVENTS.SHORTCUT_OPEN:
      return NOTCH_STATES.EXPANDED;

    case NOTCH_EVENTS.SHORTCUT_TOGGLE:
      return currentState === NOTCH_STATES.EXPANDED
        ? NOTCH_STATES.COMPACT
        : NOTCH_STATES.EXPANDED;

    case NOTCH_EVENTS.COLLAPSE:
    case NOTCH_EVENTS.ESCAPE:
    case NOTCH_EVENTS.BLUR:
    case NOTCH_EVENTS.OUTSIDE_CLICK:
      return NOTCH_STATES.COMPACT;

    default:
      return currentState;
  }
}

/**
 * Determines whether the notch should be hidden or tucked into a peek lip
 * based on the active visibility mode and live activity.
 */
export function evaluateNotchVisibility({
  visibilityMode = 'always',
  notchState = NOTCH_STATES.COMPACT,
  hasActiveMedia = false,
  hasActiveTimer = false,
  hasActiveVoice = false,
  hasUrgentAlert = false,
  hovered = false,
}) {
  const hasActivity = hasActiveMedia || hasActiveTimer || hasActiveVoice || hasUrgentAlert;
  const isInteracting = notchState !== NOTCH_STATES.COMPACT || hovered;

  if (visibilityMode === 'smart_hide') {
    return {
      isHidden: !hasActivity && !isInteracting,
      isPeeking: false,
    };
  }

  if (visibilityMode === 'peek') {
    return {
      isHidden: false,
      isPeeking: !hasActivity && !isInteracting,
    };
  }

  return {
    isHidden: false,
    isPeeking: false,
  };
}

/**
 * Computes content-adaptive height for Clipboard & Shelf hub views so empty
 * states stay snug and populated grids expand smoothly.
 */
export function computeClipboardHubHeight(clipboardMeta) {
  if (!clipboardMeta) return 248;
  const {
    subTab = 'clips',
    itemCount = 0,
    hasConvFile = false,
    isImageConv = false,
    isVideoConv = false,
    convCropOpen = false,
    hasShareFile = false,
    shareMode = 'lan',
    lanActive = false,
    hasP2pSession = false,
    dlHasMeta = false,
    dlHasError = false,
  } = clipboardMeta;

  if (subTab === 'convert') {
    if (!hasConvFile) return 212;
    if (convCropOpen) return 400;
    if (isImageConv || isVideoConv) return 368;
    return 306;
  }
  if (subTab === 'share') {
    if (lanActive) return 252;
    if (hasP2pSession) return 276;
    if (shareMode === 'p2p') return hasShareFile ? 256 : 234;
    return hasShareFile ? 246 : 234;
  }
  if (subTab === 'notes') {
    return 304;
  }
  if (subTab === 'download') {
    if (dlHasMeta) return 328;
    return dlHasError ? 216 : 178;
  }
  if (itemCount === 0) return 206;
  if (itemCount <= 4) return 258;
  return 360;
}

/**
 * Computes content-driven dimensions and top-attached radii for the notch.
 */
export function computeNotchDimensions({
  notchState = NOTCH_STATES.COMPACT,
  mode = 'idle',
  isPeeking = false,
  mediaTitle = '',
  timerLabel = '',
  activityLabel = '',
  tab = 'launcher',
  isLyricsFull = false,
  hasActiveMedia = false,
  scheduleCount = 0,
  alarmCount = null,
  inboxCount = 0,
  idlePrefs = null,
  measureTextFn = null,
  activeUtility = null,
  clipboardMeta = null,
  isDropTarget = false,
  hubPage = 0,
  shelfSubTab = 'clips',
  hasConvFile = false,
  convCropOpen = false,
  measuredHubHeight = null,
  calClockMode = 'overview',
  schedRightTab = 'alarms',
}) {
  const measure = typeof measureTextFn === 'function' ? measureTextFn : (t) => (t ? t.length * 7 : 60);

  // Urgent notifications / ringing alarms take top priority
  if (mode === 'ring') {
    return { width: 414, height: 54, bottomRadius: 27 };
  }
  if (mode === 'toast') {
    return { width: 384, height: 66, bottomRadius: 22 };
  }
  if (mode === 'osd') {
    return { width: 240, height: 36, bottomRadius: 18 };
  }
  if (mode === 'power') {
    return timerLabel === 'low-battery'
      ? { width: 258, height: 50, bottomRadius: 25 }
      : { width: 224, height: 36, bottomRadius: 18 };
  }

  // Reactive drop target when dragging a file over the compact notch
  if (isDropTarget && notchState !== NOTCH_STATES.EXPANDED && mode !== 'hub') {
    return { width: 320, height: 74, bottomRadius: 24 };
  }

  // Peek lip when tucked in Peek visibility mode
  if (isPeeking && notchState === NOTCH_STATES.COMPACT) {
    return { width: 120, height: 6, bottomRadius: 4 };
  }

  // Expanded control center (Hub)
  if (notchState === NOTCH_STATES.EXPANDED || mode === 'hub') {
    let hubW = HUB_W;
    let hubH = 280;
    switch (tab) {
      case 'launcher':
        hubW = 500;
        if (activeUtility === 'new_alarm') {
          hubH = 262;
        } else if (activeUtility === 'clock' || activeUtility === 'timer') {
          const isCompactTimer = calClockMode === 'clock' && schedRightTab === 'timers';
          hubW = isCompactTimer ? 440 : 500;
          hubH = calClockMode === 'overview' ? 210 : (isCompactTimer ? 196 : 284);
        } else if (activeUtility === 'weather') {
          hubH = 290;
        } else if (activeUtility === 'clipboard') {
          hubH = computeClipboardHubHeight(clipboardMeta);
        } else if (activeUtility === 'tasks') {
          hubH = 270;
        } else if (activeUtility === 'translate') {
          hubH = 250;
        } else if (activeUtility === 'controls') {
          hubH = 240;
        } else if (hubPage === 1 && convCropOpen) {
          hubW = 520;
          hubH = 336;
        } else if (typeof measuredHubHeight === 'number' && measuredHubHeight > 120) {
          hubW = hubPage === 1 ? 520 : 500;
          hubH = Math.max(156, Math.min(360, Math.round(measuredHubHeight)));
        } else if (hubPage === 1) {
          hubW = 520;
          hubH = (shelfSubTab === 'convert' && hasConvFile) || shelfSubTab === 'download' ? 276 : 220;
        } else if (hubPage === 2 || hubPage === 3 || hubPage === 4) {
          hubW = 500;
          hubH = 224;
        } else {
          hubH = 166;
        }
        break;
      case 'voice':
        hubH = 330;
        break;
      case 'playing':
        if (isLyricsFull === 'favorites') {
          hubW = HUB_W;
          hubH = 380;
        } else if (isLyricsFull === 'lyrics' || isLyricsFull === true) {
          hubW = 524;
          hubH = 380;
        } else if (isLyricsFull === 'cinema') {
          hubW = 492;
          hubH = 315;
        } else if (!hasActiveMedia) {
          hubW = 468;
          hubH = 236;
        } else {
          // Approved Two-Column Expanded Music Layout (Gate A.1: 572x304)
          hubW = 572;
          hubH = 304;
        }
        break;
      case 'clock':
        hubW = 520;
        hubH = 280;
        break;
      case 'inbox':
        hubH = inboxCount === 0 ? 175 : Math.min(340, 105 + inboxCount * 58);
        break;
      case 'pet':
        hubH = 410;
        break;
      case 'settings':
        hubH = 355;
        break;
      default:
        hubH = 280;
    }
    return { width: hubW, height: hubH, bottomRadius: tab === 'launcher' ? 26 : 26 };
  }

  // Hover Preview state: restrained contextual card
  if (notchState === NOTCH_STATES.HOVER_PREVIEW) {
    if (mode === 'media' || mode === 'both') {
      // Compact iOS Dynamic Island Music Hover Card
      return { width: 344, height: 138, bottomRadius: 34 };
    }
    if (mode === 'voice') {
      return { width: 312, height: 84, bottomRadius: 22 };
    }
    if (mode === 'timer') {
      return { width: 296, height: 78, bottomRadius: 20 };
    }
    // Idle hover preview: time + quick actions
    return { width: 316, height: 78, bottomRadius: 20 };
  }

  // Compact resting notch: target ~190–220px × 34–40px for eyes-only, balanced width when extras enabled
  if (mode === 'voice') {
    return { width: 220, height: 38, bottomRadius: 16 };
  }
  if (mode === 'media') {
    const textW = Math.ceil(measure(mediaTitle));
    const w = Math.min(276, Math.max(196, textW + 88));
    return { width: w, height: 38, bottomRadius: 16 };
  }
  if (mode === 'both') {
    const textW = Math.ceil(measure(mediaTitle));
    const w = Math.min(260, Math.max(186, textW + 86));
    return { width: w, height: 38, bottomRadius: 16 };
  }
  if (mode === 'timer') {
    const textW = Math.ceil(measure(timerLabel));
    const w = Math.min(256, Math.max(196, textW + 114));
    return { width: w, height: 38, bottomRadius: 16 };
  }
  if (mode === 'activity') {
    const textW = Math.ceil(measure(activityLabel));
    const w = Math.min(286, Math.max(206, textW + 112));
    return { width: w, height: 38, bottomRadius: 16 };
  }

  // Idle compact notch: snug content-adaptive width hugging widgets + centered eyes
  if (!idlePrefs) {
    return { width: 200, height: 36, bottomRadius: 16 };
  }
  const leftWidget = idlePrefs.leftWidget ?? (idlePrefs.showTime ? 'clock' : (idlePrefs.showWeather ? 'weather' : 'none'));
  const rightWidget = idlePrefs.rightWidget ?? (idlePrefs.showDate ? 'date' : (idlePrefs.showWeather && leftWidget !== 'weather' ? 'weather' : 'none'));
  const WIDGET_COMPACT_WIDTHS = {
    none: 0,
    battery: 28,
    clock: 36,
    cpu: 38,
    tasks: 38,
    weather: 40,
    timer: 46,
    date: 74,
  };
  const showEyes = idlePrefs.showEyes !== false;
  const eyesW = showEyes ? 36 : 0;
  const leftW = leftWidget !== 'none' ? (WIDGET_COMPACT_WIDTHS[leftWidget] ?? 40) : 0;
  const rightW = rightWidget !== 'none' ? (WIDGET_COMPACT_WIDTHS[rightWidget] ?? 40) : 0;

  let idleW;
  if (leftW === 0 && rightW === 0) {
    idleW = showEyes ? 114 : 92;
  } else {
    const slots = (leftW > 0 ? 1 : 0) + (eyesW > 0 ? 1 : 0) + (rightW > 0 ? 1 : 0);
    const gaps = Math.max(0, slots - 1) * 10 + (showEyes ? 4 : 0);
    const padX = 30; // 15px crisp outer padding on both left & right
    const minW = (leftW === 0 || rightW === 0) ? 110 : 154;
    idleW = Math.min(256, Math.max(minW, leftW + eyesW + rightW + gaps + padX));
  }
  return { width: idleW, height: 36, bottomRadius: 16 };
}

