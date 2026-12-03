import { createContext, useContext, useEffect, useState } from "react";
import { readPreference, savePreference } from "../lib/workspace";
import { Sun, Moon } from "lucide-react";
const ThemeContext = createContext(null);
export const useTheme = () => useContext(ThemeContext);
export function resolvedTheme(preference, dark) {
  return preference === "system" ? (dark ? "dark" : "light") : preference;
}
export function initializeTheme() {
  const preference = readPreference("bigischool.theme", "system", [
    "light",
    "dark",
    "system",
  ]);
  document.documentElement.dataset.theme = resolvedTheme(
    preference,
    window.matchMedia?.("(prefers-color-scheme: dark)").matches || false,
  );
  return preference;
}
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() =>
    readPreference("bigischool.theme", "system", ["light", "dark", "system"]),
  );
  const [appearance, setAppearance] = useState(() =>
    resolvedTheme(
      theme,
      window.matchMedia?.("(prefers-color-scheme: dark)").matches || false,
    ),
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const current = resolvedTheme(theme, media.matches);
      document.documentElement.dataset.theme = current;
      setAppearance(current);
    };
    apply();
    savePreference("bigischool.theme", theme);
    media.addEventListener("change", apply);
    const sync = (event) => {
      if (event.key === "bigischool.theme")
        setTheme(
          readPreference("bigischool.theme", "system", [
            "light",
            "dark",
            "system",
          ]),
        );
    };
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("storage", sync);
    };
  }, [theme]);
  return (
    <ThemeContext.Provider value={{ theme, setTheme, appearance }}>
      {children}
    </ThemeContext.Provider>
  );
}
export function ThemeControl() {
  const { appearance, setTheme } = useTheme();
  const dark = appearance === "dark";
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      className="theme-control"
      aria-label={label}
      title={label}
      aria-pressed={dark}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      {dark ? (
        <Sun size={20} aria-hidden="true" />
      ) : (
        <Moon size={20} aria-hidden="true" />
      )}
    </button>
  );
}
