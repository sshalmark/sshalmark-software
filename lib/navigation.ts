export type MenuCategoryId =
  | "masters"
  | "transactions"
  | "crm"
  | "views"
  | "utilities";

export type SubMenuIconKey =
  | "users"
  | "package"
  | "mapPin"
  | "globe"
  | "landmark"
  | "wallet"
  | "fileText"
  | "award"
  | "receipt"
  | "tag"
  | "banknote"
  | "bookOpen"
  | "clock"
  | "barChart"
  | "clipboardList"
  | "shield"
  | "database"
  | "settings";

export interface SubMenuItem {
  label: string;
  href: string;
  description: string;
  icon: SubMenuIconKey;
  previewColumns: string[];
  ready?: boolean;
}

export interface MainMenuItem {
  id: MenuCategoryId;
  label: string;
  description: string;
  items: SubMenuItem[];
}

export const NAVIGATION_MENU: MainMenuItem[] = [
  {
    id: "masters",
    label: "Masters",
    description: "Core reference directories, accounts, and opening balances",
    items: [
      {
        label: "Customer Master",
        href: "/masters/customer-master",
        description: "Manage jeweller & client profiles, GST details, and contact records.",
        icon: "users",
        previewColumns: ["name", "category", "mobile_no", "city", "gstin"],
        ready: true,
      },
      {
        label: "Product Master",
        href: "/masters/product-master",
        description: "Add products with HSN codes and browse paginated product records.",
        icon: "package",
        previewColumns: ["product_name", "hsn_code", "created_at"],
        ready: true,
      },
      {
        label: "City Master",
        href: "/masters/city-master",
        description: "Add cities and browse the paginated city directory.",
        icon: "mapPin",
        previewColumns: ["city_name", "created_at"],
        ready: true,
      },
      {
        label: "State Master",
        href: "/masters/state-master",
        description: "Add states and browse the paginated state directory.",
        icon: "globe",
        previewColumns: ["state_name", "created_at"],
        ready: true,
      },
      {
        label: "Bank Master",
        href: "/masters/bank-master",
        description: "Store bank accounts, IFSC codes, branch details, and ledger mappings.",
        icon: "landmark",
        previewColumns: ["bank_id", "bank_name", "branch", "ifsc_code", "account_no"],
        ready: true,
      },
      {
        label: "Customer Opening",
        href: "/masters/customer-opening",
        description: "Set and adjust customer opening debit and credit balances for the fiscal year.",
        icon: "wallet",
        previewColumns: ["customer_name", "opening_date", "debit_bal", "credit_bal", "remarks"],
        ready: true,
      },
    ],
  },
  {
    id: "transactions",
    label: "Transactions",
    description: "Daily billing, hallmarking tokens, receipts, and expense entries",
    items: [
      {
        label: "Hallmarking Bill",
        href: "/transactions/hallmarking-bill",
        description: "Generate and print BIS hallmarking service invoices with GST.",
        icon: "fileText",
        previewColumns: ["bill_no", "bill_date", "customer_name", "pieces", "net_amount"],
        ready: true,
      },
      {
        label: "Test Certificate Bill",
        href: "/transactions/test-certificate-bill",
        description: "Generate assaying & logo mark test certificate invoices with GST.",
        icon: "award",
        previewColumns: ["cert_bill_no", "bill_date", "customer_name", "sample_wt", "amount"],
        ready: true,
      },
      {
        label: "Expenses",
        href: "/transactions/expenses",
        description: "Record operational journal vouchers (Cash / PhonePe Debit & Credit).",
        icon: "receipt",
        previewColumns: ["voucher_no", "expense_date", "head", "payment_mode", "amount"],
        ready: true,
      },
      {
        label: "HUID Token",
        href: "/transactions/huid-token",
        description: "Issue and track HUID tokens with today's token list.",
        icon: "tag",
        previewColumns: ["token_no", "token_date", "customer_name", "huid_count", "status"],
        ready: true,
      },
      {
        label: "Cash Bill",
        href: "/transactions/cash-bill",
        description: "Create cash, credit, or delivery bills with today's bill register.",
        icon: "banknote",
        previewColumns: ["cash_bill_no", "bill_date", "party_name", "items", "total_amount"],
        ready: true,
      },
      {
        label: "Cash Receipts",
        href: "/transactions/cash-receipts",
        description: "Log cash collections against counter bills or customer accounts.",
        icon: "wallet",
        previewColumns: ["receipt_no", "receipt_date", "party_name", "ref_bill", "amount"],
      },
      {
        label: "Bank Entry",
        href: "/transactions/bank-entry",
        description: "Record NEFT, RTGS, UPI, and cheque deposits or bank payments.",
        icon: "landmark",
        previewColumns: ["entry_no", "entry_date", "bank_name", "txn_type", "amount"],
      },
    ],
  },
  {
    id: "crm",
    label: "CRM",
    description: "Customer collections, ledgers, outstandings, and cash books",
    items: [
      {
        label: "Receipt",
        href: "/crm/receipt",
        description: "Record direct payment receipts (Cash / RTGS) with live ledger balance.",
        icon: "receipt",
        previewColumns: ["receipt_no", "date", "customer_name", "mode", "received_amt"],
        ready: true,
      },
      {
        label: "Receipt Register",
        href: "/crm/receipt-register",
        description: "Filter receipt entries by Group, Ledger, and Date range with totals.",
        icon: "clipboardList",
        previewColumns: ["receipt_no", "date", "customer_name", "reference", "amount"],
        ready: true,
      },
      {
        label: "Customer Ledger",
        href: "/crm/customer-ledger",
        description: "Chronological C.JAMA / C.KHARCHU statement with opening and running balance.",
        icon: "bookOpen",
        previewColumns: ["date", "particulars", "voucher_no", "debit", "credit", "balance"],
        ready: true,
      },
      {
        label: "Outstanding Customer",
        href: "/crm/outstanding-customer",
        description: "View customer JAMA / KHARCHU outstanding balances by Group and Date.",
        icon: "clock",
        previewColumns: ["customer_name", "city", "total_billed", "received", "outstanding"],
        ready: true,
      },
      {
        label: "Cash Book",
        href: "/crm/cash-book",
        description: "Inspect daily cash, UPI, bank ledger entries, and credit balances.",
        icon: "bookOpen",
        ready: true,
        previewColumns: ["date", "particulars", "voucher_type", "cash_in", "cash_out", "balance"],
      },
      {
        label: "Cash Receipt Reg.",
        href: "/crm/cash-receipt-reg",
        description: "Audit cash receipt entries filtered by date range and luggage name.",
        icon: "clipboardList",
        ready: true,
        previewColumns: ["receipt_no", "date", "party_name", "bill_ref", "amount"],
      },
      {
        label: "Cash Customer Ledger",
        href: "/crm/cash-customer-ledger",
        description: "Review ledger activity, C.JAMA, C.KHARCHU, and running cash balances by customer.",
        icon: "users",
        ready: true,
        previewColumns: ["date", "party_name", "particulars", "debit", "credit", "balance"],
      },
    ],
  },
  {
    id: "views",
    label: "Views",
    description: "Registers, monthly summaries, and analytical reporting views",
    items: [
      {
        label: "Monthly Statement",
        href: "/views/monthly-statement",
        description: "Licensee-wise hallmarking pieces, rejections, gold weight, and billing totals.",
        icon: "barChart",
        ready: true,
        previewColumns: ["month", "hallmark_bills", "cert_bills", "collections", "net_total"],
      },
      {
        label: "Hallmarking Bill Reg.",
        href: "/views/hallmarking-bill-reg",
        description: "Complete register of hallmarking invoices with tax, weight, and piece totals.",
        icon: "fileText",
        ready: true,
        previewColumns: ["bill_no", "date", "customer_name", "pieces", "tax_amt", "total"],
      },
      {
        label: "Test Certificate Bill Reg.",
        href: "/views/test-certificate-bill-reg",
        description: "Detailed register of all assay test certificate bills with weight, photos, and tax totals.",
        icon: "award",
        ready: true,
        previewColumns: ["bill_no", "date", "customer_name", "samples", "tax_amt", "total"],
      },
      {
        label: "Customers Info",
        href: "/views/customers-info",
        description: "Read-only directory view of customer contacts, GSTIN, and city details.",
        icon: "users",
        previewColumns: ["customer_code", "customer_name", "city", "state", "phone"],
      },
      {
        label: "Expenses Register",
        href: "/views/expenses-register",
        description: "Itemized expense register grouped by category and payment mode.",
        icon: "clipboardList",
        previewColumns: ["voucher_no", "date", "expense_head", "mode", "amount"],
      },
      {
        label: "Cash Bill Register",
        href: "/views/cash-bill-register",
        description: "Chronological register of counter cash bills, discounts, and settled totals.",
        icon: "banknote",
        ready: true,
        previewColumns: ["cash_bill_no", "date", "party_name", "pieces", "total_amount"],
      },
      {
        label: "Bank Entry Reg.",
        href: "/views/bank-entry-reg",
        description: "Statement register of all bank deposits, transfers, and withdrawals.",
        icon: "landmark",
        previewColumns: ["entry_no", "date", "bank_name", "instrument_no", "debit", "credit"],
      },
    ],
  },
  {
    id: "utilities",
    label: "Utilities",
    description: "User access administration and database backup operations",
    items: [
      {
        label: "User Accounts",
        href: "/utilities/user-accounts",
        description: "Manage operator logins, roles, and module-level permissions.",
        icon: "shield",
        previewColumns: ["user_id", "username", "role", "last_active", "status"],
        ready: true,
      },
      {
        label: "BackUp",
        href: "/utilities/backup",
        description: "Create, download, and verify scheduled database backup snapshots.",
        icon: "database",
        previewColumns: ["snapshot_id", "created_at", "size", "destination", "status"],
        ready: true,
      },
      {
        label: "Settings",
        href: "/utilities/settings",
        description: "Configure business info, logo, GST percentages, and bank details for billing.",
        icon: "settings",
        previewColumns: ["info", "gst", "bank_details"],
        ready: true,
      },
      {
        label: "Module Settings",
        href: "/utilities/module-settings",
        description: "Configure default Rate and C2 pricing values for billing modules.",
        icon: "settings",
        previewColumns: ["module", "rate", "c2_rate"],
        ready: true,
      },
    ],
  },
];

export interface ResolvedPageMeta {
  category: MainMenuItem;
  item: SubMenuItem;
}

export function getPageMetaByPath(pathname: string): ResolvedPageMeta | null {
  for (const category of NAVIGATION_MENU) {
    for (const item of category.items) {
      if (item.href === pathname) {
        return { category, item };
      }
    }
  }
  return null;
}

export const ALL_SUBMENU_ITEMS: Array<SubMenuItem & { categoryLabel: string; categoryId: MenuCategoryId }> =
  NAVIGATION_MENU.flatMap((category) =>
    category.items.map((item) => ({
      ...item,
      categoryLabel: category.label,
      categoryId: category.id,
    }))
  );
