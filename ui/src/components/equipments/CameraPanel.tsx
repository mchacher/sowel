import "../../i18n/equipment";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type Hls from "hls.js";
import { Camera, CameraOff, RefreshCw, Video, VideoOff, Siren, Lightbulb } from "lucide-react";
import type {
  DataBindingWithValue,
  OrderBindingWithDetails,
  DataCategory,
  OrderCategory,
  EquipmentWithDetails,
} from "../../types";
import { getCameraStreamUrl, getAccessToken } from "../../api";
import { apiErrorText } from "../../lib/api-error";
import { useCameraSnapshot } from "../../hooks/useCameraSnapshot";
import { RelativeTime } from "../RelativeTime";
import { btnSecondarySm } from "../ui/buttons";
import { Switch } from "../ui/Switch";
import { CameraMonitoringState } from "../cameras/CameraMonitoringState";
import { CameraLastPicture } from "../cameras/CameraLastPicture";
import { CameraOffNotice } from "../cameras/CameraOffNotice";
import { useCameraMonitoring } from "../cameras/useCameraMonitoring";
import { CameraNotify } from "../cameras/CameraNotify";
import { detectionLabel } from "../../lib/cameras";
import {
  cameraHasOpticalZoom,
  cameraMoveDirections,
  cameraPresets,
  clampPan,
  nextZoom,
  DIGITAL_ZOOM_LEVELS,
  type CameraDirection,
  type PanOffset,
} from "../../lib/camera-move";
import type { CameraMove } from "../../lib/camera-contract";
import { CameraMoveArrows } from "../cameras/CameraMoveArrows";
import { CameraZoom } from "../cameras/CameraZoom";
import { CameraPresets } from "../cameras/CameraPresets";

interface CameraPanelProps {
  dataBindings: DataBindingWithValue[];
  orderBindings: OrderBindingWithDetails[];
  equipmentId: string;
  /** Spec 251: what the device reports, and what the phones are told of. */
  detection?: EquipmentWithDetails["cameraDetection"];
  notify?: EquipmentWithDetails["cameraNotify"];
  /** An admin sets the notifications, on a camera of this Sowel. */
  canNotify?: boolean;
  onUpdated?: () => Promise<void>;
  /** The page already words the refusals of an annex's camera (spec 230). */
  annexId?: string;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
  /** Without its card and title, in a sheet that already has them. */
  bare?: boolean;
}

const SNAPSHOT_REFRESH_MS = 30_000;
// Spec 261 — after a step or a zoom the picture is read again this much later,
// and after going to a saved position (a longer move) this much.
const MOVE_REFRESH_MS = 1_000;
const PRESET_REFRESH_MS = 3_000;
// How long to wait for the first frame before treating live view as
// failed, even if neither hls.js nor the <video> element raised an
// error — added 2026-08-04 after live view stayed on an indefinite black
// frame on Android Chrome with no error signal at all.
const LIVE_START_TIMEOUT_MS = 12_000;

/**
 * hls.js (about 560 KB) is only fetched when a live view starts, never with
 * the first page load (#1187). The import is memoised by the module system,
 * so a second live view reuses it.
 */
function loadHls(): Promise<typeof Hls> {
  return import("hls.js").then((m) => m.default);
}

export function CameraPanel({
  dataBindings,
  orderBindings,
  equipmentId,
  detection,
  notify,
  canNotify = false,
  onUpdated,
  annexId,
  onExecuteOrder,
  bare = false,
}: CameraPanelProps) {
  const { t } = useTranslation();
  const [failure, setFailure] = useState<string | null>(null);

  const dataByCategory = new Map<DataCategory, DataBindingWithValue>();
  for (const b of dataBindings) {
    if (!dataByCategory.has(b.category)) dataByCategory.set(b.category, b);
  }
  const orderByCategory = new Map<OrderCategory, OrderBindingWithDetails>();
  for (const o of orderBindings) {
    if (o.category && !orderByCategory.has(o.category)) orderByCategory.set(o.category, o);
  }

  const hasSnapshot = dataByCategory.has("camera_snapshot_url");
  const hasStream = dataByCategory.has("camera_stream_url");
  const monitoringBinding = dataByCategory.get("camera_monitoring");
  const monitoringOrder = orderByCategory.get("set_camera_monitoring");
  const lightModeBinding = dataByCategory.get("camera_light_mode");
  const lightModeOrder = orderByCategory.get("set_camera_light_mode");
  const sirenOrder = orderByCategory.get("trigger_camera_siren");
  const detectionBinding = dataByCategory.get("camera_detection");
  // Spec 261 — moving, zooming, saved positions.
  const moveOrder = orderByCategory.get("move_camera");
  const presetsBinding = dataByCategory.get("camera_presets");
  const goToPresetOrder = orderByCategory.get("go_to_camera_preset");
  const savePresetOrder = orderByCategory.get("save_camera_preset");
  const deletePresetOrder = orderByCategory.get("delete_camera_preset");
  const ownDetectionBinding = dataByCategory.get("camera_detection_enabled");
  const ownDetectionOrder = orderByCategory.get("set_camera_detection_enabled");
  // Bound, or read for the notifications: either way the house asked for it.
  const lastDetection = detectionBinding
    ? { value: detectionBinding.value, at: detectionBinding.lastUpdated }
    : notify
      ? detection?.last
      : null;

  const monitoring = useCameraMonitoring(monitoringBinding?.value, async (on) => {
    if (!monitoringOrder) return;
    setFailure(null);
    try {
      await onExecuteOrder(monitoringOrder.alias, on);
    } catch (err) {
      if (!annexId) setFailure(apiErrorText(err, t));
      throw err;
    }
  });
  const note = failure ?? (monitoring.unconfirmed ? t("cameras.monitoring.unconfirmed") : null);

  // Spec 261 — arrows, optical zoom and positions share one busy state, so that
  // presses do not pile up behind a slow cloud; a success reads a fresh picture.
  const [busy, setBusy] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  const send = async (alias: string, value: unknown, refreshAfterMs: number) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await onExecuteOrder(alias, value);
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => setRefreshTick((n) => n + 1), refreshAfterMs);
    } catch (err) {
      if (!annexId) setFailure(apiErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };
  const cameraOff = monitoringBinding?.value === false;

  // Spec 261 (FR6b) — the detection the camera does itself: its own switch, which
  // never hides the picture. Like monitoring, it shows the value asked until the camera
  // reports it (a polled camera answers with its next poll).
  const ownDetection = useCameraMonitoring(ownDetectionBinding?.value, async (on) => {
    if (!ownDetectionOrder) return;
    setFailure(null);
    try {
      await onExecuteOrder(ownDetectionOrder.alias, on);
    } catch (err) {
      if (!annexId) setFailure(apiErrorText(err, t));
      throw err;
    }
  });
  const shownNote = note ?? (ownDetection.unconfirmed ? t("cameras.monitoring.unconfirmed") : null);
  const ownDetectionLabel = t(
    ownDetection.known ? "cameras.detectionEnabled.label" : "cameras.detectionEnabled.unknown",
  );
  const move: CameraMoveControls | undefined = moveOrder
    ? {
        directions: cameraMoveDirections(moveOrder.enumValues),
        opticalZoom: cameraHasOpticalZoom(moveOrder.enumValues),
        busy,
        onMove: (value) => void send(moveOrder.alias, value, MOVE_REFRESH_MS),
      }
    : undefined;

  const hasAnything =
    hasSnapshot ||
    hasStream ||
    monitoringBinding ||
    lightModeBinding ||
    sirenOrder ||
    ownDetectionOrder ||
    detectionBinding;

  if (!hasAnything) {
    return (
      <div className="card p-4 mb-6">
        <h3 className="text-body font-semibold text-text flex items-center gap-2 mb-2">
          <Camera size={16} strokeWidth={1.5} className="text-text-tertiary" />
          {t("cameras.panel.title")}
        </h3>
        <p className="text-small text-text-tertiary">{t("cameras.panel.noData")}</p>
      </div>
    );
  }

  return (
    <div className={bare ? "space-y-4" : "card p-4 mb-6 space-y-4"}>
      {!bare && (
        <h3 className="text-body font-semibold text-text flex items-center gap-2">
          <Camera size={16} strokeWidth={1.5} className="text-text-tertiary" />
          {t("cameras.panel.title")}
        </h3>
      )}

      {(hasSnapshot || hasStream) && (
        <CameraView
          equipmentId={equipmentId}
          hasSnapshot={hasSnapshot}
          hasStream={hasStream}
          monitoring={
            typeof monitoringBinding?.value === "boolean" ? monitoringBinding.value : undefined
          }
          move={move}
          refreshTick={refreshTick}
        />
      )}

      {goToPresetOrder && presetsBinding && !cameraOff && (
        <CameraPresets
          presets={cameraPresets(presetsBinding.value)}
          busy={busy}
          onGo={(id) => void send(goToPresetOrder.alias, id, PRESET_REFRESH_MS)}
          onSave={
            savePresetOrder
              ? (name) => void send(savePresetOrder.alias, name, MOVE_REFRESH_MS)
              : undefined
          }
          onDelete={
            deletePresetOrder
              ? (id) => void send(deletePresetOrder.alias, id, MOVE_REFRESH_MS)
              : undefined
          }
        />
      )}

      {(monitoringOrder ||
        monitoring.known ||
        (lightModeOrder && lightModeBinding) ||
        sirenOrder ||
        ownDetectionOrder) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {(monitoringOrder || monitoring.known) && (
            <div className="flex items-center gap-3 min-h-10 sm:min-h-8 text-small">
              {monitoringOrder && (
                <Switch
                  checked={monitoring.on}
                  onChange={monitoring.toggle}
                  label={t(
                    monitoring.known ? "cameras.monitoring.label" : "cameras.monitoring.unknown",
                  )}
                />
              )}
              <CameraMonitoringState monitoring={monitoring} />
            </div>
          )}

          {ownDetectionOrder && (
            <div className="flex items-center gap-3 min-h-10 sm:min-h-8 text-small text-text-secondary">
              <Switch
                checked={ownDetection.on}
                onChange={ownDetection.toggle}
                label={ownDetectionLabel}
              />
              <span aria-hidden="true">{ownDetectionLabel}</span>
            </div>
          )}

          {lightModeOrder && lightModeBinding && (
            <div className="inline-flex items-center gap-1.5 text-small text-text-secondary">
              <Lightbulb size={14} strokeWidth={1.5} className="text-text-tertiary" />
              <select
                value={String(lightModeBinding.value ?? "auto")}
                onChange={(e) => void onExecuteOrder(lightModeOrder.alias, e.target.value)}
                className="bg-bg border border-border rounded-sm px-2 py-1.5"
              >
                <option value="auto">{t("cameras.lightMode.auto")}</option>
                <option value="on">{t("cameras.lightMode.on")}</option>
                <option value="off">{t("cameras.lightMode.off")}</option>
              </select>
            </div>
          )}

          {sirenOrder && (
            <button
              onClick={() => void onExecuteOrder(sirenOrder.alias, true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-small font-medium border border-error/30 bg-error/10 text-error transition-colors duration-150 hover:bg-error/20"
            >
              <Siren size={14} strokeWidth={1.5} />
              {t("cameras.siren.trigger")}
            </button>
          )}
        </div>
      )}

      {shownNote && (
        <p role="status" className="text-caption text-warning-ink">
          {shownNote}
        </p>
      )}

      {lastDetection && lastDetection.value != null && (
        <p className="text-small text-text-secondary">
          {t("cameras.lastDetection")}
          {": "}
          <span className="font-medium text-text">{detectionLabel(lastDetection.value, t)}</span>
          {lastDetection.at && (
            <>
              {", "}
              <RelativeTime iso={lastDetection.at} />
            </>
          )}
        </p>
      )}

      {canNotify && detection && (
        <CameraNotify
          equipmentId={equipmentId}
          setting={notify}
          kinds={detection.kinds}
          onUpdated={onUpdated}
        />
      )}
    </div>
  );
}

/** Spec 261 — what a camera that moves offers, and how to ask it. */
interface CameraMoveControls {
  directions: CameraDirection[];
  /** The camera zooms by itself: `+` / `−` send `zoom_in` / `zoom_out`. */
  opticalZoom: boolean;
  busy: boolean;
  onMove: (value: CameraMove) => void;
}

interface CameraViewProps {
  equipmentId: string;
  hasSnapshot: boolean;
  hasStream: boolean;
  /** Undefined when the camera does not report it. */
  monitoring?: boolean;
  /** Spec 261 — absent when the camera does not move. */
  move?: CameraMoveControls;
  /** Spec 261 — each change asks for a fresh snapshot. */
  refreshTick?: number;
}

/**
 * Snapshot thumbnail (blob-fetched — a plain <img src> can't carry the
 * Authorization header) + an on-demand live view (hls.js, header injected
 * per-request via xhrSetup). Live view is opt-in per view (not autostart)
 * to stay polite on bandwidth — matches spec 133's "no server-side
 * transcoding, revisit if a vendor needs it" stance.
 */
function CameraView({
  equipmentId,
  hasSnapshot,
  hasStream,
  monitoring,
  move,
  refreshTick = 0,
}: CameraViewProps) {
  const { t } = useTranslation();
  const [live, setLive] = useState(false);
  const [liveError, setLiveError] = useState(false);
  const [liveRetryTick, setLiveRetryTick] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const {
    url: snapshotUrl,
    last: lastPicture,
    error: snapshotError,
    refresh: refreshSnapshot,
  } = useCameraSnapshot(equipmentId, hasSnapshot && !live, SNAPSHOT_REFRESH_MS, monitoring);
  // Spec 248 — monitoring off explains the missing picture: not a fault. It
  // ends the live view too, which must not stay on its last frame.
  const off = monitoring === false;
  if (off && live) setLive(false);

  // Spec 261 — a fresh snapshot after a move (the live view shows it by itself).
  const seenRefresh = useRef(refreshTick);
  useEffect(() => {
    if (refreshTick === seenRefresh.current) return;
    seenRefresh.current = refreshTick;
    if (!live) refreshSnapshot();
  }, [refreshTick, live, refreshSnapshot]);

  // Spec 261 — digital zoom, in the browser, when the camera does not zoom.
  const [zoom, setZoom] = useState<number>(DIGITAL_ZOOM_LEVELS[0]);
  const [pan, setPan] = useState<PanOffset>({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; from: PanOffset } | null>(null);
  if (off && zoom !== 1) {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }
  const zoomBy = (step: 1 | -1) => {
    if (move?.opticalZoom) {
      move.onMove(step === 1 ? "zoom_in" : "zoom_out");
      return;
    }
    const level = nextZoom(zoom, step);
    setZoom(level);
    setPan((p) => clampPan(p, level));
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (zoom <= 1 || (e.target as HTMLElement).closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, from: pan };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    setPan(
      clampPan(
        {
          x: start.from.x + (e.clientX - start.x) / box.width,
          y: start.from.y + (e.clientY - start.y) / box.height,
        },
        zoom,
      ),
    );
  };
  const endDrag = () => {
    drag.current = null;
  };
  const zoomStyle =
    zoom > 1
      ? { transform: `translate(${pan.x * 100}%, ${pan.y * 100}%) scale(${zoom})` }
      : undefined;

  useEffect(() => {
    if (!live || !videoRef.current) return;

    const video = videoRef.current;
    let startedPlaying = false;
    let cancelled = false;
    let hls: Hls | null = null;

    // The <video> element's own error event catches failures below
    // hls.js's abstraction (e.g. a codec/decode error MSE surfaces
    // directly on the element) that the ERROR event below might not.
    const onVideoError = () => {
      console.error("[camera] <video> element error", {
        equipmentId,
        code: video.error?.code,
        message: video.error?.message,
      });
      setLiveError(true);
    };
    const onPlaying = () => {
      startedPlaying = true;
    };

    // Belt-and-suspenders: if nothing has actually started playing within
    // this window, treat it as failed even if neither hls.js nor the
    // <video> element ever raised an error — better an explicit retry
    // affordance than an indefinite black frame. Started before hls.js is
    // fetched, so a stalled download ends on the retry button too.
    const startTimeout = setTimeout(() => {
      if (!startedPlaying) {
        console.warn("[camera] live view: no frame started playing within timeout", {
          equipmentId,
          timeoutMs: LIVE_START_TIMEOUT_MS,
        });
        setLiveError(true);
      }
    }, LIVE_START_TIMEOUT_MS);

    loadHls().then(
      (HlsClass) => {
        if (cancelled) return;
        // Browser capability check, made once the library is here. An
        // unsupported browser gets the same error and retry affordance as a
        // failed stream.
        if (!HlsClass.isSupported()) {
          setLiveError(true);
          return;
        }

        hls = new HlsClass({
          xhrSetup: (xhr) => {
            const token = getAccessToken();
            if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
          },
        });
        hlsRef.current = hls;

        // Log every hls.js error, not just fatal ones — on Android this
        // reportedly stays on a black frame with no visible error at all,
        // which only happens if hls.js is hitting something it doesn't
        // consider fatal (or the video never starts for an unrelated
        // reason the ERROR event never fires for). Logging non-fatal errors
        // costs nothing and is the only lead we have without direct device
        // console access.
        hls.on(HlsClass.Events.ERROR, (_event, data) => {
          console.warn("[camera] hls.js error", {
            equipmentId,
            type: data.type,
            details: data.details,
            fatal: data.fatal,
            reason: (data as { response?: { code?: number } }).response?.code,
          });
          if (data.fatal) setLiveError(true);
        });

        video.addEventListener("error", onVideoError);
        video.addEventListener("playing", onPlaying);

        hls.loadSource(getCameraStreamUrl(equipmentId));
        hls.attachMedia(video);
      },
      (err: unknown) => {
        // The chunk could not be fetched (offline, or a deploy replaced it).
        if (cancelled) return;
        console.warn("[camera] could not load hls.js", { equipmentId, err });
        setLiveError(true);
      },
    );

    return () => {
      cancelled = true;
      clearTimeout(startTimeout);
      video.removeEventListener("error", onVideoError);
      video.removeEventListener("playing", onPlaying);
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [equipmentId, live, liveRetryTick]);

  const showsPicture = live ? !liveError : !off && !!snapshotUrl;

  return (
    <div className="space-y-2">
      <div
        className={`relative bg-black rounded-sm overflow-hidden aspect-video flex items-center justify-center ${
          zoom > 1 ? "touch-none cursor-grab" : ""
        }`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        // The finger moves the picture: a sheet around it must not follow it down.
        onTouchStart={zoom > 1 ? (e) => e.stopPropagation() : undefined}
      >
        {live ? (
          liveError ? (
            <div className="flex flex-col items-center gap-2 px-4 text-center">
              <CameraOff size={28} strokeWidth={1.5} className="text-white/40" />
              <p className="text-small font-medium text-white">{t("cameras.live.error")}</p>
              <button
                onClick={() => {
                  setLiveError(false);
                  setLiveRetryTick((n) => n + 1);
                }}
                className="text-caption font-medium text-primary hover:underline"
              >
                {t("cameras.live.retry")}
              </button>
            </div>
          ) : (
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="w-full h-full object-contain"
              style={zoomStyle}
            />
          )
        ) : off ? (
          <CameraOffNotice last={lastPicture} />
        ) : snapshotUrl ? (
          <img
            src={snapshotUrl}
            alt=""
            draggable={false}
            className="w-full h-full object-contain"
            style={zoomStyle}
          />
        ) : snapshotError ? (
          <div className="flex flex-col items-center gap-2 px-4 text-center">
            <CameraOff size={28} strokeWidth={1.5} className="text-white/40" />
            <p className="text-small font-medium text-white">{t("cameras.snapshot.error")}</p>
            <button
              onClick={refreshSnapshot}
              className="text-caption font-medium text-primary hover:underline"
            >
              {t("cameras.snapshot.retry")}
            </button>
          </div>
        ) : lastPicture ? (
          <CameraLastPicture src={lastPicture} />
        ) : (
          <Camera size={28} strokeWidth={1.5} className="text-white/40" />
        )}
        {showsPicture && move && move.directions.length > 0 && (
          <CameraMoveArrows directions={move.directions} busy={move.busy} onMove={move.onMove} />
        )}
        {showsPicture && (
          <CameraZoom
            level={move?.opticalZoom ? null : zoom}
            canOut={move?.opticalZoom ? true : zoom > 1}
            canIn={
              move?.opticalZoom ? true : zoom < DIGITAL_ZOOM_LEVELS[DIGITAL_ZOOM_LEVELS.length - 1]
            }
            busy={move?.opticalZoom ? move.busy : false}
            onZoom={zoomBy}
          />
        )}
      </div>

      <div className="flex items-center gap-2">
        {hasSnapshot && !live && !off && (
          <button onClick={refreshSnapshot} className={btnSecondarySm}>
            <RefreshCw size={14} strokeWidth={1.5} />
            {t("cameras.snapshot.refresh")}
          </button>
        )}
        {hasStream && !off && (
          <button
            onClick={() => {
              if (!live) setLiveError(false);
              setLive((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-small font-medium border transition-colors duration-150 ${
              live
                ? "bg-error/10 text-error border-error/30"
                : "bg-primary/10 text-primary border-primary/30"
            }`}
          >
            {live ? (
              <VideoOff size={14} strokeWidth={1.5} />
            ) : (
              <Video size={14} strokeWidth={1.5} />
            )}
            {live ? t("cameras.live.stop") : t("cameras.live.start")}
          </button>
        )}
      </div>
    </div>
  );
}
