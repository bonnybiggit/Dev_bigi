import { moduleHome } from "./workspace.js";
export const dashboardPath = (user) =>
  user?.mustChangePassword
    ? "/change-password"
    : moduleHome(user?.role || "super_admin");
