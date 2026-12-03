import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { searchModules } from "../lib/globalSearch";
export default function GlobalSearch() {
  const { user } = useAuth(),
    navigate = useNavigate(),
    location = useLocation(),
    id = useId(),
    root = useRef(null);
  const [query, setQuery] = useState(""),
    [records, setRecords] = useState([]),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(-1),
    [status, setStatus] = useState("");
  const identity = `${user.id || user._id}:${user.schoolId || ""}:${user.role}`;
  const results = [...searchModules(user.role, query), ...records];
  useEffect(() => {
    setQuery("");
    setRecords([]);
    setOpen(false);
    setActive(-1);
  }, [location.pathname, location.search, identity]);
  useEffect(() => {
    const close = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  useEffect(() => {
    setRecords([]);
    setActive(-1);
    setStatus("");
    if (query.trim().length < 2 || user.role === "super_admin") return;
    const controller = new AbortController();
    let live = true;
    setStatus("Searching...");
    const timer = setTimeout(() => {
      api
        .get("/search", {
          params: { q: query.trim() },
          signal: controller.signal,
        })
        .then(({ data }) => {
          if (live) {
            setRecords(data.results);
            setStatus("");
          }
        })
        .catch((error) => {
          if (live && error.code !== "ERR_CANCELED")
            setStatus(
              error.response
                ? "Record search is unavailable."
                : "School server unavailable. Modules are still searchable; reconnect to search records.",
            );
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, identity, user.role]);
  function choose(result) {
    setOpen(false);
    setQuery("");
    setRecords([]);
    navigate(result.path);
  }
  function keyDown(event) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setActive((previous) =>
        results.length
          ? previous < 0
            ? event.key === "ArrowDown"
              ? 0
              : results.length - 1
            : (previous +
                (event.key === "ArrowDown" ? 1 : -1) +
                results.length) %
              results.length
          : -1,
      );
    }
    if (event.key === "Enter" && open && results.length) {
      event.preventDefault();
      choose(results[active < 0 ? 0 : active]);
    }
  }
  return (
    <div
      className="global-search"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <label className="global-search-input">
        <Search size={17} />
        <input
          role="combobox"
          aria-label="Search records and modules"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={
            open && active >= 0 ? `${id}-${active}` : undefined
          }
          placeholder="Search records & modules"
          value={query}
          maxLength={80}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setRecords([]);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={keyDown}
        />
      </label>
      {open && query.trim() && (
        <div className="global-search-menu">
          <div role="listbox" id={id} aria-label="Search suggestions">
            {results.map((result, index) => (
              <div
                role="option"
                aria-selected={active === index}
                id={`${id}-${index}`}
                key={`${result.type}:${result.id}`}
                onPointerMove={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(result)}
              >
                <strong>{result.label}</strong>
                <small>
                  {result.type} / {result.detail}
                </small>
              </div>
            ))}
          </div>
          <p role="status">
            {status ||
              (!results.length
                ? query.trim().length < 2
                  ? "Type at least two characters to search records."
                  : "No matching results."
                : "Use arrow keys and Enter to open a result.")}
          </p>
        </div>
      )}
    </div>
  );
}
