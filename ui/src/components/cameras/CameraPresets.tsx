import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Bookmark, BookmarkPlus, X } from "lucide-react";
import { PRESET_NAME_MAX, presetNameValid, type CameraPreset } from "../../lib/camera-move";
import { btnSecondarySm } from "../ui/buttons";

interface CameraPresetsProps {
  presets: readonly CameraPreset[];
  busy: boolean;
  onGo: (id: string) => void;
  /** Present when the camera can save its current view. */
  onSave?: (name: string) => void;
  /** Present when the camera can delete a saved position. */
  onDelete?: (id: string) => void;
}

/**
 * Spec 261 — the camera's saved positions under its picture: a press goes
 * there; the current view can be saved under a name, a position deleted.
 */
export function CameraPresets({ presets, busy, onGo, onSave, onDelete }: CameraPresetsProps) {
  const { t } = useTranslation();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);

  const label = (p: CameraPreset) => p.name || t("cameras.presets.unnamed", { id: p.id });

  const save = () => {
    if (!onSave || !presetNameValid(name)) return;
    onSave(name.trim());
    setNaming(false);
    setName("");
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-small font-medium text-text-secondary flex items-center gap-1.5">
          <Bookmark size={14} strokeWidth={1.5} className="text-text-tertiary" />
          {t("cameras.presets.title")}
        </h4>
        {onDelete && presets.length > 0 && (
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="text-caption font-medium text-primary hover:underline"
          >
            {editing ? t("cameras.presets.done") : t("common.edit")}
          </button>
        )}
      </div>

      {presets.length === 0 ? (
        <p className="text-small text-text-tertiary">{t("cameras.presets.none")}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <span key={p.id} className="inline-flex items-center">
              <button
                type="button"
                disabled={busy}
                onClick={() => onGo(p.id)}
                className={`${btnSecondarySm} min-h-11 sm:min-h-8 disabled:opacity-50`}
              >
                {label(p)}
              </button>
              {editing && onDelete && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t("cameras.presets.confirmDelete", { name: label(p) }))) {
                      onDelete(p.id);
                    }
                  }}
                  aria-label={t("cameras.presets.delete", { name: label(p) })}
                  className="ml-1 flex items-center justify-center w-11 h-11 sm:w-8 sm:h-8 rounded-full text-error hover:bg-error/10 disabled:opacity-50"
                >
                  <X size={16} strokeWidth={2} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {onSave &&
        (naming ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              autoFocus
              value={name}
              maxLength={PRESET_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              aria-label={t("cameras.presets.name")}
              placeholder={t("cameras.presets.name")}
              className="flex-1 min-w-40 bg-bg border border-border rounded-sm px-2 py-1.5 text-small"
            />
            <button
              type="submit"
              disabled={busy || !presetNameValid(name)}
              className={`${btnSecondarySm} disabled:opacity-50`}
            >
              {t("common.save")}
            </button>
            <button
              type="button"
              onClick={() => {
                setNaming(false);
                setName("");
              }}
              className="text-caption font-medium text-text-secondary hover:underline"
            >
              {t("common.cancel")}
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setNaming(true)}
            className={`${btnSecondarySm} disabled:opacity-50`}
          >
            <BookmarkPlus size={14} strokeWidth={1.5} />
            {t("cameras.presets.save")}
          </button>
        ))}
    </div>
  );
}
