import { modulesFor } from "./workspace.js";
export function searchModules(role, query) {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!query.trim()) return [];
  return modulesFor(role)
    .filter((item) =>
      words.every((word) =>
        `${item.label} ${item.description} ${item.group}`
          .toLowerCase()
          .includes(word),
      ),
    )
    .slice(0, 6)
    .map((item) => ({
      id: item.path,
      type: "Module",
      label: item.label,
      detail: item.group,
      path: item.path,
    }));
}
