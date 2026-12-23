import { useTranslation } from "react-i18next";
import type { RecipeUsage } from "../../lib/recipe-house";

/** The state of a recipe across the house (spec 242). */
export function RecipeStateLabel({ usage }: { usage: RecipeUsage }) {
  const { t } = useTranslation();
  if (usage.state === "active") {
    return (
      <span className="text-caption font-medium text-success whitespace-nowrap">
        {t("recipes.house.active", { count: usage.active })}
      </span>
    );
  }
  return (
    <span
      className={`text-caption font-medium rounded-full px-2 py-0.5 whitespace-nowrap ${
        usage.state === "unused"
          ? "bg-primary-light text-primary"
          : "bg-border-light text-text-secondary"
      }`}
    >
      {t(`recipes.house.state.${usage.state}`)}
    </span>
  );
}
