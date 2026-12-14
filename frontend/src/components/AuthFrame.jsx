import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Brand from "./Brand";
import PoweredBy from "./PoweredBy";
import { ThemeControl } from "../context/ThemeContext";
export default function AuthFrame({
  school,
  schoolQuery = "",
  portals = false,
  children,
}) {
  return (
    <div className="auth-page">
      <div className="auth-topbar">
        {portals ? (
          <span className="auth-product">BigiSchool</span>
        ) : (
          <Link className="auth-back" to={`/portals${schoolQuery}`}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back to portals
          </Link>
        )}
        <ThemeControl />
      </div>
      <main className={"auth-main " + (portals ? "auth-main-portals" : "")}>
        <section className="auth-card">
          <header className="auth-school-identity">
            <Brand school={school} />
          </header>
          {children}
        </section>
      </main>
      <footer className="auth-footer">
        <PoweredBy />
      </footer>
    </div>
  );
}
