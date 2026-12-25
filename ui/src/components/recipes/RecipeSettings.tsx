import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Check, Copy, Loader2, Trash2, X } from "lucide-react";
import { useIsMobile } from "../../hooks/useIsMobile";
import { apiErrorText } from "../../lib/api-error";
import { recipeGroupLabel, recipeName, recipeSlotName } from "../../lib/recipe-i18n";
import { useRecipes } from "../../store/useRecipes";
import type { RecipeInfo, RecipeInstance } from "../../types";
import { btnPrimary, btnSecondary } from "../ui/buttons";
import { RecipeForm } from "./RecipeForm";
import { RecipeIconTile } from "./RecipeIconTile";
import { useRecipeForm } from "./useRecipeForm";

/**
 * A recipe instance's settings (spec 198): a 720 px dialog on a computer, a
 * full-screen page on a phone. The fields are those of the activation form
 * (`RecipeForm`, spec 254); with more than two sections, a rail on the left
 * lists them.
 */
export function RecipeSettings({
  instance,
  recipe,
  zoneId,
  context,
  alarm,
  onClose,
  onDuplicate,
  onDelete,
  deleting,
  returnFocus,
}: {
  instance: RecipeInstance;
  recipe: RecipeInfo;
  zoneId: string;
  /** The instance's second line, to name it under the title. */
  context: string;
  alarm: boolean;
  onClose: () => void;
  /** Absent where the page does not offer them (the recipe's own page). */
  onDuplicate?: () => void;
  onDelete?: () => void;
  deleting?: boolean;
  /** Where focus goes back on close: the row's opener (the « Réglages » button is gone). */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("fr") ? "fr" : "en";
  const isMobile = useIsMobile();
  const updateInstance = useRecipes((s) => s.updateInstance);
  const form = useRecipeForm({ recipe, zoneId, instance });
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [activeSection, setActiveSection] = useState<string | null>(null);

  // A modal (PluginDetailSheet pattern): focus moves in, Tab stays in, Escape
  // closes, and focus goes back to the row on close.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.focus();
    const back = returnFocus?.current;
    return () => back?.focus?.();
  }, [returnFocus]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // A press that starts inside the dialog and ends on the backdrop (a text
  // selection dragged out) must not close it and drop the edits.
  const pressedOnBackdrop = useRef(false);

  const handleSave = async () => {
    const { payload, offScreen } = form.check();
    setEditError(
      offScreen ? t("recipes.slotRequired", { name: recipeSlotName(recipe, offScreen, lang) }) : "",
    );
    if (!payload) return;
    setSaving(true);
    try {
      await updateInstance(instance.id, payload);
      onClose();
    } catch (err) {
      setEditError(apiErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  const sections = form.sections.map((section) => ({
    key: section.key,
    kind: section.kind,
    label:
      section.kind === "group"
        ? recipeGroupLabel(recipe, section.key, lang)
        : t(section.kind === "advanced" ? "recipes.house.advanced" : "recipes.settingsGeneral"),
    changed: section.slots.some((s) => form.isShown(s) && form.isChanged(s)),
  }));
  const showRail = !isMobile && sections.length > 2;
  const hasChanges = form.changedCount > 0;

  const goTo = (key: string) => {
    setActiveSection(key);
    form.setPicking(null);
    if (key === "advanced") form.setAdvancedOpen(true);
    // Once the form is back in place of a list, or the section unfolded.
    requestAnimationFrame(() =>
      document
        .getElementById(form.sectionDomId(key))
        ?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  };

  const fields = <RecipeForm form={form} lang={lang} />;

  const name = recipeName(recipe, lang);
  const saveButton = (
    <button
      type="button"
      onClick={handleSave}
      disabled={saving || !(hasChanges || form.hasUnsavedDefault)}
      className={btnPrimary}
    >
      {saving ? (
        <Loader2 size={12} className="animate-spin" />
      ) : (
        <Check size={12} strokeWidth={1.5} aria-hidden="true" />
      )}
      {t("common.save")}
    </button>
  );
  const cancelButton = (
    <button type="button" onClick={onClose} className={btnSecondary}>
      {t("common.cancel")}
    </button>
  );
  const subtitle: ReactNode = (
    <span className={alarm ? "text-error" : ""}>{context ? `${name}, ${context}` : name}</span>
  );

  if (isMobile) {
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("recipes.settingsOf", { name })}
        ref={panelRef}
        tabIndex={-1}
        className="fixed inset-0 z-50 bg-surface flex flex-col pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] focus:outline-none"
      >
        <div className="grid grid-cols-[44px_1fr_44px] items-center border-b border-border-light pt-[env(safe-area-inset-top)]">
          <button
            type="button"
            // From a list, back to the form: leaving would drop the edits.
            onClick={() => (form.picking ? form.setPicking(null) : onClose())}
            aria-label={t("common.back")}
            className="w-11 h-11 flex items-center justify-center text-primary"
          >
            <ArrowLeft size={20} strokeWidth={1.5} />
          </button>
          <div className="text-center min-w-0 py-2">
            <h2 className="text-lead font-semibold text-text">{t("recipes.settings")}</h2>
            <p className="text-caption text-text-secondary truncate">{subtitle}</p>
          </div>
          <span />
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4">{fields}</div>
        {editError && (
          <p role="alert" className="text-small text-error px-4 pt-2 border-t border-border-light">
            {editError}
          </p>
        )}
        <div className="grid grid-cols-2 gap-2.5 border-t border-border-light px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] [&>button]:min-h-11 [&>button]:text-body">
          {cancelButton}
          {saveButton}
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      data-testid="recipe-settings-backdrop"
      onMouseDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOnBackdrop.current && e.target === e.currentTarget) onClose();
        pressedOnBackdrop.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("recipes.settingsOf", { name })}
        ref={panelRef}
        tabIndex={-1}
        className="bg-surface rounded-lg shadow-lg w-full max-w-[720px] max-h-[min(720px,100%)] flex flex-col overflow-hidden focus:outline-none"
      >
        <div className="grid grid-cols-[36px_1fr_auto] gap-x-3 items-center px-5 py-4 border-b border-border-light">
          <RecipeIconTile
            icon={recipe.icon}
            enabled={instance.enabled}
            alarm={alarm}
            className="row-span-2"
          />
          <h2 className="text-lead font-semibold text-text">{t("recipes.settings")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="row-span-2 w-8 h-8 rounded-sm flex items-center justify-center text-text-tertiary hover:text-text hover:bg-border-light/60 transition-colors duration-150"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
          <p className="text-small text-text-secondary truncate min-w-0">{subtitle}</p>
        </div>
        <div
          className={`flex-1 min-h-0 grid ${showRail ? "grid-cols-[168px_1fr]" : "grid-cols-1"}`}
        >
          {showRail && (
            <nav
              aria-label={t("recipes.settingsSections")}
              className="border-r border-border-light p-2 overflow-y-auto flex flex-col gap-0.5"
            >
              {sections.map((sec) => (
                <button
                  key={sec.key}
                  type="button"
                  onClick={() => goTo(sec.key)}
                  aria-current={activeSection === sec.key ? "true" : undefined}
                  className={`flex items-center justify-between gap-2 text-left text-small px-2.5 py-1.5 rounded-sm transition-colors duration-150 ${
                    activeSection === sec.key
                      ? "bg-primary-light text-primary font-medium"
                      : "text-text-secondary hover:bg-border-light/40"
                  }`}
                >
                  <span className="truncate">{sec.label}</span>
                  {sec.changed && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0"
                      role="img"
                      aria-label={t("recipes.settingsChanged")}
                    />
                  )}
                </button>
              ))}
            </nav>
          )}
          <div className="overflow-y-auto px-5 py-4 min-h-0">{fields}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-border-light">
          {/* Duplicate / delete: config and destructive, desktop only, away from Save. */}
          {onDuplicate && (
            <button
              type="button"
              onClick={onDuplicate}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-caption font-medium text-text-secondary rounded-sm hover:text-primary hover:bg-primary/5 transition-colors duration-150"
            >
              <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
              {t("recipes.duplicateAction")}
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-caption font-medium text-error rounded-sm hover:bg-error/5 transition-colors duration-150 disabled:opacity-50"
            >
              <Trash2 size={12} strokeWidth={1.5} aria-hidden="true" />
              {t("common.delete")}
            </button>
          )}
          <span className="flex-1" />
          {editError ? (
            <span role="alert" className="text-caption text-error">
              {editError}
            </span>
          ) : (
            <span className="text-caption text-text-tertiary">
              {hasChanges
                ? t("recipes.settingsChangeCount", { count: form.changedCount })
                : t("recipes.settingsNoChange")}
            </span>
          )}
          {cancelButton}
          {saveButton}
        </div>
      </div>
    </div>,
    document.body,
  );
}
