import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderGit2, Loader2, Plus, X } from "lucide-react";
import { addPluginSource, removePluginSource } from "../../api";
import type { PluginSource, SourceReleaseStatus } from "../../types";
import { btnSecondary } from "../ui/buttons";

/** Why a source shows no version: only GitHub's own answer means "no release" (#1686). */
const NO_VERSION_REASON: Record<Exclude<SourceReleaseStatus, "available">, string> = {
  none: "plugins.sources.noRelease",
  no_package: "plugins.sources.noPackage",
  unavailable: "plugins.sources.checkFailed",
  not_checked: "plugins.sources.notChecked",
};

/** The user's own GitHub repositories (spec 136), on the Plugins and Recipes pages. */
export function PersonalSourcesSection({
  sources,
  onRefresh,
}: {
  sources: PluginSource[];
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const [repoInput, setRepoInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const repo = repoInput.trim();
    if (!repo || adding) return;
    setAdding(true);
    setError(null);
    try {
      await addPluginSource(repo);
      setRepoInput("");
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <section className="card">
      {/* Header */}
      <div className="flex items-start gap-2.5 px-4 py-3">
        <FolderGit2 size={16} strokeWidth={1.5} className="text-text-secondary mt-0.5 shrink-0" />
        <div className="min-w-0">
          <h2 className="text-small font-semibold text-text">{t("plugins.sources.title")}</h2>
          <p className="text-caption text-text-secondary mt-0.5">{t("plugins.sources.subtitle")}</p>
        </div>
      </div>

      {/* Source list */}
      {sources.length > 0 && (
        <ul className="border-t border-border-light divide-y divide-border-light">
          {sources.map((source) => (
            <SourceRow key={source.repo} source={source} onRefresh={onRefresh} />
          ))}
        </ul>
      )}

      {/* Add form */}
      <form
        onSubmit={handleAdd}
        className="flex items-center gap-2 px-4 py-3 border-t border-border-light"
      >
        <input
          value={repoInput}
          onChange={(e) => {
            setRepoInput(e.target.value);
            setError(null);
          }}
          placeholder={t("plugins.sources.placeholder")}
          spellCheck={false}
          autoCapitalize="none"
          className="flex-1 min-w-0 px-3 py-1.5 text-small font-mono text-text bg-background border border-border rounded-sm placeholder:text-text-tertiary placeholder:font-mono focus:outline-none focus:border-primary transition-colors"
        />
        <button
          type="submit"
          disabled={adding || !repoInput.trim()}
          className={`${btnSecondary} shrink-0`}
        >
          {adding ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Plus size={14} strokeWidth={2} />
          )}
          {t("plugins.sources.add")}
        </button>
      </form>
      {error && <p className="px-4 pb-3 -mt-1 text-caption text-error">{error}</p>}
    </section>
  );
}

function SourceRow({ source, onRefresh }: { source: PluginSource; onRefresh: () => void }) {
  const { t } = useTranslation();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const { latestVersion, releaseStatus } = source;

  const handleRemove = async () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    setRemoving(true);
    try {
      await removePluginSource(source.repo);
      onRefresh();
    } catch {
      // ignore
    } finally {
      setRemoving(false);
      setConfirmRemove(false);
    }
  };

  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      {/* On a phone the reason goes under the name, which it would otherwise cut. */}
      <div className="flex-1 min-w-0 sm:flex sm:items-center sm:gap-3">
        <span className="block sm:flex-1 min-w-0 text-small font-mono text-text truncate">
          {source.repo}
        </span>
        {!latestVersion && releaseStatus !== "available" && (
          <span className="block text-micro text-text-tertiary sm:shrink-0">
            {t(NO_VERSION_REASON[releaseStatus])}
          </span>
        )}
      </div>
      {latestVersion && (
        <span className="text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary font-mono shrink-0">
          {latestVersion}
        </span>
      )}
      <button
        onClick={handleRemove}
        onBlur={() => setConfirmRemove(false)}
        disabled={removing}
        title={t("plugins.sources.removeHint")}
        className={`
          flex items-center gap-1 rounded-sm transition-colors cursor-pointer disabled:opacity-50 shrink-0
          ${
            confirmRemove
              ? "text-error bg-error/10 px-2 py-1 text-caption font-medium"
              : "p-1.5 text-text-tertiary hover:bg-border-light hover:text-error"
          }
        `}
      >
        {removing ? (
          <Loader2 size={14} className="animate-spin" />
        ) : confirmRemove ? (
          t("plugins.sources.removeConfirm")
        ) : (
          <X size={14} />
        )}
      </button>
    </li>
  );
}
