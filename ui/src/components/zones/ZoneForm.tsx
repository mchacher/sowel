import { useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { ZoneWithChildren } from "../../types";
import { flattenZonesWithPath, type ZoneOption } from "../../lib/zone-path";
import { FIELD_LABEL } from "../ui/text-roles";
import { apiErrorText } from "../../lib/api-error";

interface ZoneFormProps {
  /** If provided, we're editing this zone. Otherwise creating a new one. */
  initial?: { name: string; description?: string; icon?: string };
  /** Available parent zones for the dropdown */
  parentZones: ZoneOption[];
  /** Pre-selected parent zone ID */
  defaultParentId?: string | null;
  onSubmit: (data: {
    name: string;
    parentId: string | null;
    icon?: string;
    description?: string;
  }) => Promise<void>;
  onClose: () => void;
  title: string;
}

export function ZoneForm({
  initial,
  parentZones,
  defaultParentId,
  onSubmit,
  onClose,
  title,
}: ZoneFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name ?? "");
  const [parentId, setParentId] = useState<string | null>(defaultParentId ?? null);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        name: name.trim(),
        parentId,
        description: description.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(apiErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/40 flex items-center justify-center z-50"
      onClick={onClose}
    >
      <div
        className="bg-surface rounded-lg w-full max-w-[440px] mx-4 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-light">
          <h2 className="text-lead font-semibold text-text">{title}</h2>
          <button
            onClick={onClose}
            className="text-text-tertiary hover:text-text-secondary transition-colors"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Name */}
          <div>
            <label className={FIELD_LABEL}>{t("zones.form.name")}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("zones.form.namePlaceholder")}
              className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none placeholder:text-text-tertiary focus:border-primary transition-colors duration-150"
              autoFocus
              maxLength={100}
            />
          </div>

          {/* Parent zone */}
          <div>
            <label className={FIELD_LABEL}>{t("zones.form.parent")}</label>
            <select
              value={parentId ?? ""}
              onChange={(e) => setParentId(e.target.value || null)}
              className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none focus:border-primary transition-colors duration-150"
            >
              <option value="">{t("zones.form.parentNone")}</option>
              {parentZones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.label}
                </option>
              ))}
            </select>
          </div>

          {/* Description */}
          <div>
            <label className={FIELD_LABEL}>
              {t("zones.form.description")}
              <span className="text-text-tertiary font-normal ml-1">({t("common.optional")})</span>
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Pièce principale, 35m²..."
              className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm outline-none placeholder:text-text-tertiary focus:border-primary transition-colors duration-150"
              maxLength={500}
            />
          </div>

          {/* Error */}
          {error && <p className="text-small text-error">{error}</p>}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-small font-medium text-text-secondary hover:text-text border border-border rounded-sm hover:bg-border-light transition-colors duration-150"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!name.trim() || saving}
              className="px-4 py-2 text-small font-medium text-white bg-primary-fill rounded-sm hover:bg-primary-fill-hover transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? t("common.saving") : initial ? t("common.save") : t("common.create")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Flatten the zone tree for the parent dropdown, labelling every zone with its
 *  disambiguating path (spec 139). `excludeId` drops that zone and its whole
 *  subtree — a zone cannot become its own descendant. Labels are computed on
 *  the full tree, so they stay stable regardless of the exclusion. An annex's
 *  zones are left out too (spec 230). */
// eslint-disable-next-line react-refresh/only-export-components -- utility co-located with ZoneForm
export function flattenZoneTree(zones: ZoneWithChildren[], excludeId?: string): ZoneOption[] {
  const excluded = new Set<string>();
  if (excludeId) {
    const collect = (z: ZoneWithChildren) => {
      excluded.add(z.id);
      z.children.forEach(collect);
    };
    const find = (nodes: ZoneWithChildren[]): ZoneWithChildren | null => {
      for (const z of nodes) {
        if (z.id === excludeId) return z;
        const found = find(z.children);
        if (found) return found;
      }
      return null;
    };
    const node = find(zones);
    if (node) collect(node);
  }
  // Spec 230 — an annex's zones take no zone of Sowel's: they are never a parent here.
  const collectAnnex = (nodes: ZoneWithChildren[]) => {
    for (const z of nodes) {
      if (z.annexId) excluded.add(z.id);
      collectAnnex(z.children);
    }
  };
  collectAnnex(zones);
  return flattenZonesWithPath(zones).filter((z) => !excluded.has(z.id));
}
