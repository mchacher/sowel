import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, userEvent } from "../../test-utils";
import { AddRecipeForm } from "./AddRecipeForm";
import { RecipeSettings } from "./RecipeSettings";
import { EquipmentCheckboxList } from "./recipe-form-fields";
import { groupGridClass, slotLimitError } from "./recipe-slot-helpers";
import { useRecipes } from "../../store/useRecipes";
import { useEquipments } from "../../store/useEquipments";
import { useZones } from "../../store/useZones";
import { useZoneAggregation } from "../../store/useZoneAggregation";
import type {
  EquipmentWithDetails,
  RecipeInfo,
  RecipeInstance,
  RecipeSlotDef,
  ZoneWithChildren,
} from "../../types";

// #1563: one field component for both forms, in a group and outside.

const slot = (id: string, over: Partial<RecipeSlotDef>): RecipeSlotDef => ({
  id,
  name: id,
  description: `help of ${id}`,
  type: "number",
  required: false,
  ...over,
});

const RECIPE: RecipeInfo = {
  id: "r",
  name: "R",
  description: "",
  slots: [
    slot("zone", { type: "zone", required: true }),
    slot("freeDelay", { type: "duration", defaultValue: "3h" }),
    slot("freeFlag", { type: "boolean" }),
    slot("groupedDelay", { type: "duration", group: "g", required: true, defaultValue: "45m" }),
    slot("groupedFlag", { type: "boolean", group: "g" }),
    slot("groupedZones", { type: "zone", list: true, group: "g" }),
    slot("percent", { group: "g", defaultValue: 50, constraints: { min: 10, max: 90 } }),
  ],
};

const ZONES = [
  { id: "z", name: "Salon", parentId: null, children: [] },
] as unknown as ZoneWithChildren[];

const instance = (params: Record<string, unknown>): RecipeInstance => ({
  id: "ri",
  recipeId: "r",
  params: { zone: "z", ...params },
  enabled: true,
  createdAt: "2026-01-01T00:00:00Z",
  state: {},
});

function openSettings(params: Record<string, unknown>) {
  const updateInstance = vi.fn().mockResolvedValue(undefined);
  useRecipes.setState({ instances: [], updateInstance });
  render(
    <RecipeSettings
      instance={instance(params)}
      recipe={RECIPE}
      zoneId="z"
      context=""
      alarm={false}
      onClose={vi.fn()}
      onDuplicate={vi.fn()}
      onDelete={vi.fn()}
      deleting={false}
    />,
  );
  return updateInstance;
}

function openAdd() {
  const createInstance = vi.fn().mockResolvedValue({});
  useRecipes.setState({ instances: [], createInstance });
  render(<AddRecipeForm zoneId="z" recipes={[RECIPE]} initialRecipeId="r" onClose={vi.fn()} />);
  return createInstance;
}

describe("recipe slot fields", () => {
  beforeEach(() => {
    window.matchMedia = ((media: string) => ({
      matches: false,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    useZones.setState({ tree: ZONES });
    useEquipments.setState({ equipments: [] });
    useZoneAggregation.setState({ data: {} });
  });

  it.each([
    ["activation", openAdd],
    ["settings", () => openSettings({ freeDelay: "3h", groupedDelay: "45m", percent: "50" })],
  ])("draws a slot the same in a group and outside (%s form)", (_name, open) => {
    open();
    expect((screen.getByLabelText("freeDelay") as HTMLInputElement).value).toBe("180");
    const grouped = screen.getByLabelText(/^groupedDelay/) as HTMLInputElement;
    expect([grouped.type, grouped.value]).toEqual(["number", "45"]);
    for (const flag of ["freeFlag", "groupedFlag", "Salon"]) {
      expect((screen.getByLabelText(flag) as HTMLInputElement).type).toBe("checkbox");
    }
    expect(screen.getByText("help of groupedDelay")).toBeTruthy();
    expect(screen.getByText("help of groupedFlag")).toBeTruthy();
  });

  it("stores a part of a minute in seconds, the only form the engine reads", async () => {
    const updateInstance = openSettings({ groupedDelay: "30s" });
    const field = screen.getByLabelText(/^groupedDelay/) as HTMLInputElement;
    expect(field.value).toBe("0.5");
    await userEvent.clear(field);
    await userEvent.type(field, "1.5");
    expect(field.value).toBe("1.5");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateInstance).toHaveBeenCalledWith(
      "ri",
      expect.objectContaining({ groupedDelay: "90s" }),
    );
  });

  it("can save the default of a required setting the instance does not have yet", async () => {
    const updateInstance = openSettings({});
    expect(screen.getByText("No change")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateInstance).toHaveBeenCalledWith(
      "ri",
      expect.objectContaining({ groupedDelay: "45m" }),
    );
  });

  it("counts no change on a form nobody touched, nor on a box put back", async () => {
    openSettings({ groupedDelay: "45m" }); // the other slots have no stored value
    expect(screen.getByText("No change")).toBeTruthy();
    await userEvent.click(screen.getByLabelText("freeFlag"));
    expect(screen.queryByText("No change")).toBeNull();
    await userEvent.click(screen.getByLabelText("freeFlag"));
    expect(screen.getByText("No change")).toBeTruthy();
  });

  it("says a number is out of its limits under its field, and sends nothing (settings)", async () => {
    const updateInstance = openSettings({ groupedDelay: "45m", percent: "50" });
    const field = screen.getByLabelText("percent");
    await userEvent.clear(field);
    await userEvent.type(field, "95");
    expect(screen.queryByText("Between 10 and 90")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Between 10 and 90")).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
    expect(updateInstance).not.toHaveBeenCalled();

    await userEvent.clear(field);
    await userEvent.type(field, "80");
    expect(screen.queryByText("Between 10 and 90")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateInstance).toHaveBeenCalledWith("ri", expect.objectContaining({ percent: "80" }));
  });

  it("does the same in the activation form", async () => {
    const createInstance = openAdd();
    const field = screen.getByLabelText("percent");
    await userEvent.clear(field);
    await userEvent.type(field, "5");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByText("Between 10 and 90")).toBeTruthy();
    expect(createInstance).not.toHaveBeenCalled();
  });

  it("opens the folded settings on a number out of its limits (activation panel)", async () => {
    const recipe: RecipeInfo = {
      ...RECIPE,
      slots: [
        slot("zone", { type: "zone", required: true }),
        slot("needed", { type: "text", required: true, defaultValue: "x" }),
        slot("folded", { defaultValue: 0, constraints: { min: 1 } }),
      ],
    };
    const panel = { formId: "f", onSubmitting: vi.fn(), onCreated: vi.fn() };
    const { container } = render(
      <>
        <AddRecipeForm
          zoneId="z"
          recipes={[recipe]}
          initialRecipeId="r"
          onClose={vi.fn()}
          panel={panel}
        />
        <button form="f">Go</button>
      </>,
    );
    expect(container.querySelector("details")!.open).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(container.querySelector("details")!.open).toBe(true);
    expect(screen.getByText("At least 1")).toBeTruthy();
  });

  it("shows the whole zone name of equipments that share a name", () => {
    const eq = (id: string, zoneId: string) =>
      ({ id, name: "Volet", zoneId }) as unknown as EquipmentWithDetails;
    render(
      <EquipmentCheckboxList
        equipments={[eq("1", "k"), eq("2", "b")]}
        zoneChains={
          new Map([
            ["k", ["Maison", "Cuisine"]],
            ["b", ["Maison", "Bureau"]],
          ])
        }
        value=""
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Cuisine")).toBeTruthy();
    expect(screen.getByText("Bureau")).toBeTruthy();
  });

  it("checks the limits it has, and keeps one column on a phone", () => {
    const limited = (min?: number, max?: number) => slot("n", { constraints: { min, max } });
    expect(slotLimitError(limited(0, 10), "")).toBeNull();
    expect(slotLimitError(limited(0, 10), "0")).toBeNull();
    expect(slotLimitError(limited(1), "0")?.key).toBe("recipes.slotAtLeast");
    expect(slotLimitError(limited(undefined, 5), "6")?.key).toBe("recipes.slotAtMost");
    for (const n of [1, 2, 3, 6]) {
      expect(groupGridClass(n).split(" ")).toContain("grid-cols-1");
      expect(groupGridClass(n)).not.toMatch(/(^| )grid-cols-[23]/);
    }
  });
});
