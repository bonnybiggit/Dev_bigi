import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext.jsx";
import App from "./App.jsx";
import ConnectionStatus from "./components/ConnectionStatus.jsx";
import "./styles.css";
import "./ui.css";
import { brand } from "./lib/branding";
import { ThemeProvider, initializeTheme } from "./context/ThemeContext";
import { startPwa } from "./lib/pwa";
function AuthenticatedConnectionStatus() {
  const { user, loading } = useAuth();
  return user && !loading ? <ConnectionStatus /> : null;
}

startPwa();
initializeTheme();
document.documentElement.style.setProperty("--brand-navy", brand.navy);
document.documentElement.style.setProperty("--brand-gold", brand.gold);
createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <AuthenticatedConnectionStatus />
          <App />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
