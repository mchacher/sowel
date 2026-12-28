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

const side = (category, value) =>
  "CallExpression[callee.property.name=/^(find|filter|some|findIndex|findLast)$/] > .arguments " +
  `BinaryExpression[${category}.property.name='category'][${value}.value=${POINT}]`;

export const noLocalCategoryLookup = {
  selector: `:matches(${side("left", "right")}, ${side("right", "left")})`,
  message:
    "Which point answers is decided in src/shared: use findOrderByCategory / findDataByCategory (binding-lookup), or lightIsOn / switchSends / dimmerSends (light-modules). Spec 266.",
};
