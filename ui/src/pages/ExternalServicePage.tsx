import "../i18n/services";
import "../i18n/connections";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router-dom";
import type { ExternalService, ProbeResult } from "../types";
import { probeService, updateExternalService } from "../api/connections";
import { localized } from "../lib/service-text";
import { useServices } from "../store/useServices";
import { Notice } from "../components/services/ServiceBits";
import { TextField } from "../components/services/ServiceForm";
import { btnPrimary, btnSecondary, Dialog, Refusal } from "../components/shared-access/ui";
import { CopyLine, Fact, Links, SubPage } from "../components/connections/bits";
import { externalFields } from "../components/connections/needs";
import { CONNECTIONS, integrationPath, servicePath } from "../components/connections/paths";
import { SetupProgress } from "../components/connections/SetupProgress";
import { capabilityName, nameOf, refusalText } from "../components/connections/texts";
import { useHouse, type ConnectionsHouse } from "../components/connections/useHouse";

/** Spec 243 (FR7) — a service that runs elsewhere: Sowel knows its address, no more. */
export function ExternalServicePage() {
  const { t } = useTranslation();
  const { key = "" } = useParams();
  const { house, error } = useHouse();
  // Its key is its address: once changed, the list has another one.
  const [left, setLeft] = useState<ExternalService | null>(null);
  const external = house?.externals.find((e) => e.key === key) ?? left;
  if (left && house?.setup?.status === "done") return <Navigate to={CONNECTIONS} replace />;
  return (
    <SubPage
      back={{ to: CONNECTIONS, label: t("connections.title") }}
      ready={house !== null}
      error={error}
    >
      {house && external ? (
        <Body external={external} house={house} onStarted={() => setLeft(external)} />
      ) : (
        <Notice kind="info" title={t("services.error.unknown_external")} />
      )}
    </SubPage>
  );
}

function Body({
  external,
  house,
  onStarted,
}: {
  external: ExternalService;
  house: ConnectionsHouse;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const { capability, values, integrations, instances } = external;
  const fields = externalFields(
    capability,
    house.entries.flatMap((e) => e.requires),
    house,
  );
  const { setup } = house;
  const users = [
    ...integrations.map((id) => ({ to: integrationPath(id), name: nameOf(id, house.entries) })),
    ...house.instances
      .filter((i) => instances.includes(i.id))
      .map((i) => ({ to: servicePath(i.id), name: i.name })),
  ];
  return (
    <>
      <h1 className="text-title font-semibold text-text">{capabilityName(capability, house)}</h1>
      <p className="text-small text-text-secondary mb-5">{t("connections.external.text")}</p>
      {setup && setup.integrationId === null && setup.status !== "done" && (
        <div className="mb-6">
          <SetupProgress job={setup} house={house} />
        </div>
      )}
      <dl className="card px-4 py-1 divide-y divide-border-light">
        {fields
          .filter((f) => !f.secret && values[f.key])
          .map((f) => (
            <CopyLine key={f.key} label={localized(f.label)} value={values[f.key]} />
          ))}
        <Fact label={t("connections.usedBy")}>
          {users.length > 0 ? <Links links={users} /> : t("connections.unused")}
        </Fact>
      </dl>
      <button
        type="button"
        className={`${btnSecondary} mt-5`}
        disabled={setup?.status === "running"}
        onClick={() => setEditing(true)}
      >
        {t("connections.settings.edit")}
      </button>
      {editing && (
        <EditDialog
          external={external}
          fields={fields}
          house={house}
          users={users.length}
          onClose={() => setEditing(false)}
          onStarted={onStarted}
        />
      )}
    </>
  );
}

function EditDialog({
  external,
  fields,
  house,
  users,
  onClose,
  onStarted,
}: {
  external: ExternalService;
  fields: ReturnType<typeof externalFields>;
  house: ConnectionsHouse;
  users: number;
  onClose: () => void;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const { key, capability } = external;
  const [values, setValues] = useState<Record<string, string>>(external.values);
  const [doubt, setDoubt] = useState<ProbeResult | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = (f: (typeof fields)[number]) => f.required && !f.secret && !values[f.key]?.trim();

  const save = async (insist = false) => {
    setTried(true);
    setError(null);
    setDoubt(null);
    if (fields.some(missing)) return;
    setBusy(true);
    try {
      if (!insist && house.capabilities[capability]?.probe) {
        const result = await probeService({ capability, key, values }).catch(() => "ok" as const);
        if (result !== "ok") {
          setDoubt(result);
          return;
        }
      }
      useServices.setState({ setup: await updateExternalService(key, values) });
      onStarted();
      onClose();
    } catch (err) {
      setError(refusalText(err, house.entries, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={capabilityName(capability, house)} onClose={onClose}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {users > 1 && (
          <p className="text-small text-text-secondary">
            {t("connections.external.forAll", { count: users })}
          </p>
        )}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {fields.map((f) => (
            <TextField
              key={f.key}
              id={`external-${f.key}`}
              label={
                f.required
                  ? localized(f.label)
                  : `${localized(f.label)} ${t("connections.form.optional")}`
              }
              placeholder={f.secret ? t("connections.form.unchanged") : f.placeholder}
              value={values[f.key] ?? ""}
              secret={f.secret}
              problem={tried && missing(f) ? t("services.form.required") : undefined}
              onChange={(value) => setValues({ ...values, [f.key]: value })}
            />
          ))}
        </fieldset>
        {doubt && (
          <Notice
            inset
            kind="warn"
            title={t(`connections.probe.${doubt}`, { name: capabilityName(capability, house) })}
            actions={
              <button type="button" className={btnSecondary} onClick={() => void save(true)}>
                {t("connections.probe.insist")}
              </button>
            }
          >
            {t("connections.probe.hint")}
          </Notice>
        )}
        {error && <Refusal>{error}</Refusal>}
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className={btnSecondary} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {t(busy ? "connections.saving" : "common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
