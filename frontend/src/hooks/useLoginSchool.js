import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { brand } from "../lib/branding";
const storageKey = "bigischool.loginSchool";
const validIdentity = (value) =>
  /^(?:[a-f\d]{24}|SCH-[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})$/i.test(
    value || "",
  );
const remembered = () => {
  try {
    const id = localStorage.getItem(storageKey);
    return validIdentity(id) ? id : "";
  } catch {
    return "";
  }
};
export default function useLoginSchool(enabled = true) {
  const [params] = useSearchParams();
  const requested = params.get("school") || "";
  const [selection, setSelection] = useState({
    query: requested,
    value: requested || null,
  });
  const selected =
    selection.query === requested ? selection.value : requested || null;
  const [installation, setInstallation] = useState(null),
    [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled || selected !== null) return;
    let live = true;
    api
      .get("/branding/installation")
      .then(({ data }) => {
        if (live)
          setInstallation(
            data.school && data.schoolId
              ? { schoolId: data.schoolId, school: data.school }
              : { schoolId: remembered(), school: null },
          );
      })
      .catch(() => {
        if (live) setInstallation({ schoolId: remembered(), school: null });
      });
    return () => {
      live = false;
    };
  }, [enabled, selected]);
  const identity = selected ?? installation?.schoolId ?? "";
  useEffect(() => {
    if (
      !enabled ||
      !validIdentity(identity) ||
      (selected === null && installation?.school)
    )
      return;
    let live = true;
    api
      .get(
        `/branding/schools/${identity.toUpperCase().startsWith("SCH-") ? identity.toUpperCase() : identity}`,
      )
      .then(({ data }) => {
        if (live)
          setResult({
            identity,
            school: data.school,
            schoolId: data.schoolId || identity,
          });
      })
      .catch(() => {
        if (live) setResult({ identity, school: null, schoolId: "" });
      });
    return () => {
      live = false;
    };
  }, [identity, enabled, selected, installation]);
  const school = enabled
    ? selected === null && installation?.school
      ? installation.school
      : result?.identity === identity
        ? result.school
        : null
    : null;
  const schoolId = school
    ? selected === null && installation?.school
      ? installation.schoolId
      : result?.schoolId || identity
    : identity;
  useEffect(() => {
    if (school && schoolId)
      try {
        localStorage.setItem(storageKey, schoolId);
      } catch {
        /* Browser storage is optional. */
      }
  }, [school, schoolId]);
  useEffect(() => {
    document.title = school?.name
      ? `${school.name} | Sign in`
      : `${brand.productName} | Sign in`;
  }, [school]);
  return {
    schoolId,
    schoolIdentity: identity,
    school,
    setSchoolId: (value) => setSelection({ query: requested, value }),
    detecting: enabled && selected === null && !installation,
    schoolQuery:
      enabled && schoolId ? `?school=${encodeURIComponent(schoolId)}` : "",
  };
}
