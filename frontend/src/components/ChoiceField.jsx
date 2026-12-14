import { useId } from "react";

export default function ChoiceField({ children, description, className = "", type = "checkbox", id, ...props }) {
  const generated = useId(), inputId = id || generated;
  return (
    <label className={`choice-field ${className}`} htmlFor={inputId}>
      <input {...props} id={inputId} type={type} />
      <span className="choice-copy"><span>{children}</span>{description && <small>{description}</small>}</span>
    </label>
  );
}
