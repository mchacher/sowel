import { Endpoint } from "@matter/main";
import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { WindowCovering } from "@matter/main/clusters/window-covering";
import { OnOffLightDevice } from "@matter/main/devices/on-off-light";
import { OnOffPlugInUnitDevice } from "@matter/main/devices/on-off-plug-in-unit";
import { WindowCoveringDevice } from "@matter/main/devices/window-covering";
import type { Logger } from "../core/logger.js";
import type { MatterExposableType } from "../shared/types.js";
import type { CoveringGateway, OnOffGateway } from "./order-gateway.js";
import { createSowelOnOffServer } from "./sowel-onoff-server.js";
import { createSowelCoveringServer } from "./sowel-covering-server.js";

// ============================================================
// Spec 236 (FR3, FR7, FR8, FR9) — one Matter endpoint per exposed equipment,
// and the three things the bridge does to it after creation: rename it, mark
// it (un)reachable, and mirror Sowel's state into it. Mirroring writes
// attributes with `endpoint.set()` only: it never reaches a command handler, so
// it sends no order, and a value equal to the one the endpoint holds is not written
// again.
// ============================================================

/** What Sowel says about the equipment, in Matter's terms. */
export type MirroredState =
  | { kind: "onoff"; on: boolean }
  /** Lift position in 100ths of a percent (0 = open, 10000 = closed); null = unknown. */
  | { kind: "lift"; percent100ths: number | null };

export interface BridgedEndpointSpec {
  equipmentId: string;
  type: MatterExposableType;
  label: string;
  reachable: boolean;
  state: MirroredState;
  /** A cover that reports a position, or can be sent one (PositionAwareLift). */
  positionAware: boolean;
  onOff: OnOffGateway;
  covering: CoveringGateway;
  logger: Logger;
}

export interface BridgedEndpoint {
  endpoint: Endpoint;
  setLabel(label: string): Promise<void>;
  setReachable(reachable: boolean): Promise<void>;
  /** Write the state; resolves true when an attribute was actually written. */
  mirror(state: MirroredState): Promise<boolean>;
}

/** matter.js endpoint ids must be plain identifiers: the UUID without dashes, prefixed (FR9). */
export function endpointIdFor(equipmentId: string): string {
  return `eq-${equipmentId.replace(/-/g, "")}`;
}

/** Serial number and unique id of a bridged device: 32 characters at most (Matter). */
function identityFor(equipmentId: string): { serialNumber: string; uniqueId: string } {
  const compact = equipmentId.replace(/-/g, "");
  return { serialNumber: `sowel-${compact.slice(0, 26)}`, uniqueId: compact.slice(0, 32) };
}

const PRODUCT_NAME: Record<MatterExposableType, string> = {
  light_onoff: "Sowel light",
  switch: "Sowel plug",
  shutter: "Sowel shutter",
  awning: "Sowel awning",
  gate: "Sowel gate",
};

export function createBridgedEndpoint(spec: BridgedEndpointSpec): BridgedEndpoint {
  const { equipmentId, type } = spec;
  const info = {
    nodeLabel: spec.label,
    productName: PRODUCT_NAME[type],
    reachable: spec.reachable,
    ...identityFor(equipmentId),
  };
  const id = endpointIdFor(equipmentId);

  let endpoint: Endpoint;
  let currentLabel = spec.label;
  let currentReachable = spec.reachable;

  if (type === "light_onoff" || type === "switch") {
    const server = createSowelOnOffServer(equipmentId, spec.onOff, spec.logger);
    const state = spec.state.kind === "onoff" ? spec.state.on : false;
    endpoint = new Endpoint(
      (type === "light_onoff" ? OnOffLightDevice : OnOffPlugInUnitDevice).with(
        BridgedDeviceBasicInformationServer,
        server,
      ),
      { id, bridgedDeviceBasicInformation: info, onOff: { onOff: state } } as never,
    );
  } else {
    const isGate = type === "gate";
    const server = createSowelCoveringServer(
      equipmentId,
      isGate ? "gate" : "cover",
      spec.covering,
      spec.positionAware,
    );
    const position = spec.state.kind === "lift" ? spec.state.percent100ths : null;
    const covering = {
      type: isGate
        ? WindowCovering.WindowCoveringType.Unknown
        : type === "awning"
          ? WindowCovering.WindowCoveringType.Awning
          : WindowCovering.WindowCoveringType.Rollershade,
      endProductType: isGate
        ? WindowCovering.EndProductType.Unknown
        : type === "awning"
          ? WindowCovering.EndProductType.AwningTerracePatio
          : WindowCovering.EndProductType.RollerShutter,
      ...(spec.positionAware && {
        currentPositionLiftPercent100ths: position,
        targetPositionLiftPercent100ths: position,
      }),
    };
    endpoint = new Endpoint(
      WindowCoveringDevice.with(BridgedDeviceBasicInformationServer, server),
      {
        id,
        bridgedDeviceBasicInformation: info,
        windowCovering: covering,
      } as never,
    );
  }

  return {
    endpoint,
    async setLabel(label) {
      if (currentLabel === label) return;
      currentLabel = label;
      await endpoint.set({ bridgedDeviceBasicInformation: { nodeLabel: label } } as never);
    },
    async setReachable(reachable) {
      if (currentReachable === reachable) return;
      currentReachable = reachable;
      await endpoint.set({ bridgedDeviceBasicInformation: { reachable } } as never);
    },
    async mirror(state) {
      // Compared with what the endpoint holds now, not with what was last
      // mirrored: a Matter command moves the attribute without Sowel's say, and
      // the next report of Sowel must put it back.
      const current = endpoint.state as unknown as {
        onOff?: { onOff: boolean };
        windowCovering?: { currentPositionLiftPercent100ths: number | null };
      };
      if (state.kind === "onoff") {
        if (current.onOff?.onOff === state.on) return false;
        await endpoint.set({ onOff: { onOff: state.on } } as never);
        return true;
      }
      if (!spec.positionAware) return false;
      if (current.windowCovering?.currentPositionLiftPercent100ths === state.percent100ths) {
        return false;
      }
      await endpoint.set({
        windowCovering: {
          currentPositionLiftPercent100ths: state.percent100ths,
          targetPositionLiftPercent100ths: state.percent100ths,
        },
      } as never);
      return true;
    },
  };
}
