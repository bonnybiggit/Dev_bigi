import { createContext, useContext, useEffect, useState } from "react";
import { api } from "../lib/api";
const CloudAccessContext = createContext({ readOnly: false });
export const useCloudAccess = () => useContext(CloudAccessContext);
export function CloudAccessProvider({ children }) {
  const [info, setInfo] = useState({ readOnly: false });
  useEffect(() => {
    let live = true;
    api
      .get("/cloud-sync/info")
      .then((r) => {
        if (live) setInfo(r.data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return (
    <CloudAccessContext.Provider value={info}>
      {info.readOnly && (
        <aside className="cloud-access-banner no-print" role="status">
          Remote school portal: read-only synchronized copy, valid for up to
          five minutes after capture. Use the school LAN for submissions,
          password changes and other updates.
        </aside>
      )}
      {children}
    </CloudAccessContext.Provider>
  );
}
