import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../lib/api";
export default function NoticeNotifications({ base, to }) {
  const [data, setData] = useState(null),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    async function load() {
      try {
        const r = await api.get(`${base}/summary`);
        if (live) {
          setData(r.data);
          setError("");
        }
      } catch (e) {
        if (live) {
          setData(null);
          setError(errorMessage(e));
        }
      }
    }
    load();
    const timer = setInterval(load, 60000);
    window.addEventListener("notices-changed", load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("notices-changed", load);
    };
  }, [base]);
  return (
    <section
      className="panel notice-notifications no-print"
      aria-label="Announcement notifications"
    >
      <h2>Announcements & Notices</h2>
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <>
          <p role="status">
            {data.unread} unread · {data.total} current notices
          </p>
          {data.latest.map((row) => (
            <p key={row._id}>
              <strong className={`notice-priority notice-${row.priority}`}>
                {row.priority}
              </strong>{" "}
              {row.title}
            </p>
          ))}
          <Link className="text-link" to={to}>
            View announcements
          </Link>
        </>
      ) : (
        <p role="status">Loading notices...</p>
      )}
    </section>
  );
}
