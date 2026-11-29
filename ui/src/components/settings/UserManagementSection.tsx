import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Plus, Trash2, ShieldCheck } from "lucide-react";
import { adminResetUserMfa, getUsers, createUser, updateUser, deleteUser } from "../../api";
import type { User, UserRole } from "../../types";
import { FIELD_LABEL } from "../ui/text-roles";

// ============================================================
// User Management (admin only)
// ============================================================

export function UserManagementSection({ currentUserId }: { currentUserId: string }) {
  const { t } = useTranslation();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("standard");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [rowError, setRowError] = useState("");

  const load = async () => {
    try {
      const data = await getUsers();
      setUsers(data);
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
    setError("");
    if (!newUsername || !newDisplayName || !newPassword) return;
    setCreating(true);
    try {
      await createUser({
        username: newUsername,
        displayName: newDisplayName,
        password: newPassword,
        role: newRole,
      });
      setShowAdd(false);
      setNewUsername("");
      setNewDisplayName("");
      setNewPassword("");
      setNewRole("standard");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setCreating(false);
    }
  };

  // Issue #1308 — the server refuses some row changes (the last enabled admin,
  // one's own account). Its reason is shown above the list, never swallowed.
  const runRowAction = async (action: () => Promise<unknown>) => {
    setRowError("");
    try {
      await action();
    } catch (err) {
      setRowError(err instanceof Error ? err.message : t("common.error"));
    }
    await load();
  };

  const handleToggleEnabled = (u: User) =>
    runRowAction(() => updateUser(u.id, { enabled: !u.enabled }));

  const handleChangeRole = (u: User, role: UserRole) =>
    runRowAction(() => updateUser(u.id, { role }));

  const handleDelete = async (u: User) => {
    if (u.id === currentUserId) return;
    if (!confirm(t("settings.deleteUserConfirm", { name: u.displayName }))) return;
    await runRowAction(() => deleteUser(u.id));
  };

  // Spec 151 FR6 — admin-assisted MFA reset for a locked-out user.
  const handleResetMfa = async (u: User) => {
    if (!confirm(t("settings.mfa.adminResetConfirm", { name: u.displayName }))) return;
    await runRowAction(() => adminResetUserMfa(u.id));
  };

  return (
    <section className="card p-5">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-body font-semibold text-text">{t("settings.userManagement")}</h2>
        <button
          onClick={() => setShowAdd(!showAdd)}
          className="flex items-center gap-1.5 text-small text-primary hover:text-primary-hover font-medium cursor-pointer"
        >
          <Plus size={14} />
          {t("settings.addUser")}
        </button>
      </div>

      {showAdd && (
        <div className="mb-4 p-4 bg-background rounded-md space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={FIELD_LABEL}>{t("auth.username")}</label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm text-text focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className={FIELD_LABEL}>{t("auth.displayName")}</label>
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm text-text focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className={FIELD_LABEL}>{t("auth.password")}</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm text-text focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className={FIELD_LABEL}>{t("settings.role")}</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-body border border-border bg-surface rounded-sm text-text focus:outline-none focus:border-primary"
              >
                <option value="standard">standard</option>
                <option value="admin">admin</option>
              </select>
            </div>
          </div>
          {error && <p className="text-small text-error">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleCreate}
              disabled={creating || !newUsername || !newDisplayName || !newPassword}
              className="px-4 py-2 text-small font-medium bg-primary-fill text-white rounded-sm hover:bg-primary-fill-hover transition-colors disabled:opacity-50"
            >
              {creating ? t("common.creating") : t("common.create")}
            </button>
            <button
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 text-small font-medium text-text-secondary hover:text-text rounded-sm border border-border hover:bg-border-light transition-colors"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {rowError && (
        <p role="alert" className="mb-3 text-small text-error">
          {rowError}
        </p>
      )}

      {loading ? (
        <Loader2 size={16} className="animate-spin text-text-tertiary" />
      ) : (
        <div className="space-y-2">
          {users.map((u) => (
            <div
              key={u.id}
              className="flex items-center justify-between py-2 px-3 bg-background rounded-sm border border-border"
            >
              <div className="flex items-center gap-3">
                <div>
                  <span className="text-small font-medium text-text">{u.displayName}</span>
                  <span className="text-micro text-text-tertiary ml-1.5">@{u.username}</span>
                </div>
                <select
                  value={u.role}
                  onChange={(e) => handleChangeRole(u, e.target.value as UserRole)}
                  className="text-micro px-2 py-0.5 border border-border bg-surface rounded-sm text-text-secondary"
                  disabled={u.id === currentUserId}
                >
                  <option value="standard">standard</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  onClick={() => handleToggleEnabled(u)}
                  disabled={u.id === currentUserId}
                  className={`text-micro px-2 py-0.5 rounded-sm font-medium cursor-pointer ${
                    u.enabled ? "bg-success/10 text-success" : "bg-error/10 text-error"
                  } ${u.id === currentUserId ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  {u.enabled ? t("settings.enabled") : t("common.disabled")}
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => handleResetMfa(u)}
                  className="p-1.5 text-text-tertiary hover:text-text rounded-sm cursor-pointer"
                  title={t("settings.mfa.adminResetTitle")}
                >
                  <ShieldCheck size={14} />
                </button>
                {u.id !== currentUserId && (
                  <button
                    onClick={() => handleDelete(u)}
                    className="p-1.5 text-text-tertiary hover:text-error rounded-sm cursor-pointer"
                    title={t("common.delete")}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
