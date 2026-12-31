import { useState, useEffect, useRef } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Plus, Copy, Check, Eye, EyeOff, ShieldCheck, Smartphone } from "lucide-react";
import { useAuth } from "../store/useAuth";
import {
  updateMe,
  getMyTokens,
  createMyToken,
  deleteMyToken,
  getMyMfaStatus,
  beginMfaEnrollment,
  confirmMfaEnrollment,
  disableMfa,
  regenerateMfaBackupCodes,
  getMyMfaTrustedDevices,
  revokeMyMfaTrustedDevice,
} from "../api";
import { setTheme } from "../theme";
import type { ThemeSetting } from "../theme";
import { copyToClipboard } from "../lib/clipboard";
import { apiErrorText } from "../lib/api-error";
import type { ApiToken, User, UserPreferences, MfaStatus, MfaTrustedDevice } from "../types";
import { PushNotificationsSection } from "../components/settings/PushNotificationsSection";
import { initialAccountTab, legacySettingsTarget, revealScrollLeft } from "../lib/settings-tab";
import type { AccountTab } from "../lib/settings-tab";
import { currentLocale } from "../lib/format";
import { FIELD_LABEL } from "../components/ui/text-roles";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";
import { btnDangerFill, btnPrimary, btnSecondary } from "../components/ui/buttons";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { Switch } from "../components/ui/Switch";

/**
 * A save replaces every preference, so one starts from the answer of the one
 * before it: two quick changes used to undo each other on a slow link.
 */
let lastSave: Promise<unknown> = Promise.resolve();
function savePreference(patch: Partial<UserPreferences>): Promise<void> {
  const save = lastSave
    .catch(() => {})
    .then(async () => {
      const { user, updatePreferences } = useAuth.getState();
      if (user) await updatePreferences({ ...user.preferences, ...patch });
    });
  lastSave = save;
  return save;
}

/**
 * My account (spec 220): what concerns the person logged in, for every role.
 * The home's configuration (property, contract, solar, users, version) lives
 * in the Administration pages; an old `?tab=` link to one of them is sent on.
 */
export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  const user = useAuth((s) => s.user);
  const fetchMe = useAuth((s) => s.fetchMe);
  const isAdmin = user?.role === "admin";
  const legacyTarget = legacySettingsTarget(searchParams.get("tab"), isAdmin);
  const [activeTab, setActiveTab] = useState<AccountTab>(() =>
    initialAccountTab(searchParams.get("tab"), window.location.hash),
  );
  // On a narrow phone or with a long translation the tabs may overflow the bar
  // (spec 206): the tab a link opened on may sit past the edge, so scroll the
  // bar (and only the bar) to it, once.
  const tabBarRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const bar = tabBarRef.current;
    const tab = activeTabRef.current;
    if (!bar || !tab) return;
    const pad = parseFloat(getComputedStyle(bar).paddingRight) || 0;
    const next = revealScrollLeft(
      bar.scrollLeft,
      bar.clientWidth,
      tab.offsetLeft,
      tab.offsetWidth,
      pad,
    );
    if (next !== null) bar.scrollLeft = next;
  }, []);

  if (legacyTarget) return <Navigate to={legacyTarget} replace />;

  const tabs: { id: AccountTab; label: string }[] = [
    { id: "profile", label: t("account.tabs.profile") },
    { id: "notifications", label: t("account.tabs.notifications") },
    { id: "security", label: t("account.tabs.security") },
  ];

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("account.title")}</h1>
      </div>

      {/* Tabs: on a phone the bar bleeds to both screen edges and scrolls
          sideways if it must, without a visible scrollbar (spec 206). The grey
          line sits on the wrapper and the scroller overlaps it by 1 px, so the
          active tab's underline replaces it while nothing overflows the
          scroller vertically. */}
      <div className="-mx-4 sm:mx-0 mb-6 border-b border-border">
        <div
          ref={tabBarRef}
          role="tablist"
          className="relative -mb-px flex items-center gap-1 px-4 sm:px-0 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              ref={activeTab === tab.id ? activeTabRef : undefined}
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`
              shrink-0 px-3 py-2 text-small font-medium transition-colors duration-150
              border-b-2 cursor-pointer
              ${
                activeTab === tab.id
                  ? "border-primary text-primary"
                  : "border-transparent text-text-tertiary hover:text-text-secondary hover:border-border"
              }
            `}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div className="max-w-[720px]">
        {activeTab === "profile" && (
          <div className="space-y-6">
            <ProfileSection
              user={user}
              onSave={async (displayName) => {
                await updateMe({ displayName });
                await fetchMe();
              }}
            />
            <PreferencesSection
              language={
                user?.preferences?.language ?? (i18n.language.startsWith("fr") ? "fr" : "en")
              }
              onLanguageChange={async (lang) => {
                i18n.changeLanguage(lang);
                localStorage.setItem("sowel_language", lang);
                await savePreference({ language: lang });
              }}
              theme={
                user?.preferences?.theme ??
                (localStorage.getItem("sowel_theme") as ThemeSetting | null) ??
                "system"
              }
              onThemeChange={async (theme) => {
                setTheme(theme);
                await savePreference({ theme });
              }}
              startupAnimation={user?.preferences?.startupAnimation !== false}
              onStartupAnimationChange={(startupAnimation) => savePreference({ startupAnimation })}
            />
          </div>
        )}

        {activeTab === "notifications" && (
          <div className="space-y-6">
            <PushNotificationsSection />
          </div>
        )}

        {activeTab === "security" && (
          <div className="space-y-6">
            <ChangePasswordSection />
            <TwoFactorSection />
            <ApiTokensSection />
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// Profile
// ============================================================

function ProfileSection({
  user,
  onSave,
}: {
  user: User | null;
  onSave: (displayName: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) setDisplayName(user.displayName);
  }, [user]);

  const dirty = displayName !== (user?.displayName ?? "");

  return (
    <section className="card p-5">
      <h2 className="text-body font-semibold text-text mb-4">{t("settings.profile")}</h2>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={FIELD_LABEL}>{t("auth.username")}</label>
            <p className="text-body text-text-secondary">{user?.username}</p>
          </div>
          <div>
            <label className={FIELD_LABEL}>{t("settings.role")}</label>
            <p className="text-body text-text-secondary capitalize">{user?.role}</p>
          </div>
        </div>
        <div>
          <label className={FIELD_LABEL}>{t("auth.displayName")}</label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
          />
        </div>
        {dirty && (
          <button
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(displayName);
              } finally {
                setSaving(false);
              }
            }}
            disabled={saving}
            className={btnPrimary}
          >
            {saving ? t("common.saving") : t("common.save")}
          </button>
        )}
      </div>
    </section>
  );
}

// ============================================================
// Preferences
// ============================================================

function PreferencesSection({
  language,
  onLanguageChange,
  theme,
  onThemeChange,
  startupAnimation,
  onStartupAnimationChange,
}: {
  language: string;
  onLanguageChange: (lang: "fr" | "en") => Promise<void>;
  theme: ThemeSetting;
  onThemeChange: (theme: ThemeSetting) => Promise<void>;
  startupAnimation: boolean;
  onStartupAnimationChange: (on: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [animationError, setAnimationError] = useState("");

  return (
    <section className="card p-5">
      <h2 className="text-body font-semibold text-text mb-4">{t("settings.preferences")}</h2>
      <div className="space-y-4">
        <div>
          <label className={FIELD_LABEL}>{t("settings.language")}</label>
          <SegmentedControl
            label={t("settings.language")}
            value={language}
            onChange={(value) => onLanguageChange(value as "fr" | "en")}
            options={[
              { value: "en", label: t("settings.languageEn") },
              { value: "fr", label: t("settings.languageFr") },
            ]}
          />
        </div>
        <div>
          <label className={FIELD_LABEL}>{t("settings.theme")}</label>
          <SegmentedControl
            label={t("settings.theme")}
            value={theme}
            onChange={onThemeChange}
            options={(["light", "system", "dark"] as const).map((value) => ({
              value,
              label: t(`settings.theme${value.charAt(0).toUpperCase() + value.slice(1)}`),
            }))}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-small text-text">{t("settings.startupAnimation")}</p>
            <p className="text-caption text-text-secondary">{t("settings.startupAnimationHint")}</p>
            {animationError && <p className="text-caption text-error mt-1">{animationError}</p>}
          </div>
          <Switch
            checked={startupAnimation}
            onChange={(on) => {
              setAnimationError("");
              onStartupAnimationChange(on).catch((err) => setAnimationError(apiErrorText(err)));
            }}
            label={t("settings.startupAnimation")}
          />
        </div>
      </div>
    </section>
  );
}

// ============================================================
// Change Password
// ============================================================

function ChangePasswordSection() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const reset = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    setSuccess(false);
    setShowCurrent(false);
    setShowNew(false);
  };

  const handleSubmit = async () => {
    setError("");
    if (newPassword !== confirmPassword) {
      setError(t("auth.passwordMismatch"));
      return;
    }
    if (newPassword.length < 6) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    setSaving(true);
    try {
      await useAuth.getState().changePassword(currentPassword, newPassword);
      setSuccess(true);
      reset();
      setTimeout(() => {
        setOpen(false);
        setSuccess(false);
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-body font-semibold text-text">{t("settings.changePassword")}</h2>
        {!open && (
          <button
            onClick={() => {
              setOpen(true);
              reset();
            }}
            className="text-small text-primary hover:text-primary-hover font-medium cursor-pointer"
          >
            {t("common.edit")}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-4 space-y-3">
          <div className="relative">
            <label className={FIELD_LABEL}>{t("settings.currentPassword")}</label>
            <input
              type={showCurrent ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 pr-9 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setShowCurrent(!showCurrent)}
              className="absolute right-2 top-[26px] text-text-tertiary hover:text-text-secondary cursor-pointer"
            >
              {showCurrent ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <div className="relative">
            <label className={FIELD_LABEL}>{t("settings.newPassword")}</label>
            <input
              type={showNew ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 pr-9 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setShowNew(!showNew)}
              className="absolute right-2 top-[26px] text-text-tertiary hover:text-text-secondary cursor-pointer"
            >
              {showNew ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <div>
            <label className={FIELD_LABEL}>{t("settings.confirmNewPassword")}</label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          {success && <p className="text-small text-success">{t("settings.passwordChanged")}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleSubmit}
              disabled={saving || !currentPassword || !newPassword || !confirmPassword}
              className={btnPrimary}
            >
              {saving ? t("common.saving") : t("common.save")}
            </button>
            <button
              onClick={() => {
                setOpen(false);
                reset();
              }}
              className={btnSecondary}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================
// Two-Factor Authentication (spec 151)
// ============================================================

function BackupCodesDisplay({ codes }: { codes: string[] }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const handleCopyAll = async () => {
    setCopyFailed(false);
    const succeeded = await copyToClipboard(codes.join("\n"));
    if (succeeded) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      setCopyFailed(true);
    }
  };

  return (
    <div className="p-3 bg-success/10 border border-success/30 rounded-sm">
      <p className="text-caption text-success mb-2">{t("settings.mfa.backupCodesShownOnce")}</p>
      <div className="grid grid-cols-2 gap-1.5 mb-2">
        {codes.map((code) => (
          <code
            key={code}
            className="text-caption font-mono bg-background px-2 py-1 rounded-sm border border-border text-center"
          >
            {code}
          </code>
        ))}
      </div>
      <button
        onClick={handleCopyAll}
        className="flex items-center gap-1.5 text-caption text-text-secondary hover:text-text cursor-pointer"
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        {t("settings.mfa.copyAllCodes")}
      </button>
      {copyFailed && <p className="text-caption text-error mt-1">{t("settings.mfa.copyFailed")}</p>}
    </div>
  );
}

/** Re-auth challenge (password + a live TOTP/backup code) shared by disable and regenerate. */
function MfaReauthModal({
  title,
  submitLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  submitLabel: string;
  danger?: boolean;
  onConfirm: (password: string, code: string, isBackupCode: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [isBackupCode, setIsBackupCode] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async () => {
    setError("");
    setSubmitting(true);
    try {
      await onConfirm(password, code, isBackupCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-surface rounded-lg p-6 max-w-sm w-full shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-lead font-semibold text-text mb-4">{title}</h3>

        <div className="space-y-3">
          <div>
            <label className={FIELD_LABEL}>{t("settings.currentPassword")}</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
          </div>
          <div>
            <label className={FIELD_LABEL}>
              {isBackupCode ? t("settings.mfa.backupCode") : t("settings.mfa.totpCode")}
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setIsBackupCode(!isBackupCode)}
              className="mt-1 text-caption text-primary hover:text-primary-hover cursor-pointer"
            >
              {isBackupCode
                ? t("settings.mfa.useTotpInstead")
                : t("settings.mfa.useBackupCodeInstead")}
            </button>
          </div>
        </div>

        {error && <p className="text-small text-error mt-3">{error}</p>}

        <div className="flex gap-2 justify-end mt-5">
          <button onClick={onClose} disabled={submitting} className={btnSecondary}>
            {t("common.cancel")}
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting || !password || !code}
            className={danger ? btnDangerFill : btnPrimary}
          >
            {submitting ? t("common.saving") : submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function MfaEnrollModal({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<"loading" | "scan" | "codes">("loading");
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    beginMfaEnrollment()
      .then((setup) => {
        setQrCodeDataUrl(setup.qrCodeDataUrl);
        setSecret(setup.secret);
        setStep("scan");
      })
      .catch((err) => setError(err instanceof Error ? err.message : t("common.error")));
  }, [t]);

  const handleConfirm = async () => {
    setError("");
    setSubmitting(true);
    try {
      const result = await confirmMfaEnrollment(code);
      setBackupCodes(result.backupCodes);
      setStep("codes");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-surface rounded-lg p-6 max-w-sm w-full shadow-lg">
        <h3 className="text-lead font-semibold text-text mb-4">{t("settings.mfa.enableTitle")}</h3>

        {step === "loading" && <Loader2 size={20} className="animate-spin text-text-tertiary" />}

        {step === "scan" && (
          <div className="space-y-3">
            <p className="text-small text-text-secondary">{t("settings.mfa.scanInstructions")}</p>
            {qrCodeDataUrl && (
              <img
                src={qrCodeDataUrl}
                alt={t("settings.mfa.qrAlt")}
                className="mx-auto rounded-sm border border-border"
                width={200}
                height={200}
              />
            )}
            <details className="text-caption text-text-tertiary">
              <summary className="cursor-pointer">{t("settings.mfa.cantScan")}</summary>
              <code className="block mt-1 font-mono break-all bg-background px-2 py-1 rounded-sm border border-border">
                {secret}
              </code>
            </details>
            <div>
              <label className={FIELD_LABEL}>{t("settings.mfa.totpCode")}</label>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
                className="w-full px-3 py-2 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
              />
            </div>
            {error && <p className="text-small text-error">{error}</p>}
            <div className="flex gap-2 justify-end pt-1">
              <button onClick={onClose} disabled={submitting} className={btnSecondary}>
                {t("common.cancel")}
              </button>
              <button onClick={handleConfirm} disabled={submitting || !code} className={btnPrimary}>
                {submitting ? t("common.saving") : t("common.next")}
              </button>
            </div>
          </div>
        )}

        {step === "codes" && (
          <div className="space-y-3">
            <BackupCodesDisplay codes={backupCodes} />
            <label className="flex items-center gap-2 text-small text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
              {t("settings.mfa.savedCodesAck")}
            </label>
            <div className="flex justify-end pt-1">
              <button onClick={onDone} disabled={!acknowledged} className={btnPrimary}>
                {t("common.close")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TwoFactorSection() {
  const { t } = useTranslation();
  const user = useAuth((s) => s.user);
  const updatePreferences = useAuth((s) => s.updatePreferences);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [devices, setDevices] = useState<MfaTrustedDevice[]>([]);
  const [showEnroll, setShowEnroll] = useState(false);
  const [showDisable, setShowDisable] = useState(false);
  const [showRegenerate, setShowRegenerate] = useState(false);
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[] | null>(null);
  const [trustDays, setTrustDays] = useState(user?.preferences?.mfaTrustedDeviceDays ?? 30);

  const load = async () => {
    try {
      const [s, d] = await Promise.all([getMyMfaStatus(), getMyMfaTrustedDevices()]);
      setStatus(s);
      setDevices(d);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([getMyMfaStatus(), getMyMfaTrustedDevices()])
      .then(([s, d]) => {
        if (cancelled) return;
        setStatus(s);
        setDevices(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTrustDaysBlur = async () => {
    if (!user) return;
    const clamped = Math.min(90, Math.max(1, Math.round(trustDays) || 30));
    setTrustDays(clamped);
    if (clamped === (user.preferences?.mfaTrustedDeviceDays ?? 30)) return;
    await updatePreferences({ ...user.preferences, mfaTrustedDeviceDays: clamped });
  };

  const handleRevokeDevice = async (id: string) => {
    await revokeMyMfaTrustedDevice(id);
    await load();
  };

  if (!status) {
    return (
      <section className="card p-5">
        <Loader2 size={16} className="animate-spin text-text-tertiary" />
      </section>
    );
  }

  return (
    <section className="card p-5">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-body font-semibold text-text flex items-center gap-2">
          <ShieldCheck size={16} className="text-text-tertiary" />
          {t("settings.mfa.title")}
        </h2>
        {status.enabled ? (
          <button
            onClick={() => setShowDisable(true)}
            className="text-small text-error hover:text-error/80 font-medium cursor-pointer"
          >
            {t("common.disable")}
          </button>
        ) : (
          <button
            onClick={() => setShowEnroll(true)}
            className="text-small text-primary hover:text-primary-hover font-medium cursor-pointer"
          >
            {t("common.enable")}
          </button>
        )}
      </div>

      {!status.enabled && (
        <p className="text-small text-text-tertiary">{t("settings.mfa.disabledHint")}</p>
      )}

      {status.enabled && (
        <div className="mt-3 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-small text-text-secondary">
              {t("settings.mfa.backupCodesRemaining", { count: status.backupCodesRemaining })}
            </p>
            <button
              onClick={() => setShowRegenerate(true)}
              className="text-caption text-primary hover:text-primary-hover font-medium cursor-pointer"
            >
              {t("settings.mfa.regenerateCodes")}
            </button>
          </div>
          {status.backupCodesRemaining <= 2 && (
            <p className="text-caption text-error">{t("settings.mfa.lowBackupCodesWarning")}</p>
          )}

          <div>
            <label className={FIELD_LABEL}>{t("settings.mfa.trustedDeviceDuration")}</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={90}
                value={trustDays}
                onChange={(e) => setTrustDays(Number(e.target.value))}
                onBlur={handleTrustDaysBlur}
                className="w-20 px-3 py-1.5 text-body bg-background border border-border rounded-sm text-text focus:outline-none focus:border-primary"
              />
              <span className="text-small text-text-tertiary">{t("settings.mfa.days")}</span>
            </div>
          </div>

          <div>
            <p className={FIELD_LABEL}>{t("settings.mfa.trustedDevices")}</p>
            {devices.length === 0 ? (
              <p className="text-small text-text-tertiary">{t("settings.mfa.noTrustedDevices")}</p>
            ) : (
              <div className="space-y-2">
                {devices.map((device) => (
                  <div
                    key={device.id}
                    className="flex items-center justify-between py-2 px-3 bg-background rounded-sm border border-border"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Smartphone size={14} className="text-text-tertiary shrink-0" />
                      <span className="text-small text-text truncate">
                        {device.userAgent ?? t("settings.mfa.unknownDevice")}
                      </span>
                    </div>
                    <button
                      onClick={() => handleRevokeDevice(device.id)}
                      className="text-caption text-error hover:text-error/80 font-medium cursor-pointer shrink-0 ml-2"
                    >
                      {t("common.remove")}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {showEnroll && (
        <MfaEnrollModal
          onDone={() => {
            setShowEnroll(false);
            load();
          }}
          onClose={() => setShowEnroll(false)}
        />
      )}

      {showDisable && (
        <MfaReauthModal
          title={t("settings.mfa.disableTitle")}
          submitLabel={t("common.disable")}
          danger
          onClose={() => setShowDisable(false)}
          onConfirm={async (password, code, isBackupCode) => {
            await disableMfa(password, code, isBackupCode);
            setShowDisable(false);
            await load();
          }}
        />
      )}

      {showRegenerate && !regeneratedCodes && (
        <MfaReauthModal
          title={t("settings.mfa.regenerateTitle")}
          submitLabel={t("settings.mfa.regenerateCodes")}
          onClose={() => setShowRegenerate(false)}
          onConfirm={async (password, code, isBackupCode) => {
            const result = await regenerateMfaBackupCodes(password, code, isBackupCode);
            setRegeneratedCodes(result.backupCodes);
          }}
        />
      )}

      {showRegenerate && regeneratedCodes && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            setShowRegenerate(false);
            setRegeneratedCodes(null);
            load();
          }}
        >
          <div
            className="bg-surface rounded-lg p-6 max-w-sm w-full shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lead font-semibold text-text mb-4">
              {t("settings.mfa.regenerateTitle")}
            </h3>
            <BackupCodesDisplay codes={regeneratedCodes} />
            <div className="flex justify-end pt-4">
              <button
                onClick={() => {
                  setShowRegenerate(false);
                  setRegeneratedCodes(null);
                  load();
                }}
                className={btnPrimary}
              >
                {t("common.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// ============================================================
// API Tokens
// ============================================================

function ApiTokensSection() {
  const { t } = useTranslation();
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [tokenName, setTokenName] = useState("");
  const [access, setAccess] = useState<"full" | "display">("full");
  const [newTokenValue, setNewTokenValue] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const data = await getMyTokens();
      setTokens(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async () => {
    if (!tokenName.trim()) return;
    setCreating(true);
    try {
      const result = await createMyToken(
        tokenName.trim(),
        access === "display" ? access : undefined,
      );
      setNewTokenValue(result.token);
      setTokenName("");
      await load();
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    await deleteMyToken(id);
    await load();
  };

  const handleCopy = async (text: string) => {
    const succeeded = await copyToClipboard(text);
    if (succeeded) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section className="card p-5">
      <h2 className="text-body font-semibold text-text mb-4">{t("settings.apiTokens")}</h2>

      {newTokenValue && (
        <div className="mb-4 p-3 bg-success/10 border border-success/30 rounded-sm">
          <p className="text-caption text-success mb-2">{t("settings.tokenCreated")}</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-caption font-mono bg-background px-2 py-1 rounded-sm border border-border break-all">
              {newTokenValue}
            </code>
            <button
              onClick={() => handleCopy(newTokenValue)}
              className="p-1.5 text-text-secondary hover:text-text rounded-sm cursor-pointer"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      )}

      <div className="flex gap-2 mb-2">
        <input
          type="text"
          value={tokenName}
          onChange={(e) => setTokenName(e.target.value)}
          placeholder={t("settings.tokenName")}
          className="flex-1 px-3 py-2 text-body bg-background border border-border rounded-sm text-text placeholder:text-text-tertiary focus:outline-none focus:border-primary"
          onKeyDown={(e) => e.key === "Enter" && handleCreate()}
        />
        <button
          onClick={handleCreate}
          disabled={creating || !tokenName.trim()}
          className={btnSecondary}
        >
          <Plus size={14} />
          {t("settings.createToken")}
        </button>
      </div>
      <div className="mb-4">
        <SegmentedControl
          label={t("settings.tokenAccess")}
          value={access}
          onChange={setAccess}
          options={[
            { value: "full", label: t("settings.tokenAccessFull") },
            { value: "display", label: t("settings.tokenAccessDisplay") },
          ]}
        />
        <p className="text-caption text-text-tertiary mt-1.5">
          {t(
            access === "display"
              ? "settings.tokenAccessDisplayHint"
              : "settings.tokenAccessFullHint",
          )}
        </p>
      </div>

      {loading ? (
        <Loader2 size={16} className="animate-spin text-text-tertiary" />
      ) : tokens.length === 0 ? (
        <p className="text-small text-text-tertiary">{t("settings.noTokens")}</p>
      ) : (
        <div className="space-y-2">
          {tokens.map((token) => (
            <div
              key={token.id}
              className="flex items-center justify-between py-2 px-3 bg-background rounded-sm border border-border"
            >
              <div>
                <span className="text-small font-medium text-text">{token.name}</span>
                {token.scope && (
                  <span className="text-micro text-text-secondary ml-2">
                    {t(`settings.tokenScope.${token.scope}`)}
                  </span>
                )}
                <span className="text-micro text-text-tertiary ml-2">
                  {t("settings.lastUsed")}
                  {t("common.colon")}
                  {token.lastUsedAt
                    ? new Date(token.lastUsedAt).toLocaleDateString(currentLocale())
                    : t("settings.never")}
                </span>
              </div>
              <button
                onClick={() => handleRevoke(token.id)}
                className="text-caption text-error hover:text-error/80 font-medium cursor-pointer"
              >
                {t("settings.revokeToken")}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
