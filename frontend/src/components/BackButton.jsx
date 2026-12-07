import { useNavigate } from "react-router-dom";

export default function BackButton({
  onBack,
  to = "/modules",
  disabled = false,
  children = "Back",
}) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="btn"
      disabled={disabled}
      onClick={onBack || (() => navigate(to))}
    >
      {children}
    </button>
  );
}
