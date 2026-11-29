// #1343: no middle dot (U+00B7) and no em dash (U+2014) in what the interface
// shows. A separator reads as a comma, a colon, a line break or two elements;
// an em dash in a sentence becomes a colon, a comma or a full stop. The en dash
// with spaces (U+2013) stays allowed: it separates decimal numbers, where a
// French comma would be ambiguous, and marks an empty cell (lib/format EMPTY).
//
// Judged on every string literal, template chunk and JSX text. Comments are
// not nodes, so they stay free. The locale files have their own test
// (src/i18n/display-text.test.ts).

const FORBIDDEN = /[\u00b7\u2014]/;

const noDotDash = {
  meta: {
    type: "problem",
    docs: { description: "No middle dot or em dash in displayed text (#1343)" },
    schema: [],
    messages: {
      off: "No middle dot or em dash in displayed text (#1343): use a comma, a colon, a line break, two elements, or « – » next to decimals.",
    },
  },
  create(context) {
    function check(node, text) {
      if (FORBIDDEN.test(text)) context.report({ node, messageId: "off" });
    }
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};

export default { rules: { "no-dot-dash": noDotDash } };
