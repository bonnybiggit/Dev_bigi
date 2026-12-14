export default function LoginSchoolPicker({
  school,
  schoolIdentity,
  setSchoolId,
  detecting,
  required = false,
}) {
  const field = (
    <label>
      School ID or permanent code
      <input
        name="schoolIdentity"
        value={schoolIdentity}
        onChange={(e) => setSchoolId(e.target.value.trim())}
        maxLength={40}
        autoComplete="organization"
        placeholder="School ID or SCH-..."
        required={required && !school}
        pattern="([a-fA-F0-9]{24}|[sS][cC][hH]-[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-4[a-fA-F0-9]{3}-[89aAbB][a-fA-F0-9]{3}-[a-fA-F0-9]{12})"
      />
    </label>
  );
  if (detecting)
    return (
      <p className="auth-school-loading" role="status">
        Finding your school...
      </p>
    );
  if (school)
    return (
      <details className="auth-school-picker">
        <summary>Change school</summary>
        {field}
      </details>
    );
  return (
    <div className="auth-school-picker">
      {field}
      <p className="auth-field-help">
        {required
          ? "Enter your school's ID or code once to continue."
          : "Select a school for its branding, or use your existing email account."}
      </p>
    </div>
  );
}
