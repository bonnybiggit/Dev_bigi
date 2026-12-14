import { Link } from "react-router-dom";
import {
  ShieldCheck,
  BookOpen,
  GraduationCap,
  Users,
  ArrowUpRight,
} from "lucide-react";
import { useCloudAccess } from "../context/CloudAccessContext";
import AuthFrame from "../components/AuthFrame";
import LoginSchoolPicker from "../components/LoginSchoolPicker";
import useLoginSchool from "../hooks/useLoginSchool";
const portals = [
  ["school", "School Administrator", "Manage your school", ShieldCheck],
  ["teacher", "Teacher", "Teaching and class records", BookOpen],
  ["student", "Student", "Your learning and progress", GraduationCap],
  ["parent", "Parent", "Your children's school records", Users],
];
export default function PortalSelection() {
  const context = useLoginSchool();
  const { readOnly } = useCloudAccess();
  return (
    <AuthFrame
      school={context.school}
      schoolQuery={context.schoolQuery}
      portals
    >
      <div className="auth-heading">
        <div className="eyebrow">YOUR SCHOOL PORTALS</div>
        <h1>Choose your portal</h1>
        <p>Sign in with the account provided by your school.</p>
      </div>
      <LoginSchoolPicker {...context} />
      <nav className="portal-grid" aria-label="School portals">
        {portals
          .filter(([role]) => !readOnly || ["student", "parent"].includes(role))
          .map(([role, label, description, Icon]) => (
            <Link
              key={role}
              className="portal-choice"
              to={`/${role}-login${context.schoolQuery}`}
            >
              <span className="portal-choice-icon">
                <Icon size={26} aria-hidden="true" />
              </span>
              <strong>{label}</strong>
              <span>{description}</span>
              <span className="portal-choice-action">
                Sign in <ArrowUpRight size={15} aria-hidden="true" />
              </span>
            </Link>
          ))}
      </nav>
    </AuthFrame>
  );
}
