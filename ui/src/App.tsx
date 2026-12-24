import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppLayout } from "./components/layout/AppLayout";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { FormerPage } from "./components/connections/FormerPage";
import { AdminRoute } from "./components/auth/AdminRoute";
import { lazyPage } from "./lib/lazy-page";
import { LoginPage } from "./pages/LoginPage";
import { SetupPage } from "./pages/SetupPage";
import { HomePage } from "./pages/HomePage";
import { DashboardPage } from "./pages/DashboardPage";

// Pages off the first screen load on first visit (#1187): the landing pages
// (Dashboard, Home) and the public ones stay in the entry chunk.
const DevicesPage = lazyPage(() => import("./pages/DevicesPage"), "DevicesPage");
const DeviceDetailPage = lazyPage(() => import("./pages/DeviceDetailPage"), "DeviceDetailPage");
const ZonesPage = lazyPage(() => import("./pages/ZonesPage"), "ZonesPage");
const ZoneDetailPage = lazyPage(() => import("./pages/ZoneDetailPage"), "ZoneDetailPage");
const EquipmentsPage = lazyPage(() => import("./pages/EquipmentsPage"), "EquipmentsPage");
const EquipmentDetailPage = lazyPage(
  () => import("./pages/EquipmentDetailPage"),
  "EquipmentDetailPage",
);
const SettingsPage = lazyPage(() => import("./pages/SettingsPage"), "SettingsPage");
// Spec 232 — opened from a pill: kept out of the entry chunk.
const RoomHistoryPage = lazyPage(() => import("./pages/RoomHistoryPage"), "RoomHistoryPage");
const ConnectionsPage = lazyPage(() => import("./pages/ConnectionsPage"), "ConnectionsPage");
const AddConnectionPage = lazyPage(() => import("./pages/AddConnectionPage"), "AddConnectionPage");
const ConnectionSetupPage = lazyPage(
  () => import("./pages/ConnectionSetupPage"),
  "ConnectionSetupPage",
);
const ConnectionPage = lazyPage(() => import("./pages/ConnectionPage"), "ConnectionPage");
const ExternalServicePage = lazyPage(
  () => import("./pages/ExternalServicePage"),
  "ExternalServicePage",
);
const RecipesPage = lazyPage(() => import("./pages/RecipesPage"), "RecipesPage");
const RecipePage = lazyPage(() => import("./pages/RecipePage"), "RecipePage");
const CamerasPage = lazyPage(() => import("./pages/CamerasPage"), "CamerasPage");
const ModesPage = lazyPage(() => import("./pages/ModesPage"), "ModesPage");
const ModeDetailPage = lazyPage(() => import("./pages/ModeDetailPage"), "ModeDetailPage");
const CalendarPage = lazyPage(() => import("./pages/CalendarPage"), "CalendarPage");
const LogsPage = lazyPage(() => import("./pages/LogsPage"), "LogsPage");
const BackupPage = lazyPage(() => import("./pages/BackupPage"), "BackupPage");
const HousePage = lazyPage(() => import("./pages/HousePage"), "HousePage");
const ContractPage = lazyPage(() => import("./pages/ContractPage"), "ContractPage");
const SolarPage = lazyPage(() => import("./pages/SolarPage"), "SolarPage");
const UsersPage = lazyPage(() => import("./pages/UsersPage"), "UsersPage");
const VersionPage = lazyPage(() => import("./pages/VersionPage"), "VersionPage");
const AnalysePage = lazyPage(() => import("./pages/AnalysePage"), "AnalysePage");
const MqttPublishersPage = lazyPage(
  () => import("./pages/MqttPublishersPage"),
  "MqttPublishersPage",
);
const NotificationPublishersPage = lazyPage(
  () => import("./pages/NotificationPublishersPage"),
  "NotificationPublishersPage",
);
const ServiceInstancePage = lazyPage(
  () => import("./pages/ServiceInstancePage"),
  "ServiceInstancePage",
);
const AnnexesPage = lazyPage(() => import("./pages/AnnexesPage"), "AnnexesPage");
const SharedAccessPage = lazyPage(() => import("./pages/SharedAccessPage"), "SharedAccessPage");
const EnergyPage = lazyPage(() => import("./components/energy/EnergyPage"), "EnergyPage");
const ProductionPage = lazyPage(
  () => import("./components/energy/ProductionPage"),
  "ProductionPage",
);
const LiveEnergyPage = lazyPage(
  () => import("./components/energy/LiveEnergyPage"),
  "LiveEnergyPage",
);
const BilanPage = lazyPage(() => import("./components/energy/BilanPage"), "BilanPage");

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Routes>
          {/* Public routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/setup" element={<SetupPage />} />

          {/* Protected routes — wrapped in AppLayout */}
          <Route
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            {/* Dashboard — default landing page */}
            <Route path="/dashboard" element={<DashboardPage />} />

            {/* Maison — zone-based view */}
            <Route path="/home" element={<HomePage />} />
            <Route path="/home/:zoneId" element={<HomePage />} />
            <Route path="/home/:zoneId/history" element={<RoomHistoryPage />} />

            {/* Settings pages */}
            {/* Admin-only config pages are wrapped in AdminRoute (standard users
              are redirected to the dashboard). Equipments/zones/modes stay
              reachable for consultation; their mutating controls are gated
              per-button instead, since standard users can still view them. */}
            <Route
              path="/devices"
              element={
                <AdminRoute>
                  <DevicesPage />
                </AdminRoute>
              }
            />
            <Route
              path="/devices/:id"
              element={
                <AdminRoute>
                  <DeviceDetailPage />
                </AdminRoute>
              }
            />
            <Route path="/equipments" element={<EquipmentsPage />} />
            <Route path="/equipments/:id" element={<EquipmentDetailPage />} />
            <Route path="/zones" element={<ZonesPage />} />
            <Route path="/zones/:id" element={<ZoneDetailPage />} />
            {/* Spec 248 — every camera of the house */}
            <Route path="/cameras" element={<CamerasPage />} />
            <Route path="/modes" element={<ModesPage />} />
            <Route path="/modes/:id" element={<ModeDetailPage />} />
            <Route
              path="/calendar"
              element={
                <AdminRoute>
                  <CalendarPage />
                </AdminRoute>
              }
            />
            <Route path="/energy" element={<Navigate to="/energy/live" replace />} />
            <Route path="/energy/live" element={<LiveEnergyPage />} />
            <Route path="/energy/bilan" element={<BilanPage />} />
            <Route path="/energy/consumption" element={<EnergyPage />} />
            <Route path="/energy/production" element={<ProductionPage />} />
            <Route path="/analyse" element={<AnalysePage />} />
            <Route path="/analyse/:chartId" element={<AnalysePage />} />
            <Route
              path="/shared-access"
              element={
                <AdminRoute>
                  <SharedAccessPage />
                </AdminRoute>
              }
            />
            <Route path="/settings" element={<SettingsPage />} />
            {/* Spec 243 — integrations and services, one place */}
            <Route
              path="/connections"
              element={
                <AdminRoute>
                  <ConnectionsPage />
                </AdminRoute>
              }
            />
            <Route
              path="/connections/add"
              element={
                <AdminRoute>
                  <AddConnectionPage />
                </AdminRoute>
              }
            />
            <Route
              path="/connections/add/:id"
              element={
                <AdminRoute>
                  <ConnectionSetupPage />
                </AdminRoute>
              }
            />
            <Route
              path="/connections/services/external/:key"
              element={
                <AdminRoute>
                  <ExternalServicePage />
                </AdminRoute>
              }
            />
            <Route
              path="/connections/services/:id"
              element={
                <AdminRoute>
                  <ServiceInstancePage />
                </AdminRoute>
              }
            />
            <Route
              path="/connections/:id"
              element={
                <AdminRoute>
                  <ConnectionPage />
                </AdminRoute>
              }
            />
            {/* The former addresses (bookmarks, links in messages) */}
            <Route path="/integrations" element={<FormerPage />} />
            <Route path="/settings/integrations" element={<FormerPage />} />
            <Route path="/plugins" element={<FormerPage />} />
            <Route path="/services" element={<FormerPage />} />
            <Route path="/services/:id" element={<FormerPage />} />
            <Route
              path="/recipes"
              element={
                <AdminRoute>
                  <RecipesPage />
                </AdminRoute>
              }
            />
            <Route
              path="/recipes/:recipeId"
              element={
                <AdminRoute>
                  <RecipePage />
                </AdminRoute>
              }
            />
            <Route
              path="/solite"
              element={
                <AdminRoute>
                  <AnnexesPage />
                </AdminRoute>
              }
            />
            <Route path="/annexes" element={<Navigate to="/solite" replace />} />
            <Route
              path="/mqtt-publishers"
              element={
                <AdminRoute>
                  <MqttPublishersPage />
                </AdminRoute>
              }
            />
            <Route
              path="/notification-publishers"
              element={
                <AdminRoute>
                  <NotificationPublishersPage />
                </AdminRoute>
              }
            />
            <Route
              path="/logs"
              element={
                <AdminRoute>
                  <LogsPage />
                </AdminRoute>
              }
            />
            <Route
              path="/backup"
              element={
                <AdminRoute>
                  <BackupPage />
                </AdminRoute>
              }
            />

            {/* The home's configuration, out of Settings (spec 220) */}
            <Route
              path="/house"
              element={
                <AdminRoute>
                  <HousePage />
                </AdminRoute>
              }
            />
            <Route
              path="/contract"
              element={
                <AdminRoute>
                  <ContractPage />
                </AdminRoute>
              }
            />
            <Route
              path="/solar"
              element={
                <AdminRoute>
                  <SolarPage />
                </AdminRoute>
              }
            />
            <Route
              path="/users"
              element={
                <AdminRoute>
                  <UsersPage />
                </AdminRoute>
              }
            />
            <Route
              path="/version"
              element={
                <AdminRoute>
                  <VersionPage />
                </AdminRoute>
              }
            />

            {/* Default redirect to Dashboard */}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
