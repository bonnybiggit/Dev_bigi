import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, errorMessage } from "../lib/api";
import { readNotificationCache } from "../lib/notifications";
export default function NotificationRecord() {
  const { search } = useLocation(),
    { user } = useAuth();
  const key = new URLSearchParams(search).get("notification");
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    setState(null);
    api
      .get(`/notifications/${key}`)
      .then(({ data }) => {
        if (live) setState({ record: data.record });
      })
      .catch((error) => {
        if (!live) return;
        const cached =
          !error.response &&
          readNotificationCache(user).records.find((r) => r.key === key);
        setState(
          cached
            ? { record: cached, offline: true }
            : { error: errorMessage(error) },
        );
      });
    return () => {
      live = false;
    };
  }, [key, user]);
  if (!key) return null;
  return (
    <section
      className="panel notification-record"
      aria-label="Selected notification record"
      tabIndex={-1}
    >
      {!state ? (
        <p role="status">Opening record...</p>
      ) : state.error ? (
        <p role="alert">{state.error}</p>
      ) : (
        <>
          <div className="eyebrow">{state.record.kind}</div>
          <h2>{state.record.title}</h2>
          {state.offline && (
            <p role="status">Saved record; reconnect to check for updates.</p>
          )}
          <dl>
            {Object.entries(state.record.details || {}).map(([name, value]) => (
              <div key={name}>
                <dt>
                  {{
                    body: "Message",
                    authorName: "Author",
                    personName: "Name",
                    date: "Date",
                    status: "Status",
                    className: "Class",
                    period: "Period",
                    day: "Day (Monday = 1)",
                    startMinute: "Start time",
                    endMinute: "End time",
                    subjectName: "Subject",
                    staffName: "Teacher",
                  }[name] || name}
                </dt>
                <dd>
                  {["startMinute", "endMinute"].includes(name)
                    ? `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`
                    : String(value)}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
