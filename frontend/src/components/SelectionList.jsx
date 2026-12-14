import { useId, useState } from "react";
import ChoiceField from "./ChoiceField";

export default function SelectionList({ title, hint, options, values, onChange, limit = 200 }) {
  const [search, setSearch] = useState("");
  const id = useId(), term = search.trim().toLocaleLowerCase();
  const visible = options.filter(option => `${option.label} ${option.description || ""}`.toLocaleLowerCase().includes(term));
  return <fieldset className="selection-list">
    <legend>{title}</legend>
    <p className="field-help">{hint}</p>
    <div className="selection-toolbar">
      <label className="selection-search" htmlFor={id}><span>Find {title.toLowerCase().replace(" (optional)", "")}</span><input id={id} type="search" placeholder="Search by name" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <span className="selection-count" role="status">{values.length} selected</span>
      {values.length > 0 && <button type="button" className="text-button" onClick={() => onChange([])}>Clear selection</button>}
    </div>
    <div className="selection-options">
      {visible.map(option => <ChoiceField key={option.value} checked={values.includes(option.value)} description={option.description} disabled={!values.includes(option.value) && values.length >= limit} onChange={e => onChange(e.target.checked ? [...values, option.value] : values.filter(value => value !== option.value))}>{option.label}</ChoiceField>)}
      {!visible.length && <p className="empty-state">No matching recipients.</p>}
    </div>
  </fieldset>;
}
