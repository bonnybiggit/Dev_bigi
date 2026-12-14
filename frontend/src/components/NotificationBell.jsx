import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Bell, X } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import {
  readNotificationCache,
  saveNotificationCache,
  clearNotificationCache,
  notificationIsRead,
  queueNotificationRead,
} from "../lib/notifications";

export default function NotificationBell() {
  const { user } = useAuth();
  const [data, setData] = useState(() => readNotificationCache(user));
  const [open, setOpen] = useState(false),
    [offline, setOffline] = useState(false),
    [storageError, setStorageError] = useState(false);
  const current = useRef(data),
    panel = useRef(null),
    trigger = useRef(null),
    refresh = useRef(() => {});
  const location = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (!panel.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    let live = true,
      running = false;
    function commit(value) {
      current.current = value;
      if (live) {
        setData(value);
        setStorageError(!saveNotificationCache(user, value));
      }
    }
    async function load(page = current.current.page || 1) {
      if (running) return;
      running = true;
      try {
        const completed = [];
        for (const action of [...current.current.pending]) {
          try {
            await api.post("/notifications/read", action);
          } catch (error) {
            if (error.response?.data?.code === "CLOUD_READ_ONLY") continue;
            if (error.response?.status !== 404) throw error;
          }
          completed.push(action);
          if (!live) return;
          // Keep successful local receipts until GET confirms their server state.
        }
        const { data: response } = await api.get("/notifications", {
          params: { page },
        });
        if (!live) return;
        const remaining = current.current.pending.filter(
          (action) => !completed.includes(action),
        );
        let next = { ...response, pending: [] };
        for (const action of remaining)
          next = queueNotificationRead(next, action);
        commit(next);
        setOffline(false);
      } catch (error) {
        if (!live) return;
        if (
          [401, 403].includes(error.response?.status) &&
          error.response?.data?.code !== "CLOUD_READ_ONLY"
        ) {
          clearNotificationCache(user);
          current.current = {
            records: [],
            pending: [],
            unread: 0,
            total: 0,
            page: 1,
          };
          setData(current.current);
          setOpen(false);
        }
        setOffline(true);
      } finally {
        running = false;
      }
    }
    refresh.current = load;
    load();
    const timer = setInterval(() => load(), 60000);
    const update = () => load();
    window.addEventListener("online", update);
    window.addEventListener("focus", update);
    window.addEventListener("notices-changed", update);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("online", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("notices-changed", update);
    };
  }, [user]);
  function mark(action) {
    const value = queueNotificationRead(current.current, action);
    current.current = value;
    setData(value);
    setStorageError(!saveNotificationCache(user, value));
    refresh.current();
  }
  return (
    <div className="notification-bell no-print" ref={panel}>
      <button
        ref={trigger}
        className="icon-button notification-trigger"
        aria-label={`Notifications, ${data.unread} unread`}
        aria-expanded={open}
        aria-controls="notification-feed"
        onClick={() => {
          setOpen(!open);
          refresh.current();
        }}
      >
        <Bell size={21} />
        {data.unread > 0 && (
          <span className="notification-count">
            {data.unread > 99 ? "99+" : data.unread}
          </span>
        )}
      </button>
      {open && (
        <section
          id="notification-feed"
          className="notification-popover"
          aria-label="Notifications"
        >
          <header>
            <h2>
              Notifications <small>{data.unread} unread</small>
            </h2>
            <button
              className="icon-button"
              aria-label="Close notifications"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={18} />
            </button>
          </header>
          <div className="notification-actions">
            <button
              className="btn secondary"
              disabled={!data.unread}
              onClick={() =>
                mark({ before: data.asOf || new Date().toISOString() })
              }
            >
              Mark all as read
            </button>
            <button className="btn secondary" onClick={() => refresh.current()}>
              Refresh
            </button>
          </div>
          {offline && (
            <p role="status">
              Showing saved notifications. Read actions sync when the school
              server is reachable.
            </p>
          )}
          {!offline && data.pending.length > 0 && (
            <p role="status">
              Read actions are saved here and will sync when school LAN updates
              are available.
            </p>
          )}
          {storageError && (
            <p role="alert">
              Browser storage is unavailable. Keep this page open until read
              actions sync.
            </p>
          )}
          <ul>
            {data.records.map((row) => (
              <li
                key={row.key}
                className={
                  notificationIsRead(row, data.pending)
                    ? ""
                    : "notification-unread"
                }
              >
                <Link
                  to={row.path}
                  onClick={() => {
                    mark({ key: row.key });
                    setOpen(false);
                  }}
                >
                  <span className="notification-kind">{row.kind}</span>
                  <strong>{row.title}</strong>
                  <time dateTime={row.createdAt}>
                    {new Date(row.createdAt).toLocaleString("en-NG")}
                  </time>
                </Link>
                {!notificationIsRead(row, data.pending) && (
                  <button
                    className="text-link"
                    onClick={() => mark({ key: row.key })}
                  >
                    Mark as read
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!data.records.length && <p>No notifications available.</p>}
          <footer>
            <button
              className="btn secondary"
              disabled={offline || data.page <= 1}
              onClick={() => refresh.current(data.page - 1)}
            >
              Previous
            </button>
            <span>Page {data.page || 1}</span>
            <button
              className="btn secondary"
              disabled={offline || data.page * 30 >= data.total}
              onClick={() => refresh.current(data.page + 1)}
            >
              Next
            </button>
          </footer>
        </section>
      )}
    </div>
  );
}
