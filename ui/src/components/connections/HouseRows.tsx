import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  CircleArrowUp,
  ExternalLink,
  FileText,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Square,
} from "lucide-react";
import type { ExternalService, IntegrationInfo, ServiceInstanceView } from "../../types";
import {
  actOnService,
  disablePlugin,
  enablePlugin,
  refreshIntegration,
  restartIntegration,
} from "../../api";
import { serviceKey, useUpdates } from "../../store/useUpdates";
import { useServices } from "../../store/useServices";
import { providersOf } from "../../lib/service-form";
import { serviceTone, updateVersions } from "../../lib/service-text";
import { refreshPluginUpdateCount } from "../layout/usePluginUpdates";
import { usePackageUpdate } from "../plugins/usePackageUpdate";
import { StopDialog } from "../services/StopDialog";
import { asksOnUpdate, runServiceUpdate } from "../services/update";
import { useServiceActions } from "../services/useServiceActions";
import type { ActionItem } from "../ui/ActionMenu";
import { faultTone, type Fault } from "./faults";
import { reloadHouse } from "./house-store";
import { addPath, externalPath, integrationPath, servicePath } from "./paths";
import { StatusRow, type RowButton, type RowNote } from "./StatusRow";
import { capabilityName, cutOffBy, faultText, listNames, nameOf } from "./texts";
import { useIntegrationActions } from "./useIntegrationActions";
import type { ConnectionsHouse } from "./useHouse";

export function IntegrationRow({
  integration,
  name,
  icon,
  fault,
  house,
  updateAbove,
}: {
  integration: IntegrationInfo;
  name: string;
  icon: string;
  fault: Fault | null;
  house: ConnectionsHouse;
  /** The banner has the button of the only update. */
  updateAbove: boolean;
}) {
  const { t } = useTranslation();
  const { id, latestVersion, pluginVersion, statusDetail, deviceCount } = integration;
  const { running, error, act, signIn, clearError } = useIntegrationActions(id, house.entries);
  const update = usePackageUpdate(id, {
    onUpdated: () => {
      void reloadHouse();
      refreshPluginUpdateCount();
    },
  });
  const updateIt = () => {
    clearError();
    void update.update();
  };
  const usable = useServices((s) => s.availability?.available === true);
  const own =
    fault?.kind === "own" ? house.instances.find((i) => i.id === fault.issue.instanceId) : null;

  const button = ((): RowButton | null => {
    const run = (action: string, label: string, call: () => Promise<unknown>): RowButton => ({
      label,
      busy: running === action,
      disabled: running !== null,
      onClick: () => void act(action, call),
    });
    switch (fault?.kind) {
      case "auth":
        return {
          label: t(fault.again ? "connections.action.signInAgain" : "connections.signIn.action"),
          busy: running === "signIn",
          disabled: running !== null,
          onClick: () => void signIn(),
        };
      case "down":
      case "silent":
        return run("retry", t("common.retry"), () => restartIntegration(id));
      case "paused":
        return run("resume", t("connections.action.resume"), () => enablePlugin(id));
      case "missing":
      case "unfinished":
        return { label: t("connections.action.finish"), to: addPath(id) };
      case "own":
        return own && own.state === "stopped" && !own.busy && !own.pendingUpdate && usable
          ? run("start", t("services.action.start"), async () => {
              useServices.getState().upsert(await actOnService(own.id, "start"));
            })
          : null;
      default:
        return !fault && latestVersion && !updateAbove
          ? {
              label: t("connections.update.action"),
              disabled: running !== null,
              onClick: updateIt,
            }
          : null;
    }
  })();

  const entry = house.entries.find((e) => e.id === id);
  const items: ActionItem[] = [];
  if (latestVersion && fault) {
    items.push({
      label: t("connections.update.action"),
      icon: CircleArrowUp,
      onSelect: updateIt,
    });
  }
  if (integration.enabled !== false) {
    if (integration.polling) {
      items.push({
        label: t("connections.action.refresh"),
        icon: RefreshCw,
        onSelect: () => void act("refresh", () => refreshIntegration(id)),
      });
    }
    if (integration.configured) {
      items.push({
        label: t("connections.action.restart"),
        icon: RotateCw,
        onSelect: () => void act("restart", () => restartIntegration(id)),
      });
    }
    items.push({
      label: t("connections.action.pause"),
      icon: Pause,
      onSelect: () => void act("pause", () => disablePlugin(id)),
    });
  }

  const notes: RowNote[] = [];
  if (!update.updating) {
    if (error) notes.push({ text: error, kind: "error" });
    // The page says it whole; one line is enough here.
    if (fault?.kind === "down" && statusDetail) notes.push({ text: statusDetail, kind: "plain" });
    if (latestVersion) {
      notes.push(
        update.error
          ? { text: t("connections.update.failed", { version: pluginVersion }), kind: "warn" }
          : { text: t("connections.update.ready", { version: latestVersion }), kind: "update" },
      );
    }
  }
  const state = update.updating
    ? { tone: "wait" as const, text: t("connections.update.busy") }
    : running && running !== "signIn"
      ? { tone: "wait" as const, text: t(`connections.action.${running}Busy`) }
      : fault
        ? { tone: faultTone(fault), text: faultText(fault, house, t) }
        : { tone: "ok" as const, text: t("status.connected") };
  const still = update.updating || fault?.kind === "installing";
  return (
    <>
      <StatusRow
        to={integrationPath(id)}
        icon={entry?.icon ?? icon}
        name={name}
        dim={fault?.kind === "paused"}
        state={state}
        detail={deviceCount > 0 && t("connections.devices", { count: deviceCount })}
        notes={notes}
        button={still ? null : button}
        menu={
          still
            ? undefined
            : { label: t("connections.actionsOf", { name }), items, disabled: running !== null }
        }
      />
      {update.dialog}
    </>
  );
}

export function ServiceRow({
  service,
  house,
  updateAbove,
}: {
  service: ServiceInstanceView;
  house: ConnectionsHouse;
  updateAbove: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id, state, plugins, usedBy, updateVersion, busy, name } = service;
  const { running, error, act, openUi } = useServiceActions(id);
  const tracked = useUpdates((s) => s.items[serviceKey(id)]);
  const operation = useServices((s) => s.progress[id]?.at(-1)?.operation);
  const [stopping, setStopping] = useState(false);
  const page = servicePath(id);
  const usable = useServices((s) => s.availability?.available === true);
  const updating = tracked === "busy" || (busy && operation === "update");
  const users = plugins.length > 0 ? plugins : usedBy;
  const tone = serviceTone(state);
  const on = state === "running" || state === "unhealthy" || state === "starting";
  const cutOff = cutOffBy(service, house);

  const items: ActionItem[] = [];
  if (service.hasUi && state === "running") {
    items.push({
      label: t("services.action.openUi"),
      icon: ExternalLink,
      onSelect: () => void openUi(),
    });
  }
  items.push({
    label: t("services.action.seeLogs"),
    icon: FileText,
    onSelect: () => navigate(`${page}?logs`),
  });
  if (on) {
    items.push(
      {
        label: t("services.action.restart"),
        icon: RotateCw,
        onSelect: () => void act("restart"),
      },
      {
        label: t("services.action.stop"),
        icon: Square,
        onSelect: () => (cutOff.length > 0 ? setStopping(true) : void act("stop")),
      },
    );
  }
  if (state === "stopped" && service.pendingUpdate === null) {
    items.push({
      label: t("services.action.start"),
      icon: Play,
      onSelect: () => void act("start"),
    });
  }

  const notes: RowNote[] = [];
  if (!updating) {
    if (error) notes.push({ text: error, kind: "error" });
    if (updateVersion) {
      notes.push(
        // In fault, its own state says more than which version it kept.
        typeof tracked === "object" && tone === "ok"
          ? {
              text: t("connections.update.failed", { version: updateVersions(service).from }),
              kind: "warn",
            }
          : {
              text: t("connections.update.ready", { version: updateVersions(service).to }),
              kind: "update",
            },
      );
    }
  }
  const free = usable && !busy && !updating;
  const update: RowButton | null =
    free && updateVersion && tone === "ok" && !updateAbove
      ? {
          label: t("services.action.update"),
          disabled: running !== null,
          ...(asksOnUpdate(service, house.services)
            ? { to: page }
            : { onClick: () => void runServiceUpdate(service, t) }),
        }
      : null;
  return (
    <>
      <StatusRow
        to={page}
        icon={service.icon}
        name={name}
        state={
          updating
            ? { tone: "wait", text: t("connections.update.busy") }
            : {
                // One that nothing uses may well be stopped.
                tone: users.length > 0 || tone === "ok" || tone === "wait" ? tone : "off",
                text: t(`services.state.${state}`),
              }
        }
        detail={
          <UsedBy
            names={users.map(
              (user) =>
                house.instances.find((i) => i.id === user)?.name ?? nameOf(user, house.entries),
            )}
          />
        }
        notes={notes}
        button={update}
        menu={
          free
            ? { label: t("connections.actionsOf", { name }), items, disabled: running !== null }
            : undefined
        }
      />
      {stopping && (
        <StopDialog
          name={name}
          users={{ names: listNames(cutOff, t), count: cutOff.length }}
          onClose={() => setStopping(false)}
          onStop={() => void act("stop")}
        />
      )}
    </>
  );
}

export function ExternalRow({
  external,
  house,
}: {
  external: ExternalService;
  house: ConnectionsHouse;
}) {
  const { t } = useTranslation();
  const { capability, key, values, integrations, instances } = external;
  const address = Object.values(values).find(Boolean);
  const names = [
    ...integrations.map((id) => nameOf(id, house.entries)),
    ...(integrations.length > 0
      ? []
      : instances.flatMap((id) => house.instances.find((i) => i.id === id)?.name ?? [])),
  ];
  return (
    <StatusRow
      to={externalPath(key)}
      icon={providersOf(capability, house.services)[0]?.icon ?? "Plug"}
      name={capabilityName(capability, house)}
      detail={<UsedBy names={names} />}
      notes={[
        {
          text: address ? t("connections.need.elsewhere", { address }) : t("connections.elsewhere"),
          kind: "plain",
        },
      ]}
    />
  );
}

function UsedBy({ names }: { names: string[] }) {
  const { t } = useTranslation();
  if (names.length === 0) return t("connections.unused");
  return names.length === 1
    ? t("connections.for", { name: names[0] })
    : t("connections.forMany", { count: names.length });
}
