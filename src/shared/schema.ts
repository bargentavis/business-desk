// What each section stores. Field lists copied 1:1 from the S object in the original index.html.

export type FieldType = "text" | "select" | "textarea" | "date" | "number" | "email" | "tel" | "url" | "check";
export interface Field { k: string; label: string; type?: FieldType; options?: string[]; req?: boolean }
export type ColKind = "pill" | "kr" | "signed" | "date" | "due" | "stars" | "progress";
export interface Col { k: string; label: string; kind?: ColKind }
export interface Section {
  label: string; one: string; main: string; sub?: string[]; intro: string; empty: string;
  cols: Col[]; fields: Field[];
  order?: string[]; orderBy?: string; sortDesc?: string; sortAsc?: string;
}

export const COLLS = ["inbox", "customers", "orders", "money", "equipment", "domains", "sites", "mails", "reviews"] as const;
export type Coll = (typeof COLLS)[number];
export type Row = { id: string; [k: string]: unknown };
export type Data = Record<Coll, Row[]>;
export interface Settings { theme: "system" | "light" | "dark"; backupDir: string }
export type Store = Data & { settings: Settings };

export const URGENCY = ["Urgent", "Soon", "Later", "Info"];
export const INCOME_CATS = ["Website sale", "Hosting and changes", "Photo and video", "Roblox commission", "Other income"];
export const EXPENSE_CATS = ["Software and subscriptions", "Hosting and domains", "Equipment", "Travel", "Other expense"];

export const TONE: Record<string, "crit" | "warn" | "ok" | "info"> = {
  Urgent: "crit", Soon: "warn", Later: "ok", Info: "info",
  Prospect: "info", "Draft ready": "info", "Email sent": "warn", "In talks": "warn", Customer: "ok", Declined: "crit",
  Suggested: "info", Quoted: "warn", Agreed: "ok", "In progress": "warn", Delivered: "ok", Invoiced: "warn", Paid: "ok", Cancelled: "crit",
  Income: "ok", Expense: "warn",
  "In use": "ok", "Needs repair": "crit", Sold: "info",
  Active: "ok", Expiring: "crit", "Not set up": "warn", Parked: "info",
  Draft: "info", "Draft sent": "warn", "Live for customer": "ok", "Taken down": "crit", "Not uploaded": "warn",
  Sent: "warn", Replied: "ok", "No reply": "info",
  "Not asked": "info", Asked: "warn", Yes: "ok", No: "crit",
  Overdue: "crit"
};

export const S: Record<Coll, Section> = {
  inbox: {
    label: "Inbox", one: "to-do", main: "title", sub: ["kind", "about"],
    intro: "Errors, to-dos and messages, most urgent first. Tick one off when it is handled.",
    empty: "Nothing waiting. Add a to-do, an error or a message when something comes up.",
    cols: [{ k: "urgency", label: "Urgency", kind: "pill" }, { k: "due", label: "Due", kind: "due" }],
    fields: [
      { k: "title", label: "What is it", req: true },
      { k: "urgency", label: "Urgency", type: "select", options: URGENCY },
      { k: "kind", label: "Type", type: "select", options: ["To do", "Error", "Message", "Reminder"] },
      { k: "about", label: "About (customer or site)" },
      { k: "due", label: "Due", type: "date" },
      { k: "notes", label: "Notes", type: "textarea" },
      { k: "done", label: "Handled", type: "check" }
    ]
  },
  customers: {
    label: "Customers", one: "customer", main: "name", sub: ["contact"],
    intro: "Everyone from first prospect to paying customer, with the next step for each.",
    empty: "No customers yet. Add a company you want to contact or already work for.",
    order: ["Customer", "In talks", "Email sent", "Draft ready", "Prospect", "Declined"], orderBy: "status",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "next", label: "Next step" }, { k: "progress", label: "Done", kind: "progress" }],
    fields: [
      { k: "name", label: "Company", req: true },
      { k: "status", label: "Status", type: "select", options: ["Prospect", "Draft ready", "Email sent", "In talks", "Customer", "Declined"] },
      { k: "contact", label: "Contact person" },
      { k: "email", label: "Email", type: "email" },
      { k: "phone", label: "Phone", type: "tel" },
      { k: "orgnr", label: "Org. number" },
      { k: "source", label: "Found through" },
      { k: "next", label: "Next step" },
      { k: "notes", label: "Notes", type: "textarea" },
      { k: "folder", label: "Folder on this PC" },
      { k: "log", label: "Log", type: "textarea" }
    ]
  },
  orders: {
    label: "Orders", one: "order", main: "item", sub: ["customer"],
    intro: "What each customer has been offered or bought, and how far it has come.",
    empty: "No orders yet. Add one when you offer or sell something to a customer.",
    sortDesc: "date",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "price", label: "Price", kind: "kr" }, { k: "due", label: "Due", kind: "due" }],
    fields: [
      { k: "item", label: "What is ordered", req: true },
      { k: "customer", label: "Customer" },
      { k: "status", label: "Status", type: "select", options: ["Suggested", "Quoted", "Agreed", "In progress", "Delivered", "Invoiced", "Paid", "Cancelled"] },
      { k: "price", label: "Price (kr)", type: "number" },
      { k: "date", label: "Date", type: "date" },
      { k: "due", label: "Due", type: "date" },
      { k: "notes", label: "Notes", type: "textarea" }
    ]
  },
  money: {
    label: "Money", one: "entry", main: "description", sub: ["customer", "category"],
    intro: "Every krone in and out. This is the record you hand to the tax return.",
    empty: "No entries for this year. Add every payment you receive and every business purchase, with where the receipt is.",
    sortDesc: "date",
    cols: [{ k: "type", label: "Type", kind: "pill" }, { k: "date", label: "Date", kind: "date" }, { k: "amount", label: "Amount", kind: "signed" }],
    fields: [
      { k: "date", label: "Date", type: "date", req: true },
      { k: "type", label: "Type", type: "select", options: ["Income", "Expense"] },
      { k: "amount", label: "Amount (kr)", type: "number", req: true },
      { k: "category", label: "Category", type: "select", options: INCOME_CATS.concat(EXPENSE_CATS) },
      { k: "description", label: "What it was", req: true },
      { k: "customer", label: "Customer or seller" },
      { k: "vat", label: "VAT included (kr)", type: "number" },
      { k: "receipt", label: "Where the receipt is" },
      { k: "paidBy", label: "Paid with" }
    ]
  },
  equipment: {
    label: "Equipment", one: "item", main: "name", sub: ["category"],
    intro: "Gear used for the work, what it cost and how much of its use is business.",
    empty: "No equipment yet. Add cameras, drones, computers and software you use for the work.",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "price", label: "Price", kind: "kr" }],
    fields: [
      { k: "name", label: "Item", req: true },
      { k: "category", label: "Category", type: "select", options: ["Camera", "Drone", "Audio", "Computer", "Software", "Other"] },
      { k: "status", label: "Status", type: "select", options: ["In use", "Needs repair", "Sold"] },
      { k: "bought", label: "Bought", type: "date" },
      { k: "price", label: "Price (kr)", type: "number" },
      { k: "business", label: "Business use (%)", type: "number" },
      { k: "serial", label: "Serial number" },
      { k: "notes", label: "Notes", type: "textarea" }
    ]
  },
  domains: {
    label: "Domains", one: "domain", main: "domain", sub: ["owner"],
    intro: "Domain names you or your customers hold, and when each one renews.",
    empty: "No domains yet. Add each domain you or a customer holds, with its renewal date.",
    sortAsc: "renews",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "renews", label: "Renews", kind: "due" }],
    fields: [
      { k: "domain", label: "Domain", req: true },
      { k: "owner", label: "Owner" },
      { k: "registrar", label: "Registrar" },
      { k: "status", label: "Status", type: "select", options: ["Active", "Expiring", "Not set up", "Parked"] },
      { k: "renews", label: "Renews", type: "date" },
      { k: "cost", label: "Cost per year (kr)", type: "number" },
      { k: "notes", label: "Notes", type: "textarea" }
    ]
  },
  sites: {
    label: "Sites", one: "site", main: "name", sub: ["url"],
    intro: "Every draft and live site with its address and hosting project.",
    empty: "No sites yet. Add each draft or live site with its address.",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "customer", label: "Customer" }],
    fields: [
      { k: "name", label: "Site", req: true },
      { k: "customer", label: "Customer" },
      { k: "url", label: "Address (https://…)", type: "url" },
      { k: "status", label: "Status", type: "select", options: ["Draft", "Draft sent", "Live for customer", "Not uploaded", "Taken down"] },
      { k: "host", label: "Hosted at" },
      { k: "project", label: "Project name" },
      { k: "notes", label: "Notes", type: "textarea" }
    ]
  },
  mails: {
    label: "Mails", one: "mail", main: "company", sub: ["subject"],
    intro: "Outreach and customer emails: who got what, and when to follow up.",
    empty: "No mails yet. Add each outreach or customer email so you know when to follow up.",
    order: ["Replied", "Sent", "Draft", "No reply", "Declined"], orderBy: "status",
    cols: [{ k: "status", label: "Status", kind: "pill" }, { k: "follow", label: "Follow up", kind: "due" }],
    fields: [
      { k: "company", label: "Company", req: true },
      { k: "to", label: "Email address", type: "email" },
      { k: "subject", label: "Subject" },
      { k: "status", label: "Status", type: "select", options: ["Draft", "Sent", "Replied", "No reply", "Declined"] },
      { k: "sent", label: "Sent", type: "date" },
      { k: "follow", label: "Follow up", type: "date" },
      { k: "notes", label: "Notes", type: "textarea" }
    ]
  },
  reviews: {
    label: "Reviews", one: "review", main: "customer", sub: ["text"],
    intro: "What customers have said, and whether you may use it as a reference.",
    empty: "No reviews yet. Add what a customer said and whether you may publish it.",
    sortDesc: "date",
    cols: [{ k: "permission", label: "May publish", kind: "pill" }, { k: "rating", label: "Rating", kind: "stars" }],
    fields: [
      { k: "customer", label: "Customer", req: true },
      { k: "person", label: "Who said it" },
      { k: "text", label: "What they said", type: "textarea", req: true },
      { k: "rating", label: "Rating (1 to 5)", type: "number" },
      { k: "date", label: "Date", type: "date" },
      { k: "permission", label: "May publish", type: "select", options: ["Not asked", "Asked", "Yes", "No"] },
      { k: "used", label: "Where it is used" }
    ]
  }
};

/** Fields that should be filled in; an empty one shows as "not set" (suggestion 4). */
const working = (r: Row) => r.status === "Customer" || r.status === "In talks";
export const IMPORTANT: Partial<Record<Coll, { k: string; say: string; when?: (r: Row) => boolean }[]>> = {
  customers: [{ k: "email", say: "email", when: (r) => r.status !== "Declined" }, { k: "phone", say: "phone", when: working }, { k: "orgnr", say: "org. number", when: working }],
  equipment: [{ k: "price", say: "price" }, { k: "bought", say: "purchase date" }],
  domains: [{ k: "renews", say: "renewal date" }],
  mails: [{ k: "sent", say: "sent date", when: (r) => r.status !== "Draft" }]
};

/** Field holding the customer name, used to link records to a customer (suggestion 1). */
export const CUSTOMER_FIELD: Partial<Record<Coll, string>> = {
  orders: "customer", money: "customer", domains: "owner", sites: "customer", mails: "company", reviews: "customer", inbox: "about"
};
