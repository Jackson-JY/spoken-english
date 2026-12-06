import { Route, Routes } from 'react-router-dom';
import { RequireAuth, RequireRole } from './components/Auth';
import { AdminLayout, UserLayout } from './components/Layouts';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { SessionPage } from './pages/SessionPage';
import { AttemptPage } from './pages/AttemptPage';
import { AttemptReportPage } from './pages/AttemptReportPage';
import { DailyReportPage } from './pages/DailyReportPage';
import { ReviewPage } from './pages/ReviewPage';
import { ChunksPage } from './pages/ChunksPage';
import { ErrorsPage } from './pages/ErrorsPage';
import { HandbookPage } from './pages/HandbookPage';
import { StatsPage } from './pages/StatsPage';
import { SettingsPage } from './pages/SettingsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminJobsPage } from './pages/admin/AdminJobsPage';
import { AdminUsagePage } from './pages/admin/AdminUsagePage';
import { AdminTemplatesPage } from './pages/admin/AdminTemplatesPage';
import { AdminAuditsPage } from './pages/admin/AdminAuditsPage';

export function App() {
  return <Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route element={<RequireAuth />}>
      <Route element={<RequireRole role="user" />}>
        <Route element={<UserLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="/sessions/:sessionId" element={<SessionPage />} />
          <Route path="/attempts/:attemptId" element={<AttemptPage />} />
          <Route path="/attempts/:attemptId/report" element={<AttemptReportPage />} />
          <Route path="/reports/daily" element={<DailyReportPage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/chunks" element={<ChunksPage />} />
          <Route path="/errors" element={<ErrorsPage />} />
          <Route path="/handbook" element={<HandbookPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>
      <Route element={<RequireRole role="admin" />}>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminOverviewPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="jobs" element={<AdminJobsPage />} />
          <Route path="usage" element={<AdminUsagePage />} />
          <Route path="templates" element={<AdminTemplatesPage />} />
          <Route path="audits" element={<AdminAuditsPage />} />
        </Route>
      </Route>
    </Route>
    <Route path="*" element={<NotFoundPage />} />
  </Routes>;
}
