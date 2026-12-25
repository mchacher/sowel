import "../i18n/recipes";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowUpCircle, ChevronLeft, Loader2, Plus, Power, Settings, Trash2 } from "lucide-react";
import { disableRecipeInstance, enablePlugin, uninstallPlugin } from "../api";
import { usePackageUpdate } from "../components/plugins/usePackageUpdate";
import { ActivateRecipePanel } from "../components/recipes/ActivateRecipePanel";
import { RecipeIconTile } from "../components/recipes/RecipeIconTile";
import { RecipeSettings } from "../components/recipes/RecipeSettings";
import { useRecipePackages } from "../components/recipes/useRecipePackages";
import { useZoneOptions } from "../components/recipes/useZoneOptions";
import { Dialog, Refusal } from "../components/shared-access/ui";
import { Switch } from "../components/ui/Switch";
import { apiErrorText } from "../lib/api-error";
import { categoryOf, localizedDescription, localizedName } from "../lib/plugin-categories";
import { distinctRooms, recipeUsage, type InstancePlace } from "../lib/recipe-house";
import { instanceContextLine, instanceSummary, isInstanceInAlarm } from "../lib/recipe-rows";
import { instanceEquipmentNames, shortNameList } from "../lib/recipe-slots";
import { useEquipments } from "../store/useEquipments";
import { useRecipes } from "../store/useRecipes";
import { useZones } from "../store/useZones";
import type { PluginInfo, RecipeInfo } from "../types";
import {
  btnAdd,
  btnDanger,
  btnDangerFill,
  btnPrimary,
  btnSecondary,
  iconBtn,
} from "../components/ui/buttons";

/** Spec 242 — one recipe across the house. */
export function RecipePage() {
  const { t } = useTranslation();
  const { recipeId = "" } = useParams();
  const { data, error, reload } = useRecipePackages();
  const plugin = data?.installed.find((p) => p.manifest.id === recipeId);
  return (
    <div className="p-4 sm:p-6">
      <div className="max-w-[1100px]">
        <Link
          to="/recipes"
          className="inline-flex items-center gap-1 mb-3 text-small text-primary hover:underline"
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
          {t("recipes.title")}
        </Link>
        {plugin ? (
          <RecipeBody key={recipeId} plugin={plugin} reload={reload} />
        ) : data ? (
          <div className="card px-4 py-6 text-small text-text-secondary">
            <p>{t("recipes.house.notInstalled")}</p>
            <Link to="/recipes?tab=catalogue" className="text-primary hover:underline">
              {t("recipes.house.seeCatalogue")}
            </Link>
          </div>
        ) : error ? (
          <Refusal>{error}</Refusal>
        ) : (
          <Loader2 size={20} className="animate-spin text-text-tertiary" />
        )}
      </div>
    </div>
  );
}

function RecipeBody({ plugin, reload }: { plugin: PluginInfo; reload: () => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.split("-")[0] ?? "en";
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { manifest } = plugin;
  const recipe = useRecipes((s) => s.recipes.find((r) => r.id === manifest.id));
  const instances = useRecipes((s) => s.instances);
  const fetchInstances = useRecipes((s) => s.fetchInstances);
  const zoneTree = useZones((s) => s.tree);
  const { allZones } = useZoneOptions(zoneTree);
  const [asking, setAsking] = useState<"pause" | "uninstall" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updater = usePackageUpdate(manifest.id, {
    onUpdated: () => void reload(),
    onError: setError,
  });

  const usage = useMemo(
    () => recipeUsage(manifest.id, instances, allZones, plugin.enabled),
    [manifest.id, instances, allZones, plugin.enabled],
  );
  const enabled = usage.places.filter((p) => p.instance.enabled);
  // Disabled, or not started: nothing runs, whatever the switches say.
  const canActivate = plugin.enabled && !!recipe;
  const activeRooms = canActivate ? distinctRooms(enabled).length : 0;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(apiErrorText(err, t));
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };

  // Opened from this page, the panel is one step of the history: Back closes it.
  // Opened by an install, it is the page's own entry. Either way it leaves none
  // behind that would open it again.
  const panelPushed = (location.state as { panelPushed?: boolean } | null)?.panelPushed === true;
  const closePanel = useCallback(() => {
    if (panelPushed) navigate(-1);
    else setParams({}, { replace: true });
  }, [panelPushed, navigate, setParams]);
  const openRoom = (zoneId: string, instanceId: string) => {
    if (!panelPushed) setParams({}, { replace: true });
    navigate(`/home/${zoneId}`, {
      replace: panelPushed,
      state: { addedRecipeInstance: instanceId },
    });
  };

  const pauseAll = () =>
    run(async () => {
      // One refusal must not leave the other rooms running.
      const results = await Promise.allSettled(
        enabled.map((p) => disableRecipeInstance(p.instance.id)),
      );
      await fetchInstances();
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) setError(t("recipes.house.pauseFailed", { count: failed }));
    });

  const uninstall = () =>
    run(async () => {
      await uninstallPlugin(manifest.id);
      navigate("/recipes", { replace: true });
    });

  const about: [string, ReactNode][] = [
    [t("plugins.version"), <span className="font-mono">{manifest.version}</span>],
    [
      t("plugins.detail.provenance"),
      t(
        plugin.source === "personal"
          ? "plugins.detail.sourcePersonal"
          : "plugins.detail.sourceRegistry",
      ),
    ],
    ...(manifest.author ? [[t("plugins.author"), manifest.author] as [string, ReactNode]] : []),
    [t("recipes.house.category"), t(`plugins.category.${categoryOf(manifest)}`)],
  ];

  return (
    <>
      <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <RecipeIconTile
            icon={manifest.icon}
            enabled={usage.state === "active"}
            alarm={false}
            className="shrink-0 mt-0.5"
          />
          <div className="min-w-0">
            <h1>{localizedName(manifest, lang)}</h1>
            <p className="mt-1 text-body text-text-secondary">
              {localizedDescription(manifest, lang)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setParams({ activate: "1" }, { state: { panelPushed: true } })}
          disabled={!canActivate}
          className={`${btnAdd} shrink-0`}
        >
          <Plus size={14} strokeWidth={2} />
          {t("recipes.house.activate")}
        </button>
      </header>

      {!plugin.enabled ? (
        <div className="card mb-4 flex flex-wrap items-center gap-3 px-4 py-3">
          <p className="flex-1 min-w-[200px] text-small text-text">
            {t("recipes.house.packageDisabled")}
          </p>
          <button
            type="button"
            className={btnSecondary}
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await enablePlugin(manifest.id);
                await reload();
              })
            }
          >
            {t("plugins.enable")}
          </button>
        </div>
      ) : (
        !recipe && (
          <p className="card mb-4 px-4 py-3 text-small text-text">{t("recipes.house.notLoaded")}</p>
        )
      )}
      {error && (
        <div className="mb-4">
          <Refusal>{error}</Refusal>
        </div>
      )}

      <div className="grid gap-4 items-start lg:grid-cols-[1.4fr_1fr]">
        <section className="card px-4 py-3">
          <h2 className="text-lead font-semibold text-text">
            {usage.places.length === 0
              ? t("recipes.house.noRoomYet")
              : !canActivate
                ? t("recipes.house.itsRooms")
                : activeRooms > 0
                  ? t("recipes.house.activeIn", { count: activeRooms })
                  : t(
                      enabled.length > 0 ? "recipes.house.activeNoRoom" : "recipes.house.pausedAll",
                    )}
          </h2>
          {usage.places.length === 0 ? (
            <p className="py-2 text-small text-text-secondary">{t("recipes.house.unusedText")}</p>
          ) : (
            <ul className="divide-y divide-border-light">
              {usage.places.map((place) => (
                <PlaceRow
                  key={place.instance.id}
                  place={place}
                  recipe={recipe}
                  locked={!canActivate}
                />
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-4">
          <section className="card px-4 py-3">
            <h2 className="text-lead font-semibold text-text mb-1">{t("recipes.house.about")}</h2>
            <dl className="divide-y divide-border-light">
              {about.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3 py-2 text-small">
                  <dt className="text-text-secondary">{label}</dt>
                  <dd className="text-text text-right">{value}</dd>
                </div>
              ))}
            </dl>
            {plugin.latestVersion && (
              <button
                type="button"
                className={`${btnSecondary} mt-2 mb-1 w-full`}
                disabled={updater.updating || busy}
                onClick={() => void updater.update()}
              >
                {updater.updating ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ArrowUpCircle size={14} strokeWidth={1.5} />
                )}
                {t("plugins.updateTo", { version: plugin.latestVersion })}
              </button>
            )}
          </section>

          <section className="card px-4 divide-y divide-border-light">
            {canActivate && enabled.length > 0 && (
              <ActionRow
                icon={<Power size={16} strokeWidth={1.5} />}
                title={t("recipes.house.pauseAll")}
                text={t("recipes.house.pauseAllText")}
              >
                <button
                  type="button"
                  className={btnSecondary}
                  disabled={busy}
                  onClick={() => setAsking("pause")}
                >
                  {t("plugins.disable")}
                </button>
              </ActionRow>
            )}
            <ActionRow
              icon={<Trash2 size={16} strokeWidth={1.5} />}
              title={t("plugins.uninstall")}
              text={
                activeRooms > 0
                  ? t("recipes.house.roomsLose", { count: activeRooms })
                  : t("recipes.house.uninstallIdle")
              }
            >
              <button
                type="button"
                className={btnDanger}
                disabled={busy}
                onClick={() => setAsking("uninstall")}
              >
                {t("plugins.uninstall")}
              </button>
            </ActionRow>
          </section>
        </div>
      </div>

      {asking && (
        <Dialog
          title={t(
            asking === "pause" ? "recipes.house.pauseAllTitle" : "recipes.house.uninstallTitle",
            { name: localizedName(manifest, lang) },
          )}
          onClose={() => setAsking(null)}
        >
          <p className="text-small text-text-secondary">
            {asking === "pause"
              ? t("recipes.house.pauseAllConfirm")
              : [
                  activeRooms > 0
                    ? t("recipes.house.roomsLose", { count: activeRooms })
                    : t("recipes.house.uninstallIdle"),
                  ...(usage.places.length > 0 ? [t("recipes.house.uninstallKeeps")] : []),
                ].join(" ")}
          </p>
          <div className="flex justify-end gap-2 mt-4">
            <button type="button" className={btnSecondary} onClick={() => setAsking(null)}>
              {t("common.cancel")}
            </button>
            <button
              type="button"
              className={asking === "pause" ? btnPrimary : btnDangerFill}
              disabled={busy}
              onClick={() => void (asking === "pause" ? pauseAll() : uninstall())}
            >
              {t(asking === "pause" ? "recipes.house.pauseAll" : "plugins.uninstall")}
            </button>
          </div>
        </Dialog>
      )}
      {updater.dialog}
      {canActivate && params.has("activate") && (
        <ActivateRecipePanel recipe={recipe} onClose={closePanel} onCreated={openRoom} />
      )}
    </>
  );
}

/** One instance: the room, what it acts on, its switch. */
function PlaceRow({
  place,
  recipe,
  locked,
}: {
  place: InstancePlace;
  recipe: RecipeInfo | undefined;
  /** The recipe cannot run: a switch would promise something that does not happen. */
  locked: boolean;
}) {
  const { t } = useTranslation();
  const { instance, zone, missing } = place;
  const equipments = useEquipments((s) => s.equipments);
  const enableInstance = useRecipes((s) => s.enableInstance);
  const disableInstance = useRecipes((s) => s.disableInstance);
  const [toggling, setToggling] = useState(false);
  const [setting, setSetting] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const names = shortNameList(
    recipe ? instanceEquipmentNames(recipe.slots, instance.params, equipments) : [],
  );
  const context = instanceContextLine(
    names.more > 0 ? `${names.text} +${names.more}` : names.text,
    instance.enabled ? instanceSummary(instance) : "",
  );
  const room =
    zone?.label ?? t(missing === "deleted" ? "recipes.house.deletedRoom" : "recipes.house.noRoom");

  const toggle = async () => {
    setToggling(true);
    setError(null);
    try {
      await (instance.enabled ? disableInstance : enableInstance)(instance.id);
    } catch (err) {
      setError(apiErrorText(err, t));
    } finally {
      setToggling(false);
    }
  };

  return (
    <li className="py-2.5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          {zone ? (
            <Link
              to={`/home/${zone.id}`}
              className="text-body font-medium text-primary hover:underline"
            >
              {room}
            </Link>
          ) : (
            <span className="text-body font-medium text-text-secondary">{room}</span>
          )}
          {context && (
            <p
              className={`text-caption truncate ${isInstanceInAlarm(instance) ? "text-error font-medium" : "text-text-secondary"}`}
              title={context}
            >
              {context}
            </p>
          )}
        </div>
        {recipe && zone && (
          <button
            ref={opener}
            type="button"
            onClick={() => setSetting(true)}
            aria-label={t("recipes.house.settingsIn", {
              room: context ? `${room}, ${context}` : room,
            })}
            title={t("recipes.settings")}
            className={`${iconBtn} hit-44 relative`}
          >
            <Settings size={18} strokeWidth={1.5} />
          </button>
        )}
        <Switch
          checked={instance.enabled}
          onChange={() => void toggle()}
          disabled={toggling || locked}
          label={t("recipes.house.runIn", { room: context ? `${room}, ${context}` : room })}
        />
      </div>
      {error && <Refusal>{error}</Refusal>}
      {setting && recipe && zone && (
        <RecipeSettings
          instance={instance}
          recipe={recipe}
          zoneId={zone.id}
          context={context ? `${room}, ${context}` : room}
          alarm={isInstanceInAlarm(instance)}
          onClose={() => setSetting(false)}
          returnFocus={opener}
        />
      )}
    </li>
  );
}

function ActionRow({
  icon,
  title,
  text,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-3">
      <span className="w-8 h-8 shrink-0 rounded-md bg-border-light text-text-secondary flex items-center justify-center">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-small font-semibold text-text">{title}</p>
        <p className="text-caption text-text-secondary">{text}</p>
      </div>
      {children}
    </div>
  );
}
