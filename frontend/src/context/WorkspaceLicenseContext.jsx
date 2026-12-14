import { createContext, useContext, useEffect, useState } from "react";
import { useAuth } from "./AuthContext";
import { api } from "../lib/api";
const WorkspaceLicenseContext = createContext(null);
export const useWorkspaceLicense = () => useContext(WorkspaceLicenseContext);
export function WorkspaceLicenseProvider({ children }) {
  const { user } = useAuth();
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (user?.recoveryOnly) return;
    let live = true;
    const load = () =>
      api
        .get("/licenses/status")
        .then(({ data }) => {
          if (live) setStatus(data);
        })
        .catch(() => {
          if (live)
            setStatus({
              state: "unavailable",
              reminder:
                "License status is unavailable. Server permissions still apply.",
            });
        });
    load();
    const timer = setInterval(load, 60000);
    window.addEventListener("school-license-updated", load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("school-license-updated", load);
    };
  }, [user?.id, user?._id, user?.recoveryOnly]);
  return (
    <WorkspaceLicenseContext.Provider value={status}>
      {children}
    </WorkspaceLicenseContext.Provider>
  );
}
