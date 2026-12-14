import { useEffect, useRef, useState } from "react";
import {
  NavLink,
  Link,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ArrowLeft,
  LayoutGrid,
  LogOut,
  Menu,
  X,
  ChevronRight,
} from "lucide-react";
import NotificationBell from "./NotificationBell";
import NotificationRecord from "./NotificationRecord";
import GlobalSearch from "./GlobalSearch";
import Brand from "./Brand";
import PoweredBy from "./PoweredBy";
import { brand } from "../lib/branding";
import LicenseNotice from "./LicenseNotice";
import WorkspaceWelcome from "./WorkspaceWelcome";
import {
  WorkspaceLicenseProvider,
  useWorkspaceLicense,
} from "../context/WorkspaceLicenseContext";
import { ThemeControl } from "../context/ThemeContext";
import { modulesFor, moduleHome } from "../lib/workspace";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
const roles = {
  super_admin: "Platform workspace",
  school_admin: "School administration",
  teacher: "Teacher workspace",
  student: "Student workspace",
  parent: "Parent workspace",
};
function Shell() {
  const { user, school, logout } = useAuth();
  const workspaceRole = user.recoveryOnly
    ? "School recovery"
    : roles[user.role];
  const navigate = useNavigate();
  const [passport, setPassport] = useState("");
  useEffect(() => {
    if (user.role !== "student") return;
    let live = true;
    const load = () =>
      api
        .get("/student/context")
        .then(({ data }) => {
          if (live) setPassport(data.student.passportUrl || "");
        })
        .catch(() => {});
    load();
    window.addEventListener("passport-changed", load);
    return () => {
      live = false;
      window.removeEventListener("passport-changed", load);
    };
  }, [user.id, user.role]);
  const [open, setOpen] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const sidebarRef = useRef(null),
    toggleRef = useRef(null),
    contentRef = useRef(null);
  const [mobile, setMobile] = useState(
    () => window.matchMedia("(max-width: 700px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 700px)");
    const resize = () => {
      setMobile(media.matches);
      setOpen(false);
    };
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    if (!mobile || !open) return;
    const sidebar = sidebarRef.current;
    const toggle = toggleRef.current;
    const controls = () =>
      [
        ...sidebar.querySelectorAll("a[href],button:not([disabled]),summary"),
      ].filter((element) => element.getClientRects().length);
    sidebar.querySelector(".mobile-close")?.focus();
    const keydown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
      if (event.key === "Tab") {
        const elements = controls(),
          first = elements[0],
          last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    sidebar.addEventListener("keydown", keydown);
    return () => {
      sidebar.removeEventListener("keydown", keydown);
      toggle?.focus();
    };
  }, [mobile, open]);
  const location = useLocation(),
    status = useWorkspaceLicense();
  useEffect(() => {
    setOpen(false);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [location.pathname, location.search]);
  const modules = user.recoveryOnly ? [] : modulesFor(user.role),
    home = user.recoveryOnly ? "/school-recovery" : moduleHome(user.role);
  const groups = [...new Set(modules.map((m) => m.group))];
  const current = [...modules]
    .sort((a, b) => b.path.length - a.path.length)
    .find(
      (m) =>
        location.pathname === m.path ||
        (m.path !== "/" && location.pathname.startsWith(m.path + "/")),
    );
  useEffect(() => {
    document.title = school?.name || brand.productName;
  }, [school]);
  async function signOut() {
    setBusy(true);
    try {
      await logout();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className={
        "app-shell workspace-shell" +
        (user.recoveryOnly ? " recovery-workspace" : "")
      }
    >
      {open && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        id="workspace-navigation"
        ref={sidebarRef}
        className={"sidebar " + (open ? "is-open" : "")}
        inert={mobile && !open}
        role={mobile && open ? "dialog" : undefined}
        aria-modal={mobile && open ? true : undefined}
        aria-label="Workspace navigation"
      >
        <div className="sidebar-identity">
          <Brand school={school} />
          <div className="workspace-label">{workspaceRole}</div>
        </div>
        <button
          className="mobile-close icon-button"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        >
          <X />
        </button>
        <nav className="sidebar-menu" aria-label="Main navigation">
          <NavLink
            className="modules-nav"
            to={home}
            onClick={() => setOpen(false)}
          >
            <LayoutGrid size={20} />
            Modules
          </NavLink>
          {groups.map((group) => (
            <details
              className="nav-group"
              key={group}
              open={
                modules.some(
                  (m) => m.group === group && current?.path === m.path,
                ) && location.pathname !== home
              }
            >
              <summary>
                {group}
                <ChevronRight size={14} />
              </summary>
              {modules
                .filter((m) => m.group === group)
                .map((m) => (
                  <NavLink
                    key={m.path}
                    to={m.path}
                    end
                    onClick={() => setOpen(false)}
                  >
                    {m.label}
                  </NavLink>
                ))}
            </details>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {passport && (
            <img
              className="student-passport"
              src={passport}
              alt={user.name + " passport"}
            />
          )}
          <p className="sidebar-user">
            {user.name}
            <small>{workspaceRole}</small>
          </p>
          <button className="logout" onClick={signOut} disabled={busy}>
            <LogOut size={18} />
            {busy ? "Signing out..." : "Sign out"}
          </button>
          {error && (
            <p className="sidebar-error" role="alert">
              {error}
            </p>
          )}
          <div className="sidebar-footer">
            <PoweredBy />
          </div>
        </div>
      </aside>
      <div className="main-shell" inert={mobile && open}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="mobile-toggle icon-button"
              ref={toggleRef}
              aria-expanded={mobile && open}
              aria-controls="workspace-navigation"
              aria-label="Open navigation"
              onClick={() => setOpen(true)}
            >
              <Menu />
            </button>
            <span>{workspaceRole}</span>
            <span className="slash">/</span>
            <strong>
              {location.pathname === home
                ? "Modules"
                : current?.label || "Workspace"}
            </strong>
          </div>
          {!user.recoveryOnly && (
            <GlobalSearch
              key={`${user.id || user._id}:${user.schoolId || ""}:${user.role}`}
            />
          )}
          <div className="workspace-controls">
            {!user.recoveryOnly && (
              <NotificationBell
                key={`${user.id || user._id}:${user.schoolId || ""}:${user.role}`}
              />
            )}
            <span
              className={
                "license-pill " +
                (status?.readOnly ? "restricted" : status?.state || "checking")
              }
              title={
                status?.license
                  ? "Expires " +
                    new Date(status.license.expiresAt).toLocaleDateString(
                      "en-NG",
                      { timeZone: "Africa/Lagos" },
                    )
                  : "License permissions are enforced by the server"
              }
            >
              License: {status?.state || "checking"}
            </span>
            <ThemeControl />
            <span className="avatar" aria-label={user.name}>
              {passport ? (
                <img src={passport} alt="My passport" />
              ) : (
                user.name.slice(0, 1).toUpperCase()
              )}
            </span>
          </div>
        </header>
        <div className="workspace-content" ref={contentRef}>
          <main>
            {location.pathname === home && <WorkspaceWelcome />}
            {location.pathname !== home && (
              <div className="workspace-back-links no-print">
                <button
                  className="back-to-modules"
                  onClick={() =>
                    window.history.state?.idx > 0
                      ? navigate(-1)
                      : navigate(home)
                  }
                >
                  <ArrowLeft size={16} />
                  Back to previous page
                </button>
                <Link className="back-to-modules" to={home}>
                  <ArrowLeft size={16} />
                  Back to Modules
                </Link>
              </div>
            )}
            {!user.recoveryOnly && <LicenseNotice />}
            <NotificationRecord />
            <Outlet />
          </main>
          <footer className="main-footer">
            <span>{school?.name || brand.productName}</span>
            <PoweredBy />
          </footer>
        </div>
      </div>
    </div>
  );
}
export default function Layout() {
  return (
    <WorkspaceLicenseProvider>
      <Shell />
    </WorkspaceLicenseProvider>
  );
}
