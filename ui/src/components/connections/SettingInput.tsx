import { useTranslation } from "react-i18next";
import { ToggleField } from "../services/ServiceForm";
import { inputBadCls, inputCls, labelCls } from "../shared-access/ui";
import type { Field, FieldProblem } from "./catalog";
import { problemText } from "./texts";

/** One setting of an integration, worded by its declaration. */
export function SettingInput({
  field,
  value,
  onChange,
  problem,
  stored = false,
}: {
  field: Field;
  value: string;
  onChange: (value: string) => void;
  problem?: FieldProblem | null;
  /** A password already kept by Sowel: left empty, it stays. */
  stored?: boolean;
}) {
  const { t } = useTranslation();
  const id = `setting-${field.key}`;
  if (field.type === "boolean") {
    return (
      <ToggleField
        label={field.label}
        help={field.help}
        checked={value === "true"}
        onChange={(on) => onChange(String(on))}
      />
    );
  }
  const text = problem ? problemText(problem, t) : field.help;
  return (
    <div>
      <label htmlFor={id} className={labelCls}>
        {field.unit
          ? t("connections.form.unit", { label: field.label, unit: field.unit })
          : field.label}
        {!field.required && ` ${t("connections.form.optional")}`}
      </label>
      <input
        id={id}
        type={field.type === "password" ? "password" : "text"}
        inputMode={field.type === "number" ? "decimal" : undefined}
        autoComplete={field.type === "password" ? "new-password" : "off"}
        placeholder={stored ? t("connections.form.unchanged") : field.placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={text ? `${id}-text` : undefined}
        className={`w-full ${problem ? inputBadCls : inputCls}`}
      />
      {text && (
        <p
          id={`${id}-text`}
          className={`text-caption mt-1 ${problem ? "text-error" : "text-text-tertiary"}`}
        >
          {text}
        </p>
      )}
    </div>
  );
}
