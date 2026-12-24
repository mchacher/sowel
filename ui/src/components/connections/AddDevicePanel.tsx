import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import type { Device, IntegrationInfo, PairingState } from "../../types";
import { reconfigureService, refreshIntegration, restartIntegration } from "../../api";
import { closePairing, getPairing, openPairing } from "../../api/connections";
import { providersOf } from "../../lib/service-form";
import { useDevices } from "../../store/useDevices";
import { useEquipments } from "../../store/useEquipments";
import { useMounted } from "../../lib/useMounted";
import { useServices } from "../../store/useServices";
import { useZones } from "../../store/useZones";
import { SidePanel } from "../services/SidePanel";
import { inputCls, labelCls, Refusal } from "../shared-access/ui";
import type { Entry } from "./catalog";
import { SourceValues } from "./DeviceAccess";
import { currentChoices, deviceAccessOf, type NeedChoice } from "./needs";
import { OpenPairing } from "./OpenPairing";
import { PlaceDevice } from "./PlaceDevice";
import { capabilityName, refusalText } from "./texts";
import type { ConnectionsHouse } from "./useHouse";
import { btnPrimary, btnSecondary } from "../ui/buttons";

const POLL_MS = 2_000;
/** Beyond, the devices left without an equipment stay folded. */
const FEW = 5;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** "Add a device" (spec 243, FR9): one panel, what it asks depends on the integration. */
export function AddDevicePanel({
  integration,
  entry,
  house,
  onClose,
}: {
  integration: IntegrationInfo;
  entry: Entry;
  house: ConnectionsHouse;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { id } = integration;
  const { kind } = entry;
  const devices = useDevices((s) => s.devices);
  const equipments = useEquipments((s) => s.equipments);
  // What was there when the panel opened has not just arrived. `idle`: those of
  // them nothing uses, come while no panel was open, or paired again.
  const [before, setBefore] = useState<{ all: Set<string>; idle: Set<string> } | null>(null);
  const [later, setLater] = useState<Set<string>>(new Set());
  const [room, setRoom] = useState("");
  const [joining, setJoining] = useState(0);
  /** The form that shows: the first one to place, unless another was chosen. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let gone = false;
    const stores = [useDevices, useEquipments, useZones];
    void Promise.all([
      useDevices.getState().fetchDevices(),
      useEquipments.getState().fetchEquipments(),
      useZones.getState().fetchZones(),
    ]).then(() => {
      if (gone) return;
      // Without them, every device would look new.
      const failed = stores.map((s) => s.getState().error).find(Boolean) ?? null;
      setError(failed);
      if (failed) return;
      const feeds = new Set(useEquipments.getState().equipments.flatMap(devicesOf));
      const there = Object.values(useDevices.getState().devices).filter(
        (d) => d.integrationId === id,
      );
      const idle = new Set(there.filter((d) => !feeds.has(d.id)).map((d) => d.id));
      // An account brings all its devices at once: the ones without an equipment
      // are what is left to do.
      setBefore(
        kind === "account"
          ? { all: new Set(there.filter((d) => !idle.has(d.id)).map((d) => d.id)), idle: new Set() }
          : { all: new Set(there.map((d) => d.id)), idle },
      );
    });
    return () => {
      gone = true;
    };
  }, [id, kind, attempt]);

  const mine = before
    ? Object.values(devices)
        .filter((d) => d.integrationId === id && !later.has(d.id))
        // The next ones come below: the form being filled in stays where it is.
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    : [];
  const arrived = mine.filter((d) => !before!.all.has(d.id));
  const idle = mine.filter((d) => before!.idle.has(d.id));
  const feeding = (deviceId: string) => equipments.filter((e) => devicesOf(e).includes(deviceId));
  const toPlace = arrived.filter((d) => feeding(d.id).length === 0);
  const current =
    [...toPlace, ...idle.filter((d) => feeding(d.id).length === 0)].find((d) => d.id === chosen) ??
    toPlace[0];
  const placeOf = (device: Device) => (
    <PlaceDevice
      key={device.id}
      device={device}
      equipments={feeding(device.id)}
      open={device === current}
      onOpen={() => setChosen(device.id)}
      room={room}
      onRoom={setRoom}
      onLater={() => setLater((s) => new Set(s).add(device.id))}
    />
  );
  const guide = entry.guide?.how;
  const destinations = Object.entries(currentChoices(integration, house)).filter(
    ([capability, source]) => tellsWhere(capability, source, house),
  );

  return (
    <SidePanel
      icon={entry.icon}
      title={t("connections.addDevice.action")}
      subtitle={entry.name}
      onClose={onClose}
      footer={
        <button type="button" className={`${btnSecondary} ml-auto`} onClick={onClose}>
          {t("connections.addDevice.done")}
        </button>
      }
    >
      {kind === "pairing" &&
        (integration.supportsPairing ? (
          <Search id={id} house={house} onJoining={setJoining}>
            {arrived.length === 0 && <Guide entry={entry} />}
          </Search>
        ) : (
          <div className="mb-4">
            {house.instances
              .filter((s) => s.plugins.includes(id) && s.hasUi)
              .map((s) => (
                <OpenPairing key={s.id} service={s} />
              ))}
            {elsewhereWithPage(integration, house).map((name) => (
              <p key={name} className="mt-1 text-small text-text-secondary">
                {t("connections.noDevice.pairing", { name })}
              </p>
            ))}
            <Guide entry={entry} />
          </div>
        ))}
      {kind === "push" && (
        <>
          <Steps>
            {entry.menu && <p>{t("connections.addDevice.onDevice", { menu: entry.menu })}</p>}
            {destinations.length > 0 ? (
              <div>
                <p className="mb-2">{t("connections.addDevice.copy")}</p>
                <Destination choices={destinations} house={house} />
              </div>
            ) : (
              <p>{t("connections.addDevice.sameService", { name: entry.name })}</p>
            )}
            {guide && <p>{guide}</p>}
          </Steps>
          {arrived.length === 0 && <Wait>{t("connections.addDevice.waiting")}</Wait>}
        </>
      )}
      {kind === "account" && (
        <Reread integration={integration} house={house} empty={arrived.length === 0}>
          <Guide entry={entry} />
        </Reread>
      )}

      {/* The forms change as one types: only what arrives is said aloud. */}
      <p role="status" className="sr-only">
        {arrived.length > 0 && t("connections.addDevice.found", { count: arrived.length })}
      </p>
      <div className="divide-y divide-border-light">
        {error && (
          <div className="py-3">
            <Refusal>{error}</Refusal>
            <button
              type="button"
              className={`${btnSecondary} mt-3`}
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t("common.retry")}
            </button>
          </div>
        )}
        {arrived.map(placeOf)}
        {joining > 0 && <Wait>{t("connections.addDevice.joining")}</Wait>}
      </div>
      {idle.length > 0 && (
        <details className="mt-4" open={idle.length <= FEW}>
          <summary className="cursor-pointer text-small font-semibold text-text">
            {t("connections.addDevice.idle", { count: idle.length })}
          </summary>
          <div className="divide-y divide-border-light">{idle.map(placeOf)}</div>
        </details>
      )}
      {later.size > 0 && (
        <p className="text-caption text-text-tertiary mt-3">
          {t("connections.addDevice.leftFor")}{" "}
          <Link
            to={`/devices?tab=${encodeURIComponent(id)}`}
            className="text-primary hover:underline"
          >
            {t("connections.addDevice.devices")}
          </Link>
          .
        </p>
      )}
    </SidePanel>
  );
}

/** Whether there is an address to show for this source, or a door to open. */
function tellsWhere(capability: string, source: NeedChoice, house: ConnectionsHouse): boolean {
  if (source.kind === "instance") {
    const service = house.instances.find((i) => i.id === source.instanceIds[0]);
    return service !== undefined && deviceAccessOf(service, house) !== null;
  }
  const fields = house.capabilities[capability]?.fields ?? [];
  return source.kind === "external" && fields.some((f) => !f.secret && source.values[f.key]);
}

/** The services on another machine that have a page of their own, where pairing is opened. */
const elsewhereWithPage = (integration: IntegrationInfo, house: ConnectionsHouse): string[] =>
  (integration.sources ?? [])
    .filter(
      (s) => s.external && providersOf(s.capability, house.services).some((p) => p.manifest.ui),
    )
    .map((s) => capabilityName(s.capability, house));

const devicesOf = (e: {
  dataBindings: { deviceId?: string }[];
  orderBindings: { deviceId?: string }[];
}): string[] => [...e.dataBindings, ...e.orderBindings].flatMap((b) => b.deviceId ?? []);

function Wait({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-3 py-3 text-small text-text-secondary">
      <Loader2 size={16} strokeWidth={1.5} className="animate-spin text-primary shrink-0" />
      {children}
    </p>
  );
}

function Guide({ entry }: { entry: Entry }) {
  const { t } = useTranslation();
  const { how, trouble = [] } = entry.guide ?? {};
  return (
    <div className="mt-3 text-small text-text-secondary space-y-2">
      <p>{how || t("connections.noDevice.text")}</p>
      {trouble.length > 0 && (
        <details>
          <summary className="cursor-pointer text-primary font-medium">
            {t("connections.addDevice.trouble")}
          </summary>
          <ul className="list-disc pl-5 mt-2 space-y-1">
            {trouble.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The network lets new devices in while the panel is open, and no longer. */
function Search({
  id,
  house,
  onJoining,
  children,
}: {
  id: string;
  house: ConnectionsHouse;
  onJoining: (count: number) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<PairingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState<string>();
  const [switching, setSwitching] = useState(false);
  const mounted = useMounted();
  const { entries } = house;

  const show = useCallback(
    (next: PairingState) => {
      setState(next);
      onJoining(next.joining);
    },
    [onJoining],
  );
  // The search did not start, whatever was read while waiting for the answer.
  const refuse = useCallback(
    (err: unknown) => {
      setState((s) => s && { ...s, open: false });
      setError(refusalText(err, entries, t));
    },
    [entries, t],
  );
  const run = useCallback(
    async (call: () => Promise<PairingState>) => {
      setError(null);
      try {
        show(await call());
      } catch (err) {
        refuse(err);
      }
    },
    [show, refuse],
  );
  /** The service of a network goes by the name the admin gave it. */
  const networkName = (network: string) =>
    house.instances.find((i) => i.plugins.includes(id) && Object.values(i.inputs).includes(network))
      ?.name ?? network;

  useEffect(() => {
    let gone = false;
    const step = (call: Promise<PairingState>) =>
      call.then(
        (next) => !gone && show(next),
        (err) => {
          if (gone) return;
          setState((s) => s && { ...s, open: false });
          setError(refusalText(err, [], t));
        },
      );
    void step(openPairing(id));
    const timer = setInterval(
      () =>
        void getPairing(id).then(
          (s) => !gone && show(s),
          () => {},
        ),
      POLL_MS,
    );
    return () => {
      gone = true;
      clearInterval(timer);
      onJoining(0);
      void closePairing(id).catch(() => {});
    };
  }, [id, show, onJoining, t]);

  // Between two answers, the time runs here.
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(state?.secondsLeft ?? 0);
    if (!state?.open) return;
    const timer = setInterval(() => setNow((s) => Math.max(0, s - 1)), 1_000);
    return () => clearInterval(timer);
  }, [state]);

  const open = state?.open ?? false;
  return (
    <section className="bg-background rounded-md p-4 mb-2">
      <div className="flex items-center justify-between gap-3">
        <div aria-live="polite">
          <p className="text-body font-semibold text-text">
            {t(
              open || (!state && !error)
                ? "connections.addDevice.searching"
                : "connections.addDevice.stopped",
            )}
          </p>
          {open && (
            <p className="text-caption text-text-secondary tabular-nums" aria-live="off">
              {t("connections.addDevice.left", { time: clock(now) })}
            </p>
          )}
        </div>
        <button
          type="button"
          className={btnSecondary}
          disabled={!state && !error}
          onClick={() => void run(() => (open ? closePairing(id) : openPairing(id, network)))}
        >
          {t(open ? "connections.addDevice.stop" : "connections.addDevice.again")}
        </button>
      </div>
      {error && <Refusal>{error}</Refusal>}
      {state?.networks && (
        <div className="mt-3">
          <label htmlFor="pairing-network" className={labelCls}>
            {t("connections.addDevice.network")}
          </label>
          <select
            id="pairing-network"
            className={`${inputCls} w-full`}
            value={network ?? state.networks[0]}
            disabled={switching}
            onChange={(e) => {
              const next = e.target.value;
              setNetwork(next);
              setSwitching(true);
              void run(async () => {
                const closed = await closePairing(id);
                // The panel was closed meanwhile: nothing would close this one.
                if (!mounted.current) return closed;
                const opened = await openPairing(id, next);
                if (!mounted.current) void closePairing(id).catch(() => {});
                return opened;
              }).finally(() => setSwitching(false));
            }}
          >
            {state.networks.map((n) => (
              <option key={n} value={n}>
                {networkName(n)}
              </option>
            ))}
          </select>
        </div>
      )}
      {children}
    </section>
  );
}

/** Numbered: they are done in this order, on the other device. */
function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="space-y-4 mb-4">
      {children.filter(Boolean).map((child, i) => (
        <li key={i} className="flex gap-3 text-small text-text-secondary">
          <span className="w-5 h-5 mt-px rounded-full bg-border-light text-caption font-semibold text-text grid place-items-center shrink-0 tabular-nums">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">{child}</div>
        </li>
      ))}
    </ol>
  );
}

/** Where the device is to send, for every service the integration listens to. */
function Destination({
  choices,
  house,
}: {
  choices: [string, NeedChoice][];
  house: ConnectionsHouse;
}) {
  const { t } = useTranslation();
  const upsert = useServices((s) => s.upsert);
  const [error, setError] = useState<string | null>(null);
  return choices.map(([capability, source]) => {
    const service =
      source.kind === "instance" && house.instances.find((i) => i.id === source.instanceIds[0]);
    const access = service ? deviceAccessOf(service, house) : null;
    if (!service || !access || access.open) {
      return (
        <SourceValues key={capability} capability={capability} source={source} house={house} />
      );
    }
    return (
      <div key={capability} className="bg-background rounded-md p-4">
        <p>{t("connections.addDevice.closed", { service: service.name })}</p>
        {error && <Refusal>{error}</Refusal>}
        <button
          type="button"
          className={`${btnPrimary} mt-3`}
          disabled={service.busy}
          onClick={() => {
            setError(null);
            void reconfigureService(service.id, {
              inputs: { ...service.inputs, [access.door]: true },
            }).then(upsert, (err) => setError(refusalText(err, house.entries, t)));
          }}
        >
          {t(service.busy ? "connections.addDevice.letInBusy" : "connections.addDevice.letIn")}
        </button>
      </div>
    );
  });
}

/** The maker's application has it first; Sowel reads the account again. */
function Reread({
  integration,
  house,
  empty,
  children,
}: {
  integration: IntegrationInfo;
  house: ConnectionsHouse;
  empty: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "busy" | "read">("idle");
  const [error, setError] = useState<string | null>(null);
  const read = async () => {
    setState("busy");
    setError(null);
    try {
      // One that has no other way reads its account when it starts.
      await (integration.supportsRefresh ? refreshIntegration : restartIntegration)(integration.id);
      await useDevices.getState().fetchDevices();
      const { error: unread } = useDevices.getState();
      if (unread) {
        setError(unread);
        return setState("idle");
      }
      setState("read");
    } catch (err) {
      setError(refusalText(err, house.entries, t));
      setState("idle");
    }
  };
  return (
    <section className="mb-4">
      {children}
      {error && <Refusal>{error}</Refusal>}
      <button
        type="button"
        className={`${btnSecondary} mt-3`}
        disabled={state === "busy"}
        onClick={() => void read()}
      >
        {t(state === "busy" ? "connections.addDevice.rereadBusy" : "connections.addDevice.reread")}
      </button>
      {state === "read" && empty && (
        <p className="text-small text-text-secondary mt-3">
          {t("connections.addDevice.nothingNew")}
        </p>
      )}
    </section>
  );
}
