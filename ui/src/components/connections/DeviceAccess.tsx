import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ServiceInstanceView } from "../../types";
import { revealServiceSecrets } from "../../api";
import { apiErrorText } from "../../lib/api-error";
import { localized } from "../../lib/service-text";
import { TextField } from "../services/ServiceForm";
import { btnLink } from "../services/ServiceBits";
import { btnPrimary, btnSecondary, Refusal } from "../shared-access/ui";
import { CopyLine } from "./bits";
import { capabilityName } from "./texts";
import { isPrivateIPv4, useLanAddress } from "./lan-address";
import { deviceAccessOf, isThisMachine, serverOf, type House, type NeedChoice } from "./needs";

type Known = Pick<House, "capabilities" | "services">;

/** Where this machine is on the house network: asked when nothing tells it. */
function LanAddressForm({
  initial = "",
  onSave,
  onCancel,
}: {
  initial?: string;
  onSave: (address: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const valid = isPrivateIPv4(typed.trim());
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        setError(null);
        onSave(typed.trim()).catch((err) => setError(apiErrorText(err, t)));
      }}
    >
      <TextField
        id="lan-address"
        label={t("connections.access.address")}
        help={t("connections.access.addressHelp")}
        placeholder="192.168.1.10"
        value={typed}
        onChange={setTyped}
      />
      {error && <Refusal>{error}</Refusal>}
      <div className="flex gap-3">
        <button type="submit" className={btnPrimary} disabled={!valid}>
          {t("common.save")}
        </button>
        {onCancel && (
          <button type="button" className={btnSecondary} onClick={onCancel}>
            {t("common.cancel")}
          </button>
        )}
      </div>
    </form>
  );
}

/** The values to copy onto a device so that it reaches this service. */
export function DeviceAccess({ service, house }: { service: ServiceInstanceView; house: Known }) {
  const { t } = useTranslation();
  const { address, loaded, save } = useLanAddress();
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const access = deviceAccessOf(service, house);
  if (!access?.open || !loaded) return null;
  if (!address || editing) {
    return (
      <LanAddressForm
        initial={address ?? ""}
        onSave={(next) => save(next).then(() => setEditing(false))}
        onCancel={editing ? () => setEditing(false) : undefined}
      />
    );
  }
  return (
    <>
      <dl className="divide-y divide-border-light">
        <CopyLine label={t("connections.access.server")} value={address} />
        <CopyLine label={t("connections.access.port")} value={String(access.port)} />
        <CopyLine label={t("connections.access.user")} value={access.username} />
        {password !== null && (
          <CopyLine label={t("connections.access.password")} value={password} />
        )}
      </dl>
      <div className="flex flex-wrap gap-x-4">
        {password === null && (
          <button
            type="button"
            className={btnLink}
            onClick={() =>
              void revealServiceSecrets(service.id)
                .then((secrets) => setPassword(secrets[access.secret] ?? ""))
                .catch((err) => setError(apiErrorText(err, t)))
            }
          >
            {t("connections.access.show")}
          </button>
        )}
        <button type="button" className={btnLink} onClick={() => setEditing(true)}>
          {t("connections.access.edit")}
        </button>
      </div>
      {error && <Refusal>{error}</Refusal>}
    </>
  );
}

/** The same for a service that runs elsewhere: its address, as it was typed. */
export function SourceValues({
  capability,
  source,
  house,
}: {
  capability: string;
  source: NeedChoice;
  house: House;
}) {
  const { t } = useTranslation();
  const lan = useLanAddress();
  if (source.kind === "instance") {
    const service = house.instances.find((i) => i.id === source.instanceIds[0]);
    return service ? <DeviceAccess service={service} house={house} /> : null;
  }
  if (source.kind !== "external") return null;
  const fields = house.capabilities[capability]?.fields ?? [];
  // Sowel reaches it on its own machine, by a name a device does not know.
  const here = fields.some((f) => {
    const at = !f.secret && serverOf(source.values[f.key] ?? "");
    return at && isThisMachine(at.host);
  });
  if (here && !lan.loaded) return null;
  if (here && !lan.address) return <LanAddressForm onSave={lan.save} />;
  return (
    <>
      <dl className="divide-y divide-border-light">
        {fields
          .filter((f) => !f.secret && source.values[f.key])
          .flatMap((f) => {
            const at = serverOf(source.values[f.key]);
            if (!at) {
              return (
                <CopyLine key={f.key} label={localized(f.label)} value={source.values[f.key]} />
              );
            }
            return [
              <CopyLine
                key={f.key}
                label={t("connections.access.server")}
                value={isThisMachine(at.host) ? lan.address! : at.host}
              />,
              at.port && (
                <CopyLine
                  key={`${f.key}-port`}
                  label={t("connections.access.port")}
                  value={at.port}
                />
              ),
            ];
          })}
      </dl>
      {fields.some((f) => f.secret) && (
        <p className="text-caption text-text-tertiary mt-2">
          {t("connections.access.theirPassword", { name: capabilityName(capability, house) })}
        </p>
      )}
    </>
  );
}
