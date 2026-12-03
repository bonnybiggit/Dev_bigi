import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  LayoutGrid,
  List,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { modulesFor, readPreference, savePreference } from "../lib/workspace";
import { api, errorMessage } from "../lib/api";
export default function Modules() {
  const { user } = useAuth();
  const [view, setView] = useState(() =>
    readPreference(`bigischool.modules.${user.role}`, "grid", ["grid", "list"]),
  );
  const [search, setSearch] = useState(""),
    [children, setChildren] = useState([]),
    [childId, setChildId] = useState(""),
    [error, setError] = useState("");
  useEffect(() => {
    savePreference(`bigischool.modules.${user.role}`, view);
  }, [view, user.role]);
  useEffect(() => {
    if (user.role !== "parent") return;
    let live = true;
    api
      .get("/parent/children")
      .then(({ data }) => {
        if (live) setChildren(data.children || []);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [user.role]);
  const verifiedId = children.some((c) => String(c._id || c.id) === childId)
    ? childId
    : "";
  const modules = modulesFor(user.role, verifiedId).filter((m) =>
    `${m.label} ${m.description} ${m.group}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const groups = [...new Set(modules.map((m) => m.group))];
  return (
    <div className="modules-workspace">
      <div className="module-toolbar">
        <div>
          <p className="eyebrow">YOUR MODULES</p>
          <h2>Where would you like to start?</h2>
        </div>
        <div className="module-tools">
          <label className="module-search">
            <Search size={18} />
            <input
              type="search"
              placeholder="Find a module…"
              aria-label="Find a module"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="view-switch" role="group" aria-label="Module view">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <LayoutGrid size={19} />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <List size={19} />
            </button>
          </div>
        </div>
      </div>
      {user.role === "parent" && (
        <label className="module-child">
          Verified child
          <select value={childId} onChange={(e) => setChildId(e.target.value)}>
            <option value="">Choose a child to see their modules</option>
            {children.map((c) => (
              <option key={c._id || c.id} value={c._id || c.id}>
                {c.firstName} {c.lastName}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {!modules.length && (
        <p className="panel">No modules match your search.</p>
      )}
      {groups.map((group, index) => {
        const Icon = /people|family|child/i.test(group)
          ? Users
          : /finance/i.test(group)
            ? Wallet
            : /administration|protection/i.test(group)
              ? ShieldCheck
              : BookOpen;
        return (
          <section className="module-group" key={group} aria-label={group}>
            <h3>
              <span>{String(index + 1).padStart(2, "0")}</span>
              {group}
              <small>
                {modules.filter((m) => m.group === group).length} modules
              </small>
            </h3>
            <div className={`module-cards ${view}`}>
              {modules
                .filter((m) => m.group === group)
                .map((m) => (
                  <Link className="module-card" to={m.path} key={m.path}>
                    <span className="module-symbol">
                      <Icon size={24} />
                    </span>
                    <div>
                      <strong>{m.label}</strong>
                      <p>{m.description}</p>
                    </div>
                    <ArrowUpRight className="module-arrow" size={20} />
                  </Link>
                ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
