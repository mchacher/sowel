import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, userEvent } from "../../test-utils";
import { AddRecipeForm } from "./AddRecipeForm";
import { RecipeSettings } from "./RecipeSettings";
import { formSections, isExtraGroup, slotLimitError, toPayload } from "./recipe-slot-helpers";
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

// #1563, spec 254: one form for the activation and the settings.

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
    slot("percent", { group: "g", defaultValue: 50, constraints: { min: 10, max: 90 }, unit: "%" }),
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

function openSettings(params: Record<string, unknown>, onClose = vi.fn()) {
  const updateInstance = vi.fn().mockResolvedValue(undefined);
  useRecipes.setState({ instances: [], updateInstance });
  render(
    <RecipeSettings
      instance={instance(params)}
      recipe={RECIPE}
      zoneId="z"
      context=""
      alarm={false}
      onClose={onClose}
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

  const openZones = () => userEvent.click(screen.getByRole("button", { name: /^groupedZones/ }));

  it.each([
    ["activation", () => void openAdd()],
    ["settings", () => void openSettings({ freeDelay: "3h", groupedDelay: "45m", percent: "50" })],
  ])("draws a slot the same in a group and outside (%s form)", async (_name, open) => {
    open();
    const grouped = screen.getByLabelText(/^groupedDelay/) as HTMLInputElement;
    expect([grouped.type, grouped.value]).toEqual(["number", "45"]);
    expect(screen.getByRole("switch", { name: "groupedFlag" })).toBeTruthy();
    expect(screen.getByText("help of groupedDelay")).toBeTruthy();
    // The optional settings out of a group are folded, with their names.
    expect(screen.queryByLabelText("freeDelay")).toBeNull();
    const fold = screen.getByRole("button", { name: /^Advanced settings/ });
    expect(fold.textContent).toContain("freeDelay, freeFlag");
    await userEvent.click(fold);
    expect((screen.getByLabelText("freeDelay") as HTMLInputElement).value).toBe("180");
    expect(screen.getByRole("switch", { name: "freeFlag" })).toBeTruthy();
  });

  it("does not fold what the user chose", () => {
    openSettings({ freeDelay: "1h", groupedDelay: "45m" });
    expect((screen.getByLabelText("freeDelay") as HTMLInputElement).value).toBe("60");
    expect(screen.getByText("2 settings, 1 changed")).toBeTruthy();
  });

  it("ties the field to its name, its unit and its help", () => {
    openAdd();
    const field = screen.getByLabelText(/^groupedDelay/);
    const described = field
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual(["min", "help of groupedDelay"]);
    expect(field.getAttribute("aria-required")).toBe("true");
    const percent = screen.getByLabelText("percent").getAttribute("aria-describedby")!;
    expect(document.getElementById(percent.split(" ")[0])!.textContent).toBe("%");
  });

  it("restores the recipe's default, unit included", async () => {
    openSettings({ groupedDelay: "1h", percent: "80" });
    await userEvent.click(screen.getByRole("button", { name: "Restore 50 %" }));
    expect((screen.getByLabelText("percent") as HTMLInputElement).value).toBe("50");
    expect(screen.queryByRole("button", { name: "Restore 50 %" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Restore 45/ }));
    expect((screen.getByLabelText(/^groupedDelay/) as HTMLInputElement).value).toBe("45");
  });

  it("opens a list on its own page, Escape going one step back only", async () => {
    const updateInstance = openSettings({ groupedDelay: "45m" });
    await openZones();
    expect(screen.queryByLabelText("percent")).toBeNull();
    await userEvent.click(screen.getByLabelText("Salon"));
    await userEvent.keyboard("{Escape}");
    const line = screen.getByRole("button", { name: /^groupedZones/ });
    expect(line.textContent).toContain("Salon");
    expect(document.activeElement).toBe(line);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateInstance).toHaveBeenCalledWith(
      "ri",
      expect.objectContaining({ groupedZones: ["z"] }),
    );
  });

  it("steps back from a list whatever holds the focus", async () => {
    const onClose = vi.fn();
    openSettings({ groupedDelay: "45m", groupedZones: ["gone"] }, onClose);
    await openZones();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("percent")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("steps back from a list with the arrow of the phone page", async () => {
    window.matchMedia = ((media: string) => ({
      matches: true,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    const onClose = vi.fn();
    openSettings({ groupedDelay: "45m" }, onClose);
    await openZones();
    await userEvent.click(screen.getByLabelText("Salon"));
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).not.toHaveBeenCalled();
    const line = screen.getByRole("button", { name: /^groupedZones/ });
    expect(line.textContent).toContain("Salon");
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("goes to the refused field when saved from a list", async () => {
    const updateInstance = openSettings({ groupedDelay: "45m", percent: "99" });
    // The value came from the API: change another one to be able to save.
    await userEvent.click(screen.getByRole("switch", { name: "groupedFlag" }));
    await openZones();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateInstance).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText("percent"));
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
    await userEvent.click(screen.getByLabelText("groupedFlag"));
    expect(screen.queryByText("No change")).toBeNull();
    await userEvent.click(screen.getByLabelText("groupedFlag"));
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
    render(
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
    expect(screen.queryByLabelText("folded")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(document.activeElement).toBe(screen.getByLabelText("folded"));
    expect(screen.getByText("At least 1")).toBeTruthy();
  });

  describe("equipments", () => {
    const eq = (id: string, name: string, zoneId: string, type = "shutter") =>
      ({ id, name, zoneId, type, dataBindings: [] }) as unknown as EquipmentWithDetails;
    const SHUTTERS: RecipeInfo = {
      ...RECIPE,
      slots: [
        slot("zone", { type: "zone", required: true }),
        slot("shutters", {
          type: "equipment",
          list: true,
          required: true,
          constraints: { equipmentType: "shutter", includeDescendants: true },
        }),
        slot("meter", {
          type: "equipment",
          required: true,
          constraints: { equipmentType: "main_energy_meter", crossZone: true },
        }),
      ],
    };
    const add = () => {
      const createInstance = vi.fn().mockResolvedValue({});
      useRecipes.setState({ instances: [], createInstance });
      render(
        <AddRecipeForm zoneId="z" recipes={[SHUTTERS]} initialRecipeId="r" onClose={vi.fn()} />,
      );
      return createInstance;
    };
    beforeEach(() => {
      useZones.setState({
        tree: [
          {
            id: "z",
            name: "Maison",
            children: [
              { id: "k", name: "Cuisine", children: [] },
              { id: "b", name: "Bureau", children: [] },
            ],
          },
        ] as unknown as ZoneWithChildren[],
      });
      useEquipments.setState({
        equipments: [
          eq("1", "Volet", "k"),
          eq("2", "Volet", "b"),
          eq("m", "Compteur", "k", "main_energy_meter"),
        ],
      });
    });

    it("picks the only meter, and ticks every shutter at once, rooms named in full", async () => {
      const createInstance = add();
      expect((screen.getByLabelText(/^meter/) as HTMLSelectElement).value).toBe("m");
      await userEvent.click(screen.getByRole("button", { name: /^shutters/ }));
      expect(screen.getByText("Cuisine")).toBeTruthy();
      expect(screen.getByText("Bureau")).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Check all" }));
      await userEvent.click(screen.getByRole("button", { name: /^Back to the settings/ }));
      expect(screen.getByRole("button", { name: /^shutters/ }).textContent).toContain("2 of 2");
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      expect(createInstance).toHaveBeenCalledWith("r", {
        zone: "z",
        shutters: ["1", "2"],
        meter: "m",
      });
    });

    it("says which list is missing, on its line", async () => {
      const createInstance = add();
      await userEvent.click(screen.getByRole("button", { name: "Create" }));
      const line = screen.getByRole("button", { name: /^shutters/ });
      expect(line.textContent).toContain("shutters is required");
      expect(document.activeElement).toBe(line);
      expect(createInstance).not.toHaveBeenCalled();
    });

    it("still shows a ticked equipment that is gone, so it can be removed", async () => {
      const updateInstance = vi.fn().mockResolvedValue(undefined);
      useRecipes.setState({ instances: [], updateInstance });
      render(
        <RecipeSettings
          instance={instance({ shutters: ["1", "old"], meter: "gone" })}
          recipe={SHUTTERS}
          zoneId="z"
          context=""
          alarm={false}
          onClose={vi.fn()}
        />,
      );
      expect(screen.getByRole("option", { name: "Deleted equipment" })).toBeTruthy();
      // Two in the house, and the deleted one: not « 2 of 2 », one is not ticked.
      const line = screen.getByRole("button", { name: /^shutters/ });
      expect(line.textContent).toContain("2 of 3");
      await userEvent.click(line);
      await userEvent.click(screen.getByLabelText("Deleted equipment"));
      // Its line is gone: the focus stays in the page.
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: /^Back to the settings/ }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(updateInstance).toHaveBeenCalledWith(
        "ri",
        expect.objectContaining({ shutters: ["1"] }),
      );
    });
  });

  it("puts an extra group behind its « + », and back to its defaults when removed", async () => {
    const recipe: RecipeInfo = {
      ...RECIPE,
      slots: [
        slot("zone", { type: "zone", required: true }),
        slot("needed", { type: "text", required: true, defaultValue: "x" }),
        slot("kind", { type: "text", group: "range", defaultValue: "time" }),
        slot("from", { type: "time", group: "range" }),
      ],
    };
    const createInstance = vi.fn().mockResolvedValue({});
    useRecipes.setState({ instances: [], createInstance });
    render(<AddRecipeForm zoneId="z" recipes={[recipe]} initialRecipeId="r" onClose={vi.fn()} />);
    expect(screen.queryByLabelText("from")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "range" }));
    await userEvent.type(screen.getByLabelText("from"), "08:00");
    await userEvent.type(screen.getByLabelText("kind"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByLabelText("from")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(createInstance).toHaveBeenCalledWith("r", {
      zone: "z",
      needed: "x",
      kind: "time",
      from: "",
    });
  });
});

describe("the rules of the form", () => {
  it("checks the limits it has", () => {
    const limited = (min?: number, max?: number) => slot("n", { constraints: { min, max } });
    expect(slotLimitError(limited(0, 10), "")).toBeNull();
    expect(slotLimitError(limited(0, 10), "0")).toBeNull();
    expect(slotLimitError(limited(1), "0")?.key).toBe("recipes.slotAtLeast");
    expect(slotLimitError(limited(undefined, 5), "6")?.key).toBe("recipes.slotAtMost");
  });

  it("lets a recipe say what is advanced, or folds its optional loose slots", () => {
    const names = (slots: RecipeSlotDef[]) =>
      formSections(slots).map((s) => `${s.kind}:${s.slots.map((x) => x.id).join("+")}`);
    const a = slot("a", { required: true });
    const b = slot("b", {});
    const c = slot("c", { group: "g" });
    expect(names([a, b, c])).toEqual(["general:a", "group:c", "advanced:b"]);
    expect(names([a, b, { ...c, advanced: true }])).toEqual(["general:a+b", "advanced:c"]);
    // Nothing else to show: nothing is folded.
    expect(names([b])).toEqual(["general:b"]);
  });

  it("hides behind a « + » only the groups that wait for something", () => {
    const slots = [
      slot("t", { group: "thresholds", defaultValue: 60 }),
      slot("s", { group: "range", type: "time" }),
      slot("r", { group: "needed", type: "time", required: true }),
    ];
    expect(["thresholds", "range", "needed"].map((g) => isExtraGroup(g, slots))).toEqual([
      false,
      true,
      false,
    ]);
    // An advanced setting is shown elsewhere: it does not hide its group.
    const tuned = [
      slot("t", { group: "g", defaultValue: 1 }),
      slot("u", { group: "g", advanced: true }),
    ];
    expect(isExtraGroup("g", tuned)).toBe(false);
  });

  it("sends lists as arrays and boxes as booleans", () => {
    const slots = [
      slot("l", { type: "equipment", list: true }),
      slot("f", { type: "boolean" }),
      slot("n", {}),
    ];
    expect(toPayload(slots, { l: "a,b", f: "", n: "3" })).toEqual({
      l: ["a", "b"],
      f: false,
      n: "3",
    });
  });
});
