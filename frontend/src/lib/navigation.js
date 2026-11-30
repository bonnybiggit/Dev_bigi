export const dashboardPath = (user) =>
  user?.mustChangePassword
    ? "/change-password"
    : user?.role === "parent"
      ? "/parent"
      : user?.role === "student"
        ? "/student/dashboard"
        : user?.role === "teacher"
          ? "/teacher"
          : user?.role === "school_admin"
            ? "/school"
            : "/";
