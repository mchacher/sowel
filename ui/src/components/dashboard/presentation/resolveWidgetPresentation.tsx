import { createElement } from "react";
import { Tv } from "lucide-react";
import type { TFunction } from "i18next";
import type { DashboardWidget, EquipmentWithDetails } from "../../../types";
import { CUSTOM_ICON_REGISTRY, customIconProps } from "../widget-icons";
import { PlugWidgetIcon, PoolPumpIcon } from "../WidgetIcons";
import type { WidgetControl, WidgetPresentation } from "./types";
import {
  findToggleBinding,
  formatRuntime,
  isOnFromStateBinding,
  toggleValues,
} from "./resolve-helpers";
import { mediaPlayerOnBinding } from "../../../lib/media-player-contract";
import { findDataByCategory, findOrderByCategory } from "../../equipments/bindingUtils";

// Spec 149 (issue #325) — single source of truth for a widget type's
// icon/state/controls, for the three types below. It returns null for the
// others, which callers draw themselves: they share their state through one
// module per type instead (`waterHeaterChannel`, `lib/home-battery.ts`, …), and
// the equipment safety net compares the screens. Not meant to be extended: see
// « Decision of 2026-12-28 » in specs/149-dashboard-presentation-resolver/spec.md.
//
// Pure function on purpose (no hooks): it can be exercised by plain unit
// tests and called from non-component code (the mobile tap action).

/**
 * Custom widget icon (#318) wins over the type default on every surface —
 * and follows the same state the type default would have shown. It reads the
 * descriptor's own `isActive`, so there is one on/off rule per type and the
 * drawing can never disagree with the state pill beside it.
 */
function withCustomIcon(
  widget: DashboardWidget,
  presentation: WidgetPresentation,
): WidgetPresentation {
  const custom = widget.icon ? CUSTOM_ICON_REGISTRY[widget.icon] : undefined;
  if (!custom) return presentation;
  const props = customIconProps(custom, { on: presentation.isActive });
  const drawing = createElement(custom.component, props);
  // Spec 260: on a computer the state sits beside the drawing. Next to a 120 px
  // one, a media player's source (« HDMI 1 ») breaks in two.
  const besideSource = custom.types.includes("media_player");
  return {
    ...presentation,
    icon: (ctx) =>
      besideSource && ctx.surface === "desktop" ? (
        <div className="[&>svg]:size-22">{drawing}</div>
      ) : (
        drawing
      ),
  };
}

/** Build the single toggle control, or none when no togglable order exists. */
function toggleControlOf(equipment: EquipmentWithDetails, on: boolean): WidgetControl[] {
  const binding = findToggleBinding(equipment.orderBindings);
  if (!binding) return [];
  return [{ kind: "toggle", alias: binding.alias, on, ...toggleValues(binding) }];
}

function resolveSwitch(equipment: EquipmentWithDetails, t: TFunction): WidgetPresentation {
  const on = isOnFromStateBinding(equipment);
  return {
    icon: () => <PlugWidgetIcon on={on} />,
    isActive: on,
    state: { primary: on ? t("controls.on") : t("controls.off") },
    controls: toggleControlOf(equipment, on),
  };
}

function resolveMediaPlayer(equipment: EquipmentWithDetails, t: TFunction): WidgetPresentation {
  const powerBinding = mediaPlayerOnBinding(equipment.dataBindings);
  // As the panel finds it: an older binding may carry a maker's key.
  const sourceBinding = findDataByCategory(
    equipment.dataBindings,
    ["media_input"],
    ["input_source"],
  );
  const on = powerBinding?.value === true;
  const source = typeof sourceBinding?.value === "string" ? sourceBinding.value : null;
  const channel = equipment.dataBindings.find((b) => b.category === "media_channel")?.value;
  // Category first (#932): an older TV binding may carry the alias `state`.
  const toggle = findOrderByCategory(equipment.orderBindings, ["toggle_power"], ["power"]);
  return {
    icon: (ctx) => (
      <Tv
        size={ctx.surface === "mobile-card" ? 96 : 64}
        strokeWidth={1}
        className={on ? "text-primary" : "text-text-tertiary"}
      />
    ),
    isActive: on,
    state: {
      primary: on ? source || t("controls.on") : t("controls.off"),
      secondary: on && typeof channel === "string" && channel ? [channel] : undefined,
    },
    controls: toggle
      ? [{ kind: "toggle", alias: toggle.alias, on, onValue: true, offValue: false }]
      : [],
  };
}

function resolvePoolPump(equipment: EquipmentWithDetails, t: TFunction): WidgetPresentation {
  const on = isOnFromStateBinding(equipment);
  const runtime = equipment.computedData?.find((c) => c.alias === "runtime_daily");
  const secondary = typeof runtime?.value === "number" ? [formatRuntime(runtime.value)] : undefined;
  return {
    icon: () => <PoolPumpIcon on={on} />,
    isActive: on,
    state: { primary: on ? t("controls.on") : t("controls.off"), secondary },
    // Category first, so an unrelated boolean order on a multi-relay pump
    // (e.g. auto_mode) can't win over the real toggle.
    controls: toggleControlOf(equipment, on),
  };
}

/**
 * Resolve the presentation descriptor for a dashboard equipment widget.
 * Returns null for the other equipment types, which the caller draws itself.
 */
export function resolveWidgetPresentation(
  widget: DashboardWidget,
  equipment: EquipmentWithDetails,
  // Localizer for descriptor state text (on/off words; spec 196 2a).
  t: TFunction,
): WidgetPresentation | null {
  const byType = resolveByType(equipment, t);
  return byType && withCustomIcon(widget, byType);
}

function resolveByType(equipment: EquipmentWithDetails, t: TFunction): WidgetPresentation | null {
  switch (equipment.type) {
    case "switch":
      return resolveSwitch(equipment, t);
    case "media_player":
      return resolveMediaPlayer(equipment, t);
    case "pool_pump":
      return resolvePoolPump(equipment, t);
    default:
      return null;
  }
}
