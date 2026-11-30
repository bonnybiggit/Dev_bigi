import { useEffect, useState } from "react";
import {
  Link,
  Outlet,
  useNavigate,
  useParams,
  useLocation,
} from "react-router-dom";
import NoticeNotifications from "../components/NoticeNotifications";
import { api, errorMessage } from "../lib/api";
export default function ParentPortal() {
  const location = useLocation();
  const { childId } = useParams(),
    navigate = useNavigate();
  const [children, setChildren] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api
      .get("/parent/children")
      .then(({ data }) => {
        if (live) {
          setChildren(data.children);
          setError("");
        }
      })
      .catch((e) => {
        if (live) {
          setChildren(null);
          setError(errorMessage(e));
        }
      });
    return () => {
      live = false;
    };
  }, [childId]);
  const child = children?.find((c) => c._id === childId);
  return (
    <div className="teacher-workspace">
      <section className="panel no-print">
        <h1>Parent Portal</h1>
        <p>
          One account for your verified children. Select a child to view their
          individual records.
        </p>
        {error && (
          <p role="alert" className="alert error">
            {error}
          </p>
        )}
        {!children && !error && <p role="status">Loading children...</p>}
        {children && (
          <>
            <label>
              Child
              <select
                value={child ? childId : ""}
                onChange={(e) =>
                  navigate(
                    e.target.value
                      ? `/parent/children/${e.target.value}/dashboard`
                      : "/parent",
                  )
                }
              >
                <option value="">Choose a child</option>
                {children.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.firstName} {c.lastName} ({c.admissionNumber})
                  </option>
                ))}
              </select>
            </label>
            {children.length === 0 && (
              <p>
                No verified active child links. Contact your school
                administrator.
              </p>
            )}
          </>
        )}
        {child && (
          <nav className="parent-child-nav" aria-label="Child records">
            {[
              "dashboard",
              "profile",
              "attendance",
              "timetable",
              "assignments",
              "announcements",
              "results",
              "report-cards",
              "fees",
              "settings",
            ].map((path) => (
              <Link
                className="btn secondary"
                key={path}
                to={`/parent/children/${childId}/${path}`}
              >
                {
                  {
                    dashboard: "Overview",
                    profile: "Child profile",
                    attendance: "Attendance",
                    timetable: "Timetable",
                    assignments: "Homework & Assignments",
                    announcements: "Announcements",
                    results: "Published results",
                    "report-cards": "Report cards",
                    fees: "Payments & balances",
                    settings: "Password",
                  }[path]
                }
              </Link>
            ))}
          </nav>
        )}
      </section>
      {childId && children && !child && (
        <p role="alert">Child unavailable. Select a verified child.</p>
      )}
      {child && location.pathname.endsWith("/dashboard") && (
        <NoticeNotifications
          key={`notices-${childId}`}
          base={`/parent/children/${childId}/announcements`}
          to={`/parent/children/${childId}/announcements`}
        />
      )}
      {child && <Outlet key={childId} />}
    </div>
  );
}
