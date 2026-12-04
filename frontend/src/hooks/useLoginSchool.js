import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { brand } from "../lib/branding";

export default function useLoginSchool(enabled = true) {
  const [params] = useSearchParams();
  const [schoolId, setSchoolId] = useState(params.get("school") || "");
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (
      !enabled ||
      !/^(?:[a-f\d]{24}|SCH-[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})$/i.test(
        schoolId,
      )
    )
      return;
    let live = true;
    api
      .get(
        `/branding/schools/${schoolId.toUpperCase().startsWith("SCH-") ? schoolId.toUpperCase() : schoolId}`,
      )
      .then(({ data }) => {
        if (live) setResult({ id: schoolId, school: data.school });
      })
      .catch(() => {
        if (live) setResult({ id: schoolId, school: null });
      });
    return () => {
      live = false;
    };
  }, [schoolId, enabled]);
  const school = enabled && result?.id === schoolId ? result.school : null;
  useEffect(() => {
    document.title = school?.name
      ? `${school.name} | Sign in`
      : `${brand.productName} | Sign in`;
  }, [school]);
  return {
    schoolId,
    setSchoolId,
    school,
    schoolQuery:
      enabled && schoolId ? `?school=${encodeURIComponent(schoolId)}` : "",
  };
}
