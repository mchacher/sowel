import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CircleCheck } from "lucide-react";
import type {
  Device,
  DeviceWithDetails,
  Equipment,
  EquipmentType,
  EquipmentWithDetails,
} from "../../types";
import { createEquipment, getDevice } from "../../api";
import { apiErrorText } from "../../lib/api-error";
import { CANDIDATE_BASED_TYPES, computeBindingCandidates } from "../../lib/binding-candidates";
import {
  buildBoundDataKeysByDevice,
  buildBoundOrderKeysByDevice,
  freeCandidates,
} from "../../lib/binding-utils";
import { formatDataValue } from "../../lib/format";
import { findHomeBattery } from "../../lib/home-battery";
import {
  HOME_BATTERY_LEVEL_CATEGORY,
  homeBatteryPowerDevice,
  isHomeBatteryDevice,
} from "../../lib/home-battery-contract";
import { flattenZonesWithPath, withoutAnnexZones } from "../../lib/zone-path";
import { useDevices } from "../../store/useDevices";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import {
  applyBindingPlan,
  computeBindingPlan,
  type PlannedBinding,
} from "../equipments/bindingUtils";
import { suggestedTypes, takenTypes } from "../equipments/device-types";
import { HomeBatteryDevices, type HomeBatteryChoice } from "../equipments/HomeBatteryDevices";
import { TYPE_LABELS } from "../equipments/equipment-type-meta";

import { TextField } from "../services/ServiceForm";
import { inputCls, labelCls, Refusal } from "../shared-access/ui";
import { btnPrimary, btnText } from "../ui/buttons";

const READ_AGAIN_MS = 2_000;
const MAX_READS = 10;
const READ_LATER_MS = 10_000;
/** An address given at the factory says nothing: the field is left to fill in. */
const isRawName = (name: string) => /^(0x)?[0-9a-f]{12,16}$/i.test(name);

/** A device that has arrived: name it, say where it is, and it is an equipment. */
export function PlaceDevice({
  device,
  equipments,
  open,
  onOpen,
  room,
  onRoom,
  onLater,
}: {
  device: Device;
  /** Those it already feeds. */
  equipments: EquipmentWithDetails[];
  /** One form at a time: an account may bring dozens of devices. */
  open: boolean;
  onOpen: () => void;
  /** The last one chosen: devices are often placed one room at a time. */
  room: string;
  onRoom: (zoneId: string) => void;
  onLater: () => void;
}) {
  const { t } = useTranslation();
  const tree = useZones((s) => s.tree);
  const all = useEquipments((s) => s.equipments);
  const [details, setDetails] = useState<DeviceWithDetails | null>(null);
  const [name, setName] = useState(isRawName(device.name) ? "" : device.name);
  const [picked, setPicked] = useState<EquipmentType | null>(null);
  const [channel, setChannel] = useState("");
  const [batteryChoice, setBatteryChoice] = useState<HomeBatteryChoice | null>(null);
  const [another, setAnother] = useState(false);
  /** The equipment made here, with what could not be connected to it yet. */
  const [made, setMade] = useState<{ equipment: Equipment; left: PlannedBinding[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  // What it measures and takes comes with its details, read again until it has
  // sent a first value: that is how two sensors of a kind are told apart.
  const { id, updatedAt } = device;
  const [reads, setReads] = useState(0);
  const silent = details !== null && details.data.every((d) => d.value == null);
  const wanted = open || equipments.length > 0 || made !== null;
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    getDevice(id)
      .then((d) => {
        if (gone) return;
        setDetails(d);
        setReadError(null);
      })
      .catch((err) => !gone && setReadError(apiErrorText(err, t)));
    return () => {
      gone = true;
    };
  }, [id, updatedAt, reads, wanted, t]);

  useEffect(() => {
    if (!(silent || readError) || !wanted) return;
    const timer = setTimeout(
      () => setReads(reads + 1),
      reads < MAX_READS ? READ_AGAIN_MS : READ_LATER_MS,
    );
    return () => clearTimeout(timer);
  }, [silent, readError, wanted, reads]);

  const zones = flattenZonesWithPath(withoutAnnexZones(tree));
  const zoneId = zones.some((z) => z.id === room) ? room : zones.length === 1 ? zones[0].id : "";
  const types = details ? suggestedTypes(details).filter((type) => !takenTypes(all).has(type)) : [];
  const type = picked && types.includes(picked) ? picked : types[0];
  const channels =
    details && type && CANDIDATE_BASED_TYPES.has(type)
      ? freeCandidates(
          computeBindingCandidates(type, details.data, details.orders),
          buildBoundOrderKeysByDevice(all)[id],
          buildBoundDataKeysByDevice(all)[id],
        )
      : [];
  const candidate = channels.find((c) => c.id === channel) ?? channels[0];
  // Without any of it, the equipment would show nothing and control nothing.
  const plan =
    details && type
      ? computeBindingPlan([details], type, {
          ...(candidate ? { candidateByDevice: { [id]: candidate.id } } : {}),
        })
      : [];
  const isBattery = type === "home_battery";
  // Spec 258: one battery per house, and a level alone is no battery.
  const firstBattery =
    details && isHomeBatteryDevice(details.data) ? findHomeBattery(all) : undefined;
  const levelOnly =
    details?.data.some((d) => d.category === HOME_BATTERY_LEVEL_CATEGORY) &&
    !homeBatteryPowerDevice([details]);
  const model = [device.manufacturer, device.model].filter(Boolean).join(" ");
  const reading = (details?.data ?? [])
    .filter((d) => d.unit && typeof d.value === "number")
    .slice(0, 2)
    .map((d) => formatDataValue(d.value, d.unit))
    .join(", ");

  /** One by one, to know which to try again. */
  const connect = async (equipment: Equipment, wantedPlan: PlannedBinding[]) => {
    const left: PlannedBinding[] = [];
    for (const item of wantedPlan) {
      const { failed } = await applyBindingPlan(equipment.id, [item]);
      if (failed.length > 0) left.push(item);
    }
    setMade({ equipment, left });
    await useEquipments.getState().fetchEquipments();
  };

  // The list may not have it yet, or not be readable: it is there all the same.
  const shown: Equipment[] =
    made && !equipments.some((e) => e.id === made.equipment.id)
      ? [...equipments, made.equipment]
      : equipments;
  if (shown.length > 0 && !another) {
    const retry = async () => {
      setSaving(true);
      await connect(made!.equipment, made!.left);
      setSaving(false);
    };
    return (
      <div className="flex items-start gap-3 py-3">
        <CircleCheck size={18} strokeWidth={1.5} className="text-success shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          {shown.map((e) => (
            <p key={e.id} className="text-body font-medium text-text break-words">
              {e.name}
              <span className="block text-caption font-normal text-text-tertiary">
                {zones.find((z) => z.id === e.zoneId)?.label}
              </span>
            </p>
          ))}
          {made && made.left.length > 0 && (
            <p className="text-caption text-warning-ink">{t("connections.addDevice.partial")}</p>
          )}
          <div className="flex flex-wrap gap-x-4 mt-1">
            {made && made.left.length > 0 && (
              <button
                type="button"
                className={btnText}
                disabled={saving}
                onClick={() => void retry()}
              >
                {t("common.retry")}
              </button>
            )}
            <Link to={`/equipments/${shown[0].id}`} className={btnText}>
              {t("connections.addDevice.open")}
            </Link>
            {channels.length > 0 && (
              <button
                type="button"
                className={btnText}
                onClick={() => {
                  setAnother(true);
                  setName("");
                  setChannel("");
                }}
              >
                {t("connections.addDevice.otherChannel")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!open && !another) {
    return (
      <div className="flex items-center gap-3 py-3">
        <p className="min-w-0 flex-1 text-body text-text break-words">
          {isRawName(device.name) && model ? model : device.name}
        </p>
        <button type="button" className={btnText} onClick={onOpen}>
          {t("connections.addDevice.place")}
        </button>
      </div>
    );
  }

  const create = async () => {
    if (!type || plan.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const equipment = await createEquipment({
        name: name.trim(),
        type,
        zoneId,
        ...(isBattery && batteryChoice?.invertDirection && { invertDirection: true }),
      });
      // From here it exists: whatever fails next, the form must not offer it again.
      setMade({ equipment, left: plan });
      onRoom(zoneId);
      setAnother(false);
      if (isRawName(device.name)) {
        // So that it can be told apart among the devices too. The equipment stands without it.
        await useDevices
          .getState()
          .updateDeviceName(id, name.trim())
          .catch(() => {});
      }
      await connect(equipment, plan);
    } catch (err) {
      setError(apiErrorText(err, t));
    }
    setSaving(false);
  };

  const field = (key: string) => `${id}-${key}`;
  return (
    <form
      className="py-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <div>
        <p className="text-body font-semibold text-text break-words">{model || device.name}</p>
        {reading && <p className="text-caption text-text-tertiary tabular-nums">{reading}</p>}
      </div>
      <TextField
        id={field("name")}
        label={t("connections.addDevice.name")}
        value={name}
        onChange={setName}
      />
      <Choice
        id={field("room")}
        label={t("connections.addDevice.room")}
        value={zoneId}
        onChange={onRoom}
        placeholder={t("connections.addDevice.choose")}
        options={zones.map((z) => ({ value: z.id, label: z.label }))}
      />
      {types.length > 1 && (
        <Choice
          id={field("type")}
          label={t("connections.addDevice.usedAs")}
          value={type}
          onChange={(value) => setPicked(value as EquipmentType)}
          options={types.map((value) => ({ value, label: t(TYPE_LABELS[value]) }))}
        />
      )}
      {channels.length > 1 && (
        <Choice
          id={field("channel")}
          label={t("connections.addDevice.channel")}
          value={candidate.id}
          onChange={setChannel}
          options={channels.map((c) => ({ value: c.id, label: c.label }))}
        />
      )}
      {isBattery && (
        <HomeBatteryDevices
          deviceIds={[id]}
          candidateByDevice={{ [id]: candidate?.id ?? "" }}
          onChoice={setBatteryChoice}
        />
      )}
      {details && (firstBattery || levelOnly || plan.length === 0) && (
        <p role="status" className="text-small text-text-secondary">
          {firstBattery
            ? t("homeBattery.exists", { name: firstBattery.name })
            : t(`connections.addDevice.${levelOnly ? "levelOnly" : "nothingToUse"}`)}
        </p>
      )}
      {(error ?? readError) && <Refusal>{error ?? readError}</Refusal>}
      <div className="flex items-center gap-4">
        <button
          type="submit"
          className={btnPrimary}
          disabled={
            !name.trim() ||
            !zoneId ||
            plan.length === 0 ||
            saving ||
            (isBattery && batteryChoice === null)
          }
        >
          {t("connections.addDevice.create")}
        </button>
        <button
          type="button"
          className={btnText}
          onClick={() => (another ? setAnother(false) : onLater())}
        >
          {t(another ? "common.cancel" : "connections.addDevice.later")}
        </button>
      </div>
    </form>
  );
}

function Choice({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  /** Shown while nothing is chosen. */
  placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <select
        id={id}
        className={`${inputCls} w-full`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {placeholder && value === "" && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
