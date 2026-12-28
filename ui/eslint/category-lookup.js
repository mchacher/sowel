/**
 * Spec 266 (#1623) — which reading or order speaks for a light or a relay is
 * decided once, in src/shared/binding-lookup.ts and light-modules.ts. A `.find`
 * on these categories picks its own answer when two points match, which is how
 * the page, the tile and the recipes came to disagree. Used by both ESLint
 * configurations (`no-restricted-syntax`).
 *
 * A place that asks something else disables the line, and says what it asks.
 */
const POINT = "/^(on_off_state|toggle_power|light_brightness|set_brightness)$/";

const LOOKUP =
  "CallExpression[callee.property.name=/^(find|filter|some|every|findIndex|findLast)$/] > .arguments";

/** `b.category`, `b?.category`, or the `category` a callback takes apart. */
const CATEGORY = ["property.name", "expression.property.name", "name"];

const selectors = CATEGORY.flatMap((path) => [
  `${LOOKUP} BinaryExpression[left.${path}='category'][right.value=${POINT}]`,
  `${LOOKUP} BinaryExpression[right.${path}='category'][left.value=${POINT}]`,
]);

export const noLocalCategoryLookup = {
  selector: `:matches(${selectors.join(", ")})`,
  message:
    "Which point answers is decided in src/shared: use findOrderByCategory / findDataByCategory (binding-lookup), or lightIsOn / switchSends / dimmerSends (light-modules). Spec 266.",
};
