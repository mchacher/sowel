import { useTranslation } from "react-i18next";
import { useAuth } from "../store/useAuth";
import { UserManagementSection } from "../components/settings/UserManagementSection";
import { SharedAccessSettings } from "../components/settings/SharedAccessSettings";
import { TOP_LEVEL_H1 } from "../components/layout/page-title";

/** Administration > Users (spec 220): the accounts, then the shared access switch (`#shared-access`), two ways to let someone in. */
export function UsersPage() {
  const { t } = useTranslation();
  const currentUserId = useAuth((s) => s.user?.id ?? "");

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-3 lg:mb-5">
        <h1 className={TOP_LEVEL_H1}>{t("nav.users")}</h1>
      </div>
      <div className="max-w-[720px] space-y-6">
        <UserManagementSection currentUserId={currentUserId} />
        <SharedAccessSettings />
      </div>
    </div>
  );
}
