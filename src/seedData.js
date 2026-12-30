// Default seed data ported from the original backend/main.py

export const DEFAULT_INSIDE_TABLE_NAMES = {
  "I-1": "R 3", "I-2": "R 2", "I-3": "R 1", "R 4": "R 4", "I-5": "R 5", "I-6": "R 6",
  "I-7": "CO 1", "I-8": "CO 2", "I-9": "CO 3", "I-10": "B 2", "I-11": "B 1",
  "I-12": "C 1", "I-13": "C 2", "I-14": "C 3", "I-15": "C 5", "I-16": "C 6", "I-17": "C 7",
  "I-18": "C 9", "I-19": "C 10", "I-20": "C 11", "I-21": "C 13", "I-22": "C 14", "I-23": "C 15",
  "I-24": "B 3", "I-25": "B 4", "I-26": "B 5", "I-27": "C 4", "I-28": "C 8", "I-29": "C 12", "I-30": "C 16",
};

export const DEFAULT_DATA_SCOPES = ["SELF", "TEAM", "DEPARTMENT", "BRANCH", "COMPANY", "ALL"];

export const DEFAULT_SECURITY_ROLES = [
  {
    id: "waiter",
    name: "WAITER",
    description: "Table service and own order entry only",
    level: 15,
    permissions: ["pos.waiter", "table.view", "order.create.own", "order.view.own"],
    scope: "SELF",
  },
  {
    id: "cashier",
    name: "CASHIER",
    description: "Register, table orders, and settlement",
    level: 25,
    permissions: ["pos.cashier", "table.view", "order.create", "payment.create"],
    scope: "BRANCH",
  },
  {
    id: "kitchen",
    name: "KITCHEN",
    description: "Kitchen display and food preparation workflow",
    level: 20,
    permissions: ["kds.view", "kds.update"],
    scope: "BRANCH",
  },
  {
    id: "employee",
    name: "EMPLOYEE",
    description: "Own profile access",
    level: 10,
    permissions: ["employee.view.self", "employee.edit.self"],
    scope: "SELF",
  },
  {
    id: "supervisor",
    name: "SUPERVISOR",
    description: "Team supervisor access",
    level: 20,
    permissions: ["employee.view", "attendance.view"],
    scope: "TEAM",
  },
  {
    id: "department-manager",
    name: "DEPARTMENT_MANAGER",
    description: "Department employee approval access",
    level: 30,
    permissions: ["employee.view", "employee.edit", "employee.approve"],
    scope: "DEPARTMENT",
  },
  {
    id: "hr-officer",
    name: "HR_OFFICER",
    description: "Company employee administration",
    level: 40,
    permissions: ["employee.create", "employee.view", "employee.edit"],
    scope: "COMPANY",
  },
  {
    id: "hr-manager",
    name: "HR_MANAGER",
    description: "Full HR and department management",
    level: 50,
    permissions: ["employee.create", "employee.view", "employee.edit", "employee.delete", "department.manage"],
    scope: "ALL",
  },
  {
    id: "system-admin",
    name: "SYSTEM_ADMIN",
    description: "System administration",
    level: 100,
    permissions: ["*"],
    scope: "ALL",
  },
];

export const DEFAULT_MODULE_SETTINGS = {
  pos: {
    enabled: true,
    default_waiter_name: "Main Cashier",
    default_table: "1",
    require_waiter_name: false,
    allow_customer_selection: true,
    allow_discounts: true,
  },
  kds: {
    enabled: true,
    sound_alerts: true,
    auto_refresh_seconds: 15,
    show_archived_orders: false,
    group_items_by_status: true,
  },
  menu: {
    enabled: true,
    allow_thumbnail_uploads: true,
    show_hidden_items_to_admin: true,
    default_sort_step: 10,
    require_category_label: true,
  },
  dashboard: {
    enabled: true,
    default_tab: "reports",
    auto_refresh_seconds: 30,
    show_recent_orders: true,
    show_hourly_sales: true,
  },
  inventory: { enabled: true, low_stock_threshold: 10, track_recipe_usage: true },
  employee: { enabled: true, require_pin_login: true, track_waiter_sales: true },
  accounting: { enabled: false, daily_close_required: false, export_format: "CSV" },
  customers: { enabled: false, loyalty_points: false, customer_credit: false },
  suppliers: { enabled: false, purchase_approval_required: false },
  purchasing: { enabled: false, approval_limit: 0, auto_create_supplier_bill: false },
  reports: { enabled: true, default_range: "Today", include_archived_orders: false },
};

export const ALLOWED_PAYMENT_METHODS = [
  "Cash",
  "CBE",
  "CBE Birr",
  "Abyssinia Bank",
  "Other Bank",
  "Telebirr",
  "Card",
  "Yagout",
];

export const PAYMENT_METHOD_ALIASES = { visa: "Card", mastercard: "Yagout" };
export const KITCHEN_STATIONS = ["Grill", "Bar", "Coffee", "Bakery", "Dessert", "Main Kitchen"];
export const TABLE_STATUSES = new Set(["available", "occupied", "reserved", "cleaning"]);

export const DEFAULT_SETTINGS = {
  restaurant_name: "MEEKA'S ERP",
  currency: "Br",
  tax_rate: 15,
  service_charge: 0,
  receipt_footer: "Thank you for dining with us.",
  auto_print_kitchen: true,
  allow_discount: true,
  low_stock_alerts: false,
  module_settings: structuredClone(DEFAULT_MODULE_SETTINGS),
};

export const MENU_SECTIONS = [
  ["breakfast", "Breakfast", [["MEEKA'S Full Breakfast", 680], ["Normal Omelet", 390], ["Special Omelet", 450], ["Fried Egg", 260], ["Scrambled Eggs", 280], ["Pancake", 250]]],
  ["soups", "Soups", [["Fisherman's Soup", 670], ["Tomato Soup", 540], ["Chicken Cream Soup", 730], ["Vegetable Soup", 550]]],
  ["pasta-rice", "Pasta & Rice", [["Spaghetti With Tuna Sauce", 655], ["Spaghetti With Chicken", 800], ["Rice With Chicken", 775], ["Spaghetti With Tomato Sauce", 500], ["Spaghetti With Meat", 600], ["Rice With Tuna", 625], ["Rice With Meat", 600], ["Spaghetti With Vegetables", 500], ["Rice With Vegetables", 495], ["Spaghetti Carbonara", 580], ["Rice With Tomato Sauce", 480], ["Stir-Fried Chicken / Beef / Fish", 900]]],
  ["traditional-breakfast", "Traditional Breakfast", [["Special Fetera", 520], ["Normal Fetera", 390], ["Special Chechebsa", 480], ["Normal Chechebsa", 350]]],
  ["salad", "Salad", [["MEEKA'S Mexican Salad", 785], ["Mixed Salad", 580], ["Avocado Salad", 640], ["Tuna Salad", 790], ["Chicken Salad", 590]]],
  ["fish", "Fish", [["Grilled Fish", 1080], ["Fish Cutlet", 980], ["Fish Goulash", 860], ["Fish Fingers", 850]]],
  ["european-dishes", "European Dishes", [["Roasted Lamb", 2250], ["Special Shawarma", 1050], ["Normal Shawarma", 790], ["Vegetable Wrap", 590], ["Chicken Wrap", 885], ["Beef Wrap", 775], ["Lasagna", 1140]]],
  ["pizza", "Pizza", [["Family Size Pizza", 2350], ["MEEKA'S Special Pizza", 995], ["Margherita Pizza", 780], ["Tuna Pizza", 860], ["Fasting Tuna Pizza", 720], ["Beef Pizza", 830], ["Chicken Pizza", 890], ["Vegetable Pizza", 610], ["Calzone Pizza", 1080]]],
  ["burger", "Burger", [["MEEKA'S Special Burger", 850], ["Cheeseburger", 725], ["Beef Burger", 695], ["Double Burger", 1080], ["Chicken Club Sandwich", 780], ["Beef Club Sandwich", 730], ["Tuna Club Sandwich", 690], ["Fasting Tuna Sandwich", 560], ["Egg Sandwich", 465], ["Vegetable Sandwich", 395], ["French Fries", 395]]],
  ["chicken", "Chicken", [["Full Roasted Chicken", 3550], ["Half Roasted Chicken", 1900], ["Chicken Crisps (3 pcs)", 1300], ["Chicken Tibs", 1250], ["Chicken Breast", 1300], ["Chicken Nuggets", 1080]]],
  ["juices-shakes", "Juices & Shakes", [["Special Juice", 380], ["Mango Juice", 320], ["Avocado Juice", 320], ["Strawberry Juice", 360], ["Chocolate Shake", 420], ["Strawberry Shake", 440], ["Special Fasting Juice", 330], ["Milk Shake", 320], ["Papaya Juice", 320], ["Pineapple Juice", 350], ["Watermelon Juice", 320], ["Orange Juice", 380], ["Mixed Juice", 330], ["Mint (Nana) With Lemon", 330], ["Mint (Nana) Shake", 400]]],
  ["cold-drinks", "Cold Drinks", [["MEEKA'S Frappe", 240], ["Caramel Frappe", 260], ["Iced Coffee", 200], ["Iced Latte", 220], ["Iced Mocha", 250], ["Iced Caramel Latte", 270], ["Mocha Coffee", 250], ["Caramel Macchiato", 350]]],
  ["hot-drinks", "Hot Drinks", [["Macchiato", 140], ["Special Tea", 200], ["Caffe Latte", 150], ["Fasting Macchiato", 200], ["Spris Tea", 100], ["Lemon Tea", 55], ["Milk (Big)", 180], ["Tea", 50], ["Mango Tea", 95], ["Pineapple Tea", 95], ["Peanut Tea", 185], ["Cappuccino", 260], ["Double Macchiato", 280], ["Ginger Tea", 80], ["Green Tea", 80], ["Tosign Tea", 80], ["Hot Chocolate", 260]]],
  ["cakes", "Cakes", [["English Cake", 245], ["Millefeuille Cake", 280], ["Boksegna Cake", 250], ["Orange Cake", 230], ["Cheesecake", 230], ["Mini Cake", 280], ["Torta Cake 1 Kg", 1850], ["Torta Cake 2 Kg", 3700], ["Cookies 1 Kg", 1000], ["Cookies 1/2 Kg", 500]]],
  ["soft-drinks", "Soft Drinks", [["Soft Drink", 70], ["Ambo Water", 70], ["1 Liter Water", 50], ["1/2 Liter Water", 40]]],
];

function menuSlug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}

export function buildDefaultProducts() {
  const products = [];
  let sortOrder = 10;
  for (const [category, categoryLabel, items] of MENU_SECTIONS) {
    for (const [name, price] of items) {
      products.push({
        id: `${category}-${menuSlug(name)}`,
        category,
        category_label: categoryLabel,
        name,
        description: categoryLabel,
        price,
        image_url: "",
        sort_order: sortOrder,
        is_active: true,
      });
      sortOrder += 10;
    }
  }
  return products;
}

export function buildDefaultTables() {
  const now = new Date().toISOString();
  const tables = [];
  const zones = [
    ["I", "Inside", 30],
    ["V", "Varanda", 20],
    ["T", "Takeaway", 20],
  ];
  for (const [prefix, zone, count] of zones) {
    for (let number = 1; number <= count; number += 1) {
      const legacyId = `${prefix}-${number}`;
      let tableName = legacyId;
      if (prefix === "I") {
        tableName = DEFAULT_INSIDE_TABLE_NAMES[legacyId] || (number === 4 ? "R 4" : legacyId);
      } else if (prefix === "V" && number >= 11) {
        tableName = `V ${number}`;
      }
      tables.push({
        id: tableName,
        name: tableName,
        zone,
        status: "available",
        seats: 4,
        guest_count: 0,
        current_order_id: null,
        estimated_wait_minutes: 0,
        metadata: {},
        created_at: now,
        updated_at: now,
      });
    }
  }
  return tables;
}

export const DEFAULT_INVENTORY_ITEMS = [
  { id: "angus-beef-patty", name: "Angus Beef Patty", category: "Protein", unit: "portion", quantity_on_hand: 42, par_level: 60, reorder_point: 18, reorder_qty: 40, unit_cost: 120, supplier: "Addis Prime Meats", storage_location: "Freezer A", is_active: true },
  { id: "brioche-bun", name: "Brioche Bun", category: "Bakery", unit: "piece", quantity_on_hand: 54, par_level: 80, reorder_point: 24, reorder_qty: 60, unit_cost: 18, supplier: "Morning Bakery", storage_location: "Dry Rack", is_active: true },
  { id: "chicken-fillet", name: "Chicken Fillet", category: "Protein", unit: "portion", quantity_on_hand: 34, par_level: 50, reorder_point: 16, reorder_qty: 35, unit_cost: 95, supplier: "Addis Prime Meats", storage_location: "Chiller 2", is_active: true },
  { id: "potatoes", name: "Hand-cut Potatoes", category: "Produce", unit: "kg", quantity_on_hand: 22, par_level: 35, reorder_point: 10, reorder_qty: 25, unit_cost: 45, supplier: "Mercato Produce", storage_location: "Prep Room", is_active: true },
  { id: "matcha-powder", name: "Matcha Powder", category: "Beverage", unit: "g", quantity_on_hand: 950, par_level: 1400, reorder_point: 350, reorder_qty: 1000, unit_cost: 1.8, supplier: "Highland Tea Co.", storage_location: "Bar Shelf", is_active: true },
  { id: "espresso-beans", name: "Espresso Beans", category: "Beverage", unit: "g", quantity_on_hand: 1800, par_level: 2500, reorder_point: 700, reorder_qty: 2000, unit_cost: 1.2, supplier: "House Roaster", storage_location: "Bar Shelf", is_active: true },
  { id: "oat-milk", name: "Oat Milk", category: "Dairy", unit: "ml", quantity_on_hand: 6200, par_level: 9000, reorder_point: 2500, reorder_qty: 6000, unit_cost: 0.08, supplier: "Fresh Dairy ET", storage_location: "Bar Chiller", is_active: true },
];

export const DEFAULT_RECIPE_INGREDIENTS = {
  "burger-meeka-s-special-burger": [
    { inventory_item_id: "angus-beef-patty", quantity: 1 },
    { inventory_item_id: "brioche-bun", quantity: 1 },
  ],
  "burger-french-fries": [
    { inventory_item_id: "potatoes", quantity: 0.35 },
  ],
};

export const DEFAULT_STOCK_LOCATIONS = [
  { id: "vendor", name: "Vendor", usage: "supplier", parent_id: "" },
  { id: "stock", name: "Main Stock", usage: "internal", parent_id: "" },
  { id: "kitchen", name: "Kitchen Prep", usage: "internal", parent_id: "stock" },
  { id: "bar", name: "Bar", usage: "internal", parent_id: "stock" },
  { id: "customer", name: "Customer", usage: "customer", parent_id: "" },
  { id: "inventory-adjustment", name: "Inventory Adjustment", usage: "inventory", parent_id: "" },
  { id: "scrap", name: "Scrap", usage: "scrap", parent_id: "" },
];

export const DEFAULT_DEPARTMENTS = [
  { id: "operations", name: "Operations", code: "OPS", parent_id: "", description: "Restaurant operations and guest service" },
  { id: "kitchen", name: "Kitchen", code: "KIT", parent_id: "operations", description: "Kitchen production and food quality" },
  { id: "finance-admin", name: "Finance & Admin", code: "FIN", parent_id: "", description: "Finance, HR administration, and compliance" },
];

export const DEFAULT_EMPLOYEES = [
  {
    id: "selam-tadesse",
    employee_id: "EMP-001",
    first_name: "Selam",
    last_name: "Tadesse",
    full_name: "Selam Tadesse",
    preferred_name: "Selam",
    work_email: "selam.tadesse@meekas.local",
    mobile_phone: "+251 911 000 101",
    employee_number: "GZ-001",
    department_id: "operations",
    department_name: "Operations",
    department: "Operations",
    position: "Operations Manager",
    job_title: "Restaurant Manager",
    employment_type: "Full-time",
    employment_status: "Active",
    joining_date: "2024-01-15",
    work_location: "Main Restaurant",
    company: "MEEKA'S ERP",
    branch: "Bole",
    roles: ["HR", "Manager"],
    permissions: ["employees:read", "employees:write", "departments:write"],
    is_active: true,
    linked_user_account: "admin",
  },
  {
    id: "dawit-mekonnen",
    employee_id: "EMP-002",
    first_name: "Dawit",
    last_name: "Mekonnen",
    full_name: "Dawit Mekonnen",
    preferred_name: "Dawit",
    work_email: "dawit.mekonnen@meekas.local",
    mobile_phone: "+251 911 000 102",
    employee_number: "GZ-002",
    department_id: "kitchen",
    department_name: "Kitchen",
    department: "Kitchen",
    position: "Head Chef",
    job_title: "Kitchen Manager",
    manager_employee_id: "selam-tadesse",
    manager_name: "Selam Tadesse",
    employment_type: "Full-time",
    employment_status: "Active",
    joining_date: "2024-02-01",
    work_location: "Kitchen",
    company: "MEEKA'S ERP",
    branch: "Bole",
    roles: ["Manager"],
    permissions: ["employees:read", "team:write"],
    is_active: true,
    linked_user_account: "kitchen",
  },
  {
    id: "hana-bekele",
    employee_id: "EMP-003",
    first_name: "Hana",
    last_name: "Bekele",
    full_name: "Hana Bekele",
    preferred_name: "Hana",
    work_email: "hana.bekele@meekas.local",
    mobile_phone: "+251 911 000 103",
    employee_number: "GZ-003",
    department_id: "operations",
    department_name: "Operations",
    department: "Operations",
    position: "Cashier",
    job_title: "POS Cashier",
    manager_employee_id: "selam-tadesse",
    manager_name: "Selam Tadesse",
    employment_type: "Full-time",
    employment_status: "Active",
    joining_date: "2024-03-10",
    work_location: "Front Counter",
    company: "MEEKA'S ERP",
    branch: "Bole",
    roles: ["Employee"],
    permissions: ["profile:read", "documents:read"],
    is_active: true,
    linked_user_account: "cashier",
  },
];

export const DEFAULT_SKILLS = [
  { id: "skill-1", employee_id: "selam-tadesse", category: "Leadership", skill_name: "Team Leadership", proficiency_level: "Expert", experience_years: 7, certification: "", expiration_date: "" },
  { id: "skill-2", employee_id: "dawit-mekonnen", category: "Technical", skill_name: "Menu Engineering", proficiency_level: "Advanced", experience_years: 6, certification: "Food Safety", expiration_date: "2027-05-31" },
  { id: "skill-3", employee_id: "hana-bekele", category: "Functional", skill_name: "POS Operations", proficiency_level: "Advanced", experience_years: 3, certification: "", expiration_date: "" },
];

export const DEFAULT_DOCUMENTS = [
  { id: "doc-1", employee_id: "selam-tadesse", document_type: "Contract", title: "Employment Contract", file_name: "selam-contract.pdf", file_url: "", version: 1, access_level: "HR" },
  { id: "doc-2", employee_id: "dawit-mekonnen", document_type: "Certificate", title: "Food Safety Certificate", file_name: "dawit-food-safety.pdf", file_url: "", version: 1, access_level: "Manager" },
  { id: "doc-3", employee_id: "hana-bekele", document_type: "National ID", title: "National ID", file_name: "hana-national-id.pdf", file_url: "", version: 1, access_level: "HR" },
];
