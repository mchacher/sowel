import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { ChevronRight, DoorOpen, Home, Layers, X } from "lucide-react";
import { useZones } from "../../store/useZones";
import { useUiState } from "../../store/useUiState";
import type { ZoneWithChildren } from "../../types";

/**
 * The zone tree the top bar burger opens below lg. It lives in the layout, next
 * to the burger, so it opens on every /home page, a room's history included.
 */
export function MobileZoneDrawer() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const tree = useZones((s) => s.tree);
  const open = useUiState((s) => s.zoneDrawerOpen);
  const close = useUiState((s) => s.closeZoneDrawer);
  const currentZoneId = pathname.match(/^\/home\/([^/]+)/)?.[1];

  // The layout outlives the page: Back must not leave the drawer over the next one.
  useEffect(() => close(), [pathname, close]);

  if (!open) return null;

  const select = (id: string) => {
    navigate(`/home/${id}`);
    close();
  };

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/30" onClick={close} />
      {/* Drawer panel */}
      <div className="fixed inset-y-0 left-0 w-[280px] bg-surface border-r border-border shadow-lg animate-slide-left overflow-y-auto">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2">
            <Home size={18} strokeWidth={1.5} className="text-primary" />
            <span className="text-lead font-semibold text-text">{t("nav.maison")}</span>
          </div>
          <button
            onClick={close}
            className="p-1.5 rounded-sm text-text-tertiary hover:text-text-secondary hover:bg-border-light transition-colors"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <nav className="py-2">
          {tree.map((zone) => (
            <ZoneTreeItem
              key={zone.id}
              zone={zone}
              currentZoneId={currentZoneId}
              onSelect={select}
              depth={0}
            />
          ))}
        </nav>
      </div>
    </div>
  );
}

function ZoneTreeItem({
  zone,
  currentZoneId,
  onSelect,
  depth,
}: {
  zone: ZoneWithChildren;
  currentZoneId: string | undefined;
  onSelect: (id: string) => void;
  depth: number;
}) {
  const isActive = zone.id === currentZoneId;
  const hasChildren = zone.children.length > 0;
  const [expanded, setExpanded] = useState(true);
  const Icon = hasChildren ? Layers : DoorOpen;

  return (
    <div>
      <button
        onClick={() => {
          if (hasChildren) {
            setExpanded(!expanded);
          }
          onSelect(zone.id);
        }}
        className={`w-full flex items-center gap-2 px-4 py-2.5 text-left transition-colors ${
          isActive ? "bg-primary/8 text-primary font-medium" : "text-text hover:bg-border-light"
        }`}
        style={{ paddingLeft: `${16 + depth * 16}px` }}
      >
        {hasChildren && (
          <ChevronRight
            size={14}
            strokeWidth={2}
            className={`text-text-tertiary transition-transform duration-200 flex-shrink-0 ${expanded ? "rotate-90" : ""}`}
          />
        )}
        {!hasChildren && <span className="w-[14px] flex-shrink-0" />}
        <Icon
          size={16}
          strokeWidth={1.5}
          className={isActive ? "text-primary" : "text-text-tertiary"}
        />
        <span className="text-body truncate">{zone.name}</span>
      </button>
      {hasChildren && expanded && (
        <div>
          {zone.children.map((child) => (
            <ZoneTreeItem
              key={child.id}
              zone={child}
              currentZoneId={currentZoneId}
              onSelect={onSelect}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}
