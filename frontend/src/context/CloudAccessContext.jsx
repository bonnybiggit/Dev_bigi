import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "./AuthContext";
import { cloudReplicaAge, cloudReplicaBlocked } from "../lib/cloudAccess";
const CloudAccessContext = createContext({ readOnly: false });
export const useCloudAccess = () => useContext(CloudAccessContext);
const savedMode = () => {
  try {
    return sessionStorage.getItem("bigi.cloudMode") === "receiver";
  } catch {
    return false;
  }
};
export function CloudAccessProvider({ children }) {
  const { user, logout } = useAuth();
  const [info, setInfo] = useState(() => ({ readOnly: savedMode() })),
    [replica, setReplica] = useState(null),
    [unreachable, setUnreachable] = useState(false),
    [clock, setClock] = useState(0),
    [error, setError] = useState("");
  const retry = useRef(() => {});
  const userId = user?.id || user?._id,
    schoolId = user?.schoolId,
    role = user?.role;
  useEffect(() => {
    let live = true;
    api
      .get("/cloud-sync/info")
      .then(({ data }) => {
        if (live) {
          setInfo(data);
          try {
            sessionStorage.setItem(
              "bigi.cloudMode",
              data.readOnly ? "receiver" : "local",
            );
          } catch {
            /* Storage is optional. */
          }
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!info.readOnly || !userId || !["student", "parent"].includes(role))
      return;
    let live = true,
      pending = false;
    setReplica(null);
    setUnreachable(false);
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const { data } = await api.get("/cloud-sync/replica", {
          timeout: 5000,
        });
        if (live) {
          setReplica({ ...data, observedAt: performance.now() });
          setUnreachable(false);
          setError("");
        }
      } catch {
        if (live) setUnreachable(true);
      } finally {
        pending = false;
      }
    }
    retry.current = load;
    load();
    const timer = setInterval(load, 15000),
      ticker = setInterval(() => {
        if (live) setClock((value) => value + 1);
      }, 1000);
    const active = () => {
      if (document.visibilityState !== "hidden") load();
    };
    window.addEventListener("online", load);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", active);
    const interceptor = api.interceptors.response.use(
      (response) => response,
      (e) => {
        if (live && e.response?.data?.code === "CLOUD_REPLICA_STALE")
          setReplica((row) => (row ? { ...row, stale: true } : row));
        return Promise.reject(e);
      },
    );
    return () => {
      live = false;
      clearInterval(timer);
      clearInterval(ticker);
      window.removeEventListener("online", load);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", active);
      api.interceptors.response.eject(interceptor);
    };
  }, [info.readOnly, userId, schoolId, role]);
  const remote =
    info.readOnly && user && ["student", "parent"].includes(user.role);
  const blocked = remote && cloudReplicaBlocked(replica, unreachable);
  const age = cloudReplicaAge(replica),
    last = replica?.syncedAt
      ? new Date(replica.syncedAt).toLocaleString("en-NG", {
          timeZone: "Africa/Lagos",
        })
      : "Awaiting a verified school copy";
  return (
    <CloudAccessContext.Provider
      value={{
        ...info,
        replica,
        blocked,
        refresh: () => retry.current(),
        clock,
      }}
    >
      {info.readOnly && (
        <aside
          className={
            "cloud-access-banner no-print " +
            (blocked ? "cloud-access-stale" : "")
          }
          role="status"
        >
          <strong>Remote student/parent portal - read-only.</strong>{" "}
          {remote && (
            <>
              Last school sync: {last}
              {age !== null && ` (${Math.floor(age)} seconds ago)`}.{" "}
            </>
          )}
          Use the school LAN for submissions, password changes and other
          updates.
          {remote &&
            !blocked &&
            age > 120 &&
            " The school copy is getting old; access pauses after five minutes."}
        </aside>
      )}
      {blocked ? (
        <main className="cloud-stale-page">
          <section className="panel">
            <h1>
              {unreachable
                ? "Reconnecting to the remote portal"
                : "Waiting for a fresh school sync"}
            </h1>
            <p>
              School records are hidden until a fresh, verified copy is
              available. The Main Server queues encrypted updates and retries
              automatically when its internet connection returns.
            </p>
            <p>Last school sync: {last}.</p>
            <button className="btn primary" onClick={() => retry.current()}>
              Check again
            </button>
            <button
              className="btn secondary"
              onClick={async () => {
                try {
                  await logout();
                } catch {
                  setError("Reconnect to the portal to finish signing out.");
                }
              }}
            >
              Sign out
            </button>
            {error && <p role="alert">{error}</p>}
          </section>
        </main>
      ) : (
        children
      )}
    </CloudAccessContext.Provider>
  );
}
