export const WAT_ZONE = "Africa/Lagos";
export const moduleHome = (role) =>
  role === "super_admin"
    ? "/modules"
    : `/${role === "school_admin" ? "school" : role}/modules`;
const item = (path, label, group, description) => ({
  path,
  label,
  group,
  description,
});
export function modulesFor(role, childId = "") {
  if (role === "super_admin")
    return [
      item(
        "/",
        "Network overview",
        "Platform",
        "School and account statistics",
      ),
      item(
        "/schools",
        "Schools",
        "Platform",
        "Register schools and manage administrators",
      ),
      item(
        "/licenses",
        "Licenses & subscriptions",
        "Administration",
        "Manage access; issuance is restricted to the configured owner",
      ),
      item(
        "/backups",
        "Installation backups",
        "Data protection",
        "Encrypted backups and verified recovery",
      ),
      item(
        "/school-recovery",
        "Recover a school",
        "Data protection",
        "Restore a school on an empty replacement installation",
      ),
    ];
  if (role === "parent") {
    const base = /^[a-f\d]{24}$/i.test(childId)
      ? `/parent/children/${childId}`
      : "";
    return [
      item(
        "/parent",
        "My children",
        "Family",
        "Choose a verified child and view their school records",
      ),
      ...(base
        ? [
            item(
              `${base}/dashboard`,
              "Child overview",
              "Family",
              "A summary for the selected child",
            ),
            ...[
              ["profile", "Profile"],
              ["attendance", "Attendance"],
              ["results", "Results"],
              ["report-cards", "Report cards"],
              ["fees", "Fees & receipts"],
              ["timetable", "Timetable"],
              ["assignments", "Homework"],
              ["announcements", "Announcements"],
            ].map(([path, label]) =>
              item(
                `${base}/${path}`,
                label,
                "Selected child",
                "Records for your selected verified child",
              ),
            ),
          ]
        : []),
    ];
  }
  const definitions =
    role === "school_admin"
      ? [
          ["", "School overview", "Administration", "Your school at a glance"],
          [
            "students",
            "Students",
            "People & admissions",
            "Profiles, enrolment and student accounts",
          ],
          [
            "applications",
            "Admissions",
            "People & admissions",
            "Applications and enrolment decisions",
          ],
          [
            "guardians",
            "Parents & guardians",
            "People & admissions",
            "Verified relationships and parent accounts",
          ],
          [
            "staff",
            "Teachers & staff",
            "People & admissions",
            "Staff records and teaching accounts",
          ],
          [
            "forms",
            "Forms & documents",
            "People & admissions",
            "Registration forms and printable documents",
          ],
          [
            "sessions",
            "Academic sessions",
            "Teaching & learning",
            "School year and calendar",
          ],
          [
            "terms",
            "Academic terms",
            "Teaching & learning",
            "Term dates and active periods",
          ],
          [
            "classes",
            "Classes & arms",
            "Teaching & learning",
            "Class structure and capacities",
          ],
          [
            "subjects",
            "Subjects",
            "Teaching & learning",
            "Class subjects and curricula",
          ],
          [
            "teacher-assignments",
            "Teacher assignments",
            "Teaching & learning",
            "Teaching and attendance permissions",
          ],
          [
            "timetable",
            "Timetable",
            "Teaching & learning",
            "Lessons, periods and breaks",
          ],
          [
            "examinations",
            "Examinations & results",
            "Teaching & learning",
            "Scores, approvals and report cards",
          ],
          [
            "attendance/student",
            "Student attendance",
            "School day",
            "Student registers and corrections",
          ],
          [
            "attendance/staff",
            "Staff attendance",
            "School day",
            "Staff registers and corrections",
          ],
          [
            "announcements",
            "Announcements",
            "School day",
            "Notices for your school community",
          ],
          [
            "finance",
            "Fees & finance",
            "Finance & reports",
            "Invoices, payments and receipts",
          ],
          [
            "reports",
            "Management reports",
            "Finance & reports",
            "School analytics and CSV exports",
          ],
          [
            "attendance/reports",
            "Attendance reports",
            "Finance & reports",
            "Attendance history and summaries",
          ],
          [
            "profile",
            "School profile",
            "Administration",
            "School identity, contact and location",
          ],
          [
            "license",
            "License & subscription",
            "Administration",
            "Offline license status and import",
          ],
          [
            "backups",
            "School backups",
            "Data protection",
            "Owner-managed encrypted archives",
          ],
          [
            "cloud-sync",
            "Optional cloud access",
            "Data protection",
            "Owner-managed read-only remote portals",
          ],
        ]
      : role === "teacher"
        ? [
            ["", "Teaching overview", "Teaching", "Your assigned school work"],
            [
              "classes",
              "My classes",
              "Teaching",
              "Your assigned classes and arms",
            ],
            ["subjects", "My subjects", "Teaching", "Your authorized subjects"],
            [
              "students",
              "My students",
              "Teaching",
              "Students within your teaching scope",
            ],
            [
              "attendance",
              "Attendance",
              "Teaching",
              "Registers permitted by your assignments",
            ],
            [
              "examinations",
              "Examinations & results",
              "Teaching",
              "Authorized score entry and results",
            ],
            ["timetable", "Timetable", "Teaching", "Your lessons and breaks"],
            [
              "assignments",
              "Homework",
              "Teaching",
              "Create assignments and review submissions",
            ],
            [
              "announcements",
              "Announcements",
              "School day",
              "Your notices and permitted publications",
            ],
            ["profile", "My profile", "My account", "Your contact details"],
            [
              "settings",
              "Account settings",
              "My account",
              "Password and account security",
            ],
          ]
        : role === "student"
          ? [
              [
                "dashboard",
                "My overview",
                "My learning",
                "Your school at a glance",
              ],
              ["subjects", "My subjects", "My learning", "Your class subjects"],
              [
                "attendance",
                "My attendance",
                "My learning",
                "Your attendance history",
              ],
              [
                "results",
                "Results",
                "My learning",
                "Your current published results",
              ],
              [
                "report-cards",
                "Report cards",
                "My learning",
                "Published printable report cards",
              ],
              ["timetable", "Timetable", "My learning", "Your class timetable"],
              [
                "assignments",
                "Homework",
                "My learning",
                "Assignments, submissions and feedback",
              ],
              [
                "fees",
                "Fees & receipts",
                "School day",
                "Your permitted financial records",
              ],
              [
                "announcements",
                "Announcements",
                "School day",
                "Notices addressed to you",
              ],
              ["profile", "My profile", "My account", "Your student profile"],
              [
                "settings",
                "Settings",
                "My account",
                "Account and password settings",
              ],
            ]
          : [];
  const base = role === "school_admin" ? "/school" : `/${role}`;
  return definitions.map(([path, label, group, description]) =>
    item(base + (path ? "/" + path : ""), label, group, description),
  );
}
export function watParts(date = new Date()) {
  const dateText = new Intl.DateTimeFormat("en-NG", {
    timeZone: WAT_ZONE,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: WAT_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
  const hour = Number(time.slice(0, 2));
  return {
    date: dateText,
    time,
    greeting:
      hour < 12
        ? "Good morning"
        : hour < 17
          ? "Good afternoon"
          : "Good evening",
  };
}
export function readPreference(key, fallback, allowed) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
export function savePreference(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private browsing still supports the current session. */
  }
}
