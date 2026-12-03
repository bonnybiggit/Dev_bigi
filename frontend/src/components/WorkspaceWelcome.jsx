import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { watParts } from "../lib/workspace";
import { brand } from "../lib/branding";
export default function WorkspaceWelcome() {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const clock = watParts(now);
  return (
    <div className="workspace-welcome">
      <div>
        <p className="eyebrow">
          YOUR {brand.productName.toUpperCase()} WORKSPACE
        </p>
        <h1>
          {clock.greeting}, {user.name.trim().replace(/\s+/g, " ")}
          <span className="welcome-dot">.</span>
        </h1>
        <p>Everything you need for your school day, in one place.</p>
      </div>
      <time
        className="wat-clock"
        dateTime={now.toISOString()}
        aria-label={`${clock.date}, ${clock.time} West Africa Time`}
      >
        <strong>
          {clock.time} <small>WAT</small>
        </strong>
        <span>{clock.date}</span>
      </time>
    </div>
  );
}
