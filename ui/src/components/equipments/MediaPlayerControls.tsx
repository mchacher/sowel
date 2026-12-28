import "../../i18n/equipment";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FastForward,
  House,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Power,
  Rewind,
  Undo2,
  VolumeX,
} from "lucide-react";
import type { EquipmentWithDetails } from "../../types";
import { ApiError } from "../../api/client";
import { useSetpointCommitDelay } from "../../hooks/useSetpointCommit";
import { apiErrorText } from "../../lib/api-error";
import { formatNumber, formatPercent, formatWithUnit } from "../../lib/format";
import { mediaPlayerOnBinding, type MediaKey } from "../../lib/media-player-contract";
import { SegmentedControl } from "../ui/SegmentedControl";
import { choiceOff, choiceOn } from "../ui/buttons";
import { findDataByCategory, findOrderByCategory } from "./bindingUtils";
import { SetpointStepper } from "./SetpointStepper";
import { useShownOffline } from "./useShownOffline";

/** For a plugin that declares no list. */
const DEFAULT_SOURCES = ["TV", "HDMI1", "HDMI2", "HDMI3", "HDMI4"];
/** How long a source stays shown as chosen while the player does not report it. */
const SOURCE_SETTLE_MS = 30_000;
const FAILURE_MS = 6_000;
/** A key that waited longer behind a slow one is dropped: late, it would change the channel. */
const KEY_WAIT_MS = 3000;

/** Sends a key after the one before it, unless that one failed or took too long. */
function sendAfter(previous: Promise<boolean>, send: () => Promise<boolean>): Promise<boolean> {
  const pressedAt = Date.now();
  return previous.then((ok) => ok && Date.now() - pressedAt <= KEY_WAIT_MS && send());
}

const ARROWS: readonly (MediaKey | null)[] = [
  null,
  "up",
  null,
  "left",
  "ok",
  "right",
  null,
  "down",
  null,
];
const DIGITS: readonly (MediaKey | null)[] = [
  "digit_1",
  "digit_2",
  "digit_3",
  "digit_4",
  "digit_5",
  "digit_6",
  "digit_7",
  "digit_8",
  "digit_9",
  null,
  "digit_0",
  null,
];
const PLAYBACK: readonly MediaKey[] = ["rewind", "play", "pause", "fast_forward"];

const ICONS: Partial<Record<MediaKey, typeof Power>> = {
  up: ChevronUp,
  down: ChevronDown,
  left: ChevronLeft,
  right: ChevronRight,
  back: Undo2,
  home: House,
  play: Play,
  pause: Pause,
  rewind: Rewind,
  fast_forward: FastForward,
  channel_up: Plus,
  channel_down: Minus,
  volume_up: Plus,
  volume_down: Minus,
};

const KEY_BUTTON =
  "min-w-11 min-h-11 inline-flex items-center justify-center rounded-sm border border-border bg-surface text-body font-medium text-text-secondary hover:bg-border-light hover:text-text transition-colors cursor-pointer active:scale-[0.97] disabled:opacity-40 disabled:cursor-not-allowed";

interface MediaPlayerControlsProps {
  equipment: EquipmentWithDetails;
  onExecuteOrder: (alias: string, value: unknown) => Promise<void>;
}

/**
 * Spec 256 — the remote control of a media player, on its page and in the panel
 * of its tile. Each control shows only if the player declares it.
 */
export function MediaPlayerControls({ equipment, onExecuteOrder }: MediaPlayerControlsProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"power" | "mute" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [keySet, setKeySet] = useState<"arrows" | "digits">("arrows");
  const failureTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyQueue = useRef<Promise<boolean> | null>(null);
  /** The level being set was tapped while muted, and mute was not pressed since. */
  const endsMute = useRef(false);
  const commitDelay = useSetpointCommitDelay(equipment);
  const offline = useShownOffline(equipment);

  useEffect(
    () => () => {
      if (failureTimer.current) clearTimeout(failureTimer.current);
    },
    [],
  );

  const { dataBindings, orderBindings } = equipment;
  const onBinding = mediaPlayerOnBinding(dataBindings);
  const source = findDataByCategory(dataBindings, ["media_input"], ["input_source"]);
  const volume = findDataByCategory(dataBindings, ["media_volume"], ["volume"]);
  const mute = findDataByCategory(dataBindings, ["media_mute"], ["mute"]);
  const channel = findDataByCategory(dataBindings, ["media_channel"]);
  const pictureMode = dataBindings.find((b) => b.alias === "picture_mode");

  const powerOrder = findOrderByCategory(orderBindings, ["toggle_power"], ["power"]);
  const sourceOrder = findOrderByCategory(orderBindings, ["set_input"], ["input_source"]);
  const volumeOrder = findOrderByCategory(orderBindings, ["set_volume"]);
  const muteOrder = findOrderByCategory(orderBindings, ["toggle_mute"], ["mute"]);
  const keyOrder = findOrderByCategory(orderBindings, ["media_key"]);

  const isOn = onBinding?.value === true;
  // A player that does not say whether it is on, or not yet, keeps its controls.
  const off = onBinding?.value === false;
  // #1578: offline, the last values known are not shown as the current ones.
  const muted = !offline && mute?.value === true;
  const level = !offline && typeof volume?.value === "number" ? volume.value : null;
  const currentSource = offline ? "" : textOf(source?.value);

  const has = (key: MediaKey) => keyOrder?.enumValues?.includes(key) ?? false;
  const some = (keys: readonly (MediaKey | null)[]) => keys.some((k) => k !== null && has(k));

  /** Sends one order and says why it failed; rejects, for the control's own reaction. */
  const exec = async (alias: string, value: unknown) => {
    try {
      await onExecuteOrder(alias, value);
      setFailure(null);
    } catch (err) {
      // An annex's failure is already written by whoever holds this panel (spec 230).
      if (!equipment.annexId) {
        const said = err instanceof ApiError && err.fromServer && [502, 503].includes(err.status);
        setFailure(said ? err.message : apiErrorText(err, t));
        if (failureTimer.current) clearTimeout(failureTimer.current);
        failureTimer.current = setTimeout(() => setFailure(null), FAILURE_MS);
      }
      throw err;
    }
  };

  const toggle = async (what: "power" | "mute", alias: string, value: boolean) => {
    setBusy(what);
    await exec(alias, value).catch(() => {});
    setBusy(null);
  };

  /** A new level is meant to be heard: it ends the mute it was tapped in, once set. */
  const setVolume = async (alias: string, value: number) => {
    await exec(alias, value);
    // Its failure is written by `exec`, and is not one of the volume.
    if (endsMute.current && muteOrder) await exec(muteOrder.alias, false).catch(() => {});
  };

  /**
   * One order per press, in the order of the presses: « 1 » then « 2 » must not
   * reach the player as « 21 ». A failure, or a key that waited too long, drops
   * those waiting behind it, since a late digit changes the channel (FR8).
   */
  const press = (key: MediaKey) => {
    if (!keyOrder) return;
    const send = () =>
      exec(keyOrder.alias, key).then(
        () => true,
        () => false,
      );
    const sent = keyQueue.current ? sendAfter(keyQueue.current, send) : send();
    keyQueue.current = sent;
    void sent.then(() => {
      if (keyQueue.current === sent) keyQueue.current = null;
    });
  };

  const keyButton = (key: MediaKey, className = "") => {
    const Icon = ICONS[key];
    const digit = key.startsWith("digit_") ? key.slice(6) : null;
    return (
      <button
        key={key}
        type="button"
        onClick={() => press(key)}
        disabled={off}
        aria-label={digit ?? t(`media.key.${key}`)}
        title={digit ? undefined : t(`media.key.${key}`)}
        className={`${KEY_BUTTON} ${className}`}
      >
        {Icon ? <Icon size={18} strokeWidth={1.5} /> : (digit ?? t(`media.key.${key}`))}
      </button>
    );
  };
  const keyGrid = (keys: readonly (MediaKey | null)[]) => (
    <div className="grid grid-cols-3 gap-2 justify-items-stretch w-44">
      {keys.map((key, i) => (key && has(key) ? keyButton(key) : <span key={`gap-${i}`} />))}
    </div>
  );

  const volumeKeys = has("volume_up") || has("volume_down");
  const stepper = volumeOrder && (level !== null || !volumeKeys);
  const step = volumeOrder?.step && volumeOrder.step > 0 ? volumeOrder.step : 1;
  const unit = volumeOrder?.unit ?? volume?.unit;
  // The rule of a unit may round what the step does not: dB and % are whole elsewhere.
  const formatVolume = (v: number) => {
    if (step % 1 === 0) return formatWithUnit(v, unit);
    if (!unit) return formatNumber(v);
    return unit === "%" ? formatPercent(v, { decimals: 2 }) : `${formatNumber(v)}\u00a0${unit}`;
  };

  const arrows = some(ARROWS);
  const digits = some(DIGITS);
  const shownSet = arrows && digits ? keySet : arrows ? "arrows" : "digits";
  const channelText = off ? "" : textOf(channel?.value);
  const state = off
    ? t("controls.off")
    : [currentSource || (isOn && t("controls.on")), channelText].filter(Boolean).join(" – ");
  const picture = isOn ? textOf(pictureMode?.value) : "";

  return (
    <div className="flex flex-col gap-4">
      {(powerOrder || onBinding || source) && (
        <div className="flex items-center gap-3 min-h-11">
          <div className="flex-1 min-w-0">
            {!offline && state && (
              <span
                className={`text-lead font-semibold wrap-anywhere ${
                  off ? "text-text-tertiary" : "text-text"
                }`}
              >
                {state}
              </span>
            )}
            {!offline && picture && (
              <span className="ml-2 text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary">
                {picture}
              </span>
            )}
          </div>
          {powerOrder && (
            <button
              type="button"
              onClick={() => void toggle("power", powerOrder.alias, !isOn)}
              disabled={busy === "power"}
              aria-label={t(isOn ? "controls.turnOff" : "controls.turnOn")}
              title={t(isOn ? "controls.turnOff" : "controls.turnOn")}
              className={`${KEY_BUTTON} ${isOn && !offline ? "!border-active !text-active-ink !bg-active-bg" : ""}`}
            >
              {busy === "power" ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <Power size={18} strokeWidth={1.5} />
              )}
            </button>
          )}
        </div>
      )}

      {sourceOrder && (
        <Row label={t("category.media_input")}>
          <SourceSelect
            options={sourceOrder.enumValues?.length ? sourceOrder.enumValues : DEFAULT_SOURCES}
            reported={currentSource}
            off={off}
            onSelect={(name) => exec(sourceOrder.alias, name)}
          />
        </Row>
      )}

      {(volumeOrder || volumeKeys || muteOrder) && (
        <Row label={t("category.media_volume")}>
          {stepper ? (
            // The tap itself is the stepper's: this only notes whether it was made while muted.
            <div onClickCapture={() => (endsMute.current = muted)}>
              <SetpointStepper
                size="md"
                value={level}
                min={volumeOrder.min ?? 0}
                max={volumeOrder.max ?? 100}
                step={step}
                formatValue={formatVolume}
                label={t("category.media_volume")}
                decreaseLabel={t("media.key.volume_down")}
                increaseLabel={t("media.key.volume_up")}
                debounceMs={commitDelay}
                disabled={off}
                errorLine={false}
                onCommit={(v) => setVolume(volumeOrder.alias, v)}
              />
            </div>
          ) : (
            volumeKeys && (
              <div className="flex items-center gap-2">
                {has("volume_down") && keyButton("volume_down")}
                {level !== null && (
                  <span className="text-title min-w-[72px] text-center font-semibold tabular-nums text-text">
                    {formatVolume(level)}
                  </span>
                )}
                {has("volume_up") && keyButton("volume_up")}
              </div>
            )
          )}
          {muteOrder && (
            <button
              type="button"
              onClick={() => {
                endsMute.current = false;
                void toggle("mute", muteOrder.alias, !muted);
              }}
              disabled={off || busy === "mute"}
              aria-label={t(muted ? "media.unmute" : "media.mute")}
              title={t(muted ? "media.unmute" : "media.mute")}
              className={`min-w-11 min-h-11 inline-flex items-center justify-center rounded-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                muted ? choiceOn : choiceOff
              }`}
            >
              <VolumeX size={18} strokeWidth={1.5} />
            </button>
          )}
        </Row>
      )}

      {(has("channel_up") || has("channel_down")) && (
        <Row label={t("category.media_channel")}>
          {has("channel_down") && keyButton("channel_down")}
          {has("channel_up") && keyButton("channel_up")}
        </Row>
      )}

      {(arrows || digits) && (
        <div role="group" aria-label={t("media.keys")} className="flex flex-col items-center gap-3">
          {arrows && digits && (
            <SegmentedControl
              label={t("media.keys")}
              value={keySet}
              onChange={setKeySet}
              options={[
                { value: "arrows", label: t("media.keys.arrows") },
                { value: "digits", label: t("media.keys.digits") },
              ]}
            />
          )}
          {keyGrid(shownSet === "arrows" ? ARROWS : DIGITS)}
        </div>
      )}

      {(has("back") || has("home")) && (
        <div className="flex justify-center gap-3">
          {has("back") && keyButton("back", "px-5")}
          {has("home") && keyButton("home", "px-5")}
        </div>
      )}

      {some(PLAYBACK) && (
        <div className="flex justify-center gap-2">
          {PLAYBACK.filter(has).map((key) => keyButton(key))}
        </div>
      )}

      {failure && (
        <p role="status" className="text-caption text-warning-ink wrap-anywhere">
          {failure}
        </p>
      )}
    </div>
  );
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-caption text-text-secondary">{label}</span>
      <div className="flex-1 min-w-0 flex items-center gap-3">{children}</div>
    </div>
  );
}

/**
 * The source chosen stays shown until the player reports another one: it may
 * still name the previous one for seconds. While the player is off nothing is
 * selected, so that its last source can be chosen too.
 */
function SourceSelect({
  options,
  reported,
  off,
  onSelect,
}: {
  options: readonly string[];
  reported: string;
  off: boolean;
  onSelect: (name: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<{ name: string; from: string } | null>(null);
  if (chosen && chosen.from !== reported) setChosen(null);

  useEffect(() => {
    if (!chosen) return;
    const timer = setTimeout(() => setChosen(null), SOURCE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [chosen]);

  const value = chosen?.name ?? (off ? "" : reported);
  return (
    <select
      aria-label={t("category.media_input")}
      value={value}
      onChange={(e) => {
        const name = e.target.value;
        const choice = { name, from: reported };
        setChosen(choice);
        onSelect(name).catch(() => setChosen((c) => (c === choice ? null : c)));
      }}
      className="w-full min-h-11 px-2 text-body border border-border bg-surface rounded-sm text-text"
    >
      {!options.includes(value) && (
        <option value={value} disabled>
          {value || t("media.chooseSource")}
        </option>
      )}
      {options.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );
}
