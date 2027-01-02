// ============================================================
// The equipment safety net: every surface that shows or commands an equipment
//
// Each surface is rendered as the application renders it, then read (its texts,
// in order) and used: every enabled button is pressed, every slider moved to a
// quarter of its range, every list set to another value. The outcome is one
// line: `what it shows >> Turn off: state="OFF"; slider: brightness=64`.
// ============================================================

import { MemoryRouter, Route, Routes } from "react-router-dom";
import { vi } from "vitest";
import * as api from "../api";
import { WidgetGrid } from "../components/dashboard/WidgetGrid";
import { EquipmentCard } from "../components/equipments/EquipmentCard";
import { CompactEquipmentCard } from "../components/home/CompactEquipmentCard";
import { EquipmentDetailPage } from "../pages/EquipmentDetailPage";
import { useAnnexes } from "../store/useAnnexes";
import { useEquipments } from "../store/useEquipments";
import { act, cleanup, fireEvent, render } from "../test-utils";
// Sheets fetch these when they open. Loaded here, the first sheet of a run is
// read with its controls, like the others.
import "../components/dashboard/EnergyDetailContent";
import "../components/equipments/ElectricVehicleControl";
import "../components/equipments/MediaPlayerSheet";
import type {
  DashboardWidget,
  EquipmentType,
  EquipmentWithDetails,
  WidgetFamily,
  ZoneWithChildren,
} from "../types";
import type { Surface } from "../../../src/test-helpers/safety-net/surfaces";

/** The family of zone tiles that shows each type. The dashboard offers all but the water, which the API accepts. */
const FAMILIES: Partial<Record<EquipmentType, WidgetFamily>> = {
  light_onoff: "lights",
  light_dimmable: "lights",
  light_color: "lights",
  shutter: "shutters",
  awning: "awnings",
  window: "windows",
  thermostat: "heating",
  heater: "heating",
  sensor: "sensors",
  water_valve: "water",
  water_heater: "water",
};

/** Buttons that change the period shown, never the equipment. */
const NOT_A_COMMAND = /^(Previous month|Next month|Back|Refresh|Retry|Live view|Cancel)/;

let sent: string[] = [];
const record = (target: string, value: unknown): void => {
  sent.push(value === undefined ? target : `${target}=${JSON.stringify(value)}`);
};

/** What the page and the zone tiles call. Every other request finds nothing. */
export function answerApi(): void {
  vi.mocked(api.executeEquipmentOrder).mockImplementation(async (_id, alias, value) => {
    record(alias, value);
  });
  vi.mocked(api.executeZoneOrder).mockImplementation(async (_id, key, value) => {
    record(key, value);
    return { executed: 1, errors: 0 };
  });
}

/** Lets a click land: its promises, and the delay a setpoint waits before it leaves. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1_500));

const screenWidth = (phone: boolean): void => {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
};

function textsOf(root: ParentNode, name: string): string {
  const texts: string[] = [];
  const visit = (node: Node): void => {
    if (node instanceof HTMLInputElement) {
      texts.push(`[${node.value}]`);
    } else if (node instanceof HTMLSelectElement) {
      texts.push(`[${node.selectedOptions[0]?.textContent ?? ""}]`);
    } else if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.trim();
      if (text && text !== name) texts.push(text);
    } else if (!(node instanceof SVGElement)) {
      node.childNodes.forEach(visit);
    }
  };
  visit(root);
  return texts.join(" | ");
}

const nameOf = (control: Element): string =>
  control.getAttribute("aria-label") ||
  control.getAttribute("title") ||
  (control instanceof HTMLButtonElement && control.textContent?.trim()) ||
  (control instanceof HTMLButtonElement ? "button" : "slider");

async function operate(control: Element): Promise<void> {
  if (control instanceof HTMLSelectElement) {
    const other = [...control.options].find((o) => !o.selected && !o.disabled);
    if (other) fireEvent.change(control, { target: { value: other.value } });
  } else if (control instanceof HTMLInputElement && control.type === "text") {
    fireEvent.change(control, { target: { value: "New name" } });
  } else if (control instanceof HTMLInputElement) {
    const [min, max] = [Number(control.min), Number(control.max)];
    const value = String(min + Math.round((max - min) / 4));
    fireEvent.pointerDown(control);
    fireEvent.change(control, { target: { value } });
    fireEvent.mouseUp(control);
  } else {
    fireEvent.click(control);
  }
  await settle();
}

/** Uses every control once, those a first press reveals included. */
async function commandsOf(root: ParentNode, skipFirst = 0): Promise<string[]> {
  const commands: string[] = [];
  const used = new Map<Element, string>(
    [...root.querySelectorAll("button")].slice(0, skipFirst).map((b) => [b, nameOf(b)]),
  );
  /** A control that went away and came back, a form's opening button, was used. */
  const cameBack = (c: Element) =>
    [...used].some(([old, name]) => !old.isConnected && name === nameOf(c));
  const next = () =>
    [...root.querySelectorAll("button, input, select")].find(
      (c) => !used.has(c) && !(c as HTMLButtonElement).disabled && !cameBack(c),
    );
  for (let control = next(); control && commands.length < 60; control = next()) {
    const name = nameOf(control);
    used.set(control, name);
    if (NOT_A_COMMAND.test(name)) continue;
    sent = [];
    await operate(control);
    if (sent.length > 0) commands.push(`${name}: ${sent.join(" and ")}`);
  }
  return commands;
}

const line = (shown: string, commands: string[]): string =>
  commands.length > 0 ? `${shown} >> ${commands.join("; ")}` : shown;

function dashboard(equipment: EquipmentWithDetails, of: "equipment" | WidgetFamily) {
  const zone = { id: equipment.zoneId, name: "Room", children: [] } as unknown as ZoneWithChildren;
  const base = { id: "widget", displayOrder: 0, createdAt: "" };
  const widget: DashboardWidget =
    of === "equipment"
      ? { ...base, type: "equipment", equipmentId: equipment.id }
      : { ...base, type: "zone", zoneId: zone.id, family: of };
  return (
    <MemoryRouter>
      <WidgetGrid
        widgets={[widget]}
        equipmentMap={new Map([[equipment.id, equipment]])}
        zoneMap={new Map([[zone.id, zone]])}
        zoneLabels={new Map()}
        equipmentZones={new Map()}
        equipments={[equipment]}
        editMode={false}
        onExecuteOrder={async (_id, alias, value) => record(alias, value)}
        onReorder={() => {}}
        onDelete={() => {}}
      />
    </MemoryRouter>
  );
}

async function onDesktop(equipment: EquipmentWithDetails, of: "equipment" | WidgetFamily) {
  screenWidth(false);
  const { container } = render(dashboard(equipment, of));
  await settle();
  return line(textsOf(container, equipment.name), await commandsOf(container));
}

/** The phone's card, its own buttons, what a tap on it does, and the sheet it may open. */
async function onPhone(equipment: EquipmentWithDetails, of: "equipment" | WidgetFamily) {
  screenWidth(true);
  const { container } = render(dashboard(equipment, of));
  await settle();
  const texts = textsOf(container, equipment.name);
  const card = container.querySelector("button");
  if (!card) return { card: texts };
  // A tile that opens a sheet may keep an on/off button beside it (spec 256).
  const shown = line(texts, await commandsOf(container, 1));
  sent = [];
  await operate(card);
  const tap = sent;
  const sheet = document.querySelector<HTMLElement>(".animate-slide-up");
  if (!sheet) return { card: line(shown, [`tap: ${tap.join(" and ") || "nothing"}`]) };
  // The first button of a sheet closes it, after the handle that enlarges it (#1766).
  const ownButtons = sheet.querySelector('[data-testid="sheet-handle"] button') ? 2 : 1;
  const inSheet = textsOf(sheet, equipment.name);
  return { card: shown, sheet: line(inSheet, await commandsOf(sheet, ownButtons)) };
}

async function onItsOwn(equipment: EquipmentWithDetails, Card: typeof EquipmentCard) {
  screenWidth(false);
  const { container } = render(
    <MemoryRouter>
      <Card
        equipment={equipment}
        onExecuteOrder={async (_id, alias, value) => record(alias, value)}
      />
    </MemoryRouter>,
  );
  await settle();
  return line(textsOf(container, equipment.name), await commandsOf(container));
}

async function onItsPage(equipment: EquipmentWithDetails) {
  screenWidth(false);
  vi.mocked(api.getEquipment).mockResolvedValue(equipment);
  useEquipments.setState({ equipments: [equipment] });
  const { container } = render(
    <MemoryRouter initialEntries={[`/equipments/${encodeURIComponent(equipment.id)}`]}>
      <Routes>
        <Route path="/equipments/:id" element={<EquipmentDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await settle();
  const shown = textsOf(container, equipment.name).replace(/^Back to Home \| /, "");
  return line(shown, await commandsOf(container));
}

/** Every surface of one equipment, each on a fresh render. */
export async function surfacesOf(
  equipment: EquipmentWithDetails,
): Promise<Partial<Record<Surface, string>>> {
  useAnnexes.setState({ loaded: true, annexes: [] });
  const start = Date.now();
  const fresh = async <T,>(look: () => Promise<T>): Promise<T> => {
    localStorage.clear();
    // Readings show their age: every surface is opened at the same instant.
    vi.setSystemTime(start);
    try {
      return await look();
    } finally {
      cleanup();
    }
  };
  const phone = await fresh(() => onPhone(equipment, "equipment"));
  const all: Partial<Record<Surface, string>> = {
    tile: await fresh(() => onDesktop(equipment, "equipment")),
    phone: phone.card,
    ...(phone.sheet !== undefined && { sheet: phone.sheet }),
    row: await fresh(() => onItsOwn(equipment, CompactEquipmentCard)),
    card: await fresh(() => onItsOwn(equipment, EquipmentCard)),
    page: await fresh(() => onItsPage(equipment)),
  };
  const family = FAMILIES[equipment.type];
  if (family) {
    const zonePhone = await fresh(() => onPhone(equipment, family));
    all.zone = await fresh(() => onDesktop(equipment, family));
    all.zonePhone = zonePhone.card;
    if (zonePhone.sheet !== undefined) all.zoneSheet = zonePhone.sheet;
  }
  return all;
}
