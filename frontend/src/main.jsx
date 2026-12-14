import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext.jsx";
import App from "./App.jsx";
import ConnectionStatus from "./components/ConnectionStatus.jsx";
import "./styles.css";
import "./ui.css";
import { brand } from "./lib/branding";
import { ThemeProvider, initializeTheme } from "./context/ThemeContext";
initializeTheme();
document.documentElement.style.setProperty("--brand-navy", brand.navy);
document.documentElement.style.setProperty("--brand-gold", brand.gold);
createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <ConnectionStatus />
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
