import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { getIntegrations } from "../api";
import type { IntegrationInfo } from "../types";
import { IntegrationRow } from "../components/integrations/IntegrationRow";
import { IntegrationDrawer } from "../components/integrations/IntegrationDrawer";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { useServices } from "../store/useServices";

export function IntegrationsPage() {
  const { t } = useTranslation();
  const [integrations, setIntegrations] = useState<IntegrationInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [oauthMessage, setOauthMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [oauthPlugin, setOauthPlugin] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getIntegrations();
      setIntegrations(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  // Spec 238: a service that starts or stops changes what an integration says.
  const services = useServices((s) => s.instances);
  useEffect(() => {
    load();
  }, [load, services]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("open")) {
      // Spec 238: from the page of a service it uses, or from the Plugins page.
      setSelectedId(params.get("open"));
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.has("oauth_success")) {
      // Spec 212: the callback names the plugin; its name is read once loaded.
      setOauthPlugin(params.get("plugin"));
      setOauthMessage({ type: "success", text: "" });
      window.history.replaceState({}, "", window.location.pathname);
      load();
      setTimeout(() => setOauthMessage(null), 5000);
    } else if (params.has("oauth_error")) {
      const msg = params.get("oauth_error") ?? t("common.error");
      setOauthMessage({
        type: "error",
        text: `${t("integrations.oauthError")}${t("common.colon")}${msg}`,
      });
      window.history.replaceState({}, "", window.location.pathname);
      setTimeout(() => setOauthMessage(null), 7000);
    }
  }, [t, load]);

  const selectedIntegration = integrations.find((i) => i.id === selectedId) ?? null;
  const oauthName = integrations.find((i) => i.id === oauthPlugin)?.name;
  const oauthSuccessText = oauthName
    ? t("integrations.oauthSuccess", { name: oauthName })
    : t("integrations.oauthSuccessGeneric");

  if (loading) {
    return (
      <div className="px-4 sm:px-6 flex items-center justify-center py-20">
        <Loader2 size={20} className="animate-spin text-text-tertiary" />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("integrations.title")}</h1>
      </div>

      {oauthMessage && (
        <div
          className={`mb-4 max-w-[720px] px-4 py-3 rounded-md text-small font-medium ${
            oauthMessage.type === "success"
              ? "bg-success/10 border border-success/20 text-success"
              : "bg-error/10 border border-error/20 text-error"
          }`}
        >
          {oauthMessage.type === "success" ? oauthSuccessText : oauthMessage.text}
        </div>
      )}

      <div className="space-y-2 max-w-[720px]">
        {integrations.map((integration) =>
          integration.core ? (
            <CoreIntegrationRow key={integration.id} integration={integration} onRefresh={load} />
          ) : (
            <IntegrationRow
              key={integration.id}
              integration={integration}
              onOpen={() => setSelectedId(integration.id)}
              onRefresh={load}
            />
          ),
        )}
      </div>

      <IntegrationDrawer
        integration={selectedIntegration}
        onClose={() => setSelectedId(null)}
        onRefresh={load}
      />
    </div>
  );
}

/** Spec 230 — the core Solite line is the annexes': it opens their page. */
function CoreIntegrationRow({
  integration,
  onRefresh,
}: {
  integration: IntegrationInfo;
  onRefresh: () => void;
}) {
  const navigate = useNavigate();
  return (
    <IntegrationRow
      integration={integration}
      onOpen={() => navigate("/solite")}
      onRefresh={onRefresh}
    />
  );
}
