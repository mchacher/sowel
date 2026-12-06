import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, ExternalLink, Loader2, Plus, Router } from "lucide-react";
import { attachAnnex, removeAnnex, updateAnnex } from "../api";
import type { Annex, AnnexStatus } from "../types";
import { useAnnexes } from "../store/useAnnexes";
import { useZones } from "../store/useZones";
import { flattenZonesWithPath } from "../lib/zone-path";
import { annexDetailText, annexErrorText } from "../lib/annex-text";
import { activeModeNames } from "../lib/annex-automations";
import { soliteUpdatePage } from "../lib/annex-updates";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { DiscoveredBoxes } from "../components/annexes/DiscoveredBoxes";
// The dialog and the button classes of the shared-access screens are Sowel's
// plain form kit (modal shell, primary, secondary, danger); reused as they are.
import {
  Dialog,
  Refusal,
  btnDanger,
  btnPrimary,
  btnSecondary,
  inputCls,
  labelCls,
} from "../components/shared-access/ui";

/**
 * Spec 230 — Administration, « Annexes »: the Solite boxes attached to this
 * Sowel, whether each link is up, and the attach, change and remove forms.
 */
export function AnnexesPage() {
  const { t } = useTranslation();
  const annexes = useAnnexes((s) => s.annexes);
  const loaded = useAnnexes((s) => s.loaded);
  const error = useAnnexes((s) => s.error);
  const refresh = useAnnexes((s) => s.refresh);
  const fetchZones = useZones((s) => s.fetchZones);
  const [dialog, setDialog] = useState<
    | { kind: "add" }
    | { kind: "change"; annex: Annex }
    | { kind: "reattach"; annex: Annex }
    | { kind: "remove"; annex: Annex }
    | null
  >(null);

  useEffect(() => {
    void refresh();
    void fetchZones();
  }, [refresh, fetchZones]);

  return (
    <div className="p-4 sm:p-6">
      <div className="flex items-center gap-3 lg:mb-5 mb-3">
        <h1 className={TOP_LEVEL_H1}>{t("annexes.title")}</h1>
        {annexes.length > 0 && (
          <button
            type="button"
            className={`${btnPrimary} inline-flex items-center gap-1 ml-auto`}
            onClick={() => setDialog({ kind: "add" })}
          >
            <Plus size={14} strokeWidth={1.5} />
            {t("annexes.add")}
          </button>
        )}
      </div>
      <p className="text-small text-text-secondary mb-4 max-w-[720px]">{t("annexes.intro")}</p>

      {!loaded ? (
        <Loader2 size={20} className="animate-spin text-text-tertiary" />
      ) : error && annexes.length === 0 ? (
        <div className="flex items-center gap-3 flex-wrap">
          <p className="text-small text-text-secondary">{error}</p>
          <button type="button" className={btnSecondary} onClick={() => void refresh()}>
            {t("common.retry")}
          </button>
        </div>
      ) : annexes.length === 0 ? (
        <div className="card p-5 text-center max-w-[720px]">
          <p className="text-small text-text-secondary mb-3">{t("annexes.empty")}</p>
          <button
            type="button"
            className={`${btnPrimary} inline-flex items-center gap-1`}
            onClick={() => setDialog({ kind: "add" })}
          >
            <Plus size={14} strokeWidth={1.5} />
            {t("annexes.add")}
          </button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2 max-w-[720px]">
          {annexes.map((annex) => (
            <AnnexCard
              key={annex.id}
              annex={annex}
              onChange={() => setDialog({ kind: "change", annex })}
              onReattach={() => setDialog({ kind: "reattach", annex })}
              onRemove={() => setDialog({ kind: "remove", annex })}
            />
          ))}
        </ul>
      )}

      {dialog?.kind === "add" && <AttachDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "reattach" && (
        <AttachDialog annex={dialog.annex} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "change" && (
        <ChangeDialog annex={dialog.annex} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "remove" && (
        <RemoveDialog annex={dialog.annex} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

const STATUS_STYLE: Record<AnnexStatus, { dot: string; text: string }> = {
  connected: { dot: "bg-success", text: "text-success" },
  connecting: { dot: "bg-text-tertiary", text: "text-text-secondary" },
  unreachable: { dot: "bg-warning", text: "text-warning-ink" },
  detached: { dot: "bg-error", text: "text-error" },
};

function AnnexCard({
  annex,
  onChange,
  onReattach,
  onRemove,
}: {
  annex: Annex;
  onChange: () => void;
  onReattach: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const tree = useZones((s) => s.tree);
  const parent = useMemo(
    () => flattenZonesWithPath(tree).find((z) => z.id === annex.parentZoneId),
    [tree, annex.parentZoneId],
  );
  // Spec 230 — a box in safe mode keeps its link, its engine is stopped.
  const safeMode = annex.status === "connected" && annex.boxMode === "safe";
  const style = safeMode ? STATUS_STYLE.unreachable : STATUS_STYLE[annex.status];
  // Spec 230 (FR12) — the box's own modes, not Sowel's: shown here only.
  const automations = useAnnexes((s) => s.automations[annex.id]);
  const fetchAutomations = useAnnexes((s) => s.fetchAutomations);
  useEffect(() => {
    void fetchAutomations(annex.id);
  }, [annex.id, fetchAutomations]);
  const activeModes = activeModeNames(automations);
  return (
    <li className="card px-4 py-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 bg-border-light rounded-md flex items-center justify-center shrink-0">
          <Router size={18} strokeWidth={1.5} className="text-text-secondary" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-body font-semibold text-text truncate">{annex.name}</span>
            {annex.version && (
              <span className="text-micro px-1.5 py-0.5 bg-border-light rounded-sm text-text-tertiary font-mono shrink-0">
                {annex.version}
              </span>
            )}
          </div>
          <span className={`inline-flex items-center gap-1.5 text-caption ${style.text} mt-0.5`}>
            <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
            {safeMode ? t("annexes.status.connectedSafeMode") : t(`annexes.status.${annex.status}`)}
          </span>
          {safeMode && (
            <p className="text-caption text-text-secondary mt-0.5">
              {t("annexes.detail.safeMode")}
            </p>
          )}
          {annex.statusDetail && (
            <p className="text-caption text-text-secondary mt-0.5">
              {annexDetailText(annex.statusDetail, t)}
            </p>
          )}
          <AnnexUpdatesLines annex={annex} />
          <p className="text-caption text-text-tertiary mt-1 break-all">
            <span className="font-mono">{annex.boxName}</span>
            {", "}
            <span className="font-mono">{annex.address}</span>
          </p>
          {parent && (
            <p className="text-caption text-text-tertiary">
              {t("annexes.parentZone")}
              {t("common.colon")}
              {parent.label}
            </p>
          )}
          {activeModes.length > 0 && (
            <p className="text-caption text-text-secondary mt-1">
              {t("annexes.card.activeModes", {
                count: activeModes.length,
                modes: activeModes.join(", "),
              })}
            </p>
          )}
          {/* Spec 230 — the box's main meter takes no slot of the house's own. */}
          {annex.retypedMeters && annex.retypedMeters.length > 0 && (
            <p className="text-caption text-text-tertiary mt-1">
              {t("annexes.card.retypedMeters", {
                count: annex.retypedMeters.length,
                names: annex.retypedMeters.join(", "),
              })}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap mt-3 sm:pl-12">
        {annex.status === "detached" && (
          <button type="button" className={btnPrimary} onClick={onReattach}>
            {t("annexes.reattach")}
          </button>
        )}
        <a
          href={annex.address}
          target="_blank"
          rel="noopener noreferrer"
          className={`${btnSecondary} inline-flex items-center gap-1`}
        >
          <ExternalLink size={14} strokeWidth={1.5} />
          {t("annexes.openBox")}
        </a>
        <button type="button" className={btnSecondary} onClick={onChange}>
          {t("annexes.change")}
        </button>
        <button type="button" className={btnDanger} onClick={onRemove}>
          {t("annexes.remove")}
        </button>
      </div>
    </li>
  );
}

function ZoneSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const tree = useZones((s) => s.tree);
  const options = useMemo(() => flattenZonesWithPath(tree), [tree]);
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputCls} w-full`}
    >
      {options.map((z) => (
        <option key={z.id} value={z.id}>
          {z.label}
        </option>
      ))}
    </select>
  );
}

/** « Add an annex », or « Attach again » for a detached one (a new code only). */
function AttachDialog({ annex, onClose }: { annex?: Annex; onClose: () => void }) {
  const { t } = useTranslation();
  const tree = useZones((s) => s.tree);
  const upsert = useAnnexes((s) => s.upsert);
  const [address, setAddress] = useState(annex?.address ?? "");
  const [code, setCode] = useState("");
  const [name, setName] = useState(annex?.name ?? "");
  const [parentZoneId, setParentZoneId] = useState(annex?.parentZoneId ?? tree[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zoneId = parentZoneId || tree[0]?.id || "";
  const valid =
    address.trim() !== "" && /^\d{6}$/.test(code) && name.trim() !== "" && zoneId !== "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await attachAnnex({
        address: address.trim(),
        code,
        name: name.trim(),
        parentZoneId: zoneId,
      });
      upsert(saved);
      onClose();
    } catch (err) {
      setError(annexErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={annex ? t("annexes.reattachTitle") : t("annexes.add")} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="text-caption text-text-secondary">{t("annexes.form.help")}</p>
        {/* Spec 230 (FR13) — only for a new annex: « Attach again » keeps its address. */}
        {!annex && <DiscoveredBoxes selected={address} onPick={setAddress} />}
        <div>
          <label className={labelCls} htmlFor="annex-address">
            {t("annexes.form.address")}
          </label>
          <input
            id="annex-address"
            className={`${inputCls} w-full font-mono`}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="192.168.1.42"
            autoComplete="off"
            spellCheck={false}
            autoFocus={!annex}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="annex-code">
            {t("annexes.form.code")}
          </label>
          <input
            id="annex-code"
            className={`${inputCls} w-full font-mono tabular-nums tracking-widest`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            autoFocus={!!annex}
          />
        </div>
        {!annex && (
          <>
            <div>
              <label className={labelCls} htmlFor="annex-name">
                {t("annexes.form.name")}
              </label>
              <input
                id="annex-name"
                className={`${inputCls} w-full`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={64}
                placeholder={t("annexes.form.namePlaceholder")}
              />
            </div>
            <div>
              <label className={labelCls}>{t("annexes.form.parentZone")}</label>
              <ZoneSelect value={zoneId} onChange={setParentZoneId} />
              <p className="text-caption text-text-tertiary mt-1">
                {t("annexes.form.parentZoneHelp")}
              </p>
            </div>
          </>
        )}
        {error && <Refusal>{error}</Refusal>}
        <div className="flex justify-end gap-2 mt-1">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            className={`${btnPrimary} inline-flex items-center gap-1`}
            disabled={!valid || busy}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {t("annexes.form.attach")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ChangeDialog({ annex, onClose }: { annex: Annex; onClose: () => void }) {
  const { t } = useTranslation();
  const upsert = useAnnexes((s) => s.upsert);
  const [address, setAddress] = useState(annex.address);
  const [name, setName] = useState(annex.name);
  const [parentZoneId, setParentZoneId] = useState(annex.parentZoneId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = address.trim() !== "" && name.trim() !== "";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body: { address?: string; name?: string; parentZoneId?: string } = {};
      if (address.trim() !== annex.address) body.address = address.trim();
      if (name.trim() !== annex.name) body.name = name.trim();
      if (parentZoneId !== annex.parentZoneId) body.parentZoneId = parentZoneId;
      if (Object.keys(body).length > 0) upsert(await updateAnnex(annex.id, body));
      onClose();
    } catch (err) {
      setError(annexErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={t("annexes.changeTitle", { name: annex.name })} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label className={labelCls} htmlFor="annex-name">
            {t("annexes.form.name")}
          </label>
          <input
            id="annex-name"
            className={`${inputCls} w-full`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="annex-address">
            {t("annexes.form.address")}
          </label>
          <input
            id="annex-address"
            className={`${inputCls} w-full font-mono`}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div>
          <label className={labelCls}>{t("annexes.form.parentZone")}</label>
          <ZoneSelect value={parentZoneId} onChange={setParentZoneId} />
        </div>
        {error && <Refusal>{error}</Refusal>}
        <div className="flex justify-end gap-2 mt-1">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className={btnPrimary} disabled={!valid || busy}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveDialog({ annex, onClose }: { annex: Annex; onClose: () => void }) {
  const { t } = useTranslation();
  const remove = useAnnexes((s) => s.remove);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await removeAnnex(annex.id);
      remove(annex.id);
      onClose();
    } catch (err) {
      setError(annexErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("annexes.removeTitle", { name: annex.name })} onClose={onClose}>
      <p className="text-small text-text-secondary">{t("annexes.removeConfirm")}</p>
      {error && <Refusal>{error}</Refusal>}
      <div className="flex justify-end gap-2 mt-4">
        <button type="button" className={btnSecondary} onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className={`${btnDanger} inline-flex items-center gap-1`}
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {t("annexes.remove")}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * #1377 — what the Solite has to update, from its last reads: its software and
 * its recipes, with a link to Solite, where they are installed.
 */
function AnnexUpdatesLines({ annex }: { annex: Annex }) {
  const { t } = useTranslation();
  const software = annex.updates?.software ?? null;
  const recipes = annex.updates?.recipes.length ?? 0;
  if (!software && recipes === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-0.5">
      {software && (
        <p className="inline-flex items-center gap-1.5 text-caption font-medium text-warning-ink">
          <ArrowUpCircle size={12} strokeWidth={1.5} aria-hidden="true" />
          {t("annexes.updates.software", { version: software.latest })}
        </p>
      )}
      {recipes > 0 && (
        <p className="inline-flex items-center gap-1.5 text-caption font-medium text-warning-ink">
          <ArrowUpCircle size={12} strokeWidth={1.5} aria-hidden="true" />
          {t("annexes.updates.recipes", { count: recipes })}
        </p>
      )}
      <a
        href={soliteUpdatePage(annex, software ? "software" : "recipes")}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-caption font-medium text-primary hover:underline self-start"
      >
        {t("annexes.updates.open")}
        <ExternalLink size={12} strokeWidth={1.5} aria-hidden="true" />
      </a>
    </div>
  );
}
