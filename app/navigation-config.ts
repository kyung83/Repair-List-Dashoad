export type Role = "viewer" | "mechanic" | "dispatch" | "manager" | "admin";
export type ModuleName = "shop" | "units" | "maintenance" | "parts" | "billing" | "reports" | "diagnostics";

export type NavLink = {
  href: string;
  label: string;
  exact?: boolean;
  activeFor?: string[];
  view?: string;
  showInSidebar?: boolean;
};

export type SidebarGroup = {
  key: "today" | "repairs" | "breakdowns" | "units" | "parts" | "billing" | "reports" | "settings";
  label: string;
  href: string;
  roles: Role[];
  links: Array<NavLink & { roles: Role[] }>;
};

const allRoles: Role[] = ["viewer", "mechanic", "dispatch", "manager", "admin"];
const todayRoles: Role[] = ["viewer", "mechanic", "manager", "admin"];
const adminRoles: Role[] = ["admin"];
const managerRoles: Role[] = ["manager", "admin"];
const workingRoles: Role[] = ["mechanic", "manager", "admin"];
const officeRoles: Role[] = ["viewer", "manager", "admin"];
const repairBoardRoles: Role[] = ["mechanic", "dispatch", "manager", "admin"];
const breakdownOperatorRoles: Role[] = ["dispatch", "manager", "admin"];
const assignmentRoles: Role[] = ["dispatch", "manager", "admin"];
const repairGroupRoles: Role[] = ["viewer", "mechanic", "dispatch", "manager", "admin"];
const annualRecordRoles: Role[] = ["viewer", "mechanic", "manager", "admin"];

const sidebarGroups: SidebarGroup[] = [
  {
    key: "today",
    label: "Today",
    href: "/",
    roles: todayRoles,
    links: [{ href: "/", label: "Today", exact: true, roles: todayRoles }],
  },
  {
    key: "repairs",
    label: "Repairs",
    href: "/repair-board",
    roles: repairGroupRoles,
    links: [
      { href: "/repair-board", label: "Repair Board", roles: repairBoardRoles },
      { href: "/shop", label: "My Jobs", roles: workingRoles },
      { href: "/next-pm-repairs", label: "Planned Repairs", roles: managerRoles },
      { href: "/outside-work", label: "Outside Repairs", exact: true, roles: managerRoles },
      { href: "/work-orders", label: "Completed Work", exact: true, roles: officeRoles },
      { href: "/labor-review", label: "Labor Corrections", exact: true, roles: managerRoles },
    ],
  },
  {
    key: "breakdowns",
    label: "Breakdowns",
    href: "/breakdowns",
    roles: breakdownOperatorRoles,
    links: [
      { href: "/breakdowns", label: "Active Breakdowns", exact: true, roles: breakdownOperatorRoles },
      { href: "/reports/breakdowns", label: "Breakdown Reports", exact: true, roles: managerRoles },
    ],
  },
  {
    key: "units",
    label: "Units",
    href: "/unit",
    roles: allRoles,
    links: [
      { href: "/unit", label: "Unit Hub", roles: allRoles },
      { href: "/equipment", label: "Master Equipment", roles: officeRoles },
      { href: "/truck-assignments", label: "Truck Assignments", exact: true, roles: assignmentRoles },
      { href: "/pm-inspections", label: "PM Records / Forms", roles: annualRecordRoles },
      { href: "/annual-inspections", label: "Annual Records / Forms", roles: annualRecordRoles },
    ],
  },
  {
    key: "parts",
    label: "Parts",
    href: "/parts-desk",
    roles: managerRoles,
    links: [
      { href: "/parts-desk", label: "Parts Desk", roles: managerRoles },
      { href: "/inventory", label: "Inventory", exact: true, roles: managerRoles },
      { href: "/parts-receiving", label: "Receiving", exact: true, roles: managerRoles },
      { href: "/inventory-transfer", label: "Transfer & Cross-Refs", exact: true, roles: managerRoles },
      { href: "/cores", label: "Core", exact: true, roles: managerRoles },
    ],
  },
  {
    key: "billing",
    label: "Billing",
    href: "/invoices?view=ready",
    roles: managerRoles,
    links: [
      { href: "/invoices?view=ready", label: "Ready to Bill", view: "ready", roles: managerRoles },
      { href: "/invoices?view=invoices", label: "Invoices", view: "invoices", roles: managerRoles },
      { href: "/invoices?view=settings", label: "Customers & Rates", view: "settings", roles: managerRoles },
    ],
  },
  {
    key: "reports",
    label: "Reports",
    href: "/reports",
    roles: officeRoles,
    links: [
      { href: "/reports/center", label: "Reporting Center (Trial)", exact: true, roles: managerRoles },
      { href: "/reports", label: "Fleet Summary", exact: true, roles: officeRoles },
      { href: "/reports/search", label: "Unit Cost / Search", exact: true, roles: officeRoles },
      { href: "/reports/parts-usage", label: "Parts Usage", exact: true, roles: officeRoles },
      { href: "/reports/history", label: "Repair History", roles: officeRoles },
      { href: "/reports/technician-productivity", label: "Technician Productivity", exact: true, roles: managerRoles },
      { href: "/reports/technician-productivity/comparisons", label: "Compare Techs / Jobs", exact: true, roles: managerRoles },
    ],
  },
  {
    key: "settings",
    label: "Setup",
    href: "/setup-center",
    roles: managerRoles,
    links: [
      { href: "/setup-center", label: "Setup Home", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/pm-schedules", label: "PM Schedule Setup", roles: managerRoles, showInSidebar: false },
      { href: "/tuneup-groups", label: "Tune-Up Setup", roles: managerRoles, showInSidebar: false },
      { href: "/tuneup-due", label: "Tune-Up Due & Baselines", roles: managerRoles, showInSidebar: false },
      { href: "/tuneup-automation", label: "Tune-Up Automation", roles: managerRoles, showInSidebar: false },
      { href: "/admin/warehouses", label: "Parts Warehouses", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/breakdowns/setup", label: "Breakdown Setup", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/admin/users", label: "Users & Access", roles: adminRoles, showInSidebar: false },

      { href: "/breakdown-vendors", label: "Breakdown Vendors", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/repair-types", label: "Repair Types", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/indirect-labor-categories", label: "Indirect Labor Categories", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/shop-duties", label: "Shop Duties", exact: true, roles: managerRoles, showInSidebar: false },
      { href: "/maintenance-programs", label: "Custom PM Builder", roles: managerRoles, showInSidebar: false },
      { href: "/maintenance-checklists", label: "PM & Annual Checklists", roles: managerRoles, showInSidebar: false },
      { href: "/annual-schedules", label: "Annual Schedule Setup", roles: managerRoles, showInSidebar: false },
      { href: "/pm-kits", label: "PM Kits", roles: managerRoles, showInSidebar: false },
      { href: "/admin/yard-check-api", label: "Yard Check API", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/gmail", label: "Breakdown Email", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/twilio", label: "Breakdown Texting", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/geotab-review/health", label: "Fleet / Geotab Health", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/geotab-review/assignments", label: "Device Assignments", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/geotab-review", label: "Identity & Mileage", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/geotab-review/connection", label: "Geotab Connection", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/geotab-refresh", label: "Geotab Refresh Settings", exact: true, roles: adminRoles, showInSidebar: false },
      { href: "/admin/equipment-merge", label: "Duplicate Units", roles: adminRoles, showInSidebar: false },
      { href: "/admin/history-import", label: "History Import", roles: adminRoles, showInSidebar: false },
      { href: "/admin/go-live-cutover", label: "Go-Live Cutover", exact: true, roles: adminRoles, showInSidebar: false },
    ],
  },
];

function defaultHrefForRole(group: SidebarGroup, role: Role) {
  if (group.key === "repairs") {
    if (role === "viewer") return "/work-orders";
    if (role === "mechanic") return "/shop";
  }
  return group.href;
}

export function sidebarGroupsForRole(role: Role | null): SidebarGroup[] {
  if (!role) return [];
  return sidebarGroups
    .filter((group) => group.roles.includes(role))
    .map((group) => ({
      ...group,
      href: defaultHrefForRole(group, role),
      links: group.links.filter((link) => link.roles.includes(role)),
    }))
    .filter((group) => group.links.length > 0);
}

export function primaryLinksForRole(role: Role | null): NavLink[] {
  return sidebarGroupsForRole(role).map((group) => ({
    href: group.href,
    label: group.label,
    activeFor: group.links.map((link) => link.href.split("?")[0]),
  }));
}

export const adminMoreLinks: NavLink[] = [
  { href: "/admin/users", label: "Users & Access" },
  { href: "/admin/history-import", label: "History Import" },
  { href: "/admin/go-live-cutover", label: "Go-Live Cutover" },
];