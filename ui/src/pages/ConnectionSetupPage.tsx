import "../i18n/services";
import "../i18n/connections";
import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ChevronDown, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { getSetup, startSetup } from "../api/connections";
import type { SetupRequest } from "../types";
import { showProblem } from "../lib/show-problem";
import { useServices } from "../store/useServices";
import { PluginIcon } from "../components/plugins/PluginIcon";
import { CommunityConfirmModal } from "../components/plugins/CommunityConfirm";
import { usePackageInstall } from "../components/plugins/usePackageInstall";
import { btnLink, Notice } from "../components/services/ServiceBits";
import { btnPrimary, btnSecondary, Refusal } from "../components/shared-access/ui";
import { SubPage } from "../components/connections/bits";
import {
  fieldProblem,
  type Entry,
  type Field,
  type FieldProblem,
} from "../components/connections/catalog";
import { isUnfinished } from "../components/connections/faults";
import { NeedsFields } from "../components/connections/NeedsFields";
import { choicesOf, currentChoices } from "../components/connections/needs";
import { addPath, CATALOGUE, integrationPath } from "../components/connections/paths";
import { SettingInput } from "../components/connections/SettingInput";
import { SetupProgress } from "../components/connections/SetupProgress";
import {
  communityOwner,
  isSetupRunning,
  nameOf,
  refusalText,
  refusedFields,
  without,
} from "../components/connections/texts";
import { reloadHouse } from "../components/connections/house-store";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";
import { useNeedsForm } from "../components/connections/useNeedsForm";

/** Spec 243 (FR5) — one form adds an integration with the services it needs. */
export function ConnectionSetupPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const { house, error } = useHouse();
  const entry = house?.entries.find((e) => e.id === id);
  const asked = house?.opened?.integrationId === id ? house.opened.request : undefined;
  return (
    <SubPage
      back={{ to: CATALOGUE, label: t("connections.catalogue.title") }}
      ready={house !== null}
      error={error}
    >
      {house && entry ? (
        // Read again with what was asked, once it is known: the page was reloaded.
        <SetupForm key={asked ? `${id} again` : id} entry={entry} house={house} asked={asked} />
      ) : (
        <Notice
          kind="info"
          title={t("connections.setup.unknown")}
          actions={
            <Link to={CATALOGUE} className={btnPrimary}>
              {t("connections.catalogue.title")}
            </Link>
          }
        />
      )}
    </SubPage>
  );
}

function SetupForm({
  entry,
  house,
  asked,
}: {
  entry: Entry;
  house: ConnectionsHouse;
  /** What was asked of the setup in progress, or that stopped. */
  asked?: SetupRequest;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id, name, requires } = entry;
  const integration = house.integrations.find((i) => i.id === id);
  const { setup } = house;
  const job = setup?.integrationId === id ? setup : null;
  const other = setup?.status === "running" && !job ? setup : null;

  const filled = new Set(requires.flatMap((r) => Object.values(r.settings)));
  const fields = entry.fields.filter((f) => !filled.has(f.key));
  const saved = integration?.settingValues ?? {};
  const stored = (f: Field) => f.type === "password" && !!saved[f.key];
  // What was typed; the rest follows what is saved, or the default.
  const [typed, setTyped] = useState<Record<string, string>>(asked?.settings ?? {});
  const valueOf = (f: Field) =>
    typed[f.key] ?? (f.type === "password" ? "" : saved[f.key] || (f.defaultValue ?? ""));
  const [before] = useState(() => choicesOf(asked?.sources ?? {}, house));
  const [initial] = useState(() => ({ ...currentChoices(integration, house), ...before.chosen }));
  const needs = useNeedsForm(requires, house, {
    push: entry.kind === "push",
    initial,
    answers: before.answers,
    kept: before.kept,
  });
  const box = useRef<HTMLFormElement>(null);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Record<string, FieldProblem>>({});
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Whose code it is, while the admin is asked to accept it. */
  const [owner, setOwner] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  const problemOf = (f: Field) =>
    stored(f) && !typed[f.key]
      ? null
      : (refused[f.key] ?? fieldProblem(f, valueOf(f), saved[f.key]));
  const main = fields.filter((f) => f.required && !f.advanced);
  const more = fields.filter((f) => !main.includes(f));
  const showMore = open || (tried && more.some((f) => problemOf(f) !== null));

  // Sent from here: the page waits for its end, whatever the list says meanwhile.
  const [started, setStarted] = useState(false);
  const status = job?.status;

  const begin = async (packageId: string, confirmed = accepted) => {
    if (packageId !== id) {
      // A personal package tells its own id, and what it asks, once it is there.
      await reloadHouse();
      navigate(addPath(packageId), { replace: true });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const settings = Object.fromEntries(
        fields.filter((f) => !(stored(f) && !typed[f.key])).map((f) => [f.key, valueOf(f).trim()]),
      );
      useServices.setState({
        setup: await startSetup(id, {
          settings,
          sources: needs.sources(),
          ...(confirmed ? { confirmed } : {}),
        }),
      });
      setStarted(true);
      setOwner(null);
    } catch (err) {
      const list = refusedFields(err, id);
      const thirdParty = communityOwner(err);
      if (isSetupRunning(err)) {
        // Said by the notice, which goes away with it.
        const running = await getSetup().catch(() => null);
        if (running) return useServices.setState({ setup: running });
      }
      if (thirdParty) return setOwner(thirdParty);
      setOwner(null);
      if (list) {
        setRefused(list);
        showProblem(box.current);
      } else if (!needs.takeRefusal(err)) setError(refusalText(err, house.entries, t));
    } finally {
      setBusy(false);
      void reloadHouse();
    }
  };
  const pack = usePackageInstall(entry.manifest, (packageId) => void begin(packageId));

  const submit = async (insist = false) => {
    setTried(true);
    setError(null);
    const wrong = fields.some((f) => problemOf(f) !== null);
    setBusy(true);
    const ready = await needs.check(insist);
    setBusy(false);
    if (wrong || !ready) return showProblem(box.current);
    // The server downloads it with the rest. A personal one shows its fingerprint first.
    if (integration || entry.tier !== "personal") await begin(id);
    else pack.install();
  };

  const working = busy || pack.installing || status === "running";
  // Its address was kept, but there is nothing left to set.
  const settled =
    integration &&
    !isUnfinished(integration) &&
    !integration.missing?.length &&
    status !== "failed" &&
    !working &&
    !tried;
  if (integration && (started ? status === "done" : settled)) {
    return <Navigate to={integrationPath(id)} replace />;
  }

  const input = (f: Field) => (
    <SettingInput
      key={f.key}
      field={f}
      value={valueOf(f)}
      stored={stored(f)}
      problem={tried ? problemOf(f) : null}
      onChange={(value) => {
        setRefused(without(refused, f.key));
        setTyped({ ...typed, [f.key]: value });
      }}
    />
  );
  const Chevron = showMore ? ChevronDown : ChevronRight;
  return (
    <>
      <header className="flex items-start gap-3 mb-5">
        <PluginIcon
          name={entry.icon}
          size={24}
          strokeWidth={1.5}
          className="text-text-secondary shrink-0 mt-0.5"
        />
        <div className="min-w-0">
          <h1 className="text-title font-semibold text-text break-words">
            {t("connections.setup.title", { name })}
          </h1>
          <p className="text-small text-text-secondary">{entry.examples}</p>
        </div>
      </header>
      {job && job.status !== "done" && (
        <div className="mb-6">
          <SetupProgress job={job} house={house} adding />
        </div>
      )}
      {other && (
        <div className="mb-6">
          <Notice
            kind="info"
            title={
              other.integrationId
                ? t("connections.setup.otherOf", {
                    name: nameOf(other.integrationId, house.entries),
                  })
                : t("connections.setup.other")
            }
          />
        </div>
      )}
      {!entry.compatible && <Notice kind="warn" title={t("services.error.sowel_too_old")} />}
      {entry.compatible && status !== "running" && (
        <form
          ref={box}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {/* What was tried is what is sent. */}
          <fieldset disabled={busy} className="min-w-0 space-y-6">
            {(main.length > 0 || entry.portal) && (
              <section className="card p-4 space-y-4">
                {entry.portal && (
                  <a
                    href={`https://${entry.portal}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-small font-medium text-primary hover:underline"
                  >
                    {t("connections.setup.portal", { account: entry.account ?? name })}
                    <ExternalLink size={14} strokeWidth={1.5} />
                  </a>
                )}
                {main.map(input)}
              </section>
            )}
            {needs.needs.length > 0 && (
              <section>
                <h2 className="text-lead font-semibold text-text mb-2">
                  {t("connections.setup.needs")}
                </h2>
                <NeedsFields
                  form={needs}
                  requires={requires}
                  house={house}
                  onInsist={() => void submit(true)}
                />
              </section>
            )}
            {more.length > 0 && (
              <section>
                <button
                  type="button"
                  aria-expanded={showMore}
                  className={`${btnLink} inline-flex items-center gap-1.5`}
                  onClick={() => setOpen(!open)}
                >
                  <Chevron size={14} strokeWidth={1.5} />
                  {t("connections.setup.more")}
                </button>
                {showMore && <div className="card p-4 space-y-4 mt-1">{more.map(input)}</div>}
              </section>
            )}
            {(error ?? pack.error) && <Refusal>{error ?? pack.error}</Refusal>}
            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                className={`${btnPrimary} inline-flex items-center gap-2`}
                disabled={working || other !== null}
              >
                {working && <Loader2 size={14} className="animate-spin" />}
                {t(
                  working
                    ? "connections.setup.busy"
                    : job?.status === "failed"
                      ? "common.retry"
                      : integration
                        ? "connections.page.finish"
                        : "connections.add",
                )}
              </button>
              {integration && (
                <Link to={integrationPath(id)} className={btnSecondary}>
                  {t("connections.setup.later")}
                </Link>
              )}
            </div>
          </fieldset>
        </form>
      )}
      {pack.dialog}
      {owner && (
        <CommunityConfirmModal
          owner={owner}
          busy={busy}
          onCancel={() => setOwner(null)}
          onConfirm={() => {
            setAccepted(true);
            void begin(id, true);
          }}
        />
      )}
    </>
  );
}
