import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
const AdmissionApplications = lazy(
  () => import("./pages/AdmissionApplications"),
);
const AdmissionApplicationDetail = lazy(
  () => import("./pages/AdmissionApplicationDetail"),
);
const FormsDocuments = lazy(() => import("./pages/FormsDocuments"));
const RegistrationFormPreview = lazy(
  () => import("./pages/RegistrationFormPreview"),
);
const TeacherAssignments = lazy(() => import("./pages/TeacherAssignments"));
const TeacherWorkspace = lazy(() => import("./pages/TeacherWorkspace"));
const TeacherAttendance = lazy(() => import("./pages/TeacherAttendance"));
const Announcements = lazy(() => import("./pages/Announcements"));
const ManagementReports = lazy(() => import("./pages/ManagementReports"));
import StudentLogin from "./pages/StudentLogin";
const StudentPortal = lazy(() => import("./pages/StudentPortal"));
const ParentPortal = lazy(() => import("./pages/ParentPortal"));
const Timetable = lazy(() => import("./pages/Timetable"));
const Homework = lazy(() => import("./pages/Homework"));
import Register from "./pages/Register";
import RecoveryLogin from "./pages/RecoveryLogin";
import PortalSelection from "./pages/PortalSelection";
import Landing from "./pages/Landing";
import { PublicInfo } from "./components/PublicSupport";
import Login from "./pages/Login";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Backups = lazy(() => import("./pages/Backups"));
const SchoolBackups = lazy(() => import("./pages/SchoolBackups"));
const Schools = lazy(() => import("./pages/Schools"));
import Layout from "./components/Layout";
const ChangePassword = lazy(() => import("./pages/ChangePassword"));
const SchoolDashboard = lazy(() => import("./pages/SchoolDashboard"));
const AcademicStructure = lazy(() => import("./pages/AcademicStructure"));
const SchoolProfile = lazy(() => import("./pages/SchoolProfile"));
const StaffManagement = lazy(() => import("./pages/StaffManagement"));
const StudentManagement = lazy(() => import("./pages/StudentManagement"));
const StudentProfile = lazy(() => import("./pages/StudentProfile"));
const GuardianManagement = lazy(() => import("./pages/GuardianManagement"));
const GuardianProfile = lazy(() => import("./pages/GuardianProfile"));
const AttendanceMarking = lazy(() => import("./pages/AttendanceMarking"));
const AttendanceReports = lazy(() => import("./pages/AttendanceReports"));
import FinanceLayout from "./components/FinanceLayout";
const FeeStructures = lazy(() => import("./pages/FeeStructures"));
const StudentInvoices = lazy(() => import("./pages/StudentInvoices"));
const InvoiceAccount = lazy(() => import("./pages/InvoiceAccount"));
const FinancePayments = lazy(() => import("./pages/FinancePayments"));
const PaymentReceipt = lazy(() => import("./pages/PaymentReceipt"));
const FinancialReports = lazy(() => import("./pages/FinancialReports"));
const Examinations = lazy(() => import("./pages/Examinations"));
const ExaminationWorkspace = lazy(() => import("./pages/ExaminationWorkspace"));
const StudentReportCard = lazy(() => import("./pages/StudentReportCard"));
import { dashboardPath } from "./lib/navigation";
import DesktopSetup from "./components/DesktopSetup";
const CloudSync = lazy(() => import("./pages/CloudSync"));
const OwnerConsole = lazy(() => import("./pages/OwnerConsole"));
const Licenses = lazy(() => import("./pages/Licenses"));
const Modules = lazy(() => import("./pages/Modules"));
import { CloudAccessProvider } from "./context/CloudAccessContext";
function Protected({ role, passwordPage = false }) {
  const { user, loading, loginPath } = useAuth();
  const location = useLocation();
  if (user?.recoveryOnly && location.pathname !== "/school-recovery")
    return <Navigate to="/school-recovery" replace />;
  if (loading)
    return <div className="screen-loading">Opening your workspace…</div>;
  // The signed-in Super Admin dashboard still owns the index route.
  if (!user && location.pathname === "/") return <Landing />;
  if (!user)
    return (
      <Navigate
        to={
          loginPath ||
          (location.pathname === "/school-recovery"
            ? "/recovery-login"
            : null) ||
          (role === "parent"
            ? "/parent-login"
            : role === "student"
              ? "/student-login"
              : role === "teacher"
                ? "/teacher-login"
                : role === "school_admin"
                  ? "/school-login"
                  : "/login")
        }
        replace
      />
    );
  if (user.mustChangePassword && !passwordPage)
    return <Navigate to="/change-password" replace />;
  if (passwordPage && !user.mustChangePassword)
    return <Navigate to={dashboardPath(user)} replace />;
  if (role && !(Array.isArray(role) ? role : [role]).includes(user.role))
    return <Navigate to={dashboardPath(user)} replace />;
  return <Outlet />;
}
export default function App() {
  return (
    <CloudAccessProvider>
      <DesktopSetup>
        <Suspense
          fallback={
            <div className="screen-loading" role="status">
              Loading workspace?
            </div>
          }
        >
          <Routes>
            <Route path="/help" element={<PublicInfo page="help" />} />
            <Route path="/terms" element={<PublicInfo page="terms" />} />
            <Route path="/contact" element={<PublicInfo page="contact" />} />
            <Route path="/register" element={<Register />} />
            <Route path="/recovery-login" element={<RecoveryLogin />} />
            <Route path="/portals" element={<PortalSelection />} />
            <Route path="/login" element={<Login />} />
            <Route path="/school-login" element={<Login schoolLogin />} />
            <Route path="/student-login" element={<StudentLogin />} />
            <Route path="/teacher-login" element={<Login teacherLogin />} />
            <Route path="/parent-login" element={<Login parentLogin />} />
            <Route
              element={
                <Protected
                  role={["school_admin", "teacher", "student", "parent"]}
                  passwordPage
                />
              }
            >
              <Route path="/change-password" element={<ChangePassword />} />
            </Route>
            <Route element={<Protected role="super_admin" />}>
              <Route element={<Layout />}>
                <Route index element={<Dashboard />} />
                <Route path="modules" element={<Modules />} />
                <Route path="schools" element={<Schools />} />
                <Route path="backups" element={<Backups />} />
                <Route path="licenses" element={<Licenses />} />
                <Route path="owner" element={<OwnerConsole />} />
                <Route
                  path="school-recovery"
                  element={<SchoolBackups replacement />}
                />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
            <Route element={<Protected role="school_admin" />}>
              <Route path="school" element={<Layout />}>
                <Route index element={<SchoolDashboard />} />
                <Route path="modules" element={<Modules />} />
                <Route path="backups" element={<SchoolBackups />} />
                <Route path="license" element={<Licenses />} />
                <Route path="cloud-sync" element={<CloudSync />} />
                <Route path="timetable" element={<Timetable />} />
                <Route path="reports" element={<ManagementReports />} />
                <Route
                  path="announcements"
                  element={<Announcements role="school_admin" />}
                />
                <Route path="staff" element={<StaffManagement />} />
                <Route
                  path="teacher-assignments"
                  element={<TeacherAssignments />}
                />
                <Route path="students" element={<StudentManagement />} />
                <Route
                  path="applications"
                  element={<AdmissionApplications />}
                />
                <Route
                  path="applications/:id"
                  element={<AdmissionApplicationDetail />}
                />
                <Route path="forms" element={<FormsDocuments />} />
                <Route
                  path="forms/templates/:type"
                  element={<RegistrationFormPreview generic />}
                />
                <Route
                  path="documents/:id"
                  element={<RegistrationFormPreview />}
                />
                <Route path="students/:id" element={<StudentProfile />} />
                <Route path="guardians" element={<GuardianManagement />} />
                <Route path="guardians/:id" element={<GuardianProfile />} />
                <Route path="examinations" element={<Examinations />} />
                <Route
                  path="examinations/:id"
                  element={<ExaminationWorkspace />}
                />
                <Route
                  path="examinations/:id/report-cards/:studentId"
                  element={<StudentReportCard />}
                />
                <Route
                  path="attendance"
                  element={<Navigate to="/school/attendance/student" replace />}
                />
                <Route
                  path="attendance/student"
                  element={<AttendanceMarking key="student" kind="student" />}
                />
                <Route
                  path="attendance/staff"
                  element={<AttendanceMarking key="staff" kind="staff" />}
                />
                <Route
                  path="attendance/reports"
                  element={<AttendanceReports />}
                />
                <Route
                  path="teachers"
                  element={<Navigate to="/school/staff" replace />}
                />
                <Route path="profile" element={<SchoolProfile />} />
                <Route
                  path="settings"
                  element={<Navigate to="/school/profile" replace />}
                />
                <Route
                  path="academics"
                  element={<Navigate to="/school/sessions" replace />}
                />
                {["sessions", "terms", "classes", "subjects"].map((kind) => (
                  <Route
                    key={kind}
                    path={kind}
                    element={<AcademicStructure key={kind} kind={kind} />}
                  />
                ))}
                <Route path="finance" element={<FinanceLayout />}>
                  <Route
                    index
                    element={<Navigate to="/school/finance/reports" replace />}
                  />
                  <Route path="structures" element={<FeeStructures />} />
                  <Route path="invoices" element={<StudentInvoices />} />
                  <Route path="invoices/:id" element={<InvoiceAccount />} />
                  <Route
                    path="payments"
                    element={<FinancePayments key="payments" />}
                  />
                  <Route
                    path="receipts"
                    element={<FinancePayments key="receipts" receipts />}
                  />
                  <Route path="receipts/:id" element={<PaymentReceipt />} />
                  <Route path="reports" element={<FinancialReports />} />
                </Route>
              </Route>
            </Route>
            <Route element={<Protected role="parent" />}>
              <Route path="parent" element={<Layout />}>
                <Route index element={<ParentPortal />} />
                <Route path="modules" element={<Modules />} />
                <Route path="children/:childId" element={<ParentPortal />}>
                  <Route
                    path="announcements"
                    element={<Announcements role="parent" />}
                  />
                  <Route
                    path="assignments"
                    element={<Homework role="parent" />}
                  />
                  <Route
                    path="assignments/:homeworkId"
                    element={<Homework role="parent" />}
                  />
                  <Route
                    path="timetable"
                    element={<Timetable role="parent" />}
                  />
                  <Route index element={<Navigate to="dashboard" replace />} />
                  {[
                    "dashboard",
                    "profile",
                    "attendance",
                    "results",
                    "report-cards",
                    "fees",
                    "settings",
                  ].map((mode) => (
                    <Route
                      key={mode}
                      path={mode}
                      element={<StudentPortal key={mode} mode={mode} parent />}
                    />
                  ))}
                  <Route
                    path="report-cards/:cardId"
                    element={<StudentReportCard portal parent />}
                  />
                  <Route
                    path="fees/receipts/:id"
                    element={<StudentPortal mode="receipt" parent />}
                  />
                </Route>
              </Route>
            </Route>
            <Route element={<Protected role="student" />}>
              <Route path="student" element={<Layout />}>
                <Route path="modules" element={<Modules />} />
                <Route path="announcements" element={<Announcements />} />
                <Route
                  path="assignments"
                  element={<Homework role="student" />}
                />
                <Route
                  path="assignments/:homeworkId"
                  element={<Homework role="student" />}
                />
                <Route
                  path="timetable"
                  element={<Timetable role="student" />}
                />
                <Route
                  index
                  element={<Navigate to="/student/dashboard" replace />}
                />
                {[
                  "dashboard",
                  "profile",
                  "subjects",
                  "attendance",
                  "results",
                  "report-cards",
                  "fees",
                  "settings",
                ].map((mode) => (
                  <Route
                    key={mode}
                    path={mode}
                    element={<StudentPortal key={mode} mode={mode} />}
                  />
                ))}
                <Route
                  path="report-cards/:cardId"
                  element={<StudentReportCard portal />}
                />
                <Route
                  path="fees/receipts/:id"
                  element={<StudentPortal mode="receipt" />}
                />
              </Route>
            </Route>
            <Route element={<Protected role="teacher" />}>
              <Route path="teacher" element={<Layout />}>
                <Route path="modules" element={<Modules />} />
                <Route
                  path="announcements"
                  element={<Announcements role="teacher" />}
                />
                <Route path="assignments" element={<Homework />} />
                <Route path="assignments/:homeworkId" element={<Homework />} />
                <Route
                  path="timetable"
                  element={<Timetable role="teacher" />}
                />
                <Route
                  index
                  element={<TeacherWorkspace key="overview" mode="overview" />}
                />
                <Route path="examinations" element={<Examinations />} />
                <Route path="attendance" element={<TeacherAttendance />} />
                {["classes", "subjects", "students", "profile", "settings"].map(
                  (mode) => (
                    <Route
                      key={mode}
                      path={mode}
                      element={<TeacherWorkspace key={mode} mode={mode} />}
                    />
                  ),
                )}
                <Route
                  path="students/:id"
                  element={<TeacherWorkspace key="student" mode="student" />}
                />

                <Route
                  path="examinations/:id"
                  element={<ExaminationWorkspace />}
                />
              </Route>
            </Route>
          </Routes>
        </Suspense>
      </DesktopSetup>
    </CloudAccessProvider>
  );
}
