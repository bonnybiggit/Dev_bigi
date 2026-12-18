import { useEffect, useRef } from "react";
import { Link, NavLink } from "react-router-dom";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { brand, productIcon } from "../lib/branding";
import { roles, recovery } from "../lib/accountHelp";
import { ThemeControl } from "../context/ThemeContext";
import "./PublicSupport.css";

export function ChatLink() {
  return (
    <a
      className="support-chat"
      href={brand.contactUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with Us on WhatsApp (opens in a new tab)"
    >
      <MessageCircle size={17} aria-hidden="true" />
      Chat with Us
    </a>
  );
}

export function SupportFooter() {
  return (
    <footer className="auth-footer support-footer">
      <nav aria-label="Support">
        <ChatLink />
        <NavLink to="/help">Help</NavLink>
        <NavLink to="/terms">Terms</NavLink>
        <NavLink to="/contact">Contact</NavLink>
      </nav>
      &copy; {brand.companyName}
    </footer>
  );
}

function Help() {
  return (
    <>
      <section>
        <h2>Sign in to your school</h2>
        <p>
          On the <Link to="/">sign-in page</Link>, choose the role your school
          assigned to you. Check the school name before you enter your password.
        </p>
        <ul>
          <li>
            <strong>School Administrator</strong> &mdash; Use your administrator
            email and password.
          </li>
          <li>
            <strong>Teacher</strong> &mdash; Use the email linked to your
            teaching account and your password.
          </li>
          <li>
            <strong>Parent</strong> &mdash; Use your registered parent email and
            password.
          </li>
          <li>
            <strong>Student</strong> &mdash; Select your school, then enter your
            admission number and password.
          </li>
        </ul>
        <p>
          Students need a school ID. If the school is missing, enter its ID or
          permanent code and wait for the name to appear. For the other roles,
          this field is optional.
        </p>
      </section>
      <section>
        <h2>Register a school</h2>
        <p>
          If your school already uses {brand.productName}, ask the school office
          for access. Only register a new school once.
        </p>
        <ol>
          <li>
            Open <Link to="/register">Register Your School</Link> and enter the
            school details and administrator account information.
          </li>
          <li>
            Choose the seven-day trial or an owner-issued license. Request the
            verification email.
          </li>
          <li>
            Enter the latest six-digit code within ten minutes. Check spam if it
            is missing, or resend after the countdown.
          </li>
          <li>
            Save the permanent school code and sign in as School Administrator.
            The trial starts after verification. For an owner-issued license,
            open Licenses to activate it.
          </li>
        </ol>
      </section>
      <section>
        <h2>Forgot your password?</h2>
        <p>
          Choose your role for account assistance. Never share passwords or
          verification codes with support.
        </p>
        {Object.entries(roles).map(([key, label]) => (
          <details key={key}>
            <summary>{label}</summary>
            <p>{recovery[key]}</p>
          </details>
        ))}
      </section>
    </>
  );
}

function Terms() {
  return (
    <>
      <section>
        <h2>Publication status</h2>
        <p className="support-notice">
          <strong>Pending approval</strong> &mdash; The wording of the terms and
          conditions requires review and approval before publication. This page
          contains no agreement to accept.
        </p>
      </section>
      <section>
        <h2>Request the applicable terms</h2>
        <p>
          <Link to="/contact">Contact {brand.companyName}</Link> to request the
          terms that apply to your school or to ask about a trial or license.
        </p>
        <p>
          For your school's own account rules and privacy notices, contact your
          school administrator.
        </p>
      </section>
    </>
  );
}

function Contact() {
  return (
    <>
      <section>
        <h2>{brand.companyName}</h2>
        <p>
          For help with {brand.productName} registration, sign-in or licensing,
          start a WhatsApp conversation. Describe the step you were taking and
          the message you saw.
        </p>
        <ChatLink />
      </section>
      <section>
        <h2>Protect your information</h2>
        <p>
          Leave out passwords, verification codes and student records. For help
          with a school account, see the <Link to="/help">Help Centre</Link> for
          the steps for your role.
        </p>
      </section>
    </>
  );
}

const pages = {
  help: ["Help Centre", Help],
  terms: ["Terms and Conditions", Terms],
  contact: ["Contact", Contact],
};

export function PublicInfo({ page }) {
  const [title, Content] = pages[page];
  const heading = useRef(null);
  useEffect(() => {
    const previous = document.title;
    document.title = title + " | " + brand.productName;
    heading.current.focus();
    window.scrollTo(0, 0);
    return () => {
      document.title = previous;
    };
  }, [title]);
  return (
    <div className="auth-page public-info">
      <header className="auth-topbar">
        <Link to="/">
          <ArrowLeft size={18} aria-hidden="true" />
          Back to sign in
        </Link>
        <ThemeControl />
      </header>
      <main>
        <div className="support-heading">
          <img src={productIcon} width="44" height="44" alt="" />
          <div>
            <strong>{brand.productName}</strong>
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
          </div>
        </div>
        <Content />
        <Link className="support-return" to="/">
          <ArrowLeft size={17} aria-hidden="true" />
          Back to sign in
        </Link>
      </main>
      <SupportFooter />
    </div>
  );
}
