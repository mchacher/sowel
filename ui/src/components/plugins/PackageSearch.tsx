import { useTranslation } from "react-i18next";
import { Search, SearchX, X } from "lucide-react";

/** The search field of the Plugins and Recipes pages (spec 137). */
export function PackageSearch({
  value,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={`relative ${className}`}>
      <Search
        size={15}
        strokeWidth={1.5}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary pointer-events-none"
      />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        className="w-full pl-9 pr-9 py-2 text-small text-text border border-border bg-surface rounded-sm placeholder:text-text-tertiary focus:outline-none focus:border-primary transition-colors"
      />
      {value.trim().length > 0 && (
        <button
          type="button"
          onClick={() => onChange("")}
          title={t("common.clear")}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-text-tertiary hover:text-text rounded-sm transition-colors cursor-pointer"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}

export function NoSearchResults({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="text-center py-16 text-text-tertiary text-body">
      <SearchX size={40} strokeWidth={1} className="mx-auto mb-3 text-text-tertiary/50" />
      {text}
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}
