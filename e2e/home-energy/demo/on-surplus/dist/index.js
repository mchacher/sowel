/**
 * For the demo only: one equipment that always wants the sun. It asks the
 * arbiter, obeys it, and follows its budget when it can (a charger).
 */
export function createRecipe() {
  return {
    id: "demo-on-surplus",
    name: "Runs on the sun",
    description: "Asks the arbiter for the solar surplus, for one equipment.",
    slots: [
      { id: "equipment", name: "Equipment", description: "The load", type: "equipment", required: true },
      { id: "watts", name: "Power", description: "What it draws (W)", type: "number", required: true },
    ],
    i18n: {
      fr: {
        name: "Marche au soleil",
        description: "Demande à l'arbitre le surplus solaire pour un équipement.",
        slots: {
          equipment: { name: "Équipement", description: "La charge" },
          watts: { name: "Puissance", description: "Ce qu'elle consomme (W)" },
        },
      },
    },
    validate(params) {
      if (!params.equipment) throw new Error("equipment is required");
    },
    createInstance(params, ctx) {
      const id = String(params.equipment);
      const charger = ctx.equipmentManager.getByIdWithDetails(id)?.type === "ev_charger";
      const send = (alias, value) =>
        ctx.equipmentManager
          .executeOrder(id, alias, value)
          .catch((err) => ctx.logger.error({ err }, "Demo order failed"));
      const claim = ctx.helpers.energy.claimCapacity({
        equipmentId: id,
        ...(charger
          ? {
              modulation: { minW: 1380, maxW: 3680, stepW: 230 },
              onBudget: (watts) => void send("charge_current", Math.floor(watts / 230)),
            }
          : { watts: Number(params.watts) }),
        onGranted: () => {
          claimed?.reportNeed(true);
          void send("state", true);
          ctx.log("Surplus accordé");
        },
        onRevoked: (reason) => {
          void send("state", false);
          ctx.log(`Surplus retiré (${reason})`);
        },
      });
      const claimed = claim;
      claim.reportNeed(true);
      const tick = setInterval(() => claim.reportNeed(true), 10_000);
      return {
        stop() {
          clearInterval(tick);
          claim.release();
        },
      };
    },
  };
}
