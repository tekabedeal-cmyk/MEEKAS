from datetime import datetime, timedelta, timezone
from enum import Enum
from fastapi import FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from pydantic import BaseModel, Field
from typing import Any, Dict, List
import base64
import contextvars
from contextlib import asynccontextmanager, contextmanager
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from functools import wraps
from zoneinfo import ZoneInfo
from urllib.parse import quote
import qrcode
import qrcode.image.svg

try:
    import psycopg
    from psycopg.rows import RowMaker
except ImportError:  # Local SQLite-only installs do not need psycopg.
    psycopg = None
    RowMaker = Any

@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="MEEKA'S ERP - Cloud Core", lifespan=lifespan)
POS_MUTATION_LOCK = threading.RLock()
ACTIVE_DB_CONNECTION = contextvars.ContextVar("active_db_connection", default=None)


@app.middleware("http")
async def measure_api_response_time(request: Request, call_next):
    started_at = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - started_at) * 1000
    if request.url.path.startswith("/api/"):
        response.headers["Server-Timing"] = f"app;dur={duration_ms:.1f}"
        if duration_ms >= 500:
            print(
                f"PERF slow_api method={request.method} path={request.url.path} "
                f"status={response.status_code} duration_ms={duration_ms:.1f}",
                flush=True,
            )
    return response


class ReusedConnection:
    """Context-manager facade for a connection owned by an outer transaction."""
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, exc_type, exc, traceback):
        # Nested repository calls must not commit or close the outer transaction.
        return False

    def __getattr__(self, name):
        return getattr(self.connection, name)


@contextmanager
def pos_database_transaction():
    """Provide one transaction for a serialized POS mutation."""
    if DATABASE_URL:
        # PostgreSQL connections already have request-scoped transaction
        # handling in their adapter; retain the existing behavior there.
        yield None
        return
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 15000")
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("BEGIN IMMEDIATE")
    token = ACTIVE_DB_CONNECTION.set(connection)
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        ACTIVE_DB_CONNECTION.reset(token)
        connection.close()


def synchronized_pos_mutation(handler):
    """Serialize POS state changes inside the single live app process.

    SQLite cannot safely arbitrate a table draft/order race across separate
    request handlers.  This lock prevents interleaving writes in the current
    one-container deployment; a future PostgreSQL deployment should retain
    database transactions/row locks as the final cross-process guarantee.
    """
    @wraps(handler)
    async def wrapped(*args, **kwargs):
        with POS_MUTATION_LOCK:
            with pos_database_transaction():
                return await handler(*args, **kwargs)
    return wrapped
# A local Docker environment uses its own mounted database so test orders and
# catalogue changes never touch the developer's normal backend/gezi.db file.
DB_PATH = Path(os.environ.get("GEZI_SQLITE_DB_PATH", Path(__file__).with_name("gezi.db"))).expanduser()
FRONTEND_PATH = Path(__file__).resolve().parent.parent / "frontend"
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()

# Stable table IDs remain private storage keys; these are the corresponding
# user-facing names from the approved POS floor plan.
DEFAULT_INSIDE_TABLE_NAMES = {
    "I-1": "R 3", "I-2": "R 2", "I-3": "R 1", "R 4": "R 4", "I-5": "R 5", "I-6": "R 6",
    "I-7": "CO 1", "I-8": "CO 2", "I-9": "CO 3", "I-10": "B 2", "I-11": "B 1",
    "I-12": "C 1", "I-13": "C 2", "I-14": "C 3", "I-15": "C 5", "I-16": "C 6", "I-17": "C 7",
    "I-18": "C 9", "I-19": "C 10", "I-20": "C 11", "I-21": "C 13", "I-22": "C 14", "I-23": "C 15",
    "I-24": "B 3", "I-25": "B 4", "I-26": "B 5", "I-27": "C 4", "I-28": "C 8", "I-29": "C 12", "I-30": "C 16",
}

# Never use a wildcard origin with credentialed browser requests.  Production
# deployments should set GEZI_CORS_ORIGINS to a comma-separated list of their
# HTTPS application origins; the defaults keep the current IP and local setup
# working during the domain migration.
GEZI_CORS_ORIGINS = [origin.strip() for origin in os.environ.get("GEZI_CORS_ORIGINS", "").split(",") if origin.strip()]
if not GEZI_CORS_ORIGINS:
    GEZI_CORS_ORIGINS = [
        "http://77.216.217.129",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ]
AUTH_SECRET = os.environ.get("GEZI_AUTH_SECRET", "gezi-dev-auth-secret-change-me")
TOKEN_TTL_HOURS = 12
BUSINESS_TIMEZONE = ZoneInfo("Africa/Addis_Ababa")
MASTER_PIN_VALUES = tuple(
    pin.strip() for pin in os.environ.get("GEZI_MASTER_PINS", "1142,3900").split(",") if re.fullmatch(r"\d{4}", pin.strip())
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=GEZI_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class KDSManager:
    def __init__(self):
        self.active_connections: Dict[str, List[WebSocket]] = {}

    async def connect(self, tenant_id: str, websocket: WebSocket):
        await websocket.accept()
        if tenant_id not in self.active_connections:
            self.active_connections[tenant_id] = []
        self.active_connections[tenant_id].append(websocket)
        print(f"📡 Kitchen Screen connected for Restaurant: {tenant_id}")

    def disconnect(self, tenant_id: str, websocket: WebSocket):
        if tenant_id in self.active_connections:
            self.active_connections[tenant_id].remove(websocket)
            print(f"❌ Kitchen Screen disconnected from Restaurant: {tenant_id}")

    async def broadcast_order(self, tenant_id: str, order_data: dict):
        if tenant_id in self.active_connections:
            payload = json.dumps(order_data)
            disconnected: list[WebSocket] = []
            for connection in list(self.active_connections[tenant_id]):
                try:
                    await connection.send_text(payload)
                except (RuntimeError, WebSocketDisconnect):
                    disconnected.append(connection)
            for connection in disconnected:
                self.disconnect(tenant_id, connection)

kds_hub = KDSManager()
pos_hub = KDSManager()


async def broadcast_order_event(tenant_id: str, payload: dict):
    """Send the same authoritative order event to the kitchen and service terminals.

    POS clients receive only status data; they cannot use this channel to change
    kitchen tickets.  Status changes still go through the protected KDS API.
    """
    await kds_hub.broadcast_order(tenant_id, payload)
    await pos_hub.broadcast_order(tenant_id, payload)


async def broadcast_kds_event(tenant_id: str, payload: dict):
    """Send display-only lifecycle events to kitchen screens."""
    await kds_hub.broadcast_order(tenant_id, payload)


from backend.schemas import (
    AttendanceClockIn,
    CancellationDecisionRequest,
    CancellationRequestCreate,
    DepartmentCreate,
    DepartmentUpdate,
    DraftOrderUpsert,
    EmployeeCreate,
    EmployeeDocumentCreate,
    EmployeeSkillCreate,
    EmployeeUpdate,
    EmployeeUserCreate,
    ErpRecordCreate,
    ErpRecordUpdate,
    InventoryAdjustment,
    InventoryItemCreate,
    InventoryItemUpdate,
    KitchenRequisitionCreate,
    MessageConversationCreate,
    MessageSend,
    ItemCancellationRequestCreate,
    ItemStatus,
    KitchenPrinterCreate,
    KitchenPrinterUpdate,
    NotificationCreate,
    OrderActionRequest,
    OrderCreate,
    OrderItem,
    OrderItemStatusUpdate,
    OrderPaymentCreate,
    OrderStatus,
    OrderStatusUpdate,
    OrderUpdate,
    PaymentNotReceivedRequest,
    PaymentVerificationRequest,
    PermissionCreate,
    PinLoginRequest,
    PinReset,
    PosCashMovementCreate,
    PosSessionClose,
    PosSessionOpen,
    PosSessionStatus,
    ProductCreate,
    ProductUpdate,
    PublicOrderCreate,
    PublicOrderItem,
    RecipeIngredientUpsert,
    ReservationCreate,
    RestaurantTableUpsert,
    RoleCreate,
    RolePermissionAssignment,
    RoleUpdate,
    StockLocationCreate,
    StockReservationCreate,
    StockTransferCreate,
    StockTransferLine,
    SyncStatus,
    UserCreate,
    UserRoleAssignment,
    UserUpdate,
)


DEFAULT_DATA_SCOPES = ["SELF", "TEAM", "DEPARTMENT", "BRANCH", "COMPANY", "ALL"]

DEFAULT_SECURITY_ROLES = [
    {
        "id": "waiter",
        "name": "WAITER",
        "description": "Table service and own order entry only",
        "level": 15,
        "permissions": ["pos.waiter", "table.view", "order.create.own", "order.view.own"],
        "scope": "SELF",
    },
    {
        "id": "cashier",
        "name": "CASHIER",
        "description": "Register, table orders, and settlement",
        "level": 25,
        "permissions": ["pos.cashier", "table.view", "order.create", "payment.create"],
        "scope": "BRANCH",
    },
    {
        "id": "kitchen",
        "name": "KITCHEN",
        "description": "Kitchen display and food preparation workflow",
        "level": 20,
        "permissions": ["kds.view", "kds.update"],
        "scope": "BRANCH",
    },
    {
        "id": "employee",
        "name": "EMPLOYEE",
        "description": "Own profile access",
        "level": 10,
        "permissions": ["employee.view.self", "employee.edit.self"],
        "scope": "SELF",
    },
    {
        "id": "supervisor",
        "name": "SUPERVISOR",
        "description": "Team supervisor access",
        "level": 20,
        "permissions": ["employee.view", "attendance.view"],
        "scope": "TEAM",
    },
    {
        "id": "department-manager",
        "name": "DEPARTMENT_MANAGER",
        "description": "Department employee approval access",
        "level": 30,
        "permissions": ["employee.view", "employee.edit", "employee.approve"],
        "scope": "DEPARTMENT",
    },
    {
        "id": "hr-officer",
        "name": "HR_OFFICER",
        "description": "Company employee administration",
        "level": 40,
        "permissions": ["employee.create", "employee.view", "employee.edit"],
        "scope": "COMPANY",
    },
    {
        "id": "hr-manager",
        "name": "HR_MANAGER",
        "description": "Full HR and department management",
        "level": 50,
        "permissions": ["employee.create", "employee.view", "employee.edit", "employee.delete", "department.manage"],
        "scope": "ALL",
    },
    {
        "id": "system-admin",
        "name": "SYSTEM_ADMIN",
        "description": "System administration",
        "level": 100,
        "permissions": ["*"],
        "scope": "ALL",
    },
]


DEFAULT_MODULE_SETTINGS = {
    "pos": {
        "enabled": True,
        "default_waiter_name": "Main Cashier",
        "default_table": "1",
        "require_waiter_name": False,
        "allow_customer_selection": True,
        "allow_discounts": True,
    },
    "kds": {
        "enabled": True,
        "sound_alerts": True,
        "auto_refresh_seconds": 15,
        "show_archived_orders": False,
        "group_items_by_status": True,
    },
    "menu": {
        "enabled": True,
        "allow_thumbnail_uploads": True,
        "show_hidden_items_to_admin": True,
        "default_sort_step": 10,
        "require_category_label": True,
    },
    "dashboard": {
        "enabled": True,
        "default_tab": "reports",
        "auto_refresh_seconds": 30,
        "show_recent_orders": True,
        "show_hourly_sales": True,
    },
    "inventory": {"enabled": True, "low_stock_threshold": 10, "track_recipe_usage": True},
    "employee": {"enabled": True, "require_pin_login": True, "track_waiter_sales": True},
    "accounting": {"enabled": False, "daily_close_required": False, "export_format": "CSV"},
    "customers": {"enabled": False, "loyalty_points": False, "customer_credit": False},
    "suppliers": {"enabled": False, "purchase_approval_required": False},
    "purchasing": {"enabled": False, "approval_limit": 0, "auto_create_supplier_bill": False},
    "reports": {"enabled": True, "default_range": "Today", "include_archived_orders": False},
}

ALLOWED_PAYMENT_METHODS = ["Cash", "CBE", "CBE Birr", "Abyssinia Bank", "Other Bank", "Telebirr", "Card", "Yagout"]
PAYMENT_METHOD_ALIASES = {"visa": "Card", "mastercard": "Yagout"}

def canonical_payment_method_name(method: str) -> str:
    value = str(method or "").strip()
    return PAYMENT_METHOD_ALIASES.get(value.lower(), value)
PRINT_ROUTED_CATEGORIES = {"juice", "juices", "hot drinks", "hot drink", "pastries", "pastry", "traditional coffee", "traditional coffees"}
KITCHEN_STATIONS = ["Grill", "Bar", "Coffee", "Bakery", "Dessert", "Main Kitchen"]
KDS_DISPLAY_CATEGORIES = [
    {"id": "kitchen", "label": "Kitchen"},
    {"id": "juice", "label": "Juice"},
    {"id": "cake", "label": "Cake"},
    {"id": "barista", "label": "Barista"},
    {"id": "coffee", "label": "Traditional coffee"},
]
KDS_DISPLAY_CATEGORY_LABELS = {category["id"]: category["label"] for category in KDS_DISPLAY_CATEGORIES}
TABLE_STATUSES = {"available", "occupied", "reserved", "cleaning"}


def kitchen_display_category(item: dict) -> str:
    """Map menu categories to the five preparation displays used by mobile-admin."""
    category = str(item.get("category") or "").strip().lower()
    category_label = str(item.get("category_label") or "").strip().lower()
    name = str(item.get("name") or "").strip().lower()
    category_text = re.sub(r"[^a-z0-9]+", " ", f"{category} {category_label}").strip()
    item_text = re.sub(r"[^a-z0-9]+", " ", f"{category_text} {name}").strip()

    if re.search(r"\btraditional\s+coffees?\b", item_text):
        return "coffee"
    if any(term in item_text for term in ("juice", "smoothie", "milk shake", "milkshake", "mojito")):
        return "juice"
    if any(term in item_text for term in ("cake", "dessert", "pastry", "bakery", "torta", "croissant", "baklava", "bonbolino", "biscuit", "cookie", "donut", "muffin", "tiramisu", "mille feuille", "chocolate slice")):
        return "cake"
    if any(term in name for term in ("steak", "sandwich", "burger", "chicken", "pizza", "pasta", "rice", "wrap", "soup", "salad", "fish", "tibs", "roasted", "fries")):
        return "kitchen"
    if any(term in category_text for term in ("beverage", "hot drink", "cold drink", "barista", "coffee", "tea")):
        return "barista"
    return "kitchen"


class PaymentAdapter:
    method = ""

    def authorize(self, amount: float, reference: str = "", metadata: dict[str, Any] | None = None) -> dict[str, Any]:
        if amount <= 0:
            raise HTTPException(status_code=422, detail="Payment amount must be greater than zero")
        return {
            "provider": self.method,
            "status": "authorized",
            "reference": reference,
            "metadata": metadata or {},
        }

    def refund(self, amount: float, reference: str = "", metadata: dict[str, Any] | None = None) -> dict[str, Any]:
        if amount <= 0:
            raise HTTPException(status_code=422, detail="Refund amount must be greater than zero")
        return {
            "provider": self.method,
            "status": "refund_authorized",
            "reference": reference,
            "metadata": metadata or {},
        }


PAYMENT_ADAPTERS = {
    method: type(f"{method.replace(' ', '')}Adapter", (PaymentAdapter,), {"method": method})()
    for method in ALLOWED_PAYMENT_METHODS
}


class TenantSettings(BaseModel):
    restaurant_name: str = "MEEKA'S ERP"
    currency: str = "Br"
    tax_rate: float = Field(default=15, ge=0, le=100)
    service_charge: float = Field(default=0, ge=0, le=100)
    receipt_footer: str = "Thank you for dining with us."
    auto_print_kitchen: bool = True
    allow_discount: bool = True
    low_stock_alerts: bool = False
    module_settings: Dict[str, Dict[str, Any]] = Field(default_factory=lambda: json.loads(json.dumps(DEFAULT_MODULE_SETTINGS)))


MENU_SECTIONS = [
    ("breakfast", "Breakfast", [("MEEKA'S Full Breakfast", 680), ("Normal Omelet", 390), ("Special Omelet", 450), ("Fried Egg", 260), ("Scrambled Eggs", 280), ("Pancake", 250)]),
    ("soups", "Soups", [("Fisherman's Soup", 670), ("Tomato Soup", 540), ("Chicken Cream Soup", 730), ("Vegetable Soup", 550)]),
    ("pasta-rice", "Pasta & Rice", [("Spaghetti With Tuna Sauce", 655), ("Spaghetti With Chicken", 800), ("Rice With Chicken", 775), ("Spaghetti With Tomato Sauce", 500), ("Spaghetti With Meat", 600), ("Rice With Tuna", 625), ("Rice With Meat", 600), ("Spaghetti With Vegetables", 500), ("Rice With Vegetables", 495), ("Spaghetti Carbonara", 580), ("Rice With Tomato Sauce", 480), ("Stir-Fried Chicken / Beef / Fish", 900)]),
    ("traditional-breakfast", "Traditional Breakfast", [("Special Fetera", 520), ("Normal Fetera", 390), ("Special Chechebsa", 480), ("Normal Chechebsa", 350)]),
    ("salad", "Salad", [("MEEKA'S Mexican Salad", 785), ("Mixed Salad", 580), ("Avocado Salad", 640), ("Tuna Salad", 790), ("Chicken Salad", 590)]),
    ("fish", "Fish", [("Grilled Fish", 1080), ("Fish Cutlet", 980), ("Fish Goulash", 860), ("Fish Fingers", 850)]),
    ("european-dishes", "European Dishes", [("Roasted Lamb", 2250), ("Special Shawarma", 1050), ("Normal Shawarma", 790), ("Vegetable Wrap", 590), ("Chicken Wrap", 885), ("Beef Wrap", 775), ("Lasagna", 1140)]),
    ("pizza", "Pizza", [("Family Size Pizza", 2350), ("MEEKA'S Special Pizza", 995), ("Margherita Pizza", 780), ("Tuna Pizza", 860), ("Fasting Tuna Pizza", 720), ("Beef Pizza", 830), ("Chicken Pizza", 890), ("Vegetable Pizza", 610), ("Calzone Pizza", 1080)]),
    ("burger", "Burger", [("MEEKA'S Special Burger", 850), ("Cheeseburger", 725), ("Beef Burger", 695), ("Double Burger", 1080), ("Chicken Club Sandwich", 780), ("Beef Club Sandwich", 730), ("Tuna Club Sandwich", 690), ("Fasting Tuna Sandwich", 560), ("Egg Sandwich", 465), ("Vegetable Sandwich", 395), ("French Fries", 395)]),
    ("chicken", "Chicken", [("Full Roasted Chicken", 3550), ("Half Roasted Chicken", 1900), ("Chicken Crisps (3 pcs)", 1300), ("Chicken Tibs", 1250), ("Chicken Breast", 1300), ("Chicken Nuggets", 1080)]),
    ("juices-shakes", "Juices & Shakes", [("Special Juice", 380), ("Mango Juice", 320), ("Avocado Juice", 320), ("Strawberry Juice", 360), ("Chocolate Shake", 420), ("Strawberry Shake", 440), ("Special Fasting Juice", 330), ("Milk Shake", 320), ("Papaya Juice", 320), ("Pineapple Juice", 350), ("Watermelon Juice", 320), ("Orange Juice", 380), ("Mixed Juice", 330), ("Mint (Nana) With Lemon", 330), ("Mint (Nana) Shake", 400)]),
    ("cold-drinks", "Cold Drinks", [("MEEKA'S Frappe", 240), ("Caramel Frappe", 260), ("Iced Coffee", 200), ("Iced Latte", 220), ("Iced Mocha", 250), ("Iced Caramel Latte", 270), ("Mocha Coffee", 250), ("Caramel Macchiato", 350)]),
    ("hot-drinks", "Hot Drinks", [("Macchiato", 140), ("Special Tea", 200), ("Caffe Latte", 150), ("Fasting Macchiato", 200), ("Spris Tea", 100), ("Lemon Tea", 55), ("Milk (Big)", 180), ("Tea", 50), ("Mango Tea", 95), ("Pineapple Tea", 95), ("Peanut Tea", 185), ("Cappuccino", 260), ("Double Macchiato", 280), ("Ginger Tea", 80), ("Green Tea", 80), ("Tosign Tea", 80), ("Hot Chocolate", 260)]),
    ("cakes", "Cakes", [("English Cake", 245), ("Millefeuille Cake", 280), ("Boksegna Cake", 250), ("Orange Cake", 230), ("Cheesecake", 230), ("Mini Cake", 280), ("Torta Cake 1 Kg", 1850), ("Torta Cake 2 Kg", 3700), ("Cookies 1 Kg", 1000), ("Cookies 1/2 Kg", 500)]),
    ("soft-drinks", "Soft Drinks", [("Soft Drink", 70), ("Ambo Water", 70), ("1 Liter Water", 50), ("1/2 Liter Water", 40)]),
]


def build_default_products() -> list[dict]:
    def menu_slug(value: str) -> str:
        slug = "".join(char.lower() if char.isalnum() else "-" for char in value).strip("-")
        while "--" in slug:
            slug = slug.replace("--", "-")
        return slug or secrets.token_hex(3)

    products = []
    sort_order = 10
    for category, category_label, items in MENU_SECTIONS:
        for name, price in items:
            product_id = f"{category}-{menu_slug(name)}"
            products.append(
                {
                    "id": product_id,
                    "category": category,
                    "category_label": category_label,
                    "name": name,
                    "description": category_label,
                    "price": price,
                    "image_url": "",
                    "sort_order": sort_order,
                    "is_active": True,
                }
            )
            sort_order += 10
    return products


DEFAULT_PRODUCTS = build_default_products()

DEFAULT_INVENTORY_ITEMS = [
    {
        "id": "angus-beef-patty",
        "name": "Angus Beef Patty",
        "category": "Protein",
        "unit": "portion",
        "quantity_on_hand": 42,
        "par_level": 60,
        "reorder_point": 18,
        "reorder_qty": 40,
        "unit_cost": 120,
        "supplier": "Addis Prime Meats",
        "storage_location": "Freezer A",
    },
    {
        "id": "brioche-bun",
        "name": "Brioche Bun",
        "category": "Bakery",
        "unit": "piece",
        "quantity_on_hand": 54,
        "par_level": 80,
        "reorder_point": 24,
        "reorder_qty": 60,
        "unit_cost": 18,
        "supplier": "Morning Bakery",
        "storage_location": "Dry Rack",
    },
    {
        "id": "chicken-fillet",
        "name": "Chicken Fillet",
        "category": "Protein",
        "unit": "portion",
        "quantity_on_hand": 34,
        "par_level": 50,
        "reorder_point": 16,
        "reorder_qty": 35,
        "unit_cost": 95,
        "supplier": "Addis Prime Meats",
        "storage_location": "Chiller 2",
    },
    {
        "id": "potatoes",
        "name": "Hand-cut Potatoes",
        "category": "Produce",
        "unit": "kg",
        "quantity_on_hand": 22,
        "par_level": 35,
        "reorder_point": 10,
        "reorder_qty": 25,
        "unit_cost": 45,
        "supplier": "Mercato Produce",
        "storage_location": "Prep Room",
    },
    {
        "id": "matcha-powder",
        "name": "Matcha Powder",
        "category": "Beverage",
        "unit": "g",
        "quantity_on_hand": 950,
        "par_level": 1400,
        "reorder_point": 350,
        "reorder_qty": 1000,
        "unit_cost": 1.8,
        "supplier": "Highland Tea Co.",
        "storage_location": "Bar Shelf",
    },
    {
        "id": "espresso-beans",
        "name": "Espresso Beans",
        "category": "Beverage",
        "unit": "g",
        "quantity_on_hand": 1800,
        "par_level": 2500,
        "reorder_point": 700,
        "reorder_qty": 2000,
        "unit_cost": 1.2,
        "supplier": "House Roaster",
        "storage_location": "Bar Shelf",
    },
    {
        "id": "oat-milk",
        "name": "Oat Milk",
        "category": "Dairy",
        "unit": "ml",
        "quantity_on_hand": 6200,
        "par_level": 9000,
        "reorder_point": 2500,
        "reorder_qty": 6000,
        "unit_cost": 0.08,
        "supplier": "Fresh Dairy ET",
        "storage_location": "Bar Chiller",
    },
]

DEFAULT_RECIPE_INGREDIENTS = {
    "meekas-erp-signature-burger": [
        {"inventory_item_id": "angus-beef-patty", "quantity": 1},
        {"inventory_item_id": "brioche-bun", "quantity": 1},
    ],
    "crispy-chicken-sando": [
        {"inventory_item_id": "chicken-fillet", "quantity": 1},
        {"inventory_item_id": "brioche-bun", "quantity": 1},
    ],
    "large-hand-cut-fries": [
        {"inventory_item_id": "potatoes", "quantity": 0.35},
    ],
    "iced-matcha-latte": [
        {"inventory_item_id": "matcha-powder", "quantity": 8},
        {"inventory_item_id": "oat-milk", "quantity": 220},
    ],
    "classic-espresso": [
        {"inventory_item_id": "espresso-beans", "quantity": 18},
    ],
}

DEFAULT_STOCK_LOCATIONS = [
    {"id": "vendor", "name": "Vendor", "usage": "supplier", "parent_id": ""},
    {"id": "stock", "name": "Main Stock", "usage": "internal", "parent_id": ""},
    {"id": "kitchen", "name": "Kitchen Prep", "usage": "internal", "parent_id": "stock"},
    {"id": "bar", "name": "Bar", "usage": "internal", "parent_id": "stock"},
    {"id": "customer", "name": "Customer", "usage": "customer", "parent_id": ""},
    {"id": "inventory-adjustment", "name": "Inventory Adjustment", "usage": "inventory", "parent_id": ""},
    {"id": "scrap", "name": "Scrap", "usage": "scrap", "parent_id": ""},
]

DEFAULT_SETTINGS = TenantSettings().model_dump()

DEFAULT_DEPARTMENTS = [
    {"id": "operations", "name": "Operations", "code": "OPS", "parent_id": "", "description": "Restaurant operations and guest service"},
    {"id": "kitchen", "name": "Kitchen", "code": "KIT", "parent_id": "operations", "description": "Kitchen production and food quality"},
    {"id": "finance-admin", "name": "Finance & Admin", "code": "FIN", "parent_id": "", "description": "Finance, HR administration, and compliance"},
]

DEFAULT_EMPLOYEES = [
    {
        "id": "selam-tadesse",
        "employee_id": "EMP-001",
        "first_name": "Selam",
        "last_name": "Tadesse",
        "preferred_name": "Selam",
        "work_email": "selam.tadesse@meekas.local",
        "mobile_phone": "+251 911 000 101",
        "employee_number": "GZ-001",
        "department_id": "operations",
        "position": "Operations Manager",
        "job_title": "Restaurant Manager",
        "employment_type": "Full-time",
        "employment_status": "Active",
        "joining_date": "2024-01-15",
        "work_location": "Main Restaurant",
        "company": "MEEKA'S ERP",
        "branch": "Bole",
        "roles": ["HR", "Manager"],
        "permissions": ["employees:read", "employees:write", "departments:write"],
    },
    {
        "id": "dawit-mekonnen",
        "employee_id": "EMP-002",
        "first_name": "Dawit",
        "last_name": "Mekonnen",
        "preferred_name": "Dawit",
        "work_email": "dawit.mekonnen@meekas.local",
        "mobile_phone": "+251 911 000 102",
        "employee_number": "GZ-002",
        "department_id": "kitchen",
        "position": "Head Chef",
        "job_title": "Kitchen Manager",
        "manager_employee_id": "selam-tadesse",
        "employment_type": "Full-time",
        "employment_status": "Active",
        "joining_date": "2024-02-01",
        "work_location": "Kitchen",
        "company": "MEEKA'S ERP",
        "branch": "Bole",
        "roles": ["Manager"],
        "permissions": ["employees:read", "team:write"],
    },
    {
        "id": "hana-bekele",
        "employee_id": "EMP-003",
        "first_name": "Hana",
        "last_name": "Bekele",
        "preferred_name": "Hana",
        "work_email": "hana.bekele@meekas.local",
        "mobile_phone": "+251 911 000 103",
        "employee_number": "GZ-003",
        "department_id": "operations",
        "position": "Cashier",
        "job_title": "POS Cashier",
        "manager_employee_id": "selam-tadesse",
        "employment_type": "Full-time",
        "employment_status": "Active",
        "joining_date": "2024-03-10",
        "work_location": "Front Counter",
        "company": "MEEKA'S ERP",
        "branch": "Bole",
        "roles": ["Employee"],
        "permissions": ["profile:read", "documents:read"],
    },
]

DEFAULT_SKILLS = [
    {"employee_id": "selam-tadesse", "category": "Leadership", "skill_name": "Team Leadership", "proficiency_level": "Expert", "experience_years": 7, "certification": "", "expiration_date": ""},
    {"employee_id": "dawit-mekonnen", "category": "Technical", "skill_name": "Menu Engineering", "proficiency_level": "Advanced", "experience_years": 6, "certification": "Food Safety", "expiration_date": "2027-05-31"},
    {"employee_id": "hana-bekele", "category": "Functional", "skill_name": "POS Operations", "proficiency_level": "Advanced", "experience_years": 3, "certification": "", "expiration_date": ""},
]

DEFAULT_DOCUMENTS = [
    {"employee_id": "selam-tadesse", "document_type": "Contract", "title": "Employment Contract", "file_name": "selam-contract.pdf", "file_url": "", "version": 1, "access_level": "HR"},
    {"employee_id": "dawit-mekonnen", "document_type": "Certificate", "title": "Food Safety Certificate", "file_name": "dawit-food-safety.pdf", "file_url": "", "version": 1, "access_level": "Manager"},
    {"employee_id": "hana-bekele", "document_type": "National ID", "title": "National ID", "file_name": "hana-national-id.pdf", "file_url": "", "version": 1, "access_level": "HR"},
]


class DbRow(dict):
    def __init__(self, columns: list[str], values: tuple[Any, ...]):
        super().__init__(zip(columns, values))
        self._values = values

    def __getitem__(self, key):
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


def postgres_row_factory(cursor) -> RowMaker[DbRow]:
    if cursor.description is None:
        return psycopg.rows.no_result
    columns = [column.name for column in cursor.description]
    return lambda values: DbRow(columns, values)


class PostgresCursor:
    def __init__(self, cursor):
        self._cursor = cursor
        self.lastrowid = None

    @property
    def rowcount(self):
        return self._cursor.rowcount

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchall(self):
        return self._cursor.fetchall()


class PostgresConnection:
    def __init__(self):
        if psycopg is None:
            raise RuntimeError("DATABASE_URL is set, but psycopg is not installed. Run: pip install -r requirements.txt")
        self._connection = psycopg.connect(
            DATABASE_URL,
            row_factory=postgres_row_factory,
            prepare_threshold=None,
        )

    def __enter__(self):
        self._connection.__enter__()
        return self

    def __exit__(self, exc_type, exc, traceback):
        return self._connection.__exit__(exc_type, exc, traceback)

    def close(self):
        self._connection.close()

    def execute(self, sql: str, params: tuple | list | None = None):
        sql, params = translate_postgres_sql(sql, params)
        if sql is None:
            return StaticCursor([])
        cursor = self._connection.execute(sql, params or ())
        wrapped = PostgresCursor(cursor)
        if (
            wrapped.lastrowid is None
            and re.match(r"\s*INSERT\s+INTO\s+pos_cash_movements\b", sql, re.IGNORECASE)
        ):
            row = cursor.fetchone()
            wrapped.lastrowid = row["id"] if row else None
        return wrapped

    def executemany(self, sql: str, params_seq):
        sql, _ = translate_postgres_sql(sql, None)
        if sql is None:
            return StaticCursor([])
        cursor = self._connection.cursor()
        cursor.executemany(sql, params_seq)
        return PostgresCursor(cursor)


class StaticCursor:
    def __init__(self, rows: list[dict]):
        self._rows = rows
        self.rowcount = len(rows)
        self.lastrowid = None

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows


def translate_postgres_sql(sql: str, params: tuple | list | None):
    stripped = sql.strip()
    upper = stripped.upper()
    if upper.startswith("PRAGMA "):
        if upper.startswith("PRAGMA TABLE_INFO"):
            table_name = stripped[stripped.find("(") + 1:stripped.rfind(")")].strip().strip("'\"")
            return (
                """
                SELECT column_name AS name
                FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = %s
                ORDER BY ordinal_position
                """,
                (table_name,),
            )
        return None, params

    uses_insert_or_ignore = bool(re.search(r"\bINSERT\s+OR\s+IGNORE\s+INTO\b", translated := sql, re.IGNORECASE))
    translated = translated.replace("INSERT OR IGNORE INTO", "INSERT INTO")
    translated = re.sub(
        r"\bid\s+INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b",
        "id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY",
        translated,
        flags=re.IGNORECASE,
    )
    translated = re.sub(r"\bREAL\b", "DOUBLE PRECISION", translated, flags=re.IGNORECASE)
    translated = translated.replace("?", "%s")

    if uses_insert_or_ignore and "ON CONFLICT" not in translated:
        translated = translated.rstrip().rstrip(";") + " ON CONFLICT DO NOTHING"

    if re.match(r"\s*INSERT\s+INTO\s+pos_cash_movements\b", translated, re.IGNORECASE) and "RETURNING" not in translated.upper():
        translated = translated.rstrip().rstrip(";") + " RETURNING id"

    return translated, params


class ClosingSQLiteConnection:
    """Context-manager facade that commits/rolls back and closes SQLite connections."""
    def __init__(self, connection: sqlite3.Connection):
        self.connection = connection

    def __enter__(self):
        return self.connection.__enter__()

    def __exit__(self, exc_type, exc, traceback):
        try:
            return self.connection.__exit__(exc_type, exc, traceback)
        finally:
            self.connection.close()

    def __getattr__(self, name):
        return getattr(self.connection, name)


def get_db_connection():
    active_connection = ACTIVE_DB_CONNECTION.get()
    if active_connection is not None:
        return ReusedConnection(active_connection)
    if DATABASE_URL:
        return PostgresConnection()
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 15000")
    connection.execute("PRAGMA foreign_keys = ON")
    return ClosingSQLiteConnection(connection)


def init_db():
    with get_db_connection() as connection:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS orders (
                tenant_id TEXT NOT NULL,
                id INTEGER NOT NULL,
                table_number TEXT NOT NULL,
                items_json TEXT NOT NULL,
                status TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        ensure_order_columns(connection)
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS pos_sessions (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                display_name TEXT NOT NULL DEFAULT '',
                cashier_name TEXT NOT NULL,
                business_date TEXT NOT NULL,
                status TEXT NOT NULL,
                opening_balance REAL NOT NULL DEFAULT 0,
                expected_cash REAL NOT NULL DEFAULT 0,
                counted_cash REAL NOT NULL DEFAULT 0,
                discrepancy REAL NOT NULL DEFAULT 0,
                opened_at TEXT NOT NULL,
                closed_at TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        ensure_pos_session_columns(connection)
        # A restaurant has one shared live register session. This constraint
        # remains effective even if another process reaches the database.
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_sessions_one_active_per_tenant "
            "ON pos_sessions (tenant_id) WHERE status = 'active'"
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS pos_cash_movements (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                movement_type TEXT NOT NULL,
                amount REAL NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (tenant_id, session_id) REFERENCES pos_sessions(tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS pos_session_report_snapshots (
                tenant_id TEXT NOT NULL,
                session_id TEXT NOT NULL,
                report_json TEXT NOT NULL,
                report_hash TEXT NOT NULL,
                locked_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, session_id),
                FOREIGN KEY (tenant_id, session_id) REFERENCES pos_sessions(tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS pos_sync_events (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_uid TEXT NOT NULL,
                entity TEXT NOT NULL,
                entity_id TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                error TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_sync_uid ON pos_sync_events (tenant_id, client_uid)"
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS products (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                category TEXT NOT NULL,
                category_label TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                price REAL NOT NULL,
                image_url TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS settings (
                tenant_id TEXT NOT NULL,
                key TEXT NOT NULL,
                value_json TEXT NOT NULL,
                PRIMARY KEY (tenant_id, key)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS inventory_items (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                unit TEXT NOT NULL,
                quantity_on_hand REAL NOT NULL DEFAULT 0,
                par_level REAL NOT NULL DEFAULT 0,
                reorder_point REAL NOT NULL DEFAULT 0,
                reorder_qty REAL NOT NULL DEFAULT 0,
                unit_cost REAL NOT NULL DEFAULT 0,
                supplier TEXT NOT NULL DEFAULT '',
                storage_location TEXT NOT NULL DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS kitchen_requisitions (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                department TEXT NOT NULL,
                requested_by TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '',
                lines_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'pending',
                processed_by TEXT NOT NULL DEFAULT '',
                issued_lines_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS product_recipes (
                tenant_id TEXT NOT NULL,
                product_id TEXT NOT NULL,
                inventory_item_id TEXT NOT NULL,
                quantity REAL NOT NULL,
                PRIMARY KEY (tenant_id, product_id, inventory_item_id),
                FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id),
                FOREIGN KEY (tenant_id, inventory_item_id) REFERENCES inventory_items(tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS inventory_movements (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id TEXT NOT NULL,
                quantity_delta REAL NOT NULL,
                balance_after REAL NOT NULL,
                reason TEXT NOT NULL,
                reference TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            )
            """
        )
        ensure_inventory_movement_columns(connection)
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS stock_locations (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                usage TEXT NOT NULL,
                parent_id TEXT NOT NULL DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS stock_quants (
                tenant_id TEXT NOT NULL,
                item_id TEXT NOT NULL,
                location_id TEXT NOT NULL,
                quantity REAL NOT NULL DEFAULT 0,
                reserved_quantity REAL NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, item_id, location_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS stock_reservations (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id TEXT NOT NULL,
                location_id TEXT NOT NULL,
                quantity REAL NOT NULL,
                reference TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active',
                expires_at TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS inventory_lots (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                item_id TEXT NOT NULL,
                lot_number TEXT NOT NULL,
                expiration_date TEXT NOT NULL DEFAULT '',
                quantity REAL NOT NULL DEFAULT 0,
                location_id TEXT NOT NULL DEFAULT 'stock',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS departments (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                code TEXT NOT NULL,
                parent_id TEXT NOT NULL DEFAULT '',
                manager_employee_id TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS employees (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                employee_id TEXT NOT NULL,
                first_name TEXT NOT NULL,
                middle_name TEXT NOT NULL DEFAULT '',
                last_name TEXT NOT NULL,
                preferred_name TEXT NOT NULL DEFAULT '',
                profile_photo TEXT NOT NULL DEFAULT '',
                gender TEXT NOT NULL DEFAULT '',
                date_of_birth TEXT NOT NULL DEFAULT '',
                nationality TEXT NOT NULL DEFAULT '',
                marital_status TEXT NOT NULL DEFAULT '',
                work_email TEXT NOT NULL DEFAULT '',
                personal_email TEXT NOT NULL DEFAULT '',
                work_phone TEXT NOT NULL DEFAULT '',
                mobile_phone TEXT NOT NULL DEFAULT '',
                emergency_contact TEXT NOT NULL DEFAULT '',
                emergency_contact_relationship TEXT NOT NULL DEFAULT '',
                employee_number TEXT NOT NULL DEFAULT '',
                department_id TEXT NOT NULL DEFAULT '',
                position TEXT NOT NULL DEFAULT '',
                job_title TEXT NOT NULL DEFAULT '',
                manager_employee_id TEXT NOT NULL DEFAULT '',
                employment_type TEXT NOT NULL DEFAULT 'Full-time',
                employment_status TEXT NOT NULL DEFAULT 'Active',
                weekly_rest_days TEXT NOT NULL DEFAULT '[]',
                shift_start_time TEXT NOT NULL DEFAULT '09:00',
                joining_date TEXT NOT NULL DEFAULT '',
                probation_end_date TEXT NOT NULL DEFAULT '',
                termination_date TEXT NOT NULL DEFAULT '',
                work_location TEXT NOT NULL DEFAULT '',
                company TEXT NOT NULL DEFAULT '',
                branch TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL DEFAULT '',
                city TEXT NOT NULL DEFAULT '',
                state TEXT NOT NULL DEFAULT '',
                country TEXT NOT NULL DEFAULT '',
                postal_code TEXT NOT NULL DEFAULT '',
                national_id TEXT NOT NULL DEFAULT '',
                passport_number TEXT NOT NULL DEFAULT '',
                tax_number TEXT NOT NULL DEFAULT '',
                bank_name TEXT NOT NULL DEFAULT '',
                account_number TEXT NOT NULL DEFAULT '',
                account_holder TEXT NOT NULL DEFAULT '',
                payment_method TEXT NOT NULL DEFAULT 'Bank Transfer',
                linked_user_account TEXT NOT NULL DEFAULT '',
                roles_json TEXT NOT NULL DEFAULT '[]',
                permissions_json TEXT NOT NULL DEFAULT '[]',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, employee_id)
            )
            """
        )
        ensure_employee_columns(connection)
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS employee_skills (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                employee_id TEXT NOT NULL,
                category TEXT NOT NULL,
                skill_name TEXT NOT NULL,
                proficiency_level TEXT NOT NULL,
                experience_years REAL NOT NULL DEFAULT 0,
                certification TEXT NOT NULL DEFAULT '',
                expiration_date TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS employee_documents (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                employee_id TEXT NOT NULL,
                document_type TEXT NOT NULL,
                title TEXT NOT NULL,
                file_name TEXT NOT NULL,
                file_url TEXT NOT NULL DEFAULT '',
                version INTEGER NOT NULL DEFAULT 1,
                access_level TEXT NOT NULL DEFAULT 'HR',
                uploaded_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                username TEXT NOT NULL,
                email TEXT NOT NULL DEFAULT '',
                password_hash TEXT NOT NULL,
                pin_hash TEXT NOT NULL DEFAULT '',
                pin_lookup TEXT NOT NULL DEFAULT '',
                pin_ciphertext TEXT NOT NULL DEFAULT '',
                pin_created_at TEXT NOT NULL DEFAULT '',
                pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
                pin_locked_until TEXT NOT NULL DEFAULT '',
                employee_id TEXT NOT NULL DEFAULT '',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, username)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS attendance_records (
                tenant_id TEXT NOT NULL,
                employee_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                attendance_date TEXT NOT NULL,
                clock_in_at TEXT NOT NULL,
                attendance_status TEXT NOT NULL DEFAULT 'Present',
                late_minutes INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'pin',
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, employee_id, attendance_date)
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_attendance_by_date ON attendance_records (tenant_id, attendance_date, clock_in_at)"
        )
        ensure_attendance_columns(connection)
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS roles (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                level INTEGER NOT NULL DEFAULT 10,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, name)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS permissions (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                code TEXT NOT NULL,
                name TEXT NOT NULL,
                module TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, code)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS role_permissions (
                tenant_id TEXT NOT NULL,
                role_id TEXT NOT NULL,
                permission_id TEXT NOT NULL,
                PRIMARY KEY (tenant_id, role_id, permission_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS user_roles (
                tenant_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                role_id TEXT NOT NULL,
                PRIMARY KEY (tenant_id, user_id, role_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS data_scopes (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                UNIQUE (tenant_id, name)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS role_scopes (
                tenant_id TEXT NOT NULL,
                role_id TEXT NOT NULL,
                scope_id TEXT NOT NULL,
                PRIMARY KEY (tenant_id, role_id, scope_id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_logs (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL DEFAULT '',
                action TEXT NOT NULL,
                entity TEXT NOT NULL,
                entity_id TEXT NOT NULL DEFAULT '',
                timestamp TEXT NOT NULL,
                old_values TEXT NOT NULL DEFAULT '{}',
                new_values TEXT NOT NULL DEFAULT '{}'
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS erp_records (
                tenant_id TEXT NOT NULL,
                module TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'active',
                amount REAL NOT NULL DEFAULT 0,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, module, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS order_payments (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL,
                method TEXT NOT NULL,
                amount REAL NOT NULL,
                reference TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'authorized',
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            )
            """
        )
        ensure_payment_columns(connection)
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS receipt_reprints (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL,
                printed_by TEXT NOT NULL DEFAULT '',
                channel TEXT NOT NULL DEFAULT 'thermal',
                created_at TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS kitchen_print_jobs (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL,
                station TEXT NOT NULL DEFAULT 'Main Kitchen',
                idempotency_key TEXT NOT NULL,
                payload_json TEXT NOT NULL DEFAULT '{}',
                status TEXT NOT NULL DEFAULT 'queued',
                attempts INTEGER NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE (tenant_id, idempotency_key)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS kitchen_printers (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                station TEXT NOT NULL DEFAULT 'Main Kitchen',
                host TEXT NOT NULL DEFAULT '',
                port INTEGER NOT NULL DEFAULT 9100,
                categories_json TEXT NOT NULL DEFAULT '[]',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS restaurant_tables (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                name TEXT NOT NULL,
                zone TEXT NOT NULL DEFAULT 'Main Floor',
                status TEXT NOT NULL DEFAULT 'available',
                seats INTEGER NOT NULL DEFAULT 4,
                guest_count INTEGER NOT NULL DEFAULT 0,
                current_order_id INTEGER,
                estimated_wait_minutes INTEGER NOT NULL DEFAULT 0,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS restaurant_reservations (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                customer_name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                party_size INTEGER NOT NULL DEFAULT 1,
                reservation_time TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'reserved',
                table_id TEXT NOT NULL DEFAULT '',
                deposit_amount REAL NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'walk_in',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS notifications (
                tenant_id TEXT NOT NULL,
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                module TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL DEFAULT '',
                severity TEXT NOT NULL DEFAULT 'info',
                status TEXT NOT NULL DEFAULT 'unread',
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                read_at TEXT NOT NULL DEFAULT ''
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS message_conversations (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                conversation_type TEXT NOT NULL DEFAULT 'direct',
                created_by_user_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS message_participants (
                tenant_id TEXT NOT NULL,
                conversation_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                joined_at TEXT NOT NULL,
                last_read_at TEXT NOT NULL DEFAULT '',
                PRIMARY KEY (tenant_id, conversation_id, user_id),
                FOREIGN KEY (tenant_id, conversation_id) REFERENCES message_conversations(tenant_id, id)
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS messages (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                conversation_id TEXT NOT NULL,
                sender_user_id TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (tenant_id, id),
                FOREIGN KEY (tenant_id, conversation_id) REFERENCES message_conversations(tenant_id, id)
            )
            """
        )
        connection.execute(
            "CREATE INDEX IF NOT EXISTS idx_messages_conversation_time ON messages (tenant_id, conversation_id, created_at)"
        )
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS pos_item_cancellation_requests (
                tenant_id TEXT NOT NULL,
                id TEXT NOT NULL,
                order_id INTEGER NOT NULL,
                line_id TEXT NOT NULL,
                session_id TEXT NOT NULL DEFAULT '',
                ticket_number INTEGER NOT NULL DEFAULT 0,
                table_number TEXT NOT NULL DEFAULT '',
                waiter_name TEXT NOT NULL DEFAULT '',
                item_snapshot_json TEXT NOT NULL DEFAULT '{}',
                reason TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                requested_by_user_id TEXT NOT NULL DEFAULT '',
                requested_by_employee_id TEXT NOT NULL DEFAULT '',
                requested_by_name TEXT NOT NULL DEFAULT '',
                requested_by_role TEXT NOT NULL DEFAULT '',
                requested_at TEXT NOT NULL,
                decided_by_user_id TEXT NOT NULL DEFAULT '',
                decided_by_employee_id TEXT NOT NULL DEFAULT '',
                decided_by_name TEXT NOT NULL DEFAULT '',
                decided_by_role TEXT NOT NULL DEFAULT '',
                decision_note TEXT NOT NULL DEFAULT '',
                decided_at TEXT NOT NULL DEFAULT '',
                PRIMARY KEY (tenant_id, id)
            )
            """
        )
        connection.execute("CREATE INDEX IF NOT EXISTS idx_item_cancellations_recent ON pos_item_cancellation_requests (tenant_id, requested_at DESC)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_item_cancellations_session ON pos_item_cancellation_requests (tenant_id, session_id, requested_at DESC)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_item_cancellations_status ON pos_item_cancellation_requests (tenant_id, status, requested_at DESC)")
        # Give every existing order line a persistent identifier so a request
        # continues to target the same line after reloads or order edits.
        for order_row in connection.execute("SELECT tenant_id, id, items_json FROM orders").fetchall():
            try:
                stored_items = json.loads(order_row["items_json"] or "[]")
            except (TypeError, ValueError):
                continue
            changed = False
            for item in stored_items:
                if not item.get("line_id"):
                    item["line_id"] = secrets.token_hex(12)
                    changed = True
                for key, default in (("is_cancelled", False), ("cancellation_status", ""), ("cancellation_request_id", "")):
                    if key not in item:
                        item[key] = default
                        changed = True
            if changed:
                connection.execute(
                    "UPDATE orders SET items_json = ? WHERE tenant_id = ? AND id = ?",
                    (json.dumps(stored_items), order_row["tenant_id"], order_row["id"]),
                )
        connection.execute("CREATE INDEX IF NOT EXISTS idx_orders_lookup ON orders (tenant_id, status, table_number, created_at)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_order_payments_order ON order_payments (tenant_id, order_id)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_kitchen_print_jobs_status ON kitchen_print_jobs (tenant_id, status, created_at)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_restaurant_tables_status ON restaurant_tables (tenant_id, status)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_reservations_time ON restaurant_reservations (tenant_id, reservation_time, status)")
        connection.execute("CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications (tenant_id, status, created_at)")
        ensure_user_pin_columns(connection)
        seed_default_products(connection, "tenant_001")
        seed_default_locations(connection, "tenant_001")
        seed_default_inventory(connection, "tenant_001")
        backfill_stock_quants(connection, "tenant_001")
        seed_default_recipes(connection, "tenant_001")
        seed_default_settings(connection, "tenant_001")
        clear_seeded_menu_images_once(connection, "tenant_001")
        seed_default_hr(connection, "tenant_001")
        seed_default_security(connection, "tenant_001")
        migrate_restaurant_table_ids_to_names(connection, "tenant_001")
        seed_default_restaurant_tables(connection, "tenant_001")
        ensure_reference_floor_table_layout(connection, "tenant_001")
        migrate_legacy_session_report_table_names(connection, "tenant_001")


def ensure_reference_floor_table_layout(connection: sqlite3.Connection, tenant_id: str):
    """Repair legacy default names while preserving names edited in the POS.

    Stable IDs are internal references. The restaurant_tables.name field is the
    canonical user-facing name. Only rows that still carry an old I-* label are
    migrated; a later name chosen in the frontend must survive server restarts.
    """
    # ``B 3`` was previously seeded as a separate Main Floor record.  The
    # approved frontend floor plan uses I-24 as the only B 3 table.  Remove
    # that legacy duplicate only when it has no order references; historical
    # orders and payments are never altered by this cleanup.
    legacy_duplicate = connection.execute(
        "SELECT id FROM restaurant_tables WHERE tenant_id = ? AND id = ? AND name = ? AND zone = ?",
        (tenant_id, "B 3", "B 3", "Main Floor"),
    ).fetchone()
    if legacy_duplicate:
        order_reference = connection.execute(
            "SELECT 1 FROM orders WHERE tenant_id = ? AND table_number = ? LIMIT 1",
            (tenant_id, "B 3"),
        ).fetchone()
        if not order_reference:
            connection.execute(
                "DELETE FROM restaurant_tables WHERE tenant_id = ? AND id = ? AND name = ? AND zone = ?",
                (tenant_id, "B 3", "B 3", "Main Floor"),
            )
    for table_id, name in DEFAULT_INSIDE_TABLE_NAMES.items():
        connection.execute(
            "UPDATE restaurant_tables SET name = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND zone = 'Inside' AND (name = id OR name LIKE 'I-%')",
            (name, datetime.now(timezone.utc).isoformat(), tenant_id, table_id),
        )
    layout_rows = connection.execute(
        "SELECT id, metadata_json FROM restaurant_tables WHERE tenant_id = ? AND zone = 'Inside'",
        (tenant_id,),
    ).fetchall()
    for row in layout_rows:
        try:
            metadata = json.loads(row["metadata_json"] or "{}")
        except (TypeError, ValueError):
            metadata = {}
        layout = metadata.get("layout") if isinstance(metadata.get("layout"), dict) else None
        if not layout:
            continue
        width = max(3, min(25, round(float(layout.get("width", 7)))))
        height = max(3, min(45, round(float(layout.get("height", 7)))))
        layout["width"] = width
        layout["height"] = height
        layout["x"] = max(0, min(100 - width, round(float(layout.get("x", 0)))))
        layout["y"] = max(0, min(100 - height, round(float(layout.get("y", 0)))))
        connection.execute(
            "UPDATE restaurant_tables SET metadata_json = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
            (json.dumps(metadata), datetime.now(timezone.utc).isoformat(), tenant_id, row["id"]),
        )
    existing = connection.execute(
        "SELECT 1 FROM restaurant_tables WHERE tenant_id = ? AND id = ?",
        (tenant_id, "B 6"),
    ).fetchone()
    if not existing:
        timestamp = datetime.now(timezone.utc).isoformat()
        connection.execute(
            """
            INSERT INTO restaurant_tables (
                tenant_id, id, name, zone, status, seats, guest_count,
                current_order_id, estimated_wait_minutes, metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, 'Inside', 'available', 4, 0, NULL, 0, ?, ?, ?)
            """,
            (tenant_id, "B 6", "B 6", '{"layout":{"shape":"square","width":6,"height":10,"x":82,"y":10}}', timestamp, timestamp),
        )


def migrate_restaurant_table_ids_to_names(connection, tenant_id: str):
    """Make the approved POS table labels the stored IDs and migrate references."""
    connection.execute(
        """CREATE TABLE IF NOT EXISTS restaurant_table_aliases (
            tenant_id TEXT NOT NULL, alias_id TEXT NOT NULL, table_id TEXT NOT NULL,
            PRIMARY KEY (tenant_id, alias_id)
        )"""
    )
    rows = connection.execute(
        "SELECT id, name FROM restaurant_tables WHERE tenant_id = ? ORDER BY id", (tenant_id,)
    ).fetchall()
    renames = {str(row["id"]): str(row["name"]).strip() for row in rows
               if str(row["id"]) != str(row["name"]).strip()}
    if not renames:
        return
    targets = [name for name in renames.values()]
    if len(set(targets)) != len(targets):
        raise RuntimeError("Cannot canonicalize table IDs: frontend table names are not unique")
    occupied = {str(row["id"]) for row in rows}
    for old_id, new_id in renames.items():
        if new_id in occupied and new_id not in renames:
            raise RuntimeError(f"Cannot canonicalize table ID {old_id}: {new_id} is already assigned")
    for old_id, new_id in renames.items():
        connection.execute(
            "INSERT INTO restaurant_table_aliases (tenant_id, alias_id, table_id) VALUES (?, ?, ?) "
            "ON CONFLICT(tenant_id, alias_id) DO UPDATE SET table_id = excluded.table_id",
            (tenant_id, old_id, new_id),
        )
    # Preserve compatibility for any aliases recorded by an earlier migration.
    for old_id, new_id in renames.items():
        connection.execute(
            "UPDATE restaurant_table_aliases SET table_id = ? WHERE tenant_id = ? AND table_id = ?",
            (new_id, tenant_id, old_id),
        )
    for table, column in (("orders", "table_number"),
                          ("restaurant_reservations", "table_id"),
                          ("pos_item_cancellation_requests", "table_number")):
        for old_id, new_id in renames.items():
            connection.execute(
                f"UPDATE {table} SET {column} = ? WHERE tenant_id = ? AND {column} = ?",
                (new_id, tenant_id, old_id),
            )
    def rewrite_json(value):
        if isinstance(value, dict):
            rewritten = {}
            for key, item in value.items():
                if key in {"table_id", "table_number", "table"} and isinstance(item, str):
                    rewritten[key] = renames.get(item, item)
                else:
                    rewritten[key] = rewrite_json(item)
            return rewritten
        if isinstance(value, list):
            return [rewrite_json(item) for item in value]
        return value
    for table, key_column, json_column in (
        ("kitchen_print_jobs", "id", "payload_json"),
        ("pos_sync_events", "id", "payload_json"),
        ("orders", "id", "metadata_json"),
        ("notifications", "id", "metadata_json"),
        ("pos_session_report_snapshots", "session_id", "report_json"),
    ):
        rows_json = connection.execute(
            f"SELECT {key_column}, {json_column} FROM {table} WHERE tenant_id = ?", (tenant_id,)
        ).fetchall()
        for row in rows_json:
            try:
                value = rewrite_json(json.loads(row[json_column] or "{}"))
                serialized = json.dumps(value, sort_keys=True, separators=(",", ":"))
            except (TypeError, ValueError):
                continue
            if serialized != row[json_column]:
                if table == "pos_session_report_snapshots":
                    digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
                    connection.execute(
                        f"UPDATE {table} SET {json_column} = ?, report_hash = ? WHERE tenant_id = ? AND {key_column} = ?",
                        (serialized, digest, tenant_id, row[key_column]),
                    )
                else:
                    connection.execute(
                        f"UPDATE {table} SET {json_column} = ? WHERE tenant_id = ? AND {key_column} = ?",
                        (serialized, tenant_id, row[key_column]),
                    )
    staged = {}
    for index, old_id in enumerate(renames, start=1):
        temporary_id = f"__table_key_migration_{index}_{secrets.token_hex(4)}__"
        staged[old_id] = temporary_id
        connection.execute(
            "UPDATE restaurant_tables SET id = ? WHERE tenant_id = ? AND id = ?",
            (temporary_id, tenant_id, old_id),
        )
    for old_id, new_id in renames.items():
        connection.execute(
            "UPDATE restaurant_tables SET id = ?, name = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
            (new_id, new_id, datetime.now(timezone.utc).isoformat(), tenant_id, staged[old_id]),
        )


def migrate_legacy_session_report_table_names(connection, tenant_id: str):
    """Persist current frontend names into old locked reports without touching totals."""
    table_names = dict(DEFAULT_INSIDE_TABLE_NAMES)
    table_names.update({
        str(row["id"]): str(row["name"])
        for row in connection.execute(
            "SELECT id, name FROM restaurant_tables WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchall()
    })
    snapshots = connection.execute(
        "SELECT session_id, report_json FROM pos_session_report_snapshots WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchall()
    for snapshot in snapshots:
        try:
            report = json.loads(snapshot["report_json"] or "{}")
        except (TypeError, ValueError):
            continue
        changed = False
        for section in ("orders", "recent_orders"):
            entries = report.get(section) or []
            if not isinstance(entries, list):
                continue
            for order in entries:
                if not isinstance(order, dict):
                    continue
                table_id = str(order.get("table_number") or "")
                if table_id in {"", "Walk-in", "99"}:
                    display_name = "Walk-in"
                else:
                    display_name = table_names.get(table_id) or order.get("table_name") or table_id
                if order.get("table_name") != display_name:
                    order["table_name"] = display_name
                    changed = True
        if changed:
            serialized = json.dumps(report, sort_keys=True, separators=(",", ":"))
            digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
            connection.execute(
                "UPDATE pos_session_report_snapshots SET report_json = ?, report_hash = ? WHERE tenant_id = ? AND session_id = ?",
                (serialized, digest, tenant_id, snapshot["session_id"]),
            )


def ensure_pos_session_columns(connection: sqlite3.Connection):
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(pos_sessions)").fetchall()}
    if "display_name" not in columns:
        connection.execute("ALTER TABLE pos_sessions ADD COLUMN display_name TEXT NOT NULL DEFAULT ''")
    rows = connection.execute(
        "SELECT tenant_id, id FROM pos_sessions ORDER BY tenant_id, opened_at, created_at, id"
    ).fetchall()
    counters: dict[str, int] = {}
    for row in rows:
        tenant_id = str(row["tenant_id"])
        counters[tenant_id] = counters.get(tenant_id, 0) + 1
        connection.execute(
            "UPDATE pos_sessions SET display_name = ? WHERE tenant_id = ? AND id = ?",
            (f"MEEKAS POS {counters[tenant_id]:04d}", tenant_id, row["id"]),
        )


def next_pos_session_display_name(connection: sqlite3.Connection, tenant_id: str) -> str:
    rows = connection.execute(
        "SELECT display_name FROM pos_sessions WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchall()
    highest = 0
    for row in rows:
        match = re.fullmatch(r"MEEKAS POS (\d+)", str(row["display_name"] or "").strip(), re.IGNORECASE)
        if match:
            highest = max(highest, int(match.group(1)))
    return f"MEEKAS POS {highest + 1:04d}"


def ensure_employee_columns(connection: sqlite3.Connection):
    """Add schedule fields without changing existing employee records."""
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(employees)").fetchall()}
    additions = {
        "weekly_rest_days": "TEXT NOT NULL DEFAULT '[]'",
        "shift_start_time": "TEXT NOT NULL DEFAULT '09:00'",
    }
    for name, definition in additions.items():
        if name not in columns:
            connection.execute(f"ALTER TABLE employees ADD COLUMN {name} {definition}")


def ensure_attendance_columns(connection: sqlite3.Connection):
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(attendance_records)").fetchall()}
    additions = {
        "attendance_status": "TEXT NOT NULL DEFAULT 'Present'",
        "late_minutes": "INTEGER NOT NULL DEFAULT 0",
    }
    for name, definition in additions.items():
        if name not in columns:
            connection.execute(f"ALTER TABLE attendance_records ADD COLUMN {name} {definition}")


def ensure_user_pin_columns(connection: sqlite3.Connection):
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(users)").fetchall()}
    additions = {
        "pin_hash": "TEXT NOT NULL DEFAULT ''",
        "pin_lookup": "TEXT NOT NULL DEFAULT ''",
        "pin_ciphertext": "TEXT NOT NULL DEFAULT ''",
        "pin_created_at": "TEXT NOT NULL DEFAULT ''",
        "pin_failed_attempts": "INTEGER NOT NULL DEFAULT 0",
        "pin_locked_until": "TEXT NOT NULL DEFAULT ''",
    }
    for name, definition in additions.items():
        if name not in columns:
            connection.execute(f"ALTER TABLE users ADD COLUMN {name} {definition}")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_users_pin_lookup ON users (tenant_id, pin_lookup)")


def ensure_order_columns(connection: sqlite3.Connection):
    columns = {
        row["name"]
        for row in connection.execute("PRAGMA table_info(orders)").fetchall()
    }
    if "waiter_name" not in columns:
        connection.execute(
            "ALTER TABLE orders ADD COLUMN waiter_name TEXT NOT NULL DEFAULT 'Unassigned'"
        )
    additions = {
        "session_id": "TEXT NOT NULL DEFAULT ''",
        "client_order_uid": "TEXT NOT NULL DEFAULT ''",
        "order_ref": "TEXT NOT NULL DEFAULT ''",
        "session_ticket_number": "INTEGER NOT NULL DEFAULT 0",
        "payment_method": "TEXT NOT NULL DEFAULT 'Cash'",
        "guest_count": "INTEGER NOT NULL DEFAULT 1",
        "order_discount": "REAL NOT NULL DEFAULT 0",
        "service_charge_rate": "REAL NOT NULL DEFAULT 0",
        "vat_rate": "REAL NOT NULL DEFAULT 15",
        "priority": "TEXT NOT NULL DEFAULT 'normal'",
        "kitchen_station": "TEXT NOT NULL DEFAULT 'Main Kitchen'",
        "source": "TEXT NOT NULL DEFAULT 'pos'",
        "fulfillment_type": "TEXT NOT NULL DEFAULT 'dine_in'",
        "notes": "TEXT NOT NULL DEFAULT ''",
        "metadata_json": "TEXT NOT NULL DEFAULT '{}'",
        "finalized_at": "TEXT NOT NULL DEFAULT ''",
        "created_by_user_id": "TEXT NOT NULL DEFAULT ''",
        "created_by_employee_id": "TEXT NOT NULL DEFAULT ''",
        "created_by_role": "TEXT NOT NULL DEFAULT ''",
    }
    for column_name, definition in additions.items():
        if column_name not in columns:
            connection.execute(
                f"ALTER TABLE orders ADD COLUMN {column_name} {definition}"
            )
    connection.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_client_uid ON orders (tenant_id, client_order_uid) WHERE client_order_uid != ''"
    )
    connection.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_session_ticket ON orders (tenant_id, session_id, session_ticket_number) WHERE session_id != '' AND session_ticket_number > 0"
    )
    connection.execute("CREATE INDEX IF NOT EXISTS idx_orders_tenant_created ON orders (tenant_id, created_at)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_orders_tenant_session_created ON orders (tenant_id, session_id, created_at)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_orders_tenant_status_created ON orders (tenant_id, status, created_at)")


def ensure_payment_columns(connection: sqlite3.Connection):
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(order_payments)").fetchall()}
    additions = {
        "processed_by_user_id": "TEXT NOT NULL DEFAULT ''",
        "processed_by_employee_id": "TEXT NOT NULL DEFAULT ''",
        "processed_by_role": "TEXT NOT NULL DEFAULT ''",
        "verification_status": "TEXT NOT NULL DEFAULT 'pending'",
        "verified_by_user_id": "TEXT NOT NULL DEFAULT ''",
        "verified_by_employee_id": "TEXT NOT NULL DEFAULT ''",
        "verified_by_role": "TEXT NOT NULL DEFAULT ''",
        "verified_at": "TEXT NOT NULL DEFAULT ''",
        "verification_note": "TEXT NOT NULL DEFAULT ''",
        "cashier_received_amount": "REAL NOT NULL DEFAULT 0",
        "cashier_handoff_status": "TEXT NOT NULL DEFAULT 'pending'",
        "cashier_received_at": "TEXT NOT NULL DEFAULT ''",
        "cashier_received_by_user_id": "TEXT NOT NULL DEFAULT ''",
    }
    for column_name, definition in additions.items():
        if column_name not in columns:
            connection.execute(f"ALTER TABLE order_payments ADD COLUMN {column_name} {definition}")
    # Reporting and reconciliation indexes. These do not alter data or API
    # behavior; they only avoid full-table scans for tenant/session reports.
    connection.execute("CREATE INDEX IF NOT EXISTS idx_order_payments_tenant_order ON order_payments (tenant_id, order_id)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_order_payments_tenant_created ON order_payments (tenant_id, created_at)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_order_payments_tenant_method_created ON order_payments (tenant_id, method, created_at)")
    connection.execute("CREATE INDEX IF NOT EXISTS idx_order_payments_tenant_status ON order_payments (tenant_id, verification_status)")


def ensure_inventory_movement_columns(connection: sqlite3.Connection):
    columns = {
        row["name"]
        for row in connection.execute("PRAGMA table_info(inventory_movements)").fetchall()
    }
    additions = {
        "source_location_id": "TEXT NOT NULL DEFAULT ''",
        "destination_location_id": "TEXT NOT NULL DEFAULT ''",
        "operation_type": "TEXT NOT NULL DEFAULT 'adjustment'",
        "state": "TEXT NOT NULL DEFAULT 'done'",
        "unit_cost": "REAL NOT NULL DEFAULT 0",
        "value_delta": "REAL NOT NULL DEFAULT 0",
        "balance_before": "REAL NOT NULL DEFAULT 0",
    }
    for column_name, definition in additions.items():
        if column_name not in columns:
            connection.execute(
                f"ALTER TABLE inventory_movements ADD COLUMN {column_name} {definition}"
            )


def seed_default_locations(connection: sqlite3.Connection, tenant_id: str):
    timestamp = datetime.now(timezone.utc).isoformat()
    connection.executemany(
        """
        INSERT INTO stock_locations (
            tenant_id, id, name, usage, parent_id, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, id) DO NOTHING
        """,
        [
            (
                tenant_id,
                location["id"],
                location["name"],
                location["usage"],
                location["parent_id"],
                1,
                timestamp,
                timestamp,
            )
            for location in DEFAULT_STOCK_LOCATIONS
        ],
    )


def backfill_stock_quants(connection: sqlite3.Connection, tenant_id: str):
    timestamp = datetime.now(timezone.utc).isoformat()
    items = connection.execute(
        "SELECT id, quantity_on_hand FROM inventory_items WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchall()
    for item in items:
        existing = connection.execute(
            """
            SELECT 1 FROM stock_quants
            WHERE tenant_id = ? AND item_id = ? AND location_id = 'stock'
            """,
            (tenant_id, item["id"]),
        ).fetchone()
        if existing is None:
            connection.execute(
                """
                INSERT INTO stock_quants (
                    tenant_id, item_id, location_id, quantity, reserved_quantity, updated_at
                )
                VALUES (?, ?, 'stock', ?, 0, ?)
                """,
                (tenant_id, item["id"], item["quantity_on_hand"], timestamp),
            )


def seed_default_products(connection: sqlite3.Connection, tenant_id: str):
    # Starter products belong only to a brand-new tenant.  Once a catalogue has
    # been imported or managed by an administrator, adding these defaults back
    # would create a confusing second menu.
    existing_catalog = connection.execute(
        "SELECT 1 FROM products WHERE tenant_id = ? LIMIT 1",
        (tenant_id,),
    ).fetchone()
    if existing_catalog is not None:
        return

    connection.executemany(
        """
        INSERT OR IGNORE INTO products (
            tenant_id, id, category, category_label, name, description,
            price, image_url, sort_order, is_active
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                tenant_id,
                product["id"],
                product["category"],
                product["category_label"],
                product["name"],
                product["description"],
                product["price"],
                product["image_url"],
                product["sort_order"],
                1 if product["is_active"] else 0,
            )
            for product in DEFAULT_PRODUCTS
        ],
    )


def clear_seeded_menu_images_once(connection: sqlite3.Connection, tenant_id: str):
    migration_key = "menu_images_cleared_to_empty_v1"
    existing = connection.execute(
        "SELECT 1 FROM settings WHERE tenant_id = ? AND key = ?",
        (tenant_id, migration_key),
    ).fetchone()
    if existing:
        return
    timestamp = datetime.now(timezone.utc).isoformat()
    connection.execute(
        "UPDATE products SET image_url = '' WHERE tenant_id = ?",
        (tenant_id,),
    )
    connection.execute(
        """
        INSERT INTO settings (tenant_id, key, value_json)
        VALUES (?, ?, ?)
        ON CONFLICT(tenant_id, key) DO NOTHING
        """,
        (tenant_id, migration_key, json.dumps({"applied_at": timestamp})),
    )


def seed_default_inventory(connection: sqlite3.Connection, tenant_id: str):
    existing_count = connection.execute(
        "SELECT COUNT(*) FROM inventory_items WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchone()[0]
    if existing_count:
        return

    timestamp = datetime.now(timezone.utc).isoformat()
    connection.executemany(
        """
        INSERT INTO inventory_items (
            tenant_id, id, name, category, unit, quantity_on_hand, par_level,
            reorder_point, reorder_qty, unit_cost, supplier, storage_location,
            is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                tenant_id,
                item["id"],
                item["name"],
                item["category"],
                item["unit"],
                item["quantity_on_hand"],
                item["par_level"],
                item["reorder_point"],
                item["reorder_qty"],
                item["unit_cost"],
                item["supplier"],
                item["storage_location"],
                1,
                timestamp,
                timestamp,
            )
            for item in DEFAULT_INVENTORY_ITEMS
        ],
    )


def seed_default_recipes(connection: sqlite3.Connection, tenant_id: str):
    existing_count = connection.execute(
        "SELECT COUNT(*) FROM product_recipes WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchone()[0]
    if existing_count:
        return

    product_ids = {
        row["id"]
        for row in connection.execute(
            "SELECT id FROM products WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchall()
    }
    inventory_item_ids = {
        row["id"]
        for row in connection.execute(
            "SELECT id FROM inventory_items WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchall()
    }
    recipe_rows = []
    for product_id, ingredients in DEFAULT_RECIPE_INGREDIENTS.items():
        if product_id not in product_ids:
            continue
        for ingredient in ingredients:
            if ingredient["inventory_item_id"] not in inventory_item_ids:
                continue
            recipe_rows.append(
                (
                    tenant_id,
                    product_id,
                    ingredient["inventory_item_id"],
                    ingredient["quantity"],
                )
            )

    if not recipe_rows:
        return

    connection.executemany(
        """
        INSERT INTO product_recipes (tenant_id, product_id, inventory_item_id, quantity)
        VALUES (?, ?, ?, ?)
        """,
        recipe_rows,
    )


def seed_default_settings(connection: sqlite3.Connection, tenant_id: str):
    existing_count = connection.execute(
        "SELECT COUNT(*) FROM settings WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchone()[0]
    if existing_count:
        return

    connection.executemany(
        "INSERT INTO settings (tenant_id, key, value_json) VALUES (?, ?, ?)",
        [
            (tenant_id, key, json.dumps(value))
            for key, value in DEFAULT_SETTINGS.items()
        ],
    )


def seed_default_hr(connection: sqlite3.Connection, tenant_id: str):
    existing_count = connection.execute(
        "SELECT COUNT(*) FROM employees WHERE tenant_id = ?",
        (tenant_id,),
    ).fetchone()[0]
    if existing_count:
        return

    timestamp = datetime.now(timezone.utc).isoformat()
    connection.executemany(
        """
        INSERT INTO departments (
            tenant_id, id, name, code, parent_id, manager_employee_id,
            description, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, '', ?, 1, ?, ?)
        """,
        [
            (
                tenant_id,
                department["id"],
                department["name"],
                department["code"],
                department["parent_id"],
                department["description"],
                timestamp,
                timestamp,
            )
            for department in DEFAULT_DEPARTMENTS
        ],
    )
    for employee in DEFAULT_EMPLOYEES:
        payload = EmployeeCreate(**employee).model_dump()
        insert_employee_payload(connection, tenant_id, payload, timestamp)
    connection.execute(
        "UPDATE departments SET manager_employee_id = ? WHERE tenant_id = ? AND id = ?",
        ("selam-tadesse", tenant_id, "operations"),
    )
    connection.execute(
        "UPDATE departments SET manager_employee_id = ? WHERE tenant_id = ? AND id = ?",
        ("dawit-mekonnen", tenant_id, "kitchen"),
    )
    for skill in DEFAULT_SKILLS:
        insert_employee_skill(connection, tenant_id, EmployeeSkillCreate(**skill), timestamp)
    for document in DEFAULT_DOCUMENTS:
        insert_employee_document(connection, tenant_id, EmployeeDocumentCreate(**document), timestamp)


def slug_id(value: str) -> str:
    return "-".join(part for part in value.lower().replace("_", "-").split("-") if part)


from backend.security import (
    decrypt_pin as _decrypt_pin,
    encrypt_pin as _encrypt_pin,
    hash_password,
    pin_lookup as _pin_lookup,
    verify_password,
)


def pin_lookup(pin: str) -> str:
    """A deterministic lookup allows unique PIN generation without storing PINs."""
    return _pin_lookup(pin, AUTH_SECRET)


def encrypt_pin(pin: str) -> str:
    """Encrypt a PIN for admin reveal without storing it in plaintext."""
    return _encrypt_pin(pin, AUTH_SECRET)


def decrypt_pin(value: str) -> str | None:
    return _decrypt_pin(value, AUTH_SECRET)


def generate_unique_pin(connection: sqlite3.Connection, tenant_id: str) -> str:
    excluded = set(MASTER_PIN_VALUES)
    for _ in range(10000):
        candidate = f"{secrets.randbelow(10000):04d}"
        if candidate in excluded:
            continue
        used = connection.execute(
            "SELECT 1 FROM users WHERE tenant_id = ? AND pin_lookup = ?",
            (tenant_id, pin_lookup(candidate)),
        ).fetchone()
        if used is None:
            return candidate
    raise HTTPException(status_code=503, detail="No unused staff PIN is available")


def user_has_admin_clearance(user: dict) -> bool:
    return "SYSTEM_ADMIN" in set(user.get("roles", [])) or "*" in set(user.get("permissions", []))


def seed_default_security(connection: sqlite3.Connection, tenant_id: str):
    timestamp = datetime.now(timezone.utc).isoformat()
    default_admin_email = "tekabe91@gmail.com"
    permissions = sorted({permission for role in DEFAULT_SECURITY_ROLES for permission in role["permissions"]})
    connection.executemany(
        """
        INSERT INTO data_scopes (tenant_id, id, name)
        VALUES (?, ?, ?)
        ON CONFLICT(tenant_id, id) DO NOTHING
        """,
        [(tenant_id, scope.lower(), scope) for scope in DEFAULT_DATA_SCOPES],
    )
    connection.executemany(
        """
        INSERT INTO permissions (tenant_id, id, code, name, module)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, id) DO UPDATE SET
            code = excluded.code,
            name = excluded.name,
            module = excluded.module
        """,
        [
            (
                tenant_id,
                slug_id(permission.replace("*", "all")),
                permission,
                "All Permissions" if permission == "*" else permission.replace(".", " ").title(),
                "system" if permission == "*" else permission.split(".", 1)[0],
            )
            for permission in permissions
        ],
    )
    for role in DEFAULT_SECURITY_ROLES:
        connection.execute(
            """
            INSERT INTO roles (tenant_id, id, name, description, level)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id, id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                level = excluded.level
            """,
            (tenant_id, role["id"], role["name"], role["description"], role["level"]),
        )
        permission_rows = connection.execute(
            f"""
            SELECT id FROM permissions
            WHERE tenant_id = ? AND code IN ({",".join(["?"] * len(role["permissions"]))})
            """,
            [tenant_id, *role["permissions"]],
        ).fetchall()
        connection.executemany(
            """
            INSERT INTO role_permissions (tenant_id, role_id, permission_id)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, role_id, permission_id) DO NOTHING
            """,
            [(tenant_id, role["id"], row["id"]) for row in permission_rows],
        )
        connection.execute(
            """
            INSERT INTO role_scopes (tenant_id, role_id, scope_id)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, role_id, scope_id) DO NOTHING
            """,
            (tenant_id, role["id"], role["scope"].lower()),
        )

    # Kitchen department employees receive the KDS role automatically on a
    # new/local installation. Administrators can still change assignments from
    # the normal role-management screen afterwards.
    connection.execute(
        """
        INSERT INTO user_roles (tenant_id, user_id, role_id)
        SELECT users.tenant_id, users.id, 'kitchen'
        FROM users
        JOIN employees ON employees.tenant_id = users.tenant_id
            AND employees.id = users.employee_id
        WHERE users.tenant_id = ?
            AND users.is_active = 1
            AND employees.department_id = 'kitchen'
        ON CONFLICT(tenant_id, user_id, role_id) DO NOTHING
        """,
        (tenant_id,),
    )

    existing_admin = connection.execute(
        "SELECT * FROM users WHERE tenant_id = ? AND username = 'admin'",
        (tenant_id,),
    ).fetchone()
    admin_employee_id = existing_admin["employee_id"] if existing_admin else ""
    if existing_admin is None:
        employee = connection.execute(
            "SELECT id, work_email FROM employees WHERE tenant_id = ? ORDER BY employee_id ASC LIMIT 1",
            (tenant_id,),
        ).fetchone()
        admin_employee_id = employee["id"] if employee else ""
        initial_pin = generate_unique_pin(connection, tenant_id)
        connection.execute(
            """
            INSERT INTO users (
                tenant_id, id, username, email, password_hash, pin_hash, pin_lookup, pin_ciphertext, pin_created_at, employee_id,
                is_active, created_at, updated_at
            )
            VALUES (?, 'admin', 'admin', ?, '', ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                tenant_id,
                default_admin_email,
                hash_password(initial_pin),
                pin_lookup(initial_pin),
                encrypt_pin(initial_pin),
                timestamp,
                admin_employee_id,
                timestamp,
                timestamp,
            ),
        )
    else:
        updates = {"email": default_admin_email, "updated_at": timestamp}
        if not existing_admin["pin_hash"]:
            initial_pin = generate_unique_pin(connection, tenant_id)
            updates.update({
                "pin_hash": hash_password(initial_pin),
                "pin_lookup": pin_lookup(initial_pin),
                "pin_ciphertext": encrypt_pin(initial_pin),
                "pin_created_at": timestamp,
            })
        assignments = ", ".join(f"{key} = ?" for key in updates)
        connection.execute(
            f"UPDATE users SET {assignments} WHERE tenant_id = ? AND id = ?",
            [*updates.values(), tenant_id, existing_admin["id"]],
        )
    connection.execute(
        """
        INSERT INTO user_roles (tenant_id, user_id, role_id)
        VALUES (?, 'admin', 'system-admin')
        ON CONFLICT(tenant_id, user_id, role_id) DO NOTHING
        """,
        (tenant_id,),
    )
    if admin_employee_id:
        sync_employee_security_fields(connection, tenant_id, admin_employee_id, "admin")


def insert_employee_payload(connection: sqlite3.Connection, tenant_id: str, payload: dict, timestamp: str):
    columns = [
        "tenant_id", "id", "employee_id", "first_name", "middle_name", "last_name",
        "preferred_name", "profile_photo", "gender", "date_of_birth", "nationality",
        "marital_status", "work_email", "personal_email", "work_phone", "mobile_phone",
        "emergency_contact", "emergency_contact_relationship", "employee_number",
        "department_id", "position", "job_title", "manager_employee_id", "employment_type",
        "employment_status", "weekly_rest_days", "shift_start_time", "joining_date", "probation_end_date", "termination_date",
        "work_location", "company", "branch", "address", "city", "state", "country",
        "postal_code", "national_id", "passport_number", "tax_number", "bank_name",
        "account_number", "account_holder", "payment_method", "linked_user_account",
        "roles_json", "permissions_json", "is_active", "created_at", "updated_at",
    ]
    values = [
        tenant_id,
        payload["id"],
        payload["employee_id"],
        payload["first_name"],
        payload.get("middle_name", ""),
        payload["last_name"],
        payload.get("preferred_name", ""),
        payload.get("profile_photo", ""),
        payload.get("gender", ""),
        payload.get("date_of_birth", ""),
        payload.get("nationality", ""),
        payload.get("marital_status", ""),
        payload.get("work_email", ""),
        payload.get("personal_email", ""),
        payload.get("work_phone", ""),
        payload.get("mobile_phone", ""),
        payload.get("emergency_contact", ""),
        payload.get("emergency_contact_relationship", ""),
        payload.get("employee_number", ""),
        payload.get("department_id", ""),
        payload.get("position", ""),
        payload.get("job_title", ""),
        payload.get("manager_employee_id", ""),
        payload.get("employment_type", "Full-time"),
        payload.get("employment_status", "Active"),
        json.dumps(payload.get("weekly_rest_days", [])),
        payload.get("shift_start_time", "09:00"),
        payload.get("joining_date", ""),
        payload.get("probation_end_date", ""),
        payload.get("termination_date", ""),
        payload.get("work_location", ""),
        payload.get("company", ""),
        payload.get("branch", ""),
        payload.get("address", ""),
        payload.get("city", ""),
        payload.get("state", ""),
        payload.get("country", ""),
        payload.get("postal_code", ""),
        payload.get("national_id", ""),
        payload.get("passport_number", ""),
        payload.get("tax_number", ""),
        payload.get("bank_name", ""),
        payload.get("account_number", ""),
        payload.get("account_holder", ""),
        payload.get("payment_method", "Bank Transfer"),
        payload.get("linked_user_account", ""),
        json.dumps(payload.get("roles", [])),
        json.dumps(payload.get("permissions", [])),
        1 if payload.get("is_active", True) else 0,
        timestamp,
        timestamp,
    ]
    placeholders = ", ".join(["?"] * len(columns))
    connection.execute(
        f"INSERT INTO employees ({', '.join(columns)}) VALUES ({placeholders})",
        values,
    )


def insert_employee_skill(connection: sqlite3.Connection, tenant_id: str, skill: EmployeeSkillCreate, timestamp: str) -> sqlite3.Row:
    employee_exists = connection.execute(
        "SELECT 1 FROM employees WHERE tenant_id = ? AND id = ?",
        (tenant_id, skill.employee_id),
    ).fetchone()
    if employee_exists is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    return connection.execute(
        """
        INSERT INTO employee_skills (
            tenant_id, employee_id, category, skill_name, proficiency_level,
            experience_years, certification, expiration_date, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *
        """,
        (
            tenant_id,
            skill.employee_id,
            skill.category,
            skill.skill_name,
            skill.proficiency_level,
            skill.experience_years,
            skill.certification,
            skill.expiration_date,
            timestamp,
            timestamp,
        ),
    ).fetchone()


def insert_employee_document(connection: sqlite3.Connection, tenant_id: str, document: EmployeeDocumentCreate, timestamp: str) -> sqlite3.Row:
    employee_exists = connection.execute(
        "SELECT 1 FROM employees WHERE tenant_id = ? AND id = ?",
        (tenant_id, document.employee_id),
    ).fetchone()
    if employee_exists is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    return connection.execute(
        """
        INSERT INTO employee_documents (
            tenant_id, employee_id, document_type, title, file_name,
            file_url, version, access_level, uploaded_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *
        """,
        (
            tenant_id,
            document.employee_id,
            document.document_type,
            document.title,
            document.file_name,
            document.file_url,
            document.version,
            document.access_level,
            timestamp,
            timestamp,
        ),
    ).fetchone()


def normalize_order_items(items: list[dict]) -> list[dict]:
    normalized_items = []
    for item in items:
        item_record = dict(item)
        item_record.setdefault("line_id", secrets.token_hex(12))
        item_record.setdefault("recipe", "")
        item_record.setdefault("status", ItemStatus.queued.value)
        item_record.setdefault("entered_by", "")
        item_record.setdefault("entered_by_name", "")
        item_record.setdefault("entry_source", "C")
        item_record.setdefault("responsible_waiter", "")
        item_record.setdefault("note", "")
        item_record.setdefault("category", "")
        item_record.setdefault("category_label", "")
        item_record.setdefault("is_cancelled", False)
        item_record.setdefault("cancellation_status", "")
        item_record.setdefault("cancellation_request_id", "")
        category = str(item_record.get("category_label") or item_record.get("category") or "").strip().lower()
        item_record["routing"] = "printer+kds" if category in PRINT_ROUTED_CATEGORIES else "kds"
        normalized_items.append(item_record)
    return normalized_items


def row_to_order(row: sqlite3.Row) -> dict:
    metadata = {}
    if "metadata_json" in row.keys():
        try:
            metadata = json.loads(row["metadata_json"] or "{}")
        except json.JSONDecodeError:
            metadata = {}
    table_number = str(row["table_number"] or "")
    stored_table_name = row["table_name"] if "table_name" in row.keys() else ""
    table_name = str(stored_table_name or "")
    if table_number in {"", "Walk-in", "99"}:
        table_name = "Walk-in"
    elif not table_name or table_name == table_number:
        table_name = DEFAULT_INSIDE_TABLE_NAMES.get(table_number, table_name or table_number)
    return {
        "id": row["id"],
        "table_number": row["table_number"],
        "table_name": table_name,
        "waiter_name": row["waiter_name"] if "waiter_name" in row.keys() else "Unassigned",
        "items": normalize_order_items(json.loads(row["items_json"])),
        "status": row["status"],
        "session_id": row["session_id"] if "session_id" in row.keys() else "",
        "client_order_uid": row["client_order_uid"] if "client_order_uid" in row.keys() else "",
        "order_ref": row["order_ref"] if "order_ref" in row.keys() else "",
        "session_ticket_number": int(row["session_ticket_number"]) if "session_ticket_number" in row.keys() else 0,
        "created_by_user_id": row["created_by_user_id"] if "created_by_user_id" in row.keys() else "",
        "created_by_employee_id": row["created_by_employee_id"] if "created_by_employee_id" in row.keys() else "",
        "created_by_role": row["created_by_role"] if "created_by_role" in row.keys() else "",
        "payment_method": row["payment_method"] if "payment_method" in row.keys() else "Cash",
        "guest_count": int(row["guest_count"]) if "guest_count" in row.keys() else 1,
        "order_discount": float(row["order_discount"]) if "order_discount" in row.keys() else 0,
        "service_charge_rate": float(row["service_charge_rate"]) if "service_charge_rate" in row.keys() else 0,
        "vat_rate": float(row["vat_rate"]) if "vat_rate" in row.keys() else 15,
        "priority": row["priority"] if "priority" in row.keys() else "normal",
        "kitchen_station": row["kitchen_station"] if "kitchen_station" in row.keys() else "Main Kitchen",
        "source": row["source"] if "source" in row.keys() else "pos",
        "fulfillment_type": row["fulfillment_type"] if "fulfillment_type" in row.keys() else "dine_in",
        "notes": row["notes"] if "notes" in row.keys() else "",
        "tab_label": metadata.get("tab_label", ""),
        "metadata": metadata,
        "finalized_at": row["finalized_at"] if "finalized_at" in row.keys() else "",
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_payment(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "order_id": row["order_id"],
        "method": row["method"],
        "amount": float(row["amount"]),
        "reference": row["reference"],
        "status": row["status"],
        "processed_by_user_id": row["processed_by_user_id"] if "processed_by_user_id" in row.keys() else "",
        "processed_by_employee_id": row["processed_by_employee_id"] if "processed_by_employee_id" in row.keys() else "",
        "processed_by_role": row["processed_by_role"] if "processed_by_role" in row.keys() else "",
        "verification_status": row["verification_status"] if "verification_status" in row.keys() else "pending",
        "verified_by_user_id": row["verified_by_user_id"] if "verified_by_user_id" in row.keys() else "",
        "verified_by_employee_id": row["verified_by_employee_id"] if "verified_by_employee_id" in row.keys() else "",
        "verified_by_role": row["verified_by_role"] if "verified_by_role" in row.keys() else "",
        "verified_at": row["verified_at"] if "verified_at" in row.keys() else "",
        "verification_note": row["verification_note"] if "verification_note" in row.keys() else "",
        "cashier_received_amount": float(row["cashier_received_amount"] or 0) if "cashier_received_amount" in row.keys() else 0.0,
        "cashier_handoff_status": row["cashier_handoff_status"] if "cashier_handoff_status" in row.keys() else "pending",
        "cashier_received_at": row["cashier_received_at"] if "cashier_received_at" in row.keys() else "",
        "metadata": json.loads(row["metadata_json"] or "{}"),
        "created_at": row["created_at"],
    }


def row_to_restaurant_table(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "zone": row["zone"],
        "status": row["status"],
        "seats": int(row["seats"]),
        "guest_count": int(row["guest_count"]),
        "current_order_id": row["current_order_id"],
        "estimated_wait_minutes": int(row["estimated_wait_minutes"]),
        "metadata": json.loads(row["metadata_json"] or "{}"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_restaurant_reservation(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "customer_name": row["customer_name"],
        "phone": row["phone"],
        "email": row["email"],
        "party_size": int(row["party_size"]),
        "reservation_time": row["reservation_time"],
        "status": row["status"],
        "table_id": row["table_id"],
        "deposit_amount": float(row["deposit_amount"]),
        "source": row["source"],
        "notes": row["notes"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_notification(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "module": row["module"],
        "title": row["title"],
        "message": row["message"],
        "severity": row["severity"],
        "status": row["status"],
        "metadata": json.loads(row["metadata_json"] or "{}"),
        "created_at": row["created_at"],
        "read_at": row["read_at"],
    }


def row_to_pos_session(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "display_name": row["display_name"] if "display_name" in row.keys() else "",
        "cashier_name": row["cashier_name"],
        "business_date": row["business_date"],
        "status": row["status"],
        "opening_balance": float(row["opening_balance"]),
        "expected_cash": float(row["expected_cash"]),
        "counted_cash": float(row["counted_cash"]),
        "discrepancy": float(row["discrepancy"]),
        "opened_at": row["opened_at"],
        "closed_at": row["closed_at"],
        "note": row["note"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_pos_cash_movement(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "session_id": row["session_id"],
        "movement_type": row["movement_type"],
        "amount": float(row["amount"]),
        "note": row["note"],
        "created_at": row["created_at"],
    }


def row_to_product(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "category": row["category"],
        "category_label": row["category_label"],
        "name": row["name"],
        "description": row["description"],
        "price": row["price"],
        "image_url": row["image_url"],
        "sort_order": row["sort_order"],
        "is_active": bool(row["is_active"]),
        "has_pin": bool(row["pin_hash"]) if "pin_hash" in row.keys() else False,
        "pin_created_at": row["pin_created_at"] if "pin_created_at" in row.keys() else "",
        "pin_locked_until": row["pin_locked_until"] if "pin_locked_until" in row.keys() else "",
    }


def row_to_inventory_item(row: sqlite3.Row) -> dict:
    quantity = float(row["quantity_on_hand"])
    reserved_quantity = float(row["reserved_quantity"]) if "reserved_quantity" in row.keys() else 0
    incoming_quantity = float(row["incoming_quantity"]) if "incoming_quantity" in row.keys() else 0
    outgoing_quantity = float(row["outgoing_quantity"]) if "outgoing_quantity" in row.keys() else 0
    available_quantity = quantity - reserved_quantity
    forecasted_quantity = quantity + incoming_quantity - outgoing_quantity - reserved_quantity
    reorder_point = float(row["reorder_point"])
    par_level = float(row["par_level"])
    unit_cost = float(row["unit_cost"])
    if forecasted_quantity <= reorder_point:
        status = "critical"
    elif par_level and forecasted_quantity < par_level:
        status = "low"
    else:
        status = "healthy"

    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "unit": row["unit"],
        "quantity_on_hand": round(quantity, 3),
        "available_quantity": round(available_quantity, 3),
        "reserved_quantity": round(reserved_quantity, 3),
        "incoming_quantity": round(incoming_quantity, 3),
        "outgoing_quantity": round(outgoing_quantity, 3),
        "forecasted_quantity": round(forecasted_quantity, 3),
        "par_level": round(par_level, 3),
        "reorder_point": round(reorder_point, 3),
        "reorder_qty": round(float(row["reorder_qty"]), 3),
        "unit_cost": round(unit_cost, 2),
        "stock_value": round(quantity * unit_cost, 2),
        "supplier": row["supplier"],
        "storage_location": row["storage_location"],
        "is_active": bool(row["is_active"]),
        "status": status,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_recipe_ingredient(row: sqlite3.Row) -> dict:
    return {
        "product_id": row["product_id"],
        "inventory_item_id": row["inventory_item_id"],
        "inventory_item_name": row["inventory_item_name"],
        "unit": row["unit"],
        "quantity": round(float(row["quantity"]), 3),
        "unit_cost": round(float(row["unit_cost"]), 2),
        "line_cost": round(float(row["quantity"]) * float(row["unit_cost"]), 2),
    }


def row_to_inventory_movement(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "item_id": row["item_id"],
        "item_name": row["item_name"] if "item_name" in row.keys() else row["item_id"],
        "quantity_delta": round(float(row["quantity_delta"]), 3),
        "balance_after": round(float(row["balance_after"]), 3),
        "balance_before": round(float(row["balance_before"]), 3) if "balance_before" in row.keys() else 0,
        "reason": row["reason"],
        "reference": row["reference"],
        "source_location_id": row["source_location_id"] if "source_location_id" in row.keys() else "",
        "source_location_name": row["source_location_name"] if "source_location_name" in row.keys() else "",
        "destination_location_id": row["destination_location_id"] if "destination_location_id" in row.keys() else "",
        "destination_location_name": row["destination_location_name"] if "destination_location_name" in row.keys() else "",
        "operation_type": row["operation_type"] if "operation_type" in row.keys() else "adjustment",
        "state": row["state"] if "state" in row.keys() else "done",
        "unit_cost": round(float(row["unit_cost"]), 2) if "unit_cost" in row.keys() else 0,
        "value_delta": round(float(row["value_delta"]), 2) if "value_delta" in row.keys() else 0,
        "created_at": row["created_at"],
    }


def row_to_stock_location(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "usage": row["usage"],
        "parent_id": row["parent_id"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_stock_quant(row: sqlite3.Row) -> dict:
    quantity = float(row["quantity"])
    reserved = float(row["reserved_quantity"])
    return {
        "item_id": row["item_id"],
        "item_name": row["item_name"] if "item_name" in row.keys() else row["item_id"],
        "location_id": row["location_id"],
        "location_name": row["location_name"] if "location_name" in row.keys() else row["location_id"],
        "location_usage": row["location_usage"] if "location_usage" in row.keys() else "internal",
        "quantity": round(quantity, 3),
        "reserved_quantity": round(reserved, 3),
        "available_quantity": round(quantity - reserved, 3),
        "updated_at": row["updated_at"],
    }


def safe_json_list(value: str) -> list[str]:
    try:
        loaded = json.loads(value or "[]")
        return loaded if isinstance(loaded, list) else []
    except json.JSONDecodeError:
        return []


def safe_json_object(value: str) -> dict:
    try:
        loaded = json.loads(value or "{}")
        return loaded if isinstance(loaded, dict) else {}
    except json.JSONDecodeError:
        return {}


def row_to_department(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "code": row["code"],
        "parent_id": row["parent_id"],
        "manager_employee_id": row["manager_employee_id"],
        "manager_name": row["manager_name"] if "manager_name" in row.keys() and row["manager_name"] else "",
        "description": row["description"],
        "is_active": bool(row["is_active"]),
        "employee_count": int(row["employee_count"]) if "employee_count" in row.keys() else 0,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_employee(row: sqlite3.Row) -> dict:
    first_name = row["first_name"]
    middle_name = row["middle_name"]
    last_name = row["last_name"]
    full_name = " ".join(part for part in [first_name, middle_name, last_name] if part).strip()
    return {
        "id": row["id"],
        "employee_id": row["employee_id"],
        "first_name": first_name,
        "middle_name": middle_name,
        "last_name": last_name,
        "full_name": full_name,
        "preferred_name": row["preferred_name"],
        "profile_photo": row["profile_photo"],
        "gender": row["gender"],
        "date_of_birth": row["date_of_birth"],
        "nationality": row["nationality"],
        "marital_status": row["marital_status"],
        "work_email": row["work_email"],
        "personal_email": row["personal_email"],
        "work_phone": row["work_phone"],
        "mobile_phone": row["mobile_phone"],
        "emergency_contact": row["emergency_contact"],
        "emergency_contact_relationship": row["emergency_contact_relationship"],
        "employee_number": row["employee_number"],
        "department_id": row["department_id"],
        "department_name": row["department_name"] if "department_name" in row.keys() else "",
        "position": row["position"],
        "job_title": row["job_title"],
        "manager_employee_id": row["manager_employee_id"],
        "manager_name": row["manager_name"] if "manager_name" in row.keys() and row["manager_name"] else "",
        "employment_type": row["employment_type"],
        "employment_status": row["employment_status"],
        "weekly_rest_days": safe_json_list(row["weekly_rest_days"]),
        "shift_start_time": row["shift_start_time"] or "09:00",
        "joining_date": row["joining_date"],
        "probation_end_date": row["probation_end_date"],
        "termination_date": row["termination_date"],
        "work_location": row["work_location"],
        "company": row["company"],
        "branch": row["branch"],
        "address": row["address"],
        "city": row["city"],
        "state": row["state"],
        "country": row["country"],
        "postal_code": row["postal_code"],
        "national_id": row["national_id"],
        "passport_number": row["passport_number"],
        "tax_number": row["tax_number"],
        "bank_name": row["bank_name"],
        "account_number": row["account_number"],
        "account_holder": row["account_holder"],
        "payment_method": row["payment_method"],
        "linked_user_account": row["linked_user_account"],
        "roles": safe_json_list(row["roles_json"]),
        "permissions": safe_json_list(row["permissions_json"]),
        "is_active": bool(row["is_active"]),
        "direct_reports": int(row["direct_reports"]) if "direct_reports" in row.keys() else 0,
        "skill_count": int(row["skill_count"]) if "skill_count" in row.keys() else 0,
        "document_count": int(row["document_count"]) if "document_count" in row.keys() else 0,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_employee_skill(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "employee_id": row["employee_id"],
        "category": row["category"],
        "skill_name": row["skill_name"],
        "proficiency_level": row["proficiency_level"],
        "experience_years": round(float(row["experience_years"]), 1),
        "certification": row["certification"],
        "expiration_date": row["expiration_date"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_employee_document(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "employee_id": row["employee_id"],
        "document_type": row["document_type"],
        "title": row["title"],
        "file_name": row["file_name"],
        "file_url": row["file_url"],
        "version": row["version"],
        "access_level": row["access_level"],
        "uploaded_at": row["uploaded_at"],
        "updated_at": row["updated_at"],
    }


def row_to_user(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"],
        "employee_id": row["employee_id"],
        "employee_name": row["employee_name"] if "employee_name" in row.keys() and row["employee_name"] else "",
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "roles": safe_json_list(row["roles_json"]) if "roles_json" in row.keys() else [],
        "permissions": safe_json_list(row["permissions_json"]) if "permissions_json" in row.keys() else [],
        "scopes": safe_json_list(row["scopes_json"]) if "scopes_json" in row.keys() else [],
    }


def row_to_role(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "level": row["level"],
        "permissions": safe_json_list(row["permissions_json"]) if "permissions_json" in row.keys() else [],
        "scopes": safe_json_list(row["scopes_json"]) if "scopes_json" in row.keys() else [],
    }


def row_to_permission(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "code": row["code"], "name": row["name"], "module": row["module"]}


def row_to_scope(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"]}


def row_to_audit_log(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "action": row["action"],
        "entity": row["entity"],
        "entity_id": row["entity_id"],
        "timestamp": row["timestamp"],
        "old_values": json.loads(row["old_values"] or "{}"),
        "new_values": json.loads(row["new_values"] or "{}"),
    }


def row_to_erp_record(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "module": row["module"],
        "name": row["name"],
        "status": row["status"],
        "amount": float(row["amount"]),
        "metadata": json.loads(row["metadata_json"] or "{}"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def row_to_reservation(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "item_id": row["item_id"],
        "item_name": row["item_name"] if "item_name" in row.keys() else row["item_id"],
        "location_id": row["location_id"],
        "location_name": row["location_name"] if "location_name" in row.keys() else row["location_id"],
        "quantity": round(float(row["quantity"]), 3),
        "reference": row["reference"],
        "status": row["status"],
        "expires_at": row["expires_at"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def save_order(tenant_id: str, order_record: dict):
    with get_db_connection() as connection:
        table_number = str(order_record.get("table_number") or "")
        if table_number in {"", "Walk-in", "99"}:
            order_record["table_name"] = "Walk-in"
        else:
            table_row = connection.execute(
                "SELECT name FROM restaurant_tables WHERE tenant_id = ? AND id = ?",
                (tenant_id, table_number),
            ).fetchone()
            order_record["table_name"] = (
                str(table_row["name"])
                if table_row and table_row["name"]
                else DEFAULT_INSIDE_TABLE_NAMES.get(table_number, table_number)
            )
        connection.execute(
            """
            INSERT INTO orders (
                tenant_id, id, table_number, waiter_name, items_json, status,
                session_id, client_order_uid, order_ref, session_ticket_number, payment_method,
                created_by_user_id, created_by_employee_id, created_by_role,
                guest_count, order_discount, service_charge_rate, vat_rate,
                priority, kitchen_station, source, fulfillment_type, notes,
                metadata_json, finalized_at, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id, id) DO UPDATE SET
                table_number = excluded.table_number,
                waiter_name = excluded.waiter_name,
                items_json = excluded.items_json,
                status = excluded.status,
                session_id = excluded.session_id,
                client_order_uid = excluded.client_order_uid,
                order_ref = excluded.order_ref,
                session_ticket_number = excluded.session_ticket_number,
                created_by_user_id = excluded.created_by_user_id,
                created_by_employee_id = excluded.created_by_employee_id,
                created_by_role = excluded.created_by_role,
                payment_method = excluded.payment_method,
                guest_count = excluded.guest_count,
                order_discount = excluded.order_discount,
                service_charge_rate = excluded.service_charge_rate,
                vat_rate = excluded.vat_rate,
                priority = excluded.priority,
                kitchen_station = excluded.kitchen_station,
                source = excluded.source,
                fulfillment_type = excluded.fulfillment_type,
                notes = excluded.notes,
                metadata_json = excluded.metadata_json,
                finalized_at = excluded.finalized_at,
                updated_at = excluded.updated_at
            """,
            (
                tenant_id,
                order_record["id"],
                str(order_record["table_number"]),
                order_record.get("waiter_name", "Unassigned"),
                json.dumps(order_record["items"]),
                order_record["status"],
                order_record.get("session_id", ""),
                order_record.get("client_order_uid", ""),
                order_record.get("order_ref", ""),
                int(order_record.get("session_ticket_number", 0) or 0),
                order_record.get("payment_method", "Cash"),
                order_record.get("created_by_user_id", ""),
                order_record.get("created_by_employee_id", ""),
                order_record.get("created_by_role", ""),
                int(order_record.get("guest_count", 1) or 1),
                float(order_record.get("order_discount", 0) or 0),
                float(order_record.get("service_charge_rate", 0) or 0),
                float(order_record.get("vat_rate", 15) or 15),
                order_record.get("priority", "normal"),
                order_record.get("kitchen_station", "Main Kitchen"),
                order_record.get("source", "pos"),
                order_record.get("fulfillment_type", "dine_in"),
                order_record.get("notes", ""),
                json.dumps(order_record.get("metadata", {})),
                order_record.get("finalized_at", ""),
                order_record["created_at"],
                order_record["updated_at"],
            ),
        )


def build_draft_order_record(tenant_id: str, draft: DraftOrderUpsert, actor: dict, existing: dict | None = None) -> dict:
    """Build a persisted POS draft without creating a KDS ticket or inventory movement."""
    timestamp = datetime.now(timezone.utc).isoformat()
    metadata = dict((existing or {}).get("metadata") or {})
    metadata["draft"] = True
    metadata["tab_label"] = str(draft.tab_label or "").strip()[:80]
    return {
        **(existing or {}),
        "id": int(draft.id),
        "table_number": str(draft.table_number),
        "waiter_name": first_name(draft.waiter_name),
        "items": normalize_order_items([item.model_dump() for item in draft.items]),
        "status": OrderStatus.draft.value,
        "session_id": draft.session_id,
        "client_order_uid": (existing or {}).get("client_order_uid") or f"draft-{tenant_id}-{draft.id}",
        "order_ref": (existing or {}).get("order_ref") or f"draft-{draft.id}",
        "session_ticket_number": int((existing or {}).get("session_ticket_number") or 0),
        "payment_method": (existing or {}).get("payment_method") or "Cash",
        "created_by_user_id": str(actor.get("id") or ""),
        "created_by_employee_id": str(actor.get("employee_id") or ""),
        "created_by_role": ",".join(actor.get("roles") or []),
        "guest_count": draft.guest_count,
        "order_discount": draft.order_discount,
        "service_charge_rate": draft.service_charge_rate,
        "vat_rate": draft.vat_rate,
        "priority": draft.priority,
        "kitchen_station": draft.kitchen_station,
        "source": "pos",
        "fulfillment_type": "dine_in",
        "notes": draft.notes,
        "metadata": metadata,
        "finalized_at": "",
        "created_at": (existing or {}).get("created_at") or timestamp,
        "updated_at": timestamp,
    }


def seed_default_restaurant_tables(connection: sqlite3.Connection, tenant_id: str):
    timestamp = datetime.now(timezone.utc).isoformat()
    rows = []
    for prefix, zone, count in (("I", "Inside", 30), ("V", "Varanda", 20), ("T", "Takeaway", 20)):
        for number in range(1, count + 1):
            legacy_id = f"{prefix}-{number}"
            if prefix == "I":
                table_name = DEFAULT_INSIDE_TABLE_NAMES.get(legacy_id, "R 4" if number == 4 else legacy_id)
            elif prefix == "V" and number >= 11:
                table_name = f"V {number}"
            else:
                table_name = legacy_id
            table_id = table_name
            rows.append((tenant_id, table_id, table_name, zone, "available", 4, 0, None, 0, "{}", timestamp, timestamp))
    connection.executemany(
        """
        INSERT OR IGNORE INTO restaurant_tables (
            tenant_id, id, name, zone, status, seats, guest_count,
            current_order_id, estimated_wait_minutes, metadata_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )


def validate_payment_method(method: str) -> str:
    normalized_method = canonical_payment_method_name(method)
    for allowed_method in ALLOWED_PAYMENT_METHODS:
        if allowed_method.lower() == normalized_method.lower():
            return allowed_method
    raise HTTPException(
        status_code=422,
        detail=f"Unsupported payment method. Allowed methods: {', '.join(ALLOWED_PAYMENT_METHODS)}",
    )


def list_order_payments(tenant_id: str, order_id: int) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM order_payments
            WHERE tenant_id = ? AND order_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (tenant_id, order_id),
        ).fetchall()
    return [row_to_payment(row) for row in rows]


def list_order_payments_for_orders(tenant_id: str, order_ids: list[int]) -> dict[int, list[dict]]:
    """Load payment rows for many orders in bounded SQL batches."""
    order_ids = list(dict.fromkeys(int(order_id) for order_id in order_ids))
    payments_by_order: dict[int, list[dict]] = {order_id: [] for order_id in order_ids}
    if not order_ids:
        return payments_by_order
    with get_db_connection() as connection:
        for offset in range(0, len(order_ids), 500):
            batch = order_ids[offset:offset + 500]
            placeholders = ",".join("?" for _ in batch)
            rows = connection.execute(
                f"SELECT * FROM order_payments WHERE tenant_id = ? AND order_id IN ({placeholders}) ORDER BY created_at ASC, id ASC",
                (tenant_id, *batch),
            ).fetchall()
            for row in rows:
                payment = row_to_payment(row)
                payments_by_order.setdefault(int(payment["order_id"]), []).append(payment)
    return payments_by_order


def enqueue_kitchen_print_jobs(tenant_id: str, order_record: dict) -> list[dict]:
    """Queue printer-routed items without removing them from the KDS flow."""
    routed = [item for item in order_record.get("items", []) if item.get("routing") == "printer+kds"]
    if not routed:
        return []
    station = order_record.get("kitchen_station") or "Main Kitchen"
    key = f"{order_record['id']}:{order_record.get('updated_at', '')}:{station}"
    timestamp = datetime.now(timezone.utc).isoformat()
    payload = {
        "order_id": order_record["id"],
        "ticket": order_record.get("session_ticket_number"),
        "table": order_record.get("table_name") or DEFAULT_INSIDE_TABLE_NAMES.get(str(order_record.get("table_number") or ""), order_record.get("table_number")),
        "table_id": order_record.get("table_number"),
        "station": station,
        "items": routed,
    }
    with get_db_connection() as connection:
        connection.execute(
            """
            INSERT OR IGNORE INTO kitchen_print_jobs (tenant_id, order_id, station, idempotency_key, payload_json, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)
            """,
            (tenant_id, order_record["id"], station, key, json.dumps(payload), timestamp, timestamp),
        )
        rows = connection.execute("SELECT * FROM kitchen_print_jobs WHERE tenant_id = ? AND order_id = ? ORDER BY id ASC", (tenant_id, order_record["id"])).fetchall()
    return [{"id": row["id"], "order_id": row["order_id"], "station": row["station"], "status": row["status"], "attempts": row["attempts"], "last_error": row["last_error"], "created_at": row["created_at"], "updated_at": row["updated_at"]} for row in rows]


def add_order_payment(tenant_id: str, order_id: int, payment: OrderPaymentCreate, processed_by: dict | None = None) -> dict:
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")
    require_order_session_active(tenant_id, order_record)
    method = validate_payment_method(payment.method)
    # Payment references are idempotency keys. Browser retries and double taps
    # must never create a second financial transaction.
    if payment.reference:
        with get_db_connection() as connection:
            existing = connection.execute(
                "SELECT * FROM order_payments WHERE tenant_id = ? AND order_id = ? AND reference = ? LIMIT 1",
                (tenant_id, order_id, payment.reference),
            ).fetchone()
        if existing is not None:
            return row_to_payment(existing)
    adapter_result = PAYMENT_ADAPTERS[method].authorize(payment.amount, payment.reference, payment.metadata)
    # Preserve the payment-event metadata supplied by the caller.  A single
    # cashier payment can be allocated across several linked tickets; the
    # event id lets reports present those allocations as one payment while
    # retaining each ticket-level ledger row for audit.
    payment_metadata = dict(adapter_result.get("metadata") or {})
    payment_metadata.update(payment.metadata or {})
    timestamp = datetime.now(timezone.utc).isoformat()
    # POS validation confirms the customer's payment. Cashier-to-waiter cash
    # handoff is tracked separately and must not gate sales or table release.
    direct_pos_payment = True
    verification_status = "verified"
    with get_db_connection() as connection:
        row = connection.execute(
            """
            INSERT INTO order_payments (
                tenant_id, order_id, method, amount, reference, status, metadata_json, created_at,
                processed_by_user_id, processed_by_employee_id, processed_by_role, verification_status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING *
            """,
            (
                tenant_id,
                order_id,
                method,
                payment.amount,
                payment.reference,
                adapter_result["status"],
                json.dumps(payment_metadata),
                timestamp,
                str((processed_by or {}).get("id") or ""),
                str((processed_by or {}).get("employee_id") or ""),
                ",".join((processed_by or {}).get("roles") or []),
                verification_status,
            ),
        ).fetchone()
        if direct_pos_payment:
            connection.execute(
                """
                UPDATE order_payments
                SET verified_by_user_id = ?, verified_by_employee_id = ?,
                    verified_by_role = ?, verified_at = ?, verification_note = ?
                WHERE tenant_id = ? AND id = ?
                """,
                (
                    str((processed_by or {}).get("id") or ""),
                    str((processed_by or {}).get("employee_id") or ""),
                    ",".join((processed_by or {}).get("roles") or []),
                    timestamp,
                    "Validated directly in POS",
                    tenant_id,
                    row["id"],
                ),
            )
            row = connection.execute(
                "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
                (tenant_id, row["id"]),
            ).fetchone()

        # Keep the financial mutation, paid marker, and table release in one
        # transaction.  Previously these were three separate commits, which
        # allowed a table to temporarily retain a pointer to a paid order.
        paid_total = float(row["amount"] or 0)
        prior_paid = connection.execute(
            "SELECT COALESCE(SUM(amount), 0) AS paid FROM order_payments "
            "WHERE tenant_id = ? AND order_id = ? AND status IN ('authorized', 'captured')",
            (tenant_id, order_id),
        ).fetchone()["paid"]
        paid_total = round(float(prior_paid or 0), 2)
        order_total = calculate_order_total(order_record)
        verified_paid = connection.execute(
            "SELECT COALESCE(SUM(amount), 0) AS paid FROM order_payments "
            "WHERE tenant_id = ? AND order_id = ? AND status IN ('authorized', 'captured') "
            "AND verification_status = 'verified'",
            (tenant_id, order_id),
        ).fetchone()["paid"]
        if paid_total >= order_total and float(verified_paid or 0) >= order_total:
            metadata = dict(order_record.get("metadata", {}))
            metadata["payment_state"] = "paid"
            metadata["paid_at"] = timestamp
            connection.execute(
                "UPDATE orders SET metadata_json = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
                (json.dumps(metadata), timestamp, tenant_id, order_id),
            )

            table_id = str(order_record.get("table_number") or "")
            if table_id and table_id != "Walk-in":
                active_statuses = {
                    OrderStatus.draft.value, OrderStatus.queued.value,
                    OrderStatus.preparing.value, OrderStatus.ready.value,
                    OrderStatus.completed.value, OrderStatus.held.value,
                }
                placeholders = ",".join("?" for _ in active_statuses)
                candidates = connection.execute(
                    f"SELECT id, guest_count, status, updated_at, created_at, metadata_json "
                    f"FROM orders WHERE tenant_id = ? AND id != ? AND table_number = ? "
                    f"AND status IN ({placeholders}) ORDER BY updated_at DESC, id DESC",
                    [tenant_id, order_id, table_id, *sorted(active_statuses)],
                ).fetchall()
                remaining = next(
                    (candidate for candidate in candidates
                     if (candidate_order := get_stored_order(tenant_id, int(candidate["id"])))
                     and not order_is_settled(tenant_id, candidate_order, connection)),
                    None,
                )
                if remaining:
                    set_restaurant_table_state(connection, tenant_id, table_id, "occupied", int(remaining["guest_count"] or 1), int(remaining["id"]))
                else:
                    set_restaurant_table_state(connection, tenant_id, table_id, "available", 0, None)

    return row_to_payment(row)


def build_payment_transaction_report(tenant_id: str, session_id: str = "") -> list[dict]:
    orders = list_stored_orders(tenant_id)
    order_map = {order["id"]: order for order in orders if not session_id or order.get("session_id") == session_id}
    payments_by_order: dict[int, list[dict]] = {}
    with get_db_connection() as connection:
        payment_rows = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? ORDER BY created_at ASC, id ASC",
            (tenant_id,),
        ).fetchall()
    for payment_row in payment_rows:
        payment = row_to_payment(payment_row)
        payments_by_order.setdefault(int(payment["order_id"]), []).append(payment)
    transactions = []
    for order_id, order in order_map.items():
        for payment in payments_by_order.get(int(order_id), []):
            payment_metadata = payment.get("metadata") or {}
            payment_event_id = str(payment_metadata.get("payment_event_id") or "")
            # Older linked-ticket allocations used a shared reference with a
            # numeric suffix. Derive the event key for those rows as a
            # backwards-compatible reporting fallback.
            if not payment_event_id and re.match(r"^payment-.+-\d+$", str(payment.get("reference") or "")):
                payment_event_id = re.sub(r"-\d+$", "", str(payment.get("reference") or ""))
            transactions.append({
                **payment,
                "display_method": canonical_payment_method_name(payment.get("method", "")),
                "payment_event_id": payment_event_id or f"payment-row-{payment.get('id')}",
                "received_amount": round(float(payment_metadata.get("received_amount", payment.get("amount", 0)) or 0), 2),
                "tip_amount": round(float(payment_metadata.get("tip_amount", 0) or 0), 2),
                "bank_reconciliation_status": str(payment_metadata.get("bank_reconciliation_status") or "pending"),
                "order_ticket": order.get("session_ticket_number") or order_id,
                "session_id": order.get("session_id", ""),
                "table_number": order.get("table_number", ""),
                "table_name": order.get("table_name") or order.get("table_number", ""),
                "tab_label": order.get("tab_label") or order.get("metadata", {}).get("tab_label", ""),
                "waiter_name": first_name(order.get("waiter_name") or "Unassigned"),
                "order_status": order.get("status", ""),
            })
    return sorted(transactions, key=lambda item: (item.get("created_at", ""), int(item.get("id", 0))), reverse=True)


def verify_order_payment(tenant_id: str, payment_id: int, verifier: dict, note: str = "") -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
            (tenant_id, payment_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Payment transaction not found")
        if row["verification_status"] == "verified":
            raise HTTPException(status_code=409, detail="Payment transaction is already verified")
        connection.execute(
            """
            UPDATE order_payments
            SET verification_status = 'verified', verified_by_user_id = ?, verified_by_employee_id = ?,
                verified_by_role = ?, verified_at = ?, verification_note = ?
            WHERE tenant_id = ? AND id = ? AND verification_status != 'verified'
            """,
            (
                str(verifier.get("id") or ""), str(verifier.get("employee_id") or ""),
                ",".join(verifier.get("roles") or []), timestamp, note,
                tenant_id, payment_id,
            ),
        )
        updated = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
            (tenant_id, payment_id),
        ).fetchone()
        log_audit(
            connection, tenant_id, str(verifier.get("id") or ""), "Verify Payment", "order_payments", str(payment_id),
            {"verification_status": row["verification_status"]}, {"verification_status": "verified", "verified_at": timestamp, "note": note},
        )
    verified_payment = row_to_payment(updated)
    order = get_stored_order(tenant_id, int(updated["order_id"]))
    if order is not None:
        group = linked_order_group(tenant_id, int(order["id"]))
        timestamp = datetime.now(timezone.utc).isoformat()
        with get_db_connection() as connection:
            group_fully_verified = True
            for candidate in group:
                order_total = calculate_order_total(candidate)
                verified_total = connection.execute(
                    "SELECT COALESCE(SUM(amount), 0) AS paid FROM order_payments "
                    "WHERE tenant_id = ? AND order_id = ? AND status IN ('authorized', 'captured') "
                    "AND verification_status = 'verified'",
                    (tenant_id, int(candidate["id"])),
                ).fetchone()["paid"]
                if float(verified_total or 0) + 0.01 < order_total:
                    group_fully_verified = False
                    continue
                metadata = dict(candidate.get("metadata") or {})
                metadata.update({"payment_state": "paid", "paid_at": timestamp})
                connection.execute(
                    "UPDATE orders SET metadata_json = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
                    (json.dumps(metadata), timestamp, tenant_id, int(candidate["id"])),
                )
            if group_fully_verified:
                table_id = str(order.get("table_number") or "")
                if table_id and table_id != "Walk-in":
                    # A table can have several tickets (for example drinks
                    # added after the first order). Verifying one payment
                    # must not free the table while another unpaid ticket is
                    # still active. Reconcile from all remaining tickets in
                    # the same transaction as payment verification.
                    active_statuses = {
                        OrderStatus.draft.value, OrderStatus.held.value,
                        OrderStatus.queued.value, OrderStatus.preparing.value,
                        OrderStatus.ready.value, OrderStatus.completed.value,
                    }
                    placeholders = ",".join("?" for _ in active_statuses)
                    candidates = connection.execute(
                        f"SELECT id, guest_count, metadata_json FROM orders "
                        f"WHERE tenant_id = ? AND table_number = ? "
                        f"AND status IN ({placeholders}) ORDER BY updated_at DESC, id DESC",
                        [tenant_id, table_id, *sorted(active_statuses)],
                    ).fetchall()
                    remaining = next(
                        (candidate for candidate in candidates
                         if (candidate_order := get_stored_order(tenant_id, int(candidate["id"])))
                         and not order_is_settled(tenant_id, candidate_order, connection)),
                        None,
                    )
                    if remaining:
                        set_restaurant_table_state(
                            connection, tenant_id, table_id, "occupied",
                            int(remaining["guest_count"] or 1), int(remaining["id"]),
                        )
                    else:
                        set_restaurant_table_state(connection, tenant_id, table_id, "available", 0, None)
    return verified_payment


def mark_order_payment_not_received(tenant_id: str, payment_id: int, actor: dict, note: str = "") -> dict:
    """Record reconciliation failure without changing the sale or payment amount."""
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
            (tenant_id, payment_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Payment transaction not found")
        if row["verification_status"] == "verified":
            raise HTTPException(status_code=409, detail="Verified payments cannot be marked not received")
        order = get_stored_order(tenant_id, int(row["order_id"]))
        if order is None:
            raise HTTPException(status_code=404, detail="Payment order not found")
        connection.execute(
            """
            UPDATE order_payments
            SET verification_status = 'not_received', verified_by_user_id = ?,
                verified_by_employee_id = ?, verified_by_role = ?, verified_at = ?,
                verification_note = ?
            WHERE tenant_id = ? AND id = ? AND verification_status != 'verified'
            """,
            (
                str(actor.get("id") or ""), str(actor.get("employee_id") or ""),
                ",".join(actor.get("roles") or []), timestamp, note,
                tenant_id, payment_id,
            ),
        )
        log_audit(
            connection, tenant_id, str(actor.get("id") or ""), "Mark Payment Not Received",
            "order_payments", str(payment_id),
            {"verification_status": row["verification_status"]},
            {"verification_status": "not_received", "verified_at": timestamp, "note": note},
        )
    transaction = {
        **row_to_payment(row),
        "verification_status": "not_received",
        "verified_at": timestamp,
        "verification_note": note,
    }
    create_notification_record(
        tenant_id,
        NotificationCreate(
            module="payment_reconciliation",
            title="Payment not received",
            message=(
                f"Ticket #{order.get('session_ticket_number') or order.get('id')} · "
                f"{row['method']} · {float(row['amount'] or 0):,.2f} Br was marked not received."
            ),
            severity="warning",
            metadata={
                "payment_id": payment_id,
                "order_id": int(row["order_id"]),
                "session_id": order.get("session_id", ""),
                "ticket": order.get("session_ticket_number") or order.get("id"),
                "method": row["method"],
                "amount": float(row["amount"] or 0),
                "table_number": order.get("table_number", ""),
                "reconciliation_status": "not_received",
            },
        ),
    )
    return transaction


def set_bank_reconciliation_status(tenant_id: str, payment_id: int, actor: dict, status: str, note: str = "") -> dict:
    """Reconcile a payment independently from POS payment validation."""
    if status not in {"received", "not_received"}:
        raise HTTPException(status_code=422, detail="Invalid bank reconciliation status")
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
            (tenant_id, payment_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Payment transaction not found")
        metadata = safe_json_object(row["metadata_json"])
        previous = str(metadata.get("bank_reconciliation_status") or "pending")
        if previous == status:
            existing = row_to_payment(row)
            existing["bank_reconciliation_status"] = previous
            return existing
        if previous == "received":
            raise HTTPException(status_code=409, detail="Payment is already reconciled as received")
        metadata.update({
            "bank_reconciliation_status": status,
            "bank_reconciled_at": timestamp,
            "bank_reconciled_by": str(actor.get("id") or ""),
            "bank_reconciliation_note": note,
        })
        connection.execute(
            "UPDATE order_payments SET metadata_json = ? WHERE tenant_id = ? AND id = ?",
            (json.dumps(metadata), tenant_id, payment_id),
        )
        log_audit(
            connection, tenant_id, str(actor.get("id") or ""),
            "Bank Reconciliation", "order_payments", str(payment_id),
            {"bank_reconciliation_status": previous},
            {"bank_reconciliation_status": status, "bank_reconciled_at": timestamp, "note": note},
        )
        updated = connection.execute(
            "SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?",
            (tenant_id, payment_id),
        ).fetchone()
    if status == "not_received":
        order = get_stored_order(tenant_id, int(row["order_id"]))
        if order is not None:
            create_notification_record(
                tenant_id,
                NotificationCreate(
                    module="payment_reconciliation",
                    title="Payment not received",
                    message=(
                        f"Ticket #{order.get('session_ticket_number') or order.get('id')} · "
                        f"{row['method']} · {float(row['amount'] or 0):,.2f} Br was marked not received."
                    ),
                    severity="warning",
                    metadata={
                        "payment_id": payment_id,
                        "order_id": int(row["order_id"]),
                        "session_id": order.get("session_id", ""),
                        "ticket": order.get("session_ticket_number") or order.get("id"),
                        "method": row["method"],
                        "amount": float(row["amount"] or 0),
                        "table_number": order.get("table_number", ""),
                        "reconciliation_status": "not_received",
                    },
                ),
            )
    result = row_to_payment(updated)
    result["bank_reconciliation_status"] = status
    return result


def create_notification_record(tenant_id: str, notification: NotificationCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            """
            INSERT INTO notifications (
                tenant_id, module, title, message, severity, status, metadata_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, 'unread', ?, ?)
            RETURNING *
            """,
            (
                tenant_id,
                notification.module,
                notification.title,
                notification.message,
                notification.severity,
                json.dumps(notification.metadata),
                timestamp,
            ),
        ).fetchone()
    return row_to_notification(row)


def get_order_payment_summary(tenant_id: str, order_id: int) -> dict:
    payments = list_order_payments(tenant_id, order_id)
    paid = round(sum(payment["amount"] for payment in payments if payment["status"] in {"authorized", "captured"}), 2)
    return {"payments": payments, "paid_total": paid}


def get_session_unsettled_table_orders(tenant_id: str, session_id: str) -> list[dict]:
    """Return unpaid tickets and tickets whose kitchen work is not finished."""
    blocked = []
    excluded_statuses = {OrderStatus.cancelled.value, OrderStatus.refunded.value, OrderStatus.archived.value}
    unfinished_statuses = {OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value, OrderStatus.preparing.value, OrderStatus.ready.value}
    orders = list_stored_orders(tenant_id, session_id)
    payments_by_order = list_order_payments_for_orders(tenant_id, [order["id"] for order in orders])
    for order in orders:
        if order.get("status") in excluded_statuses:
            continue
        total = calculate_order_total(order)
        paid = round(sum(payment["amount"] for payment in payments_by_order.get(int(order["id"]), []) if payment["status"] in {"authorized", "captured"}), 2)
        unpaid = paid + 0.009 < total
        unfinished = order.get("status") in unfinished_statuses
        if unpaid or unfinished:
            blocked.append({
                "id": order["id"], "table_number": str(order.get("table_number", "")), "table_name": order.get("table_name") or order.get("table_number", ""), "order_ref": order.get("order_ref", ""),
                "status": order.get("status", "draft"), "total": total, "paid_total": paid,
                "balance_due": round(max(0.0, total - paid), 2), "waiter_name": order.get("waiter_name", ""),
                "unpaid": unpaid, "unfinished": unfinished,
            })
    return blocked


def require_order_session_active(tenant_id: str, order_record: dict) -> dict:
    """Closed POS sessions are immutable financial records."""
    session_id = str(order_record.get("session_id") or "")
    session = get_pos_session(tenant_id, session_id)
    if session is None or session["status"] != PosSessionStatus.active.value:
        raise HTTPException(status_code=409, detail="This POS session is closed and its records are locked")
    return session


def list_restaurant_tables(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM restaurant_tables
            WHERE tenant_id = ?
            ORDER BY
                CASE zone WHEN 'Inside' THEN 1 WHEN 'Varanda' THEN 2 WHEN 'Takeaway' THEN 3 ELSE 99 END ASC,
                CASE
                    WHEN id GLOB '[0-9]*' THEN CAST(id AS INTEGER)
                    WHEN id GLOB '?-[0-9]*' THEN CAST(substr(id, instr(id, '-') + 1) AS INTEGER)
                    ELSE 9999
                END ASC,
                id ASC
            """,
            (tenant_id,),
        ).fetchall()
        active_session_rows = connection.execute(
            "SELECT id FROM pos_sessions WHERE tenant_id = ? AND status = ?",
            (tenant_id, PosSessionStatus.active.value),
        ).fetchall()
        active_session_ids = {str(item["id"]) for item in active_session_rows}
        order_ids = [int(row["current_order_id"]) for row in rows if row["current_order_id"] is not None]
        order_statuses = {}
        order_sessions = {}
        paid_order_ids = set()
        if order_ids:
            placeholders = ",".join("?" for _ in order_ids)
            linked_orders = connection.execute(
                f"SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name, "
                f"COALESCE((SELECT SUM(p.amount) FROM order_payments p WHERE p.tenant_id = orders.tenant_id "
                f"AND p.order_id = orders.id AND p.status IN ('authorized', 'captured') "
                f"AND p.verification_status = 'verified'), 0) AS verified_paid "
                f"FROM orders LEFT JOIN restaurant_tables ON restaurant_tables.tenant_id = orders.tenant_id "
                f"AND restaurant_tables.id = orders.table_number WHERE orders.tenant_id = ? AND orders.id IN ({placeholders})",
                [tenant_id, *order_ids],
            ).fetchall()
            order_statuses = {int(item["id"]): item["status"] for item in linked_orders}
            order_sessions = {int(item["id"]): str(item["session_id"] or "") for item in linked_orders}
            for item in linked_orders:
                if order_is_settled(tenant_id, row_to_order(item), connection, float(item["verified_paid"] or 0)):
                    paid_order_ids.add(int(item["id"]))
        now = datetime.now(timezone.utc).isoformat()
        # Repair the opposite form of drift as well: an active order may exist
        # while a table pointer was lost by an older client or interrupted
        # write. Only the current active service orders are considered; this
        # does not alter historical orders or reports.
        active_statuses = {
            OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value,
            OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value,
        }
        active_rows = []
        if active_session_ids:
            session_ids = sorted(active_session_ids)
            session_placeholders = ",".join("?" for _ in session_ids)
            status_placeholders = ",".join("?" for _ in active_statuses)
            active_rows = connection.execute(
                "SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name, "
                "COALESCE((SELECT SUM(p.amount) FROM order_payments p WHERE p.tenant_id = orders.tenant_id "
                "AND p.order_id = orders.id AND p.status IN ('authorized', 'captured') "
                "AND p.verification_status = 'verified'), 0) AS verified_paid "
                "FROM orders LEFT JOIN restaurant_tables ON restaurant_tables.tenant_id = orders.tenant_id "
                "AND restaurant_tables.id = orders.table_number "
                f"WHERE orders.tenant_id = ? AND orders.session_id IN ({session_placeholders}) "
                f"AND orders.status IN ({status_placeholders})",
                [tenant_id, *session_ids, *sorted(active_statuses)],
            ).fetchall()
        active_by_table = {}
        for item in active_rows:
            if str(item["session_id"] or "") not in active_session_ids:
                continue
            table_key = str(item["table_number"] or "")
            if not table_key or table_key == "Walk-in":
                continue
            # A paid ticket may still be queued/preparing on the kitchen
            # display. It must not re-occupy the table after payment has
            # already released it.
            if order_is_settled(tenant_id, row_to_order(item), connection, float(item["verified_paid"] or 0)):
                continue
            previous = active_by_table.get(table_key)
            if previous is None or (str(item["updated_at"] or item["created_at"] or ""), int(item["id"])) > (str(previous["updated_at"] or previous["created_at"] or ""), int(previous["id"])):
                active_by_table[table_key] = item
        repaired_order_ids = {}
        for row in rows:
            if row["current_order_id"] is not None or row["status"] != "available":
                continue
            candidate = active_by_table.get(str(row["id"]))
            if candidate is None:
                continue
            repaired_order_ids[str(row["id"])] = int(candidate["id"])
            connection.execute(
                "UPDATE restaurant_tables SET status = 'occupied', guest_count = ?, current_order_id = ?, updated_at = ? WHERE tenant_id = ? AND id = ? AND current_order_id IS NULL",
                (int(candidate["guest_count"] or 1), int(candidate["id"]), now, tenant_id, str(row["id"])),
            )
        # Older versions could leave a table marked occupied while its
        # current_order_id pointed to a completed/cancelled order.  That stale
        # pointer makes the next draft look like a conflicting order. Reconcile
        # it whenever the floor plan is read so every terminal sees the same
        # usable table state immediately.
        # Kitchen completion is not payment.  A completed ticket must keep
        # the table occupied until it is paid or explicitly cancelled.
        releasable = {OrderStatus.cancelled.value, OrderStatus.archived.value, ""}
        for row in rows:
            current_id = row["current_order_id"]
            current_status = order_statuses.get(int(current_id)) if current_id is not None else None
            if current_id is not None and (
                order_sessions.get(int(current_id), "") not in active_session_ids
                or
                current_status in releasable
                or (current_status == OrderStatus.completed.value and int(current_id) in paid_order_ids)
            ):
                connection.execute(
                    """
                    UPDATE restaurant_tables
                    SET status = 'available', guest_count = 0, current_order_id = NULL, updated_at = ?
                    WHERE tenant_id = ? AND id = ? AND current_order_id = ?
                    """,
                    (now, tenant_id, str(row["id"]), current_id),
                )
    tables = []
    for row in rows:
        table = row_to_restaurant_table(row)
        repaired_id = repaired_order_ids.get(str(row["id"]))
        if repaired_id is not None:
            table["status"] = "occupied"
            table["guest_count"] = int(active_by_table[str(row["id"])] ["guest_count"] or 1)
            table["current_order_id"] = repaired_id
        status = order_statuses.get(int(row["current_order_id"])) if row["current_order_id"] is not None else (active_by_table[str(row["id"])] ["status"] if repaired_id is not None else None)
        if row["current_order_id"] is not None and (
            order_sessions.get(int(row["current_order_id"]), "") not in active_session_ids
            or
            status in releasable
            or (status == OrderStatus.completed.value and int(row["current_order_id"]) in paid_order_ids)
        ):
            table["status"] = "available"
            table["guest_count"] = 0
            table["current_order_id"] = None
            status = None
        table["order_status"] = status or ""
        table["draft_order"] = status == OrderStatus.draft.value
        current_order_id = table.get("current_order_id")
        table["waiter_name"] = next(
            (str(item["waiter_name"] or "").strip() for item in active_rows if current_order_id is not None and int(item["id"]) == int(current_order_id)),
            "",
        )
        tables.append(table)
    return tables


def resolve_restaurant_table_id(tenant_id: str, requested: Any) -> str | None:
    """Resolve canonical frontend table keys and pre-migration QR/client aliases."""
    value = str(requested or "").strip()
    if not value or value == "Walk-in":
        return value or None
    compact = re.sub(r"\s+", "", value).casefold()
    for table in list_restaurant_tables(tenant_id):
        if str(table.get("id") or "").strip() == value:
            return str(table["id"])
        if re.sub(r"\s+", "", str(table.get("name") or "")).casefold() == compact:
            return str(table["id"])
    with get_db_connection() as connection:
        alias = connection.execute(
            "SELECT table_id FROM restaurant_table_aliases WHERE tenant_id = ? AND alias_id = ?",
            (tenant_id, value),
        ).fetchone()
    if alias:
        return str(alias["table_id"])
    return None


def upsert_restaurant_table(tenant_id: str, table: RestaurantTableUpsert) -> dict:
    if table.status not in TABLE_STATUSES:
        raise HTTPException(status_code=422, detail=f"Unsupported table status. Allowed statuses: {', '.join(sorted(TABLE_STATUSES))}")
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            """
            INSERT INTO restaurant_tables (
                tenant_id, id, name, zone, status, seats, guest_count,
                current_order_id, estimated_wait_minutes, metadata_json, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(tenant_id, id) DO UPDATE SET
                name = excluded.name,
                zone = excluded.zone,
                status = excluded.status,
                seats = excluded.seats,
                guest_count = excluded.guest_count,
                current_order_id = excluded.current_order_id,
                estimated_wait_minutes = excluded.estimated_wait_minutes,
                metadata_json = excluded.metadata_json,
                updated_at = excluded.updated_at
            RETURNING *
            """,
            (
                tenant_id,
                table.id,
                table.name,
                table.zone,
                table.status,
                table.seats,
                table.guest_count,
                table.current_order_id,
                table.estimated_wait_minutes,
                json.dumps(table.metadata),
                timestamp,
                timestamp,
            ),
        ).fetchone()
    return row_to_restaurant_table(row)


def list_restaurant_reservations(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM restaurant_reservations
            WHERE tenant_id = ?
            ORDER BY reservation_time ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_restaurant_reservation(row) for row in rows]


def create_restaurant_reservation(tenant_id: str, reservation: ReservationCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    reservation_id = reservation.id or f"res-{secrets.token_hex(5)}"
    table_id = reservation.table_id
    if not table_id:
        tables = [table for table in list_restaurant_tables(tenant_id) if table["status"] == "available" and table["seats"] >= reservation.party_size]
        table_id = tables[0]["id"] if tables else ""
    with get_db_connection() as connection:
        row = connection.execute(
            """
            INSERT INTO restaurant_reservations (
                tenant_id, id, customer_name, phone, email, party_size,
                reservation_time, status, table_id, deposit_amount, source,
                notes, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING *
            """,
            (
                tenant_id,
                reservation_id,
                reservation.customer_name,
                reservation.phone,
                reservation.email,
                reservation.party_size,
                reservation.reservation_time,
                reservation.status,
                table_id,
                reservation.deposit_amount,
                reservation.source,
                reservation.notes,
                timestamp,
                timestamp,
            ),
        ).fetchone()
        if table_id:
            set_restaurant_table_state(connection, tenant_id, table_id, "reserved", reservation.party_size, None)
    return row_to_restaurant_reservation(row)


def list_notifications(tenant_id: str, unread_only: bool = False) -> list[dict]:
    status_clause = "AND status = 'unread'" if unread_only else ""
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            SELECT * FROM notifications
            WHERE tenant_id = ? {status_clause}
            ORDER BY created_at DESC, id DESC
            LIMIT 200
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_notification(row) for row in rows]


def copy_order_with_updates(order: dict, **updates) -> dict:
    copied = dict(order)
    copied["metadata"] = dict(order.get("metadata", {}))
    copied.update(updates)
    copied["updated_at"] = datetime.now(timezone.utc).isoformat()
    return copied


def get_pending_cancellation_requests(tenant_id: str) -> list[dict]:
    requests = []
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM pos_item_cancellation_requests WHERE tenant_id = ? AND status = 'pending' ORDER BY requested_at DESC",
            (tenant_id,),
        ).fetchall()
    for row in rows:
        order = get_stored_order(tenant_id, int(row["order_id"]))
        if order is None:
            continue
        request = dict(row)
        request["item"] = json.loads(request.pop("item_snapshot_json") or "{}")
        request["table_name"] = order.get("table_name") or request.get("table_number") or "Walk-in"
        requests.append({"order": order, "request": request})
    return sorted(requests, key=lambda item: item["request"].get("requested_at", ""), reverse=True)


def order_has_recorded_payment(tenant_id: str, order_ids: list[int]) -> bool:
    if not order_ids:
        return False
    placeholders = ",".join("?" for _ in order_ids)
    with get_db_connection() as connection:
        row = connection.execute(
            f"SELECT 1 FROM order_payments WHERE tenant_id = ? AND order_id IN ({placeholders}) LIMIT 1",
            (tenant_id, *order_ids),
        ).fetchone()
    return row is not None


def cancellation_request_from_row(row: sqlite3.Row) -> dict:
    request = dict(row)
    request["item"] = json.loads(request.pop("item_snapshot_json") or "{}")
    return request


def restore_inventory_for_cancelled_item(tenant_id: str, order: dict, item: dict, request_id: str):
    """Return recipe stock only when a queued item was cancelled before prep."""
    if str(item.get("status") or ItemStatus.queued.value) != ItemStatus.queued.value:
        return
    if (order.get("metadata") or {}).get("draft"):
        return
    with get_db_connection() as connection:
        product_id = item.get("product_id")
        if not product_id:
            row = connection.execute(
                "SELECT id FROM products WHERE tenant_id = ? AND name = ? ORDER BY sort_order ASC LIMIT 1",
                (tenant_id, item.get("name", "")),
            ).fetchone()
            product_id = row["id"] if row else None
        if not product_id:
            return
        recipe_rows = connection.execute(
            "SELECT inventory_item_id, quantity FROM product_recipes WHERE tenant_id = ? AND product_id = ?",
            (tenant_id, product_id),
        ).fetchall()
        for recipe_row in recipe_rows:
            quantity = float(recipe_row["quantity"]) * float(item.get("qty", 0))
            if quantity:
                apply_stock_move(
                    connection, tenant_id, recipe_row["inventory_item_id"], quantity,
                    "customer", "stock", "Approved pre-preparation item cancellation",
                    f"cancel-request:{request_id}:order:{order['id']}:line:{item.get('line_id')}:{product_id}", "return",
                )


def run_order_action(tenant_id: str, order_id: int, action: str, payload: OrderActionRequest) -> dict:
    order = get_stored_order(tenant_id, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    timestamp = datetime.now(timezone.utc).isoformat()
    metadata = dict(order.get("metadata", {}))
    metadata.setdefault("actions", []).append(
        {
            "action": action,
            "reason": payload.reason,
            "authorized_by": payload.authorized_by,
            "created_at": timestamp,
        }
    )

    if action == "hold":
        updated = copy_order_with_updates(order, status=OrderStatus.held.value, metadata=metadata)
        save_order(tenant_id, updated)
        return updated

    if action == "resume":
        updated = copy_order_with_updates(order, status=OrderStatus.queued.value, metadata=metadata)
        save_order(tenant_id, updated)
        return updated

    if action == "void":
        raise HTTPException(status_code=409, detail="Select the specific menu item and submit an item cancellation request.")

    if action == "refund":
        if payload.payment is None:
            payload.payment = OrderPaymentCreate(method=order.get("payment_method", "Cash"), amount=calculate_order_total(order))
        method = validate_payment_method(payload.payment.method)
        refund_result = PAYMENT_ADAPTERS[method].refund(payload.payment.amount, payload.payment.reference, payload.payment.metadata)
        metadata["refund"] = refund_result
        updated = copy_order_with_updates(order, status=OrderStatus.refunded.value, metadata=metadata)
        save_order(tenant_id, updated)
        create_notification_record(
            tenant_id,
            NotificationCreate(
                module="pos",
                title=f"Refund processed for order #{order_id}",
                severity="warning",
                metadata={"order_id": order_id, "amount": payload.payment.amount, "method": method},
            ),
        )
        return updated

    if action == "transfer-table":
        if not payload.table_number:
            raise HTTPException(status_code=422, detail="Target table_number is required")
        updated = copy_order_with_updates(order, table_number=payload.table_number, guest_count=payload.guest_count or order.get("guest_count", 1), metadata=metadata)
        save_order(tenant_id, updated)
        with get_db_connection() as connection:
            reconcile_restaurant_table_state(connection, tenant_id, str(order["table_number"]))
            set_restaurant_table_state(connection, tenant_id, str(payload.table_number), "occupied", updated["guest_count"], order_id)
        return updated

    if action == "merge":
        if payload.target_order_id is None:
            raise HTTPException(status_code=422, detail="target_order_id is required")
        target = get_stored_order(tenant_id, payload.target_order_id)
        if target is None:
            raise HTTPException(status_code=404, detail="Target order not found")
        target_metadata = dict(target.get("metadata", {}))
        target_metadata.setdefault("merged_order_ids", []).append(order_id)
        updated_target = copy_order_with_updates(
            target,
            items=[*target["items"], *order["items"]],
            guest_count=int(target.get("guest_count", 1)) + int(order.get("guest_count", 1)),
            metadata=target_metadata,
        )
        save_order(tenant_id, updated_target)
        save_order(tenant_id, copy_order_with_updates(order, status=OrderStatus.archived.value, metadata=metadata))
        return updated_target

    if action == "split":
        # Table splitting is intentionally disabled for the initial live rollout.
        # Keep this explicit at the API boundary so stale clients cannot create
        # separate bills from one table order.
        raise HTTPException(status_code=410, detail="Table splitting is temporarily disabled")

    raise HTTPException(status_code=404, detail="Unsupported order action")


def set_restaurant_table_state(
    connection: sqlite3.Connection,
    tenant_id: str,
    table_id: str,
    status: str,
    guest_count: int = 0,
    order_id: int | None = None,
):
    if not table_id or table_id == "Walk-in":
        return
    normalized_status = status if status in TABLE_STATUSES else "available"
    timestamp = datetime.now(timezone.utc).isoformat()
    connection.execute(
        """
        INSERT INTO restaurant_tables (
            tenant_id, id, name, zone, status, seats, guest_count,
            current_order_id, estimated_wait_minutes, metadata_json, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, id) DO UPDATE SET
            status = excluded.status,
            guest_count = excluded.guest_count,
            current_order_id = excluded.current_order_id,
            updated_at = excluded.updated_at
        """,
        (
            tenant_id,
            table_id,
            f"Table {table_id}",
            "Main Floor",
            normalized_status,
            4,
            guest_count,
            order_id,
            0,
            "{}",
            timestamp,
            timestamp,
        ),
    )


def reconcile_restaurant_table_state(connection: sqlite3.Connection, tenant_id: str, table_id: str) -> dict:
    """Set a table from its remaining unpaid, operational tickets."""
    if not table_id or table_id == "Walk-in":
        return {"status": "available", "current_order_id": None, "guest_count": 0}
    active_statuses = {
        OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value,
        OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value,
    }
    placeholders = ",".join("?" for _ in active_statuses)
    rows = connection.execute(
        f"SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name "
        f"FROM orders LEFT JOIN restaurant_tables "
        f"ON restaurant_tables.tenant_id = orders.tenant_id AND restaurant_tables.id = orders.table_number "
        f"WHERE orders.tenant_id = ? AND orders.table_number = ? "
        f"AND orders.status IN ({placeholders}) ORDER BY orders.updated_at DESC, orders.id DESC",
        [tenant_id, table_id, *sorted(active_statuses)],
    ).fetchall()
    remaining = next(
        (row for row in rows if not order_is_settled(tenant_id, row_to_order(row), connection)),
        None,
    )
    status = "occupied" if remaining else "available"
    order_id = int(remaining["id"]) if remaining else None
    guest_count = int(remaining["guest_count"] or 1) if remaining else 0
    set_restaurant_table_state(connection, tenant_id, table_id, status, guest_count, order_id)
    return {"status": status, "current_order_id": order_id, "guest_count": guest_count}


def list_stored_orders(tenant_id: str, session_id: str = "") -> List[dict]:
    with get_db_connection() as connection:
        session_clause = " AND orders.session_id = ?" if session_id else ""
        params = (tenant_id, session_id) if session_id else (tenant_id,)
        rows = connection.execute(
            f"""
            SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name
            FROM orders
            LEFT JOIN restaurant_tables
              ON restaurant_tables.tenant_id = orders.tenant_id
             AND restaurant_tables.id = orders.table_number
            WHERE orders.tenant_id = ?{session_clause}
            ORDER BY orders.created_at ASC
            """,
            params,
        ).fetchall()
    return [row_to_order(row) for row in rows]


def get_stored_order(tenant_id: str, order_id: int) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            """
            SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name
            FROM orders
            LEFT JOIN restaurant_tables
              ON restaurant_tables.tenant_id = orders.tenant_id
             AND restaurant_tables.id = orders.table_number
            WHERE orders.tenant_id = ? AND orders.id = ?
            """,
            (tenant_id, order_id),
        ).fetchone()
    return row_to_order(row) if row else None


def order_is_settled(tenant_id: str, order_record: dict, connection=None, verified_total: float | None = None) -> bool:
    """Whether an operational ticket has no remaining customer balance.

    Trust the paid marker written by the payment flow, but also reconcile
    older records from verified ledger entries. A zero-value ticket has no
    balance to collect and must not keep a table occupied forever.
    """
    metadata = order_record.get("metadata") or {}
    if str(metadata.get("payment_state") or "").lower() == "paid":
        return True
    total = calculate_order_total(order_record)
    if total <= 0.01:
        return True
    if verified_total is not None:
        return float(verified_total) + 0.01 >= total

    def verified_total(db):
        row = db.execute(
            "SELECT COALESCE(SUM(amount), 0) AS paid FROM order_payments "
            "WHERE tenant_id = ? AND order_id = ? "
            "AND status IN ('authorized', 'captured') AND verification_status = 'verified'",
            (tenant_id, int(order_record["id"])),
        ).fetchone()
        return float(row["paid"] or 0)

    if connection is not None:
        return verified_total(connection) + 0.01 >= total
    with get_db_connection() as db:
        return verified_total(db) + 0.01 >= total


def get_order_by_client_uid(tenant_id: str, client_order_uid: str) -> dict | None:
    if not client_order_uid:
        return None
    with get_db_connection() as connection:
        row = connection.execute(
            """
            SELECT orders.*, COALESCE(restaurant_tables.name, orders.table_number) AS table_name
            FROM orders
            LEFT JOIN restaurant_tables
              ON restaurant_tables.tenant_id = orders.tenant_id
             AND restaurant_tables.id = orders.table_number
            WHERE orders.tenant_id = ? AND orders.client_order_uid = ?
            """,
            (tenant_id, client_order_uid),
        ).fetchone()
    return row_to_order(row) if row else None


def next_session_ticket_number(tenant_id: str, session_id: str) -> int:
    """Return the next human-facing ticket number for one POS session."""
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT COALESCE(MAX(session_ticket_number), 0) AS highest FROM orders WHERE tenant_id = ? AND session_id = ?",
            (tenant_id, session_id),
        ).fetchone()
    return int(row["highest"] or 0) + 1


def first_name(value: str) -> str:
    return (value or "").strip().split()[0] if (value or "").strip() else "Unassigned"


def get_active_pos_session(tenant_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            """
            SELECT * FROM pos_sessions
            WHERE tenant_id = ? AND status = ?
            ORDER BY opened_at DESC
            LIMIT 1
            """,
            (tenant_id, PosSessionStatus.active.value),
        ).fetchone()
    return row_to_pos_session(row) if row else None


def get_pos_session(tenant_id: str, session_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM pos_sessions WHERE tenant_id = ? AND id = ?",
            (tenant_id, session_id),
        ).fetchone()
    return row_to_pos_session(row) if row else None


def list_pos_sessions(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM pos_sessions
            WHERE tenant_id = ?
            ORDER BY opened_at DESC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_pos_session(row) for row in rows]


def list_pos_cash_movements(tenant_id: str, session_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM pos_cash_movements
            WHERE tenant_id = ? AND session_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (tenant_id, session_id),
        ).fetchall()
    return [row_to_pos_cash_movement(row) for row in rows]


def open_pos_session(tenant_id: str, payload: PosSessionOpen, actor_id: str = "") -> dict:
    cashier_name = payload.cashier_name.strip() or "Main Cashier"
    # All cashiers share the restaurant's active session. The signed-in user
    # who opens each order/payment is still recorded on that transaction.
    active_session = get_active_pos_session(tenant_id)
    if active_session:
        return active_session
    now = datetime.now(timezone.utc)
    business_date = payload.business_date or now.date().isoformat()
    session_id = f"POS-{business_date}-{slug_id(cashier_name.replace(' ', '-'))}-{now.strftime('%H%M%S')}"
    record = {
        "id": session_id,
        "cashier_name": cashier_name,
        "business_date": business_date,
        "status": PosSessionStatus.active.value,
        "opening_balance": payload.opening_balance,
        "expected_cash": payload.opening_balance,
        "counted_cash": 0,
        "discrepancy": 0,
        "opened_at": now.isoformat(),
        "closed_at": "",
        "note": "",
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
    }
    with get_db_connection() as connection:
        display_name = next_pos_session_display_name(connection, tenant_id)
        record["display_name"] = display_name
        connection.execute(
            """
            INSERT INTO pos_sessions (
                tenant_id, id, display_name, cashier_name, business_date, status, opening_balance,
                expected_cash, counted_cash, discrepancy, opened_at, closed_at, note,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                tenant_id,
                record["id"],
                display_name,
                record["cashier_name"],
                record["business_date"],
                record["status"],
                record["opening_balance"],
                record["expected_cash"],
                record["counted_cash"],
                record["discrepancy"],
                record["opened_at"],
                record["closed_at"],
                record["note"],
                record["created_at"],
                record["updated_at"],
            ),
        )
        log_audit(connection, tenant_id, actor_id or cashier_name, "Open POS Session", "pos_sessions", session_id, {}, record)
    return record


def update_session_expected_cash(tenant_id: str, session_id: str, delta: float):
    with get_db_connection() as connection:
        connection.execute(
            """
            UPDATE pos_sessions
            SET expected_cash = expected_cash + ?, updated_at = ?
            WHERE tenant_id = ? AND id = ? AND status = ?
            """,
            (delta, datetime.now(timezone.utc).isoformat(), tenant_id, session_id, PosSessionStatus.active.value),
        )


def create_pos_cash_movement(tenant_id: str, payload: PosCashMovementCreate, actor_id: str = "") -> dict:
    session = get_pos_session(tenant_id, payload.session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="POS session not found")
    if session["status"] != PosSessionStatus.active.value:
        raise HTTPException(status_code=409, detail="Only active POS sessions can receive cash movements")

    movement_type = payload.movement_type if payload.movement_type in {"cash_in", "cash_out"} else "cash_in"
    signed_amount = abs(payload.amount) if movement_type == "cash_in" else -abs(payload.amount)
    now = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        cursor = connection.execute(
            """
            INSERT INTO pos_cash_movements (
                tenant_id, session_id, movement_type, amount, note, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                tenant_id,
                payload.session_id,
                movement_type,
                signed_amount,
                payload.note,
                now,
            ),
        )
        connection.execute(
            """
            UPDATE pos_sessions
            SET expected_cash = expected_cash + ?, updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (signed_amount, now, tenant_id, payload.session_id),
        )
        movement_id = cursor.lastrowid
        log_audit(
            connection,
            tenant_id,
            actor_id or session["cashier_name"],
            "POS Cash Movement",
            "pos_cash_movements",
            str(movement_id),
            {},
            {"session_id": payload.session_id, "movement_type": movement_type, "amount": signed_amount, "note": payload.note},
        )
        row = connection.execute(
            "SELECT * FROM pos_cash_movements WHERE tenant_id = ? AND id = ?",
            (tenant_id, movement_id),
        ).fetchone()
    return row_to_pos_cash_movement(row)


def close_pos_session(tenant_id: str, session_id: str, payload: PosSessionClose, actor_id: str = "") -> dict | None:
    existing = get_pos_session(tenant_id, session_id)
    if existing is None:
        return None
    if existing["status"] != PosSessionStatus.active.value:
        raise HTTPException(status_code=409, detail="Only active POS sessions can be closed")
    unsettled_orders = get_session_unsettled_table_orders(tenant_id, session_id)
    unsent_cart = payload.unsent_cart.model_dump() if payload.unsent_cart else None
    if (unsettled_orders or unsent_cart) and not payload.proceed_with_unresolved:
        raise HTTPException(
            status_code=409,
            detail={"message": "Review unfinished or unpaid work before closing the register", "orders": unsettled_orders, "unsent_cart": unsent_cart},
        )
    now = datetime.now(timezone.utc).isoformat()
    expected_cash = calculate_session_expected_cash(tenant_id, existing)
    discrepancy = round(payload.counted_cash - expected_cash, 2)
    with get_db_connection() as connection:
        connection.execute(
            """
            UPDATE pos_sessions
            SET status = ?, expected_cash = ?, counted_cash = ?, discrepancy = ?, closed_at = ?, note = ?, updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (
                PosSessionStatus.closed.value,
                expected_cash,
                payload.counted_cash,
                discrepancy,
                now,
                payload.note,
                now,
                tenant_id,
                session_id,
            ),
        )
        log_audit(connection, tenant_id, actor_id or existing["cashier_name"], "Close POS Session", "pos_sessions", session_id, existing, {"expected_cash": expected_cash, "counted_cash": payload.counted_cash, "discrepancy": discrepancy, "proceeded_with_unresolved": bool((unsettled_orders or unsent_cart) and payload.proceed_with_unresolved), "unresolved_order_ids": [item["id"] for item in unsettled_orders] if payload.proceed_with_unresolved else [], "unsent_cart_table": unsent_cart.get("table_number", "") if unsent_cart and payload.proceed_with_unresolved else ""})
    closed_session = get_pos_session(tenant_id, session_id)
    closeout_review = {
        "proceeded_with_unresolved": bool((unsettled_orders or unsent_cart) and payload.proceed_with_unresolved),
        "unresolved_order_count": len(unsettled_orders),
        "unresolved_orders": unsettled_orders if payload.proceed_with_unresolved else [],
        "unpaid_total": round(sum(item["balance_due"] for item in unsettled_orders), 2) if payload.proceed_with_unresolved else 0,
        "unsent_cart": unsent_cart if payload.proceed_with_unresolved else None,
        "unsent_cart_estimated_total": round(sum(item["price"] * item["qty"] * (1 - item["discount"] / 100) for item in unsent_cart["items"]), 2) if unsent_cart and payload.proceed_with_unresolved else 0,
        "cash_difference": discrepancy,
    }
    lock_pos_session_report(tenant_id, session_id, closeout_review=closeout_review)
    return closed_session


def get_locked_pos_session_report(tenant_id: str, session_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT report_json FROM pos_session_report_snapshots WHERE tenant_id = ? AND session_id = ?",
            (tenant_id, session_id),
        ).fetchone()
    return json.loads(row["report_json"]) if row else None


def lock_pos_session_report(tenant_id: str, session_id: str, closeout_review: dict | None = None) -> None:
    """Persist the final closeout report once; the application has no update path."""
    session = get_pos_session(tenant_id, session_id)
    if session is None or session["status"] != PosSessionStatus.closed.value:
        raise HTTPException(status_code=409, detail="Only a closed POS session can be locked")
    if get_locked_pos_session_report(tenant_id, session_id) is not None:
        return
    report = build_pos_session_report(tenant_id, session_id, allow_snapshot=False)
    if closeout_review is not None:
        report["closeout_review"] = closeout_review
    serialized = json.dumps(report, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(serialized.encode("utf-8")).hexdigest()
    with get_db_connection() as connection:
        connection.execute(
            """
            INSERT INTO pos_session_report_snapshots (tenant_id, session_id, report_json, report_hash, locked_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (tenant_id, session_id, serialized, digest, datetime.now(timezone.utc).isoformat()),
        )
        log_audit(connection, tenant_id, "system", "Lock POS Session Report", "pos_sessions", session_id, {}, {"report_hash": digest})


def record_pos_sync_event(
    tenant_id: str,
    client_uid: str,
    entity: str,
    payload: dict,
    status: SyncStatus,
    entity_id: str = "",
    error: str = "",
):
    if not client_uid:
        return
    now = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        connection.execute(
            """
            INSERT INTO pos_sync_events (
                tenant_id, client_uid, entity, entity_id, status, attempts,
                payload_json, error, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(tenant_id, client_uid) DO UPDATE SET
                entity_id = excluded.entity_id,
                status = excluded.status,
                attempts = pos_sync_events.attempts + 1,
                payload_json = excluded.payload_json,
                error = excluded.error,
                updated_at = excluded.updated_at
            """,
            (
                tenant_id,
                client_uid,
                entity,
                entity_id,
                status.value,
                json.dumps(payload),
                error,
                now,
                now,
            ),
        )


def list_pos_sync_events(tenant_id: str, limit: int = 50) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT * FROM pos_sync_events
            WHERE tenant_id = ?
            ORDER BY updated_at DESC, id DESC
            LIMIT ?
            """,
            (tenant_id, limit),
        ).fetchall()
    return [
        {
            "id": row["id"],
            "client_uid": row["client_uid"],
            "entity": row["entity"],
            "entity_id": row["entity_id"],
            "status": row["status"],
            "attempts": row["attempts"],
            "payload": json.loads(row["payload_json"]),
            "error": row["error"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def set_stored_order_status(tenant_id: str, order_id: int, status: OrderStatus) -> dict | None:
    updated_at = datetime.now(timezone.utc).isoformat()
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        return None

    if status == OrderStatus.queued:
        order_record["items"] = [
            {**item, "status": item.get("status", ItemStatus.queued.value) if item.get("is_cancelled") else ItemStatus.queued.value}
            for item in order_record["items"]
        ]
    elif status == OrderStatus.preparing:
        order_record["items"] = [
            {**item, "status": item.get("status", ItemStatus.queued.value) if item.get("is_cancelled") else ItemStatus.preparing.value}
            for item in order_record["items"]
        ]
    elif status == OrderStatus.ready:
        order_record["items"] = [
            {**item, "status": item.get("status", ItemStatus.queued.value) if item.get("is_cancelled") else ItemStatus.ready.value}
            for item in order_record["items"]
        ]
    elif status == OrderStatus.completed:
        order_record["items"] = [
            {**item, "status": item.get("status", ItemStatus.queued.value) if item.get("is_cancelled") else ItemStatus.completed.value}
            for item in order_record["items"]
        ]

    with get_db_connection() as connection:
        cursor = connection.execute(
            """
            UPDATE orders
            SET status = ?, items_json = ?, updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (status.value, json.dumps(order_record["items"]), updated_at, tenant_id, order_id),
        )
        if cursor.rowcount == 0:
            return None

    return get_stored_order(tenant_id, order_id)


def validate_kds_status_transition(order_record: dict, next_status: OrderStatus):
    """Keep KDS progression bounded even when a stale client calls the API."""
    current_status = str(order_record.get("status") or OrderStatus.queued.value)
    requested_status = next_status.value
    allowed_transitions = {
        OrderStatus.queued.value: {OrderStatus.queued.value, OrderStatus.preparing.value},
        # The UI exposes the existing back-step controls for correction.
        OrderStatus.preparing.value: {OrderStatus.preparing.value, OrderStatus.queued.value, OrderStatus.ready.value},
        OrderStatus.ready.value: {OrderStatus.ready.value, OrderStatus.preparing.value, OrderStatus.completed.value},
        OrderStatus.completed.value: {OrderStatus.completed.value, OrderStatus.ready.value},
    }
    if requested_status not in allowed_transitions.get(current_status, {current_status}):
        raise HTTPException(
            status_code=409,
            detail=f"Invalid kitchen status transition: {current_status} -> {requested_status}",
        )


def set_stored_order_item_status(
    tenant_id: str,
    order_id: int,
    item_index: int,
    status: ItemStatus,
) -> dict | None:
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        return None
    if item_index < 0 or item_index >= len(order_record["items"]):
        raise HTTPException(status_code=404, detail="Order item not found")

    if order_record["items"][item_index].get("is_cancelled"):
        raise HTTPException(status_code=409, detail="A cancelled menu item cannot be advanced in the kitchen")
    order_record["items"][item_index]["status"] = status.value
    active_items = [item for item in order_record["items"] if not item.get("is_cancelled")]
    item_statuses = {item.get("status", ItemStatus.queued.value) for item in active_items}
    if not active_items:
        order_record["status"] = OrderStatus.cancelled.value
    elif item_statuses == {ItemStatus.completed.value}:
        order_record["status"] = OrderStatus.completed.value
    elif item_statuses.issubset({ItemStatus.ready.value, ItemStatus.completed.value}):
        order_record["status"] = OrderStatus.ready.value
    elif ItemStatus.preparing.value in item_statuses:
        order_record["status"] = OrderStatus.preparing.value
    else:
        order_record["status"] = OrderStatus.queued.value

    updated_at = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        connection.execute(
            """
            UPDATE orders
            SET items_json = ?, status = ?, updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (
                json.dumps(order_record["items"]),
                order_record["status"],
                updated_at,
                tenant_id,
                order_id,
            ),
        )

    return get_stored_order(tenant_id, order_id)


def list_products(tenant_id: str, include_inactive: bool = False) -> List[dict]:
    with get_db_connection() as connection:
        active_clause = "" if include_inactive else "AND is_active = 1"
        rows = connection.execute(
            f"""
            SELECT * FROM products
            WHERE tenant_id = ? {active_clause}
            ORDER BY sort_order ASC, name ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_product(row) for row in rows]


def get_product(tenant_id: str, product_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM products WHERE tenant_id = ? AND id = ?",
            (tenant_id, product_id),
        ).fetchone()
    return row_to_product(row) if row else None


def create_stored_product(tenant_id: str, product: ProductCreate) -> dict:
    product_payload = product.model_dump()
    with get_db_connection() as connection:
        try:
            connection.execute(
                """
                INSERT INTO products (
                    tenant_id, id, category, category_label, name, description,
                    price, image_url, sort_order, is_active
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    product_payload["id"],
                    product_payload["category"],
                    product_payload["category_label"],
                    product_payload["name"],
                    product_payload["description"],
                    product_payload["price"],
                    product_payload["image_url"],
                    product_payload["sort_order"],
                    1 if product_payload["is_active"] else 0,
                ),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Product ID already exists") from exc

    return get_product(tenant_id, product_payload["id"])


def update_stored_product(tenant_id: str, product_id: str, product_update: ProductUpdate) -> dict | None:
    existing_product = get_product(tenant_id, product_id)
    if existing_product is None:
        return None

    updates = product_update.model_dump(exclude_unset=True)
    if not updates:
        return existing_product

    assignments = []
    values = []
    for key, value in updates.items():
        assignments.append(f"{key} = ?")
        if key == "is_active":
            values.append(1 if value else 0)
        else:
            values.append(value)

    values.extend([tenant_id, product_id])
    with get_db_connection() as connection:
        connection.execute(
            f"""
            UPDATE products
            SET {", ".join(assignments)}
            WHERE tenant_id = ? AND id = ?
            """,
            values,
        )

    return get_product(tenant_id, product_id)


def delete_stored_product(tenant_id: str, product_id: str) -> bool:
    """Remove an unpublished menu item and its recipe mapping; order history remains intact."""
    with get_db_connection() as connection:
        product_exists = connection.execute(
            "SELECT 1 FROM products WHERE tenant_id = ? AND id = ?",
            (tenant_id, product_id),
        ).fetchone()
        if product_exists is None:
            return False
        connection.execute(
            "DELETE FROM product_recipes WHERE tenant_id = ? AND product_id = ?",
            (tenant_id, product_id),
        )
        connection.execute(
            "DELETE FROM products WHERE tenant_id = ? AND id = ?",
            (tenant_id, product_id),
        )
    return True


def list_inventory_items(tenant_id: str, include_inactive: bool = False) -> list[dict]:
    with get_db_connection() as connection:
        active_clause = "" if include_inactive else "AND item.is_active = 1"
        rows = connection.execute(
            f"""
            SELECT
                item.*,
                COALESCE(SUM(
                    CASE WHEN location.usage = 'internal' THEN quant.quantity ELSE 0 END
                ), item.quantity_on_hand) AS quantity_on_hand,
                COALESCE(SUM(
                    CASE WHEN location.usage = 'internal' THEN quant.reserved_quantity ELSE 0 END
                ), 0) AS reserved_quantity,
                0 AS incoming_quantity,
                0 AS outgoing_quantity
            FROM inventory_items item
            LEFT JOIN stock_quants quant
                ON quant.tenant_id = item.tenant_id
                AND quant.item_id = item.id
            LEFT JOIN stock_locations location
                ON location.tenant_id = quant.tenant_id
                AND location.id = quant.location_id
            WHERE item.tenant_id = ? {active_clause}
            GROUP BY item.tenant_id, item.id
            ORDER BY
                CASE
                    WHEN (
                        COALESCE(SUM(CASE WHEN location.usage = 'internal' THEN quant.quantity ELSE 0 END), item.quantity_on_hand)
                        - COALESCE(SUM(CASE WHEN location.usage = 'internal' THEN quant.reserved_quantity ELSE 0 END), 0)
                    ) <= item.reorder_point THEN 0
                    WHEN item.par_level > 0 AND (
                        COALESCE(SUM(CASE WHEN location.usage = 'internal' THEN quant.quantity ELSE 0 END), item.quantity_on_hand)
                        - COALESCE(SUM(CASE WHEN location.usage = 'internal' THEN quant.reserved_quantity ELSE 0 END), 0)
                    ) < item.par_level THEN 1
                    ELSE 2
                END,
                item.category ASC,
                item.name ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_inventory_item(row) for row in rows]


def get_inventory_item(tenant_id: str, item_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            """
            SELECT
                item.*,
                COALESCE(SUM(
                    CASE WHEN location.usage = 'internal' THEN quant.quantity ELSE 0 END
                ), item.quantity_on_hand) AS quantity_on_hand,
                COALESCE(SUM(
                    CASE WHEN location.usage = 'internal' THEN quant.reserved_quantity ELSE 0 END
                ), 0) AS reserved_quantity,
                0 AS incoming_quantity,
                0 AS outgoing_quantity
            FROM inventory_items item
            LEFT JOIN stock_quants quant
                ON quant.tenant_id = item.tenant_id
                AND quant.item_id = item.id
            LEFT JOIN stock_locations location
                ON location.tenant_id = quant.tenant_id
                AND location.id = quant.location_id
            WHERE item.tenant_id = ? AND item.id = ?
            GROUP BY item.tenant_id, item.id
            """,
            (tenant_id, item_id),
        ).fetchone()
    return row_to_inventory_item(row) if row else None


def create_inventory_item(tenant_id: str, item: InventoryItemCreate) -> dict:
    payload = item.model_dump()
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        try:
            connection.execute(
                """
                INSERT INTO inventory_items (
                    tenant_id, id, name, category, unit, quantity_on_hand, par_level,
                    reorder_point, reorder_qty, unit_cost, supplier, storage_location,
                    is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    payload["id"],
                    payload["name"],
                    payload["category"],
                    payload["unit"],
                    payload["quantity_on_hand"],
                    payload["par_level"],
                    payload["reorder_point"],
                    payload["reorder_qty"],
                    payload["unit_cost"],
                    payload["supplier"],
                    payload["storage_location"],
                    1 if payload["is_active"] else 0,
                    timestamp,
                    timestamp,
                ),
            )
            connection.execute(
                """
                INSERT INTO stock_quants (
                    tenant_id, item_id, location_id, quantity, reserved_quantity, updated_at
                )
                VALUES (?, ?, 'stock', 0, 0, ?)
                """,
                (
                    tenant_id,
                    payload["id"],
                    timestamp,
                ),
            )
            apply_stock_move(
                connection,
                tenant_id,
                payload["id"],
                payload["quantity_on_hand"],
                "vendor",
                "stock",
                "Opening balance",
                "item-created",
                "receipt",
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Inventory item ID already exists") from exc

    return get_inventory_item(tenant_id, payload["id"])


def update_inventory_item(tenant_id: str, item_id: str, item_update: InventoryItemUpdate) -> dict | None:
    existing_item = get_inventory_item(tenant_id, item_id)
    if existing_item is None:
        return None

    updates = item_update.model_dump(exclude_unset=True)
    if not updates:
        return existing_item

    assignments = []
    values = []
    for key, value in updates.items():
        assignments.append(f"{key} = ?")
        values.append(1 if key == "is_active" and value else 0 if key == "is_active" else value)

    assignments.append("updated_at = ?")
    values.append(datetime.now(timezone.utc).isoformat())
    values.extend([tenant_id, item_id])

    with get_db_connection() as connection:
        connection.execute(
            f"""
            UPDATE inventory_items
            SET {", ".join(assignments)}
            WHERE tenant_id = ? AND id = ?
            """,
            values,
        )

    return get_inventory_item(tenant_id, item_id)


def apply_inventory_adjustment(
    connection: sqlite3.Connection,
    tenant_id: str,
    item_id: str,
    quantity_delta: float,
    reason: str,
    reference: str = "",
    location_id: str = "stock",
) -> dict:
    if quantity_delta >= 0:
        return apply_stock_move(
            connection,
            tenant_id,
            item_id,
            quantity_delta,
            "inventory-adjustment",
            location_id,
            reason,
            reference,
            "adjustment",
        )
    return apply_stock_move(
        connection,
        tenant_id,
        item_id,
        abs(quantity_delta),
        location_id,
        "inventory-adjustment",
        reason,
        reference,
        "adjustment",
    )


def create_inventory_adjustment(tenant_id: str, adjustment: InventoryAdjustment) -> dict:
    with get_db_connection() as connection:
        movement = apply_inventory_adjustment(
            connection,
            tenant_id,
            adjustment.item_id,
            adjustment.quantity_delta,
            adjustment.reason,
            adjustment.reference,
            adjustment.location_id,
        )
    return movement


def get_location(connection: sqlite3.Connection, tenant_id: str, location_id: str) -> sqlite3.Row:
    row = connection.execute(
        "SELECT * FROM stock_locations WHERE tenant_id = ? AND id = ?",
        (tenant_id, location_id),
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail=f"Stock location not found: {location_id}")
    return row


def get_or_create_quant(
    connection: sqlite3.Connection,
    tenant_id: str,
    item_id: str,
    location_id: str,
) -> sqlite3.Row:
    timestamp = datetime.now(timezone.utc).isoformat()
    connection.execute(
        """
        INSERT INTO stock_quants (
            tenant_id, item_id, location_id, quantity, reserved_quantity, updated_at
        )
        VALUES (?, ?, ?, 0, 0, ?)
        ON CONFLICT(tenant_id, item_id, location_id) DO NOTHING
        """,
        (tenant_id, item_id, location_id, timestamp),
    )
    return connection.execute(
        """
        SELECT * FROM stock_quants
        WHERE tenant_id = ? AND item_id = ? AND location_id = ?
        """,
        (tenant_id, item_id, location_id),
    ).fetchone()


def sync_inventory_item_quantity(
    connection: sqlite3.Connection,
    tenant_id: str,
    item_id: str,
):
    timestamp = datetime.now(timezone.utc).isoformat()
    row = connection.execute(
        """
        SELECT COALESCE(SUM(quant.quantity), 0) AS quantity_on_hand
        FROM stock_quants quant
        JOIN stock_locations location
            ON location.tenant_id = quant.tenant_id
            AND location.id = quant.location_id
        WHERE quant.tenant_id = ?
            AND quant.item_id = ?
            AND location.usage = 'internal'
        """,
        (tenant_id, item_id),
    ).fetchone()
    connection.execute(
        """
        UPDATE inventory_items
        SET quantity_on_hand = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ?
        """,
        (round(float(row["quantity_on_hand"]), 3), timestamp, tenant_id, item_id),
    )


def get_internal_balance(
    connection: sqlite3.Connection,
    tenant_id: str,
    item_id: str,
) -> float:
    row = connection.execute(
        """
        SELECT COALESCE(SUM(quant.quantity), 0) AS quantity_on_hand
        FROM stock_quants quant
        JOIN stock_locations location
            ON location.tenant_id = quant.tenant_id
            AND location.id = quant.location_id
        WHERE quant.tenant_id = ?
            AND quant.item_id = ?
            AND location.usage = 'internal'
        """,
        (tenant_id, item_id),
    ).fetchone()
    return round(float(row["quantity_on_hand"]), 3)


def apply_stock_move(
    connection: sqlite3.Connection,
    tenant_id: str,
    item_id: str,
    quantity: float,
    source_location_id: str,
    destination_location_id: str,
    reason: str,
    reference: str = "",
    operation_type: str = "internal",
) -> dict:
    if quantity <= 0:
        raise HTTPException(status_code=400, detail="Move quantity must be greater than zero")

    item = connection.execute(
        "SELECT * FROM inventory_items WHERE tenant_id = ? AND id = ?",
        (tenant_id, item_id),
    ).fetchone()
    if item is None:
        raise HTTPException(status_code=404, detail=f"Inventory item not found: {item_id}")

    source = get_location(connection, tenant_id, source_location_id)
    destination = get_location(connection, tenant_id, destination_location_id)
    source_quant = get_or_create_quant(connection, tenant_id, item_id, source_location_id)
    destination_quant = get_or_create_quant(connection, tenant_id, item_id, destination_location_id)

    timestamp = datetime.now(timezone.utc).isoformat()
    balance_before = get_internal_balance(connection, tenant_id, item_id)

    source_after = round(float(source_quant["quantity"]) - quantity, 3)
    destination_after = round(float(destination_quant["quantity"]) + quantity, 3)
    connection.execute(
        """
        UPDATE stock_quants
        SET quantity = ?, updated_at = ?
        WHERE tenant_id = ? AND item_id = ? AND location_id = ?
        """,
        (source_after, timestamp, tenant_id, item_id, source_location_id),
    )
    connection.execute(
        """
        UPDATE stock_quants
        SET quantity = ?, updated_at = ?
        WHERE tenant_id = ? AND item_id = ? AND location_id = ?
        """,
        (destination_after, timestamp, tenant_id, item_id, destination_location_id),
    )

    source_internal = source["usage"] == "internal"
    destination_internal = destination["usage"] == "internal"
    if source_internal and not destination_internal:
        quantity_delta = -quantity
    elif destination_internal and not source_internal:
        quantity_delta = quantity
    else:
        quantity_delta = 0

    sync_inventory_item_quantity(connection, tenant_id, item_id)
    balance_after = get_internal_balance(connection, tenant_id, item_id)
    unit_cost = float(item["unit_cost"])
    movement = connection.execute(
        """
        INSERT INTO inventory_movements (
            tenant_id, item_id, quantity_delta, balance_before, balance_after,
            reason, reference, source_location_id, destination_location_id,
            operation_type, state, unit_cost, value_delta, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'done', ?, ?, ?)
        RETURNING *
        """,
        (
            tenant_id,
            item_id,
            round(quantity_delta, 3),
            balance_before,
            balance_after,
            reason,
            reference,
            source_location_id,
            destination_location_id,
            operation_type,
            unit_cost,
            round(quantity_delta * unit_cost, 2),
            timestamp,
        ),
    ).fetchone()
    return row_to_inventory_movement(movement)


def create_stock_transfer(tenant_id: str, transfer: StockTransferCreate) -> list[dict]:
    movements = []
    with get_db_connection() as connection:
        for line in transfer.lines:
            movements.append(
                apply_stock_move(
                    connection,
                    tenant_id,
                    line.item_id,
                    line.quantity,
                    transfer.source_location_id,
                    transfer.destination_location_id,
                    transfer.reason,
                    transfer.reference,
                    "internal",
                )
            )
    return movements


def list_stock_locations(tenant_id: str, include_inactive: bool = False) -> list[dict]:
    with get_db_connection() as connection:
        active_clause = "" if include_inactive else "AND is_active = 1"
        rows = connection.execute(
            f"""
            SELECT * FROM stock_locations
            WHERE tenant_id = ? {active_clause}
            ORDER BY
                CASE usage
                    WHEN 'internal' THEN 0
                    WHEN 'supplier' THEN 1
                    WHEN 'customer' THEN 2
                    WHEN 'inventory' THEN 3
                    WHEN 'scrap' THEN 4
                    ELSE 5
                END,
                name ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_stock_location(row) for row in rows]


def create_stock_location(tenant_id: str, location: StockLocationCreate) -> dict:
    payload = location.model_dump()
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        try:
            connection.execute(
                """
                INSERT INTO stock_locations (
                    tenant_id, id, name, usage, parent_id, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    payload["id"],
                    payload["name"],
                    payload["usage"],
                    payload["parent_id"],
                    1 if payload["is_active"] else 0,
                    timestamp,
                    timestamp,
                ),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Stock location ID already exists") from exc
        row = connection.execute(
            "SELECT * FROM stock_locations WHERE tenant_id = ? AND id = ?",
            (tenant_id, payload["id"]),
        ).fetchone()
    return row_to_stock_location(row)


def list_stock_quants(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT
                quant.*,
                item.name AS item_name,
                location.name AS location_name,
                location.usage AS location_usage
            FROM stock_quants quant
            JOIN inventory_items item
                ON item.tenant_id = quant.tenant_id
                AND item.id = quant.item_id
            JOIN stock_locations location
                ON location.tenant_id = quant.tenant_id
                AND location.id = quant.location_id
            WHERE quant.tenant_id = ?
            ORDER BY location.name ASC, item.name ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_stock_quant(row) for row in rows]


def create_stock_reservation(tenant_id: str, reservation: StockReservationCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        item = connection.execute(
            "SELECT 1 FROM inventory_items WHERE tenant_id = ? AND id = ?",
            (tenant_id, reservation.item_id),
        ).fetchone()
        if item is None:
            raise HTTPException(status_code=404, detail="Inventory item not found")
        get_location(connection, tenant_id, reservation.source_location_id)
        quant = get_or_create_quant(
            connection,
            tenant_id,
            reservation.item_id,
            reservation.source_location_id,
        )
        available_quantity = float(quant["quantity"]) - float(quant["reserved_quantity"])
        if reservation.quantity > available_quantity:
            raise HTTPException(status_code=409, detail="Not enough available stock to reserve")

        new_reserved = round(float(quant["reserved_quantity"]) + reservation.quantity, 3)
        connection.execute(
            """
            UPDATE stock_quants
            SET reserved_quantity = ?, updated_at = ?
            WHERE tenant_id = ? AND item_id = ? AND location_id = ?
            """,
            (
                new_reserved,
                timestamp,
                tenant_id,
                reservation.item_id,
                reservation.source_location_id,
            ),
        )
        row = connection.execute(
            """
            INSERT INTO stock_reservations (
                tenant_id, item_id, location_id, quantity, reference,
                status, expires_at, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
            RETURNING *
            """,
            (
                tenant_id,
                reservation.item_id,
                reservation.source_location_id,
                reservation.quantity,
                reservation.reference,
                reservation.expires_at,
                timestamp,
                timestamp,
            ),
        ).fetchone()
        enriched = connection.execute(
            """
            SELECT reservation.*, item.name AS item_name, location.name AS location_name
            FROM stock_reservations reservation
            JOIN inventory_items item
                ON item.tenant_id = reservation.tenant_id
                AND item.id = reservation.item_id
            JOIN stock_locations location
                ON location.tenant_id = reservation.tenant_id
                AND location.id = reservation.location_id
            WHERE reservation.tenant_id = ? AND reservation.id = ?
            """,
            (tenant_id, row["id"]),
        ).fetchone()
    return row_to_reservation(enriched)


def release_stock_reservation(tenant_id: str, reservation_id: int) -> dict | None:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM stock_reservations WHERE tenant_id = ? AND id = ?",
            (tenant_id, reservation_id),
        ).fetchone()
        if row is None:
            return None
        if row["status"] != "active":
            return row_to_reservation(row)

        quant = get_or_create_quant(connection, tenant_id, row["item_id"], row["location_id"])
        new_reserved = max(0, round(float(quant["reserved_quantity"]) - float(row["quantity"]), 3))
        connection.execute(
            """
            UPDATE stock_quants
            SET reserved_quantity = ?, updated_at = ?
            WHERE tenant_id = ? AND item_id = ? AND location_id = ?
            """,
            (new_reserved, timestamp, tenant_id, row["item_id"], row["location_id"]),
        )
        connection.execute(
            """
            UPDATE stock_reservations
            SET status = 'released', updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (timestamp, tenant_id, reservation_id),
        )
        enriched = connection.execute(
            """
            SELECT reservation.*, item.name AS item_name, location.name AS location_name
            FROM stock_reservations reservation
            JOIN inventory_items item
                ON item.tenant_id = reservation.tenant_id
                AND item.id = reservation.item_id
            JOIN stock_locations location
                ON location.tenant_id = reservation.tenant_id
                AND location.id = reservation.location_id
            WHERE reservation.tenant_id = ? AND reservation.id = ?
            """,
            (tenant_id, reservation_id),
        ).fetchone()
    return row_to_reservation(enriched)


def list_stock_reservations(tenant_id: str, active_only: bool = True) -> list[dict]:
    status_clause = "AND reservation.status = 'active'" if active_only else ""
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            SELECT reservation.*, item.name AS item_name, location.name AS location_name
            FROM stock_reservations reservation
            JOIN inventory_items item
                ON item.tenant_id = reservation.tenant_id
                AND item.id = reservation.item_id
            JOIN stock_locations location
                ON location.tenant_id = reservation.tenant_id
                AND location.id = reservation.location_id
            WHERE reservation.tenant_id = ? {status_clause}
            ORDER BY reservation.created_at DESC, reservation.id DESC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_reservation(row) for row in rows]


ERP_MODULES = {"accounting", "customers", "suppliers", "purchasing", "reports"}


def validate_erp_module(module: str):
    if module not in ERP_MODULES:
        raise HTTPException(status_code=404, detail="ERP module not found")


def list_erp_records(tenant_id: str, module: str, search: str = "") -> list[dict]:
    validate_erp_module(module)
    search_clause = ""
    params: list[Any] = [tenant_id, module]
    if search:
        search_clause = "AND (LOWER(name) LIKE ? OR LOWER(status) LIKE ? OR LOWER(metadata_json) LIKE ?)"
        pattern = f"%{search.lower()}%"
        params.extend([pattern, pattern, pattern])
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            SELECT * FROM erp_records
            WHERE tenant_id = ? AND module = ? {search_clause}
            ORDER BY updated_at DESC, name ASC
            """,
            params,
        ).fetchall()
    return [row_to_erp_record(row) for row in rows]


def get_erp_record(tenant_id: str, module: str, record_id: str) -> dict | None:
    validate_erp_module(module)
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT * FROM erp_records WHERE tenant_id = ? AND module = ? AND id = ?",
            (tenant_id, module, record_id),
        ).fetchone()
    return row_to_erp_record(row) if row else None


def create_erp_record(tenant_id: str, module: str, record: ErpRecordCreate) -> dict:
    validate_erp_module(module)
    timestamp = datetime.now(timezone.utc).isoformat()
    record_id = record.id.strip() or slug_id(record.name)
    with get_db_connection() as connection:
        try:
            connection.execute(
                """
                INSERT INTO erp_records (
                    tenant_id, module, id, name, status, amount, metadata_json, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    module,
                    record_id,
                    record.name,
                    record.status,
                    record.amount,
                    json.dumps(record.metadata),
                    timestamp,
                    timestamp,
                ),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Record ID already exists") from exc
        row = connection.execute(
            "SELECT * FROM erp_records WHERE tenant_id = ? AND module = ? AND id = ?",
            (tenant_id, module, record_id),
        ).fetchone()
    return row_to_erp_record(row)


def update_erp_record(tenant_id: str, module: str, record_id: str, update: ErpRecordUpdate) -> dict | None:
    validate_erp_module(module)
    updates = update.model_dump(exclude_unset=True)
    if not updates:
        return get_erp_record(tenant_id, module, record_id)
    timestamp = datetime.now(timezone.utc).isoformat()
    column_map = {"metadata": "metadata_json"}
    assignments = []
    values: list[Any] = []
    for key, value in updates.items():
        column = column_map.get(key, key)
        assignments.append(f"{column} = ?")
        values.append(json.dumps(value) if key == "metadata" else value)
    assignments.append("updated_at = ?")
    values.append(timestamp)
    values.extend([tenant_id, module, record_id])
    with get_db_connection() as connection:
        cursor = connection.execute(
            f"""
            UPDATE erp_records
            SET {', '.join(assignments)}
            WHERE tenant_id = ? AND module = ? AND id = ?
            """,
            values,
        )
        if cursor.rowcount == 0:
            return None
        row = connection.execute(
            "SELECT * FROM erp_records WHERE tenant_id = ? AND module = ? AND id = ?",
            (tenant_id, module, record_id),
        ).fetchone()
    return row_to_erp_record(row)


def delete_erp_record(tenant_id: str, module: str, record_id: str) -> bool:
    validate_erp_module(module)
    with get_db_connection() as connection:
        cursor = connection.execute(
            "DELETE FROM erp_records WHERE tenant_id = ? AND module = ? AND id = ?",
            (tenant_id, module, record_id),
        )
    return cursor.rowcount > 0


def build_erp_module_report(tenant_id: str, module: str) -> dict:
    records = list_erp_records(tenant_id, module)
    total_amount = round(sum(float(record["amount"]) for record in records), 2)
    status_counts: dict[str, int] = {}
    for record in records:
        status_counts[record["status"]] = status_counts.get(record["status"], 0) + 1
    return {
        "module": module,
        "summary": {
            "record_count": len(records),
            "total_amount": total_amount,
            "active_count": status_counts.get("active", 0),
            "status_counts": status_counts,
        },
        "records": records[:25],
    }


def build_reorder_suggestions(items: list[dict]) -> list[dict]:
    suggestions = []
    for item in items:
        if not item["is_active"]:
            continue
        forecasted = float(item["forecasted_quantity"])
        reorder_point = float(item["reorder_point"])
        par_level = float(item["par_level"])
        reorder_qty = float(item["reorder_qty"])
        if forecasted > reorder_point:
            continue
        target_quantity = par_level if par_level > reorder_point else reorder_point + reorder_qty
        suggested_qty = max(reorder_qty, target_quantity - forecasted)
        suggestions.append(
            {
                "item_id": item["id"],
                "item_name": item["name"],
                "supplier": item["supplier"],
                "unit": item["unit"],
                "forecasted_quantity": round(forecasted, 3),
                "reorder_point": round(reorder_point, 3),
                "suggested_quantity": round(suggested_qty, 3),
                "estimated_cost": round(suggested_qty * float(item["unit_cost"]), 2),
                "urgency": item["status"],
            }
        )
    return sorted(
        suggestions,
        key=lambda item: (0 if item["urgency"] == "critical" else 1, item["supplier"], item["item_name"]),
    )


def get_product_recipe(tenant_id: str, product_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT
                recipe.product_id,
                recipe.inventory_item_id,
                recipe.quantity,
                item.name AS inventory_item_name,
                item.unit,
                item.unit_cost
            FROM product_recipes recipe
            JOIN inventory_items item
                ON item.tenant_id = recipe.tenant_id
                AND item.id = recipe.inventory_item_id
            WHERE recipe.tenant_id = ? AND recipe.product_id = ?
            ORDER BY item.name ASC
            """,
            (tenant_id, product_id),
        ).fetchall()
    return [row_to_recipe_ingredient(row) for row in rows]


def replace_product_recipe(
    tenant_id: str,
    product_id: str,
    ingredients: list[RecipeIngredientUpsert],
) -> list[dict] | None:
    if get_product(tenant_id, product_id) is None:
        return None

    with get_db_connection() as connection:
        for ingredient in ingredients:
            exists = connection.execute(
                "SELECT 1 FROM inventory_items WHERE tenant_id = ? AND id = ?",
                (tenant_id, ingredient.inventory_item_id),
            ).fetchone()
            if exists is None:
                raise HTTPException(
                    status_code=404,
                    detail=f"Inventory item not found: {ingredient.inventory_item_id}",
                )

        connection.execute(
            "DELETE FROM product_recipes WHERE tenant_id = ? AND product_id = ?",
            (tenant_id, product_id),
        )
        connection.executemany(
            """
            INSERT INTO product_recipes (tenant_id, product_id, inventory_item_id, quantity)
            VALUES (?, ?, ?, ?)
            """,
            [
                (tenant_id, product_id, ingredient.inventory_item_id, ingredient.quantity)
                for ingredient in ingredients
            ],
        )

    return get_product_recipe(tenant_id, product_id)


def consume_inventory_for_order(tenant_id: str, order_record: dict):
    with get_db_connection() as connection:
        for order_item in order_record["items"]:
            if order_item.get("is_cancelled"):
                continue
            product_id = order_item.get("product_id")
            if not product_id:
                product_row = connection.execute(
                    """
                    SELECT id FROM products
                    WHERE tenant_id = ? AND name = ?
                    ORDER BY sort_order ASC
                    LIMIT 1
                    """,
                    (tenant_id, order_item.get("name", "")),
                ).fetchone()
                product_id = product_row["id"] if product_row else None
            if not product_id:
                continue

            recipe_rows = connection.execute(
                """
                SELECT inventory_item_id, quantity
                FROM product_recipes
                WHERE tenant_id = ? AND product_id = ?
                """,
                (tenant_id, product_id),
            ).fetchall()
            for recipe_row in recipe_rows:
                quantity = float(recipe_row["quantity"]) * float(order_item.get("qty", 0))
                if quantity:
                    apply_stock_move(
                        connection,
                        tenant_id,
                        recipe_row["inventory_item_id"],
                        quantity,
                        "stock",
                        "customer",
                        "POS order consumption",
                        f"order:{order_record['id']}:product:{product_id}",
                        "delivery",
                    )


def restore_inventory_for_order(tenant_id: str, order_record: dict):
    """Reverse a prior POS consumption before replacing a sent ticket."""
    with get_db_connection() as connection:
        for order_item in order_record["items"]:
            if order_item.get("is_cancelled"):
                continue
            product_id = order_item.get("product_id")
            if not product_id:
                product_row = connection.execute(
                    "SELECT id FROM products WHERE tenant_id = ? AND name = ? ORDER BY sort_order ASC LIMIT 1",
                    (tenant_id, order_item.get("name", "")),
                ).fetchone()
                product_id = product_row["id"] if product_row else None
            if not product_id:
                continue
            recipe_rows = connection.execute(
                "SELECT inventory_item_id, quantity FROM product_recipes WHERE tenant_id = ? AND product_id = ?",
                (tenant_id, product_id),
            ).fetchall()
            for recipe_row in recipe_rows:
                quantity = float(recipe_row["quantity"]) * float(order_item.get("qty", 0))
                if quantity:
                    apply_stock_move(
                        connection, tenant_id, recipe_row["inventory_item_id"], quantity,
                        "customer", "stock", "POS order correction", f"order:{order_record['id']}:product:{product_id}", "return",
                    )


def list_inventory_movements(tenant_id: str, limit: int = 50) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT movement.*, item.name AS item_name
            FROM inventory_movements movement
            LEFT JOIN inventory_items item
                ON item.tenant_id = movement.tenant_id
                AND item.id = movement.item_id
            WHERE movement.tenant_id = ?
            ORDER BY movement.created_at DESC, movement.id DESC
            LIMIT ?
            """,
            (tenant_id, limit),
        ).fetchall()
    return [row_to_inventory_movement(row) for row in rows]


def build_inventory_report(tenant_id: str) -> dict:
    items = list_inventory_items(tenant_id, include_inactive=True)
    active_items = [item for item in items if item["is_active"]]
    low_items = [item for item in active_items if item["status"] in {"low", "critical"}]
    critical_items = [item for item in active_items if item["status"] == "critical"]
    products = list_products(tenant_id, include_inactive=True)

    recipe_coverage = []
    total_recipe_cost = 0.0
    with get_db_connection() as connection:
        for product in products:
            recipe = get_product_recipe(tenant_id, product["id"])
            recipe_cost = round(sum(ingredient["line_cost"] for ingredient in recipe), 2)
            total_recipe_cost += recipe_cost
            recipe_coverage.append(
                {
                    "product_id": product["id"],
                    "product_name": product["name"],
                    "ingredients": len(recipe),
                    "recipe_cost": recipe_cost,
                    "margin": round(float(product["price"]) - recipe_cost, 2),
                    "has_recipe": bool(recipe),
                }
            )

    return {
        "summary": {
            "sku_count": len(active_items),
            "stock_value": round(sum(item["stock_value"] for item in active_items), 2),
            "low_stock_count": len(low_items),
            "critical_count": len(critical_items),
            "recipe_coverage": round(
                100 * len([item for item in recipe_coverage if item["has_recipe"]]) / len(recipe_coverage),
                1,
            )
            if recipe_coverage
            else 0,
            "average_recipe_cost": round(total_recipe_cost / len(recipe_coverage), 2)
            if recipe_coverage
            else 0,
        },
        "items": items,
        "low_stock": low_items,
        "recipes": recipe_coverage,
        "movements": list_inventory_movements(tenant_id, 20),
        "requisitions": list_kitchen_requisitions(tenant_id),
    }


def employee_select_sql() -> str:
    return """
        SELECT
            employee.*,
            department.name AS department_name,
            manager.first_name || ' ' || manager.last_name AS manager_name,
            COUNT(DISTINCT report.id) AS direct_reports,
            COUNT(DISTINCT skill.id) AS skill_count,
            COUNT(DISTINCT document.id) AS document_count
        FROM employees employee
        LEFT JOIN departments department ON department.tenant_id = employee.tenant_id AND department.id = employee.department_id
        LEFT JOIN employees manager ON manager.tenant_id = employee.tenant_id AND manager.id = employee.manager_employee_id
        LEFT JOIN employees report ON report.tenant_id = employee.tenant_id AND report.manager_employee_id = employee.id
        LEFT JOIN employee_skills skill ON skill.tenant_id = employee.tenant_id AND skill.employee_id = employee.id
        LEFT JOIN employee_documents document ON document.tenant_id = employee.tenant_id AND document.employee_id = employee.id
    """


def list_employees(
    tenant_id: str,
    search: str = "",
    department_id: str = "",
    manager_employee_id: str = "",
    employment_status: str = "",
    employment_type: str = "",
    location: str = "",
    include_inactive: bool = False,
) -> list[dict]:
    clauses = ["employee.tenant_id = ?"]
    values: list[Any] = [tenant_id]
    if not include_inactive:
        clauses.append("employee.is_active = 1")
    if search:
        clauses.append(
            """
            (
                employee.first_name || ' ' || employee.last_name LIKE ?
                OR employee.employee_id LIKE ?
                OR employee.employee_number LIKE ?
                OR employee.work_email LIKE ?
                OR employee.position LIKE ?
                OR department.name LIKE ?
                OR manager.first_name || ' ' || manager.last_name LIKE ?
            )
            """
        )
        pattern = f"%{search}%"
        values.extend([pattern] * 7)
    for column, value in [
        ("employee.department_id", department_id),
        ("employee.manager_employee_id", manager_employee_id),
        ("employee.employment_status", employment_status),
        ("employee.employment_type", employment_type),
        ("employee.work_location", location),
    ]:
        if value:
            clauses.append(f"{column} = ?")
            values.append(value)
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            {employee_select_sql()}
            WHERE {" AND ".join(clauses)}
            GROUP BY employee.tenant_id, employee.id, department.name, manager.first_name, manager.last_name
            ORDER BY employee.is_active DESC, department.name ASC, employee.first_name ASC
            """,
            values,
        ).fetchall()
    return [row_to_employee(row) for row in rows]


def get_employee(tenant_id: str, employee_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = connection.execute(
            f"""
            {employee_select_sql()}
            WHERE employee.tenant_id = ? AND employee.id = ?
            GROUP BY employee.tenant_id, employee.id, department.name, manager.first_name, manager.last_name
            """,
            (tenant_id, employee_id),
        ).fetchone()
    return row_to_employee(row) if row else None


def create_employee_record(tenant_id: str, employee: EmployeeCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        try:
            insert_employee_payload(connection, tenant_id, employee.model_dump(), timestamp)
            log_audit(connection, tenant_id, "", "Create Employee", "employees", employee.id, {}, employee.model_dump())
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Employee ID already exists") from exc
    return get_employee(tenant_id, employee.id)


def update_employee_record(tenant_id: str, employee_id: str, employee_update: EmployeeUpdate) -> dict | None:
    existing = get_employee(tenant_id, employee_id)
    if existing is None:
        return None
    updates = employee_update.model_dump(exclude_unset=True)
    if not updates:
        return existing
    json_keys = {"roles": "roles_json", "permissions": "permissions_json"}
    assignments = []
    values = []
    for key, value in updates.items():
        column = json_keys.get(key, key)
        assignments.append(f"{column} = ?")
        if key in json_keys:
            values.append(json.dumps(value or []))
        elif key == "is_active":
            values.append(1 if value else 0)
        else:
            values.append(value)
    assignments.append("updated_at = ?")
    values.append(datetime.now(timezone.utc).isoformat())
    values.extend([tenant_id, employee_id])
    with get_db_connection() as connection:
        connection.execute(
            f"UPDATE employees SET {', '.join(assignments)} WHERE tenant_id = ? AND id = ?",
            values,
        )
        log_audit(connection, tenant_id, "", "Edit Employee", "employees", employee_id, existing, updates)
    return get_employee(tenant_id, employee_id)


def list_departments(tenant_id: str, include_inactive: bool = False) -> list[dict]:
    active_clause = "" if include_inactive else "AND department.is_active = 1"
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            SELECT department.*, manager.first_name || ' ' || manager.last_name AS manager_name, COUNT(employee.id) AS employee_count
            FROM departments department
            LEFT JOIN employees manager ON manager.tenant_id = department.tenant_id AND manager.id = department.manager_employee_id
            LEFT JOIN employees employee ON employee.tenant_id = department.tenant_id AND employee.department_id = department.id AND employee.is_active = 1
            WHERE department.tenant_id = ? {active_clause}
            GROUP BY department.tenant_id, department.id
            ORDER BY department.parent_id ASC, department.name ASC
            """,
            (tenant_id,),
        ).fetchall()
    return [row_to_department(row) for row in rows]


def create_department_record(tenant_id: str, department: DepartmentCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    payload = department.model_dump()
    with get_db_connection() as connection:
        try:
            connection.execute(
                """
                INSERT INTO departments (
                    tenant_id, id, name, code, parent_id, manager_employee_id,
                    description, is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    payload["id"],
                    payload["name"],
                    payload["code"],
                    payload["parent_id"],
                    payload["manager_employee_id"],
                    payload["description"],
                    1 if payload["is_active"] else 0,
                    timestamp,
                    timestamp,
                ),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Department ID already exists") from exc
    return next(item for item in list_departments(tenant_id, True) if item["id"] == payload["id"])


def update_department_record(tenant_id: str, department_id: str, department_update: DepartmentUpdate) -> dict | None:
    if not any(item["id"] == department_id for item in list_departments(tenant_id, True)):
        return None
    updates = department_update.model_dump(exclude_unset=True)
    if not updates:
        return next(item for item in list_departments(tenant_id, True) if item["id"] == department_id)
    assignments = []
    values = []
    for key, value in updates.items():
        assignments.append(f"{key} = ?")
        values.append(1 if key == "is_active" and value else 0 if key == "is_active" else value)
    assignments.append("updated_at = ?")
    values.append(datetime.now(timezone.utc).isoformat())
    values.extend([tenant_id, department_id])
    with get_db_connection() as connection:
        connection.execute(
            f"UPDATE departments SET {', '.join(assignments)} WHERE tenant_id = ? AND id = ?",
            values,
        )
    return next(item for item in list_departments(tenant_id, True) if item["id"] == department_id)


def build_department_tree(departments: list[dict]) -> list[dict]:
    nodes = [{**department, "children": []} for department in departments]
    by_id = {node["id"]: node for node in nodes}
    roots = []
    for node in nodes:
        parent = by_id.get(node["parent_id"])
        if parent:
            parent["children"].append(node)
        else:
            roots.append(node)
    return roots


def list_employee_skills(tenant_id: str, employee_id: str = "") -> list[dict]:
    clauses = ["tenant_id = ?"]
    values: list[Any] = [tenant_id]
    if employee_id:
        clauses.append("employee_id = ?")
        values.append(employee_id)
    with get_db_connection() as connection:
        rows = connection.execute(
            f"SELECT * FROM employee_skills WHERE {' AND '.join(clauses)} ORDER BY category ASC, skill_name ASC",
            values,
        ).fetchall()
    return [row_to_employee_skill(row) for row in rows]


def create_employee_skill_record(tenant_id: str, skill: EmployeeSkillCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = insert_employee_skill(connection, tenant_id, skill, timestamp)
    return row_to_employee_skill(row)


def list_employee_documents(tenant_id: str, employee_id: str = "") -> list[dict]:
    clauses = ["tenant_id = ?"]
    values: list[Any] = [tenant_id]
    if employee_id:
        clauses.append("employee_id = ?")
        values.append(employee_id)
    with get_db_connection() as connection:
        rows = connection.execute(
            f"SELECT * FROM employee_documents WHERE {' AND '.join(clauses)} ORDER BY uploaded_at DESC, id DESC",
            values,
        ).fetchall()
    return [row_to_employee_document(row) for row in rows]


def create_employee_document_record(tenant_id: str, document: EmployeeDocumentCreate) -> dict:
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = insert_employee_document(connection, tenant_id, document, timestamp)
    return row_to_employee_document(row)


def create_access_token(tenant_id: str, user_id: str) -> str:
    expires_at = int((datetime.now(timezone.utc) + timedelta(hours=TOKEN_TTL_HOURS)).timestamp())
    payload = json.dumps({"tenant_id": tenant_id, "user_id": user_id, "exp": expires_at}, separators=(",", ":"))
    payload_b64 = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("utf-8").rstrip("=")
    signature = hmac.new(AUTH_SECRET.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload_b64}.{signature}"


def decode_access_token(token: str) -> dict:
    try:
        payload_b64, signature = token.split(".", 1)
        expected = hmac.new(AUTH_SECRET.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            raise ValueError("Bad signature")
        padded = payload_b64 + "=" * (-len(payload_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("utf-8")).decode("utf-8"))
        if int(payload["exp"]) < int(datetime.now(timezone.utc).timestamp()):
            raise ValueError("Expired token")
        return payload
    except (ValueError, KeyError, json.JSONDecodeError):
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def get_bearer_token(authorization: str = "") -> str:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing authorization header")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Invalid authorization header")
    return token


def permission_rank(scope_name: str) -> int:
    return {"SELF": 1, "TEAM": 2, "DEPARTMENT": 3, "BRANCH": 4, "COMPANY": 5, "ALL": 6}.get(scope_name, 0)


def get_user_access(connection: sqlite3.Connection, tenant_id: str, user_id: str) -> dict:
    role_rows = connection.execute(
        """
        SELECT role.*
        FROM user_roles user_role
        JOIN roles role ON role.tenant_id = user_role.tenant_id AND role.id = user_role.role_id
        WHERE user_role.tenant_id = ? AND user_role.user_id = ?
        ORDER BY role.level DESC, role.name ASC
        """,
        (tenant_id, user_id),
    ).fetchall()
    permission_rows = connection.execute(
        """
        SELECT DISTINCT permission.code
        FROM user_roles user_role
        JOIN role_permissions role_permission
            ON role_permission.tenant_id = user_role.tenant_id
            AND role_permission.role_id = user_role.role_id
        JOIN permissions permission
            ON permission.tenant_id = role_permission.tenant_id
            AND permission.id = role_permission.permission_id
        WHERE user_role.tenant_id = ? AND user_role.user_id = ?
        ORDER BY permission.code ASC
        """,
        (tenant_id, user_id),
    ).fetchall()
    scope_rows = connection.execute(
        """
        SELECT DISTINCT scope.name
        FROM user_roles user_role
        JOIN role_scopes role_scope
            ON role_scope.tenant_id = user_role.tenant_id
            AND role_scope.role_id = user_role.role_id
        JOIN data_scopes scope
            ON scope.tenant_id = role_scope.tenant_id
            AND scope.id = role_scope.scope_id
        WHERE user_role.tenant_id = ? AND user_role.user_id = ?
        ORDER BY scope.name ASC
        """,
        (tenant_id, user_id),
    ).fetchall()
    roles = [row_to_role(row) for row in role_rows]
    permissions = [row["code"] for row in permission_rows]
    scopes = [row["name"] for row in scope_rows]
    highest_scope = max(scopes, key=permission_rank) if scopes else "SELF"
    return {"roles": roles, "permissions": permissions, "scopes": scopes, "scope": highest_scope}


def get_user_row(connection: sqlite3.Connection, tenant_id: str, user_id: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT app_user.*, employee.first_name || ' ' || employee.last_name AS employee_name
        FROM users app_user
        LEFT JOIN employees employee ON employee.tenant_id = app_user.tenant_id AND employee.id = app_user.employee_id
        WHERE app_user.tenant_id = ? AND app_user.id = ?
        """,
        (tenant_id, user_id),
    ).fetchone()


def attendance_now() -> datetime:
    return datetime.now(BUSINESS_TIMEZONE)


ATTENDANCE_EXEMPT_EMPLOYEE_IDS = {"cafe-emp-023", "cafe-emp-024"}


def attendance_is_exempt(employee_id: str | None) -> bool:
    return str(employee_id or "") in ATTENDANCE_EXEMPT_EMPLOYEE_IDS


def employee_schedule_status(employee: dict, local_time: datetime) -> tuple[str, int]:
    """Return attendance status and minutes late using the employee schedule."""
    rest_days = {str(day).strip().lower() for day in (employee.get("weekly_rest_days") or [])}
    weekday_name = local_time.strftime("%A").lower()
    if weekday_name in rest_days:
        return "Day off", 0
    start_value = str(employee.get("shift_start_time") or "09:00").strip()
    try:
        start_time = datetime.strptime(start_value, "%H:%M").time()
    except ValueError:
        start_time = datetime.strptime("09:00", "%H:%M").time()
    scheduled = local_time.replace(hour=start_time.hour, minute=start_time.minute, second=0, microsecond=0)
    late_minutes = max(0, int((local_time - scheduled).total_seconds() // 60))
    return ("Late" if late_minutes >= 15 else "Present"), late_minutes


def record_pin_attendance(tenant_id: str, user: dict) -> dict | None:
    """Clock an employee in once per Addis Ababa business day after a valid PIN login."""
    employee_id = str(user.get("employee_id") or "")
    if not employee_id or attendance_is_exempt(employee_id):
        return None
    now = attendance_now()
    attendance_date = now.date().isoformat()
    timestamp = now.isoformat()
    with get_db_connection() as connection:
        employee_row = connection.execute(
            "SELECT * FROM employees WHERE tenant_id = ? AND id = ?",
            (tenant_id, employee_id),
        ).fetchone()
        employee = row_to_employee(employee_row) if employee_row else {"shift_start_time": "09:00", "weekly_rest_days": []}
        attendance_status, late_minutes = employee_schedule_status(employee, now)
        connection.execute(
            """
            INSERT INTO attendance_records (
                tenant_id, employee_id, user_id, attendance_date, clock_in_at,
                attendance_status, late_minutes, source, note, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pin', '', ?, ?)
            ON CONFLICT(tenant_id, employee_id, attendance_date) DO UPDATE SET
                updated_at = excluded.updated_at
            """,
            (tenant_id, employee_id, user["id"], attendance_date, timestamp, attendance_status, late_minutes, timestamp, timestamp),
        )
        row = connection.execute(
            "SELECT * FROM attendance_records WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ?",
            (tenant_id, employee_id, attendance_date),
        ).fetchone()
    return dict(row) if row else None


def has_active_attendance(tenant_id: str, employee_id: str) -> bool:
    if not employee_id or attendance_is_exempt(employee_id):
        return True
    with get_db_connection() as connection:
        row = connection.execute(
            "SELECT 1 FROM attendance_records WHERE tenant_id = ? AND employee_id = ? AND attendance_date = ?",
            (tenant_id, employee_id, attendance_now().date().isoformat()),
        ).fetchone()
    return row is not None


def get_attendance_report(tenant_id: str, attendance_date: str = "", period: str = "daily") -> dict:
    business_date = attendance_date or attendance_now().date().isoformat()
    period = period if period in {"daily", "weekly", "monthly"} else "daily"
    selected = datetime.fromisoformat(business_date).date()
    if period == "weekly":
        start_date, end_date = selected - timedelta(days=selected.weekday()), selected
    elif period == "monthly":
        start_date, end_date = selected.replace(day=1), selected
    else:
        start_date = end_date = selected
    employees = [
        employee for employee in list_employees(tenant_id, include_inactive=False)
        if not attendance_is_exempt(employee.get("id"))
    ]
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM attendance_records WHERE tenant_id = ? AND attendance_date BETWEEN ? AND ? ORDER BY clock_in_at ASC",
            (tenant_id, start_date.isoformat(), end_date.isoformat()),
        ).fetchall()
    by_employee = {}
    for row in rows:
        by_employee.setdefault(row["employee_id"], []).append(row)
    records = []
    for employee in employees:
        attendance_rows = by_employee.get(employee["id"], [])
        attendance = attendance_rows[-1] if attendance_rows else None
        scheduled_status, _ = employee_schedule_status(employee, datetime.combine(selected, datetime.min.time(), tzinfo=BUSINESS_TIMEZONE))
        fallback_status = "Day off" if scheduled_status == "Day off" else "Absent"
        records.append({
            "employee_id": employee["id"],
            "employee_number": employee["employee_id"],
            "employee_name": employee["full_name"],
            "position": employee["position"],
            "department": employee["department_name"],
            "status": (attendance["attendance_status"] if attendance and "attendance_status" in attendance.keys() else fallback_status),
            "clock_in_at": attendance["clock_in_at"] if attendance else "",
            "days_present": len(attendance_rows),
            "late_minutes": int(attendance["late_minutes"] or 0) if attendance and "late_minutes" in attendance.keys() else 0,
            "profile_photo": employee.get("profile_photo", ""),
        })
    return {
        "business_date": business_date,
        "period": period,
        "from_date": start_date.isoformat(),
        "to_date": end_date.isoformat(),
        "timezone": "Africa/Addis_Ababa",
        "summary": {"employee_count": len(records), "present_count": sum(1 for item in records if item["status"] == "Present"), "late_count": sum(1 for item in records if item["status"] == "Late"), "absent_count": sum(1 for item in records if item["status"] == "Absent"), "day_off_count": sum(1 for item in records if item["status"] == "Day off"), "attendance_days": len({row["attendance_date"] for row in rows})},
        "records": records,
    }


def enrich_user(connection: sqlite3.Connection, tenant_id: str, row: sqlite3.Row) -> dict:
    access = get_user_access(connection, tenant_id, row["id"])
    user = row_to_user(row)
    user.update(
        {
            "roles": [role["name"] for role in access["roles"]],
            "role_ids": [role["id"] for role in access["roles"]],
            "permissions": access["permissions"],
            "scopes": access["scopes"],
            "access_scope": access["scope"],
            "attendance_active": has_active_attendance(tenant_id, row["employee_id"]),
        }
    )
    return user


def list_users(tenant_id: str, include_inactive: bool = True) -> list[dict]:
    active_clause = "" if include_inactive else "AND app_user.is_active = 1"
    with get_db_connection() as connection:
        rows = connection.execute(
            f"""
            SELECT app_user.*, employee.first_name || ' ' || employee.last_name AS employee_name
            FROM users app_user
            LEFT JOIN employees employee ON employee.tenant_id = app_user.tenant_id AND employee.id = app_user.employee_id
            WHERE app_user.tenant_id = ? {active_clause}
            ORDER BY app_user.is_active DESC, app_user.username ASC
            """,
            (tenant_id,),
        ).fetchall()
        return [enrich_user(connection, tenant_id, row) for row in rows]


def get_user(tenant_id: str, user_id: str) -> dict | None:
    with get_db_connection() as connection:
        row = get_user_row(connection, tenant_id, user_id)
        return enrich_user(connection, tenant_id, row) if row else None


def create_user_record(tenant_id: str, user: UserCreate, actor_user_id: str = "") -> dict:
    payload = user.model_dump()
    user_id = slug_id(payload["username"])
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        if payload["employee_id"]:
            employee_exists = connection.execute(
                "SELECT 1 FROM employees WHERE tenant_id = ? AND id = ?",
                (tenant_id, payload["employee_id"]),
            ).fetchone()
            if employee_exists is None:
                raise HTTPException(status_code=404, detail="Employee not found")
        try:
            issued_pin = generate_unique_pin(connection, tenant_id)
            connection.execute(
                """
                INSERT INTO users (
                    tenant_id, id, username, email, password_hash, pin_hash, pin_lookup, pin_ciphertext, pin_created_at, employee_id,
                    is_active, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    tenant_id,
                    user_id,
                    payload["username"],
                    payload["email"],
                    hash_password(issued_pin),
                    pin_lookup(issued_pin),
                    encrypt_pin(issued_pin),
                    timestamp,
                    payload["employee_id"],
                    1 if payload["is_active"] else 0,
                    timestamp,
                    timestamp,
                ),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Username already exists") from exc
        if payload["employee_id"]:
            sync_employee_security_fields(connection, tenant_id, payload["employee_id"], user_id)
        log_audit(connection, tenant_id, actor_user_id, "Create User", "users", user_id, {}, {"username": payload["username"], "employee_id": payload["employee_id"]})
    created = get_user(tenant_id, user_id)
    return {**created, "issued_pin": issued_pin}


def update_user_record(tenant_id: str, user_id: str, user_update: UserUpdate, actor_user_id: str = "") -> dict | None:
    existing = get_user(tenant_id, user_id)
    if existing is None:
        return None
    updates = user_update.model_dump(exclude_unset=True)
    if not updates:
        return existing
    assignments = []
    values = []
    for key, value in updates.items():
        assignments.append(f"{key} = ?")
        values.append(1 if key == "is_active" and value else 0 if key == "is_active" else value)
    assignments.append("updated_at = ?")
    values.append(datetime.now(timezone.utc).isoformat())
    values.extend([tenant_id, user_id])
    with get_db_connection() as connection:
        connection.execute(f"UPDATE users SET {', '.join(assignments)} WHERE tenant_id = ? AND id = ?", values)
        if "employee_id" in updates and updates["employee_id"]:
            sync_employee_security_fields(connection, tenant_id, updates["employee_id"], user_id)
        log_audit(connection, tenant_id, actor_user_id, "Update User", "users", user_id, existing, updates)
    return get_user(tenant_id, user_id)


def reset_user_pin(tenant_id: str, user_id: str, requested_pin: str | None = None, actor_user_id: str = "") -> dict | None:
    if get_user(tenant_id, user_id) is None:
        return None
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        pin = requested_pin or generate_unique_pin(connection, tenant_id)
        if pin in MASTER_PIN_VALUES:
            raise HTTPException(status_code=400, detail="This PIN is reserved for emergency administrator access")
        duplicate = connection.execute(
            "SELECT 1 FROM users WHERE tenant_id = ? AND pin_lookup = ? AND id != ?",
            (tenant_id, pin_lookup(pin), user_id),
        ).fetchone()
        if duplicate:
            raise HTTPException(status_code=409, detail="PIN is already assigned to another user")
        connection.execute(
            """
            UPDATE users
            SET pin_hash = ?, pin_lookup = ?, pin_ciphertext = ?, pin_created_at = ?, pin_failed_attempts = 0,
                pin_locked_until = '', updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (hash_password(pin), pin_lookup(pin), encrypt_pin(pin), timestamp, timestamp, tenant_id, user_id),
        )
        log_audit(connection, tenant_id, actor_user_id, "Reset PIN", "users", user_id)
    reset = get_user(tenant_id, user_id)
    return {**reset, "issued_pin": pin}


def deactivate_user(tenant_id: str, user_id: str, actor_user_id: str = "") -> dict | None:
    return update_user_record(tenant_id, user_id, UserUpdate(is_active=False), actor_user_id)


def list_roles(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        roles = connection.execute("SELECT * FROM roles WHERE tenant_id = ? ORDER BY level ASC, name ASC", (tenant_id,)).fetchall()
        result = []
        for role in roles:
            permissions = connection.execute(
                """
                SELECT permission.code FROM role_permissions role_permission
                JOIN permissions permission ON permission.tenant_id = role_permission.tenant_id AND permission.id = role_permission.permission_id
                WHERE role_permission.tenant_id = ? AND role_permission.role_id = ?
                ORDER BY permission.code ASC
                """,
                (tenant_id, role["id"]),
            ).fetchall()
            scopes = connection.execute(
                """
                SELECT scope.name FROM role_scopes role_scope
                JOIN data_scopes scope ON scope.tenant_id = role_scope.tenant_id AND scope.id = role_scope.scope_id
                WHERE role_scope.tenant_id = ? AND role_scope.role_id = ?
                ORDER BY scope.name ASC
                """,
                (tenant_id, role["id"]),
            ).fetchall()
            role_payload = row_to_role(role)
            role_payload["permissions"] = [row["code"] for row in permissions]
            role_payload["scopes"] = [row["name"] for row in scopes]
            result.append(role_payload)
    return result


def get_role(tenant_id: str, role_id: str) -> dict | None:
    return next((role for role in list_roles(tenant_id) if role["id"] == role_id), None)


def create_role_record(tenant_id: str, role: RoleCreate) -> dict:
    role_id = slug_id(role.name)
    with get_db_connection() as connection:
        try:
            connection.execute(
                "INSERT INTO roles (tenant_id, id, name, description, level) VALUES (?, ?, ?, ?, ?)",
                (tenant_id, role_id, role.name, role.description, role.level),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Role already exists") from exc
    return get_role(tenant_id, role_id)


def update_role_record(tenant_id: str, role_id: str, role_update: RoleUpdate) -> dict | None:
    if get_role(tenant_id, role_id) is None:
        return None
    updates = role_update.model_dump(exclude_unset=True)
    if not updates:
        return get_role(tenant_id, role_id)
    assignments = []
    values = []
    for key, value in updates.items():
        assignments.append(f"{key} = ?")
        values.append(value)
    values.extend([tenant_id, role_id])
    with get_db_connection() as connection:
        connection.execute(f"UPDATE roles SET {', '.join(assignments)} WHERE tenant_id = ? AND id = ?", values)
    return get_role(tenant_id, role_id)


def list_permissions(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute("SELECT * FROM permissions WHERE tenant_id = ? ORDER BY module ASC, code ASC", (tenant_id,)).fetchall()
    return [row_to_permission(row) for row in rows]


def create_permission_record(tenant_id: str, permission: PermissionCreate) -> dict:
    permission_id = slug_id(permission.code.replace("*", "all"))
    with get_db_connection() as connection:
        try:
            row = connection.execute(
                """
                INSERT INTO permissions (tenant_id, id, code, name, module)
                VALUES (?, ?, ?, ?, ?)
                RETURNING *
                """,
                (tenant_id, permission_id, permission.code, permission.name, permission.module),
            ).fetchone()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Permission already exists") from exc
    return row_to_permission(row)


def list_data_scopes(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM data_scopes WHERE tenant_id = ? ORDER BY CASE name WHEN 'SELF' THEN 1 WHEN 'TEAM' THEN 2 WHEN 'DEPARTMENT' THEN 3 WHEN 'BRANCH' THEN 4 WHEN 'COMPANY' THEN 5 WHEN 'ALL' THEN 6 ELSE 99 END",
            (tenant_id,),
        ).fetchall()
    return [row_to_scope(row) for row in rows]


def assign_user_role(tenant_id: str, assignment: UserRoleAssignment, actor_user_id: str = "") -> dict:
    with get_db_connection() as connection:
        user = get_user_row(connection, tenant_id, assignment.user_id)
        role = connection.execute("SELECT * FROM roles WHERE tenant_id = ? AND id = ?", (tenant_id, assignment.role_id)).fetchone()
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        if role is None:
            raise HTTPException(status_code=404, detail="Role not found")
        connection.execute(
            """
            INSERT INTO user_roles (tenant_id, user_id, role_id)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, user_id, role_id) DO NOTHING
            """,
            (tenant_id, assignment.user_id, assignment.role_id),
        )
        if user["employee_id"]:
            sync_employee_security_fields(connection, tenant_id, user["employee_id"], assignment.user_id)
        log_audit(connection, tenant_id, actor_user_id, "Assign Role", "users", assignment.user_id, {}, {"role_id": assignment.role_id})
    return get_user(tenant_id, assignment.user_id)


def remove_user_role(tenant_id: str, assignment: UserRoleAssignment, actor_user_id: str = "") -> dict:
    with get_db_connection() as connection:
        user = get_user_row(connection, tenant_id, assignment.user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        connection.execute(
            "DELETE FROM user_roles WHERE tenant_id = ? AND user_id = ? AND role_id = ?",
            (tenant_id, assignment.user_id, assignment.role_id),
        )
        if user["employee_id"]:
            sync_employee_security_fields(connection, tenant_id, user["employee_id"], assignment.user_id)
        log_audit(connection, tenant_id, actor_user_id, "Remove Role", "users", assignment.user_id, {"role_id": assignment.role_id}, {})
    return get_user(tenant_id, assignment.user_id)


def assign_role_permission(tenant_id: str, assignment: RolePermissionAssignment) -> dict:
    with get_db_connection() as connection:
        connection.execute(
            """
            INSERT INTO role_permissions (tenant_id, role_id, permission_id)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, role_id, permission_id) DO NOTHING
            """,
            (tenant_id, assignment.role_id, assignment.permission_id),
        )
    role = get_role(tenant_id, assignment.role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return role


def remove_role_permission(tenant_id: str, assignment: RolePermissionAssignment) -> dict:
    with get_db_connection() as connection:
        connection.execute(
            "DELETE FROM role_permissions WHERE tenant_id = ? AND role_id = ? AND permission_id = ?",
            (tenant_id, assignment.role_id, assignment.permission_id),
        )
    role = get_role(tenant_id, assignment.role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return role


def sync_employee_security_fields(connection: sqlite3.Connection, tenant_id: str, employee_id: str, user_id: str):
    access = get_user_access(connection, tenant_id, user_id)
    role_names = [role["name"] for role in access["roles"]]
    connection.execute(
        """
        UPDATE employees
        SET linked_user_account = ?, roles_json = ?, permissions_json = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ?
        """,
        (
            user_id,
            json.dumps(role_names),
            json.dumps(access["permissions"]),
            datetime.now(timezone.utc).isoformat(),
            tenant_id,
            employee_id,
        ),
    )


def log_audit(
    connection: sqlite3.Connection,
    tenant_id: str,
    user_id: str,
    action: str,
    entity: str,
    entity_id: str = "",
    old_values: dict | None = None,
    new_values: dict | None = None,
):
    connection.execute(
        """
        INSERT INTO audit_logs (
            tenant_id, user_id, action, entity, entity_id,
            timestamp, old_values, new_values
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            tenant_id,
            user_id or "",
            action,
            entity,
            entity_id or "",
            datetime.now(timezone.utc).isoformat(),
            json.dumps(old_values or {}),
            json.dumps(new_values or {}),
        ),
    )


def authenticate_pin(tenant_id: str, credentials: PinLoginRequest) -> dict:
    with get_db_connection() as connection:
        is_master_pin = any(hmac.compare_digest(credentials.pin, master_pin) for master_pin in MASTER_PIN_VALUES)
        if is_master_pin:
            row = connection.execute(
                "SELECT * FROM users WHERE tenant_id = ? AND id = 'admin' AND is_active = 1",
                (tenant_id,),
            ).fetchone()
            if row is None:
                raise HTTPException(status_code=401, detail="Emergency access is unavailable")
            user = enrich_user(connection, tenant_id, row)
            log_audit(connection, tenant_id, row["id"], "Master PIN Login", "auth", row["id"])
        else:
            # Normal staff PINs are unique per tenant. The login screen remains anonymous;
            # identity is resolved here and never needs to be exposed at the terminal.
            row = connection.execute(
                "SELECT * FROM users WHERE tenant_id = ? AND pin_lookup = ? AND is_active = 1",
                (tenant_id, pin_lookup(credentials.pin)),
            ).fetchone()
            if row is None or not row["is_active"]:
                raise HTTPException(status_code=401, detail="Invalid PIN")
            locked_until = row["pin_locked_until"] or ""
            if locked_until:
                try:
                    if datetime.fromisoformat(locked_until) > datetime.now(timezone.utc):
                        raise HTTPException(status_code=429, detail="PIN is temporarily locked. Ask a manager to reset it.")
                except ValueError:
                    pass
            if not row["pin_hash"] or not verify_password(credentials.pin, row["pin_hash"]):
                failures = int(row["pin_failed_attempts"] or 0) + 1
                lock_until = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat() if failures >= 5 else ""
                connection.execute(
                    "UPDATE users SET pin_failed_attempts = ?, pin_locked_until = ?, updated_at = ? WHERE tenant_id = ? AND id = ?",
                    (0 if lock_until else failures, lock_until, datetime.now(timezone.utc).isoformat(), tenant_id, row["id"]),
                )
                raise HTTPException(status_code=401, detail="Invalid PIN")
            connection.execute(
                "UPDATE users SET pin_failed_attempts = 0, pin_locked_until = '', updated_at = ? WHERE tenant_id = ? AND id = ?",
                (datetime.now(timezone.utc).isoformat(), tenant_id, row["id"]),
            )
            user = enrich_user(connection, tenant_id, get_user_row(connection, tenant_id, row["id"]))
            log_audit(connection, tenant_id, row["id"], "PIN Login", "auth", row["id"])
        token = create_access_token(tenant_id, row["id"])
    attendance = record_pin_attendance(tenant_id, user)
    if attendance:
        user["attendance_active"] = True
        user["clock_in_at"] = attendance["clock_in_at"]
    return {"access_token": token, "token_type": "bearer", "user": user}


def get_current_user_from_header(tenant_id: str, authorization: str = "") -> dict:
    payload = decode_access_token(get_bearer_token(authorization))
    if payload["tenant_id"] != tenant_id:
        raise HTTPException(status_code=401, detail="Token tenant mismatch")
    user = get_user(tenant_id, payload["user_id"])
    if user is None or not user["is_active"]:
        raise HTTPException(status_code=401, detail="User not active")
    if user.get("employee_id") and not user.get("attendance_active"):
        raise HTTPException(status_code=403, detail="Clock in with your four-digit PIN to activate today's access")
    return user


@app.middleware("http")
async def require_api_login(request: Request, call_next):
    # A browser sends an unauthenticated CORS preflight before the real
    # authenticated request.  Let CORSMiddleware answer it; enforce the token
    # on the following request that actually changes or reads protected data.
    if request.method == "OPTIONS":
        return await call_next(request)
    if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/auth/"):
        parts = request.url.path.strip("/").split("/")
        tenant_id = next((part for part in parts[1:] if part.startswith("tenant_")), "tenant_001")
        try:
            user = get_current_user_from_header(tenant_id, request.headers.get("authorization", ""))
            # Operational terminals receive only the small API surface needed to
            # take restaurant orders.  All ERP, employee, inventory, reporting,
            # and security routes are management-only, even if a staff member
            # manually enters an internal URL.
            path = request.url.path
            management = bool(set(user.get("roles", [])) & {"SYSTEM_ADMIN", "DEPARTMENT_MANAGER"}) or "*" in set(user.get("permissions", []))
            if not management and path.startswith((
                "/api/inventory/", "/api/employees/", "/api/security/", "/api/users/",
                "/api/roles/", "/api/permissions/", "/api/data-scopes/", "/api/modules/",
            )):
                return JSONResponse(status_code=403, content={"detail": "This workspace is restricted to management"})
        except HTTPException as exc:
            return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
    return await call_next(request)


def require_permission(user: dict, permission: str):
    permissions = set(user.get("permissions", []))
    if "*" not in permissions and permission not in permissions:
        raise HTTPException(status_code=403, detail=f"Permission required: {permission}")


def require_role(user: dict, role_name: str):
    if role_name not in set(user.get("roles", [])):
        raise HTTPException(status_code=403, detail=f"Role required: {role_name}")


def require_pos_register_control(tenant_id: str, authorization: str) -> dict:
    user = get_current_user_from_header(tenant_id, authorization)
    roles = set(user.get("roles", []))
    if not roles.intersection({"CASHIER", "DEPARTMENT_MANAGER", "SYSTEM_ADMIN"}) and "*" not in set(user.get("permissions", [])):
        raise HTTPException(status_code=403, detail="Only a cashier or administrator can control the register")
    return user


def require_pos_service_user(tenant_id: str, authorization: str) -> dict:
    user = get_current_user_from_header(tenant_id, authorization)
    roles = set(user.get("roles", []))
    if not roles.intersection({"WAITER", "CASHIER", "DEPARTMENT_MANAGER", "SYSTEM_ADMIN"}) and "*" not in set(user.get("permissions", [])):
        raise HTTPException(status_code=403, detail="Restaurant service access is required")
    return user


def require_kitchen_user(tenant_id: str, authorization: str) -> dict:
    """Allow only explicitly assigned kitchen staff or management on the KDS."""
    user = get_current_user_from_header(tenant_id, authorization)
    roles = set(user.get("roles", []))
    permissions = set(user.get("permissions", []))
    if not roles.intersection({"KITCHEN", "DEPARTMENT_MANAGER", "SYSTEM_ADMIN"}) and not permissions.intersection({"*", "kds.view", "kds.update"}):
        raise HTTPException(status_code=403, detail="Kitchen display access is required")
    return user


def is_waiter_only_user(user: dict) -> bool:
    roles = set(user.get("roles", []))
    return "WAITER" in roles and not roles.intersection({"CASHIER", "DEPARTMENT_MANAGER", "SYSTEM_ADMIN"})


def service_worker_order_names(user: dict) -> set[str]:
    """All names by which a service worker's own ticket may have been stored."""
    employee_name = str(user.get("employee_name") or "").strip()
    username = str(user.get("username") or "").strip()
    return {value for value in {
        employee_name, first_name(employee_name), username, first_name(username)
    } if value}


def require_pos_reporting_user(tenant_id: str, authorization: str) -> dict:
    user = get_current_user_from_header(tenant_id, authorization)
    roles = set(user.get("roles", []))
    if not roles.intersection({"DEPARTMENT_MANAGER", "SYSTEM_ADMIN"}) and "*" not in set(user.get("permissions", [])):
        raise HTTPException(status_code=403, detail="POS reporting is restricted to management")
    return user


def require_system_admin_user(tenant_id: str, authorization: str) -> dict:
    """Protect PIN issuance and security administration at the API boundary."""
    user = get_current_user_from_header(tenant_id, authorization)
    if not user_has_admin_clearance(user):
        raise HTTPException(status_code=403, detail="System administrator clearance is required")
    return user


def get_data_scope(user: dict) -> str:
    return user.get("access_scope") or "SELF"


def filter_employee_queryset(employees: list[dict], current_user: dict) -> list[dict]:
    scope = get_data_scope(current_user)
    employee_id = current_user.get("employee_id", "")
    if scope == "ALL" or "*" in current_user.get("permissions", []):
        return employees
    current_employee = next((employee for employee in employees if employee["id"] == employee_id), None)
    if scope == "SELF":
        return [employee for employee in employees if employee["id"] == employee_id]
    if scope == "TEAM":
        return [employee for employee in employees if employee["id"] == employee_id or employee["manager_employee_id"] == employee_id]
    if scope == "DEPARTMENT" and current_employee:
        return [employee for employee in employees if employee["department_id"] == current_employee["department_id"]]
    if scope == "BRANCH" and current_employee:
        return [employee for employee in employees if employee["branch"] == current_employee["branch"]]
    if scope == "COMPANY" and current_employee:
        return [employee for employee in employees if employee["company"] == current_employee["company"]]
    return []


def create_user_from_employee(tenant_id: str, employee_id: str, payload: EmployeeUserCreate, actor_user_id: str = "") -> dict:
    employee = get_employee(tenant_id, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    username = payload.username or slug_id(employee["work_email"].split("@")[0] if employee["work_email"] else employee["full_name"])
    email = payload.email or employee["work_email"]
    user = create_user_record(
        tenant_id,
        UserCreate(username=username, email=email, employee_id=employee_id),
        actor_user_id,
    )
    issued_pin = user.get("issued_pin", "")
    for role_id in payload.role_ids:
        user = assign_user_role(tenant_id, UserRoleAssignment(user_id=user["id"], role_id=role_id), actor_user_id)
    # Role assignment refreshes the user record; retain the one-time PIN that
    # was generated at account creation so an administrator can hand it over.
    return {**user, "issued_pin": issued_pin}


def get_security_dashboard(tenant_id: str) -> dict:
    users = list_users(tenant_id, include_inactive=True)
    roles = list_roles(tenant_id)
    permissions = list_permissions(tenant_id)
    scopes = list_data_scopes(tenant_id)
    employees = list_employees(tenant_id, include_inactive=True)
    linked_employee_ids = {user["employee_id"] for user in users if user["employee_id"]}
    with get_db_connection() as connection:
        audit_rows = connection.execute(
            "SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY timestamp DESC, id DESC LIMIT 25",
            (tenant_id,),
        ).fetchall()
    return {
        "summary": {
            "user_count": len(users),
            "active_user_count": len([user for user in users if user["is_active"]]),
            "role_count": len(roles),
            "permission_count": len(permissions),
            "scope_count": len(scopes),
            "linked_employee_count": len(linked_employee_ids),
            "unlinked_employee_count": len([employee for employee in employees if employee["id"] not in linked_employee_ids]),
        },
        "users": users,
        "roles": roles,
        "permissions": permissions,
        "scopes": scopes,
        "employees": employees,
        "audit_logs": [row_to_audit_log(row) for row in audit_rows],
    }


def get_employee_report(tenant_id: str) -> dict:
    employees = list_employees(tenant_id, include_inactive=True)
    departments = list_departments(tenant_id, include_inactive=True)
    active_employees = [employee for employee in employees if employee["is_active"] and employee["employment_status"] != "Terminated"]
    managers = [employee for employee in employees if employee["direct_reports"] > 0]
    status_counts: dict[str, int] = {}
    type_counts: dict[str, int] = {}
    location_counts: dict[str, int] = {}
    for employee in employees:
        status_counts[employee["employment_status"]] = status_counts.get(employee["employment_status"], 0) + 1
        type_counts[employee["employment_type"]] = type_counts.get(employee["employment_type"], 0) + 1
        location = employee["work_location"] or "Unassigned"
        location_counts[location] = location_counts.get(location, 0) + 1
    return {
        "summary": {
            "employee_count": len(employees),
            "active_count": len(active_employees),
            "inactive_count": len(employees) - len(active_employees),
            "department_count": len([department for department in departments if department["is_active"]]),
            "manager_count": len(managers),
            "document_count": sum(employee["document_count"] for employee in employees),
            "skill_count": sum(employee["skill_count"] for employee in employees),
        },
        "status_counts": status_counts,
        "employment_type_counts": type_counts,
        "location_counts": location_counts,
        "departments": departments,
        "department_tree": build_department_tree(departments),
        "employees": employees,
        "managers": managers,
    }


def get_team_structure(tenant_id: str, manager_employee_id: str = "") -> dict:
    employees = list_employees(tenant_id, include_inactive=True)
    by_manager: dict[str, list[dict]] = {}
    by_id = {employee["id"]: employee for employee in employees}
    for employee in employees:
        by_manager.setdefault(employee["manager_employee_id"], []).append(employee)

    def build_node(employee: dict) -> dict:
        return {**employee, "reports": [build_node(report) for report in by_manager.get(employee["id"], [])]}

    if manager_employee_id:
        manager = by_id.get(manager_employee_id)
        if manager is None:
            raise HTTPException(status_code=404, detail="Manager not found")
        roots = [build_node(manager)]
    else:
        roots = [build_node(employee) for employee in by_manager.get("", [])]
    return {"structure": roots}


def get_settings(tenant_id: str) -> dict:
    settings = DEFAULT_SETTINGS.copy()
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT key, value_json FROM settings WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchall()

    for row in rows:
        settings[row["key"]] = json.loads(row["value_json"])
    return settings


def save_settings(tenant_id: str, settings: TenantSettings) -> dict:
    settings_payload = settings.model_dump()
    with get_db_connection() as connection:
        connection.executemany(
            """
            INSERT INTO settings (tenant_id, key, value_json)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, key) DO UPDATE SET
                value_json = excluded.value_json
            """,
            [
                (tenant_id, key, json.dumps(value))
                for key, value in settings_payload.items()
            ],
        )
    return settings_payload


def calculate_order_total(order: dict) -> float:
    total = 0.0
    for item in order["items"]:
        if item.get("is_cancelled"):
            continue
        price = float(item.get("price", 0))
        qty = float(item.get("qty", 0))
        discount = float(item.get("discount", 0))
        total += price * qty * (1 - discount / 100)
    order_discount = float(order.get("order_discount", 0) or 0)
    service_charge_rate = float(order.get("service_charge_rate", 0) or 0)
    if order_discount:
        total *= (1 - order_discount / 100)
    if service_charge_rate:
        total *= (1 + service_charge_rate / 100)
    return round(total, 2)


SALE_ORDER_STATUSES = {
    OrderStatus.queued.value,
    OrderStatus.preparing.value,
    OrderStatus.ready.value,
    OrderStatus.completed.value,
}
VOID_ORDER_STATUSES = {OrderStatus.cancelled.value, OrderStatus.refunded.value}


def group_order_tickets_by_service(orders: list[dict], all_orders: list[dict] | None = None) -> list[dict]:
    """Group linked kitchen tickets into one customer/table service order."""
    source = all_orders if all_orders is not None else orders
    by_id = {int(order["id"]): order for order in source}
    grouped: dict[int, list[dict]] = {}
    for order in orders:
        cursor = order
        seen = {int(order["id"])}
        while True:
            parent_id = (cursor.get("metadata") or {}).get("parent_order_id")
            try:
                parent_id = int(parent_id) if parent_id is not None else None
            except (TypeError, ValueError):
                parent_id = None
            parent = by_id.get(parent_id) if parent_id is not None and parent_id not in seen else None
            if parent is None:
                break
            cursor = parent
            seen.add(int(cursor["id"]))
        grouped.setdefault(int(cursor["id"]), []).append(order)

    result = []
    for root_id, tickets in grouped.items():
        tickets.sort(key=lambda order: (str(order.get("created_at") or ""), int(order["id"])))
        root = by_id.get(root_id) or tickets[0]
        live_tickets = [ticket for ticket in tickets if ticket.get("status") not in VOID_ORDER_STATUSES | {OrderStatus.archived.value}]
        state_tickets = live_tickets or tickets
        latest = state_tickets[-1]
        result.append({"root_id": root_id, "root": root, "tickets": tickets, "live_tickets": live_tickets, "latest": latest})
    return result


def service_order_report_view(group: dict) -> dict:
    """Build the one-row reporting view while preserving raw tickets for KDS."""
    root = group["root"]
    tickets = group["tickets"]
    sale_tickets = [ticket for ticket in tickets if ticket.get("status") in SALE_ORDER_STATUSES]
    latest = group["latest"]
    return {
        **root,
        "id": root["id"],
        "session_ticket_number": root.get("session_ticket_number") or root.get("id"),
        "ticket_count": len(tickets),
        "ticket_ids": [ticket["id"] for ticket in tickets],
        "items": [item for ticket in sale_tickets for item in ticket.get("items", [])],
        "status": latest.get("status", root.get("status", "")),
        "created_at": tickets[0].get("created_at") or root.get("created_at", ""),
        "updated_at": latest.get("updated_at") or latest.get("created_at") or root.get("updated_at", ""),
        "total": round(sum(calculate_order_total(ticket) for ticket in sale_tickets), 2),
    }


def normalize_pos_payment_method(method: str) -> str:
    value = (method or "").lower()
    if "visa" in value or "mastercard" in value or "card" in value:
        return "Card"
    if "cbe" in value or "bank" in value or "digital" in value or "tele" in value:
        return "Bank"
    return "Cash"


def calculate_session_expected_cash(
    tenant_id: str,
    session: dict,
    orders: list[dict] | None = None,
    payments_by_order: dict[int, list[dict]] | None = None,
    movements: list[dict] | None = None,
) -> float:
    if orders is None:
        orders = list_stored_orders(tenant_id, str(session["id"]))
    if payments_by_order is None:
        payments_by_order = list_order_payments_for_orders(tenant_id, [order["id"] for order in orders])
    cash_sales = sum(
        payment["amount"]
        for order in orders
        for payment in payments_by_order.get(int(order["id"]), [])
        if payment["status"] in {"authorized", "captured"} and normalize_pos_payment_method(payment["method"]) == "Cash"
    )
    movements = movements if movements is not None else list_pos_cash_movements(tenant_id, session["id"])
    cash_movements = sum(movement["amount"] for movement in movements)
    return round(float(session["opening_balance"]) + cash_sales + cash_movements, 2)


def build_pos_session_report(tenant_id: str, session_id: str, allow_snapshot: bool = True) -> dict:
    session = get_pos_session(tenant_id, session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="POS session not found")
    if allow_snapshot and session["status"] == PosSessionStatus.closed.value:
        locked_report = get_locked_pos_session_report(tenant_id, session_id)
        if locked_report is not None:
            table_names = {str(table["id"]): str(table["name"]) for table in list_restaurant_tables(tenant_id)}
            for key in ("orders", "recent_orders"):
                for order in locked_report.get(key, []):
                    table_number = str(order.get("table_number") or "")
                    order["table_name"] = "Walk-in" if table_number in {"", "Walk-in", "99"} else table_names.get(table_number, table_number)
            return locked_report

    orders = list_stored_orders(tenant_id, session_id)
    payments_by_order = list_order_payments_for_orders(tenant_id, [order["id"] for order in orders])
    movements = list_pos_cash_movements(tenant_id, session_id)
    counted_statuses = SALE_ORDER_STATUSES
    void_statuses = VOID_ORDER_STATUSES
    void_orders = [order for order in orders if order["status"] in void_statuses]
    service_groups = group_order_tickets_by_service(orders)
    sale_groups = [group for group in service_groups if any(ticket["status"] in counted_statuses for ticket in group["tickets"])]
    void_groups = [group for group in service_groups if group["tickets"] and all(ticket["status"] in void_statuses for ticket in group["tickets"])]

    # Payment reporting must use the payment ledger, never the order's initial
    # suggested method. A table order may be opened as Cash then settled by
    # Telebirr, CBE Birr, a card, or multiple payment methods.
    payment_totals = {"Cash": 0.0, "Card": 0.0, "Bank": 0.0, "Unrecorded": 0.0}
    payment_method_totals: dict[str, float] = {}
    item_totals: dict[str, dict[str, Any]] = {}
    category_totals: dict[str, float] = {}
    waiter_totals: dict[str, dict[str, Any]] = {}
    creator_totals: dict[str, dict[str, Any]] = {}
    payment_processor_totals: dict[str, dict[str, Any]] = {}
    status_counts = {status.value: 0 for status in OrderStatus}

    for order in orders:
        order_total = calculate_order_total(order)
        if order["status"] not in counted_statuses:
            continue

        paid_total = 0.0
        for payment in payments_by_order.get(int(order["id"]), []):
            if payment["status"] not in {"authorized", "captured"}:
                continue
            amount = float(payment["amount"])
            paid_total += amount
            payment_method = normalize_pos_payment_method(payment["method"])
            payment_totals[payment_method] = round(payment_totals.get(payment_method, 0) + amount, 2)
            display_method = canonical_payment_method_name(payment.get("method", "")) or "Unrecorded"
            payment_method_totals[display_method] = round(payment_method_totals.get(display_method, 0) + amount, 2)
            processor = payment.get("processed_by_user_id") or "Unattributed"
            payment_processor_totals.setdefault(processor, {"user_id": processor, "employee_id": payment.get("processed_by_employee_id", ""), "role": payment.get("processed_by_role", ""), "payments": 0, "amount": 0.0, "_event_ids": set()})
            payment_processor_totals[processor]["_event_ids"].add(cashier_handoff_event_key(payment))
            payment_processor_totals[processor]["amount"] = round(payment_processor_totals[processor]["amount"] + amount, 2)
        outstanding = max(0.0, round(order_total - paid_total, 2))
        if outstanding:
            payment_totals["Unrecorded"] = round(payment_totals["Unrecorded"] + outstanding, 2)

        for item in order["items"]:
            if item.get("is_cancelled"):
                continue
            name = item.get("name") or "Unnamed item"
            qty = float(item.get("qty", 0))
            line_total = round(float(item.get("price", 0)) * qty * (1 - float(item.get("discount", 0)) / 100), 2)
            item_totals.setdefault(name, {"name": name, "qty": 0.0, "revenue": 0.0})
            item_totals[name]["qty"] = round(item_totals[name]["qty"] + qty, 2)
            item_totals[name]["revenue"] = round(item_totals[name]["revenue"] + line_total, 2)
            category = item.get("category_label") or item.get("category") or "Uncategorised"
            category_totals[category] = round(category_totals.get(category, 0) + line_total, 2)

    for group in service_groups:
        status = str(group["latest"].get("status") or "")
        status_counts[status] = status_counts.get(status, 0) + 1
    for group in sale_groups:
        root = group["root"]
        group_total = sum(calculate_order_total(ticket) for ticket in group["tickets"] if ticket["status"] in counted_statuses)
        waiter_name = root.get("waiter_name") or "Unassigned"
        waiter_totals.setdefault(waiter_name, {"name": waiter_name, "orders": 0, "revenue": 0.0})
        waiter_totals[waiter_name]["orders"] += 1
        waiter_totals[waiter_name]["revenue"] = round(waiter_totals[waiter_name]["revenue"] + group_total, 2)
        creator = root.get("created_by_user_id") or "Unattributed"
        creator_totals.setdefault(creator, {"user_id": creator, "employee_id": root.get("created_by_employee_id", ""), "role": root.get("created_by_role", ""), "orders": 0, "revenue": 0.0})
        creator_totals[creator]["orders"] += 1
        creator_totals[creator]["revenue"] = round(creator_totals[creator]["revenue"] + group_total, 2)
    for record in payment_processor_totals.values():
        record["payments"] = len(record.pop("_event_ids"))

    cash_movements_total = round(sum(movement["amount"] for movement in movements), 2)
    opening_cash = round(float(session["opening_balance"]), 2)
    cash_sales = round(payment_totals.get("Cash", 0), 2)
    expected_cash = calculate_session_expected_cash(tenant_id, session, orders, payments_by_order, movements)
    counted_cash = round(float(session["counted_cash"]), 2)
    discrepancy = round(counted_cash - expected_cash, 2) if session["status"] == PosSessionStatus.closed.value else round(float(session["discrepancy"]), 2)
    revenue = round(sum(payment_totals.values()), 2)
    ticket_count = len(sale_groups)

    return {
        "session": session,
        "orders": orders,
        "cash_movements": movements,
        "summary": {
            "revenue": revenue,
            "total_tickets": ticket_count,
            "average_ticket": round(revenue / ticket_count, 2) if ticket_count else 0,
            "voided_total": round(sum(calculate_order_total(order) for order in void_orders), 2),
            "voided_tickets": len(void_groups),
        },
        "cash_control": {
            "opening_cash": opening_cash,
            "cash_sales": cash_sales,
            "cash_movements": cash_movements_total,
            "expected_cash": expected_cash,
            "counted_cash": counted_cash,
            "discrepancy": discrepancy,
        },
        "payment_totals": {key: round(value, 2) for key, value in payment_totals.items()},
        "payment_method_totals": {key: round(value, 2) for key, value in sorted(payment_method_totals.items())},
        "status_counts": status_counts,
        "top_items": sorted(item_totals.values(), key=lambda item: item["revenue"], reverse=True)[:12],
        "category_totals": [{"category": key, "revenue": value} for key, value in sorted(category_totals.items())],
        "waiter_totals": sorted(waiter_totals.values(), key=lambda item: item["revenue"], reverse=True),
        "creator_totals": sorted(creator_totals.values(), key=lambda item: item["revenue"], reverse=True),
        "payment_processor_totals": sorted(payment_processor_totals.values(), key=lambda item: item["amount"], reverse=True),
    }


def build_pos_report(tenant_id: str, business_date: str = "", period: str = "", from_date: str = "", to_date: str = "") -> dict:
    orders = list_stored_orders(tenant_id)
    all_orders = orders
    if from_date or to_date:
        start_date = datetime.fromisoformat(from_date or to_date).date()
        end_date = datetime.fromisoformat(to_date or from_date).date()
    elif period or business_date:
        current_date = attendance_now().date()
        if period == "weekly":
            start_date, end_date = current_date - timedelta(days=current_date.weekday()), current_date
        elif period == "monthly":
            start_date, end_date = current_date.replace(day=1), current_date
        else:
            target_date = current_date.isoformat() if business_date in {"", "today"} or period == "daily" else business_date
            start_date = end_date = datetime.fromisoformat(target_date).date()
    else:
        start_date = end_date = None

    if start_date is not None and end_date is not None:
        filtered_orders = []
        for order in orders:
            try:
                order_date = datetime.fromisoformat(str(order["created_at"]).replace("Z", "+00:00")).astimezone(BUSINESS_TIMEZONE).date()
            except (KeyError, TypeError, ValueError):
                continue
            if start_date <= order_date <= end_date:
                filtered_orders.append(order)
        orders = filtered_orders
    payments_by_order = list_order_payments_for_orders(tenant_id, [order["id"] for order in orders])
    service_groups = group_order_tickets_by_service(orders, all_orders)
    active_groups = [group for group in service_groups if any(ticket["status"] != OrderStatus.archived.value for ticket in group["tickets"])]
    # A sent ticket is a sale even while the kitchen is still preparing it.
    # Drafts remain excluded, but queued/preparing orders must not disappear
    # from the live POS revenue and waiter reports until KDS changes status.
    counted_sales_orders = [order for order in orders if order["status"] in SALE_ORDER_STATUSES]
    sale_groups = [group for group in service_groups if any(ticket["status"] in SALE_ORDER_STATUSES for ticket in group["tickets"])]
    completed_groups = [
        group for group in sale_groups
        if all(ticket["status"] == OrderStatus.completed.value for ticket in group["tickets"] if ticket["status"] in SALE_ORDER_STATUSES)
    ]

    revenue = round(sum(calculate_order_total(order) for order in counted_sales_orders), 2)
    total_tickets = len(sale_groups)
    average_ticket = round(revenue / total_tickets, 2) if total_tickets else 0

    status_counts = {status.value: 0 for status in OrderStatus}
    for group in service_groups:
        status = str(group["latest"].get("status") or "")
        status_counts[status] = status_counts.get(status, 0) + 1

    item_totals: dict[str, dict] = {}
    hourly_sales: dict[str, dict] = {}
    creator_totals: dict[str, dict] = {}
    waiter_totals: dict[str, dict] = {}
    payment_totals: dict[str, float] = {}
    payment_method_totals: dict[str, float] = {}
    unpaid_total = 0.0
    for order in counted_sales_orders:
        order_total = calculate_order_total(order)
        paid_total = 0.0
        order_payments = payments_by_order.get(int(order["id"]), [])
        for payment in order_payments:
            if payment.get("status") not in {"authorized", "captured"}:
                continue
            amount = float(payment.get("amount", 0))
            paid_total += amount
            normalized_method = normalize_pos_payment_method(payment.get("method", ""))
            payment_totals[normalized_method] = round(payment_totals.get(normalized_method, 0) + amount, 2)
            method = payment.get("method") or "Unrecorded"
            payment_method_totals[method] = round(payment_method_totals.get(method, 0) + amount, 2)
        unpaid_total = round(unpaid_total + max(0.0, order_total - paid_total), 2)
        for item in order["items"]:
            if item.get("is_cancelled"):
                continue
            name = item["name"]
            qty = float(item.get("qty", 0))
            item_total = float(item.get("price", 0)) * qty * (1 - float(item.get("discount", 0)) / 100)
            if name not in item_totals:
                item_totals[name] = {"name": name, "qty": 0, "revenue": 0}
            item_totals[name]["qty"] = round(item_totals[name]["qty"] + qty, 2)
            item_totals[name]["revenue"] = round(item_totals[name]["revenue"] + item_total, 2)

    for group in sale_groups:
        root = group["root"]
        group_sale_tickets = [ticket for ticket in group["tickets"] if ticket["status"] in SALE_ORDER_STATUSES]
        group_total = sum(calculate_order_total(ticket) for ticket in group_sale_tickets)
        first_ticket = group["tickets"][0]
        created_at = datetime.fromisoformat(str(first_ticket["created_at"]).replace("Z", "+00:00"))
        hour_key = created_at.strftime("%H:00")
        hourly = hourly_sales.setdefault(hour_key, {"hour": hour_key, "orders": 0, "revenue": 0.0})
        hourly["orders"] += 1
        hourly["revenue"] = round(hourly["revenue"] + group_total, 2)

        creator = root.get("created_by_user_id") or "Unattributed"
        creator_totals.setdefault(creator, {"user_id": creator, "employee_id": root.get("created_by_employee_id", ""), "role": root.get("created_by_role", ""), "orders": 0, "revenue": 0.0})
        creator_totals[creator]["orders"] += 1
        creator_totals[creator]["revenue"] = round(creator_totals[creator]["revenue"] + group_total, 2)
        waiter = root.get("waiter_name") or "Unassigned"
        waiter_totals.setdefault(waiter, {"name": waiter, "orders": 0, "revenue": 0.0, "tips": 0.0})
        waiter_totals[waiter]["orders"] += 1
        waiter_totals[waiter]["revenue"] = round(waiter_totals[waiter]["revenue"] + group_total, 2)
        tip_by_event: dict[str, float] = {}
        for ticket in group["tickets"]:
            for payment in payments_by_order.get(int(ticket["id"]), []):
                if payment.get("status") not in {"authorized", "captured"}:
                    continue
                event_id = cashier_handoff_event_key(payment)
                event_tip = float((payment.get("metadata") or {}).get("tip_amount", 0) or 0)
                tip_by_event[event_id] = max(tip_by_event.get(event_id, 0.0), event_tip)
        waiter_totals[waiter]["tips"] = round(waiter_totals[waiter]["tips"] + sum(tip_by_event.values()), 2)

    report_order_groups = [service_order_report_view(group) for group in service_groups]
    recent_order_groups = sorted(report_order_groups, key=lambda order: (str(order.get("created_at") or ""), int(order.get("id") or 0)), reverse=True)[:10]

    return {
        "summary": {
            "revenue": revenue,
            "total_tickets": total_tickets,
            "average_ticket": average_ticket,
            "open_tickets": len(active_groups),
            "completed_tickets": len(completed_groups),
        },
        "status_counts": status_counts,
        "top_items": sorted(item_totals.values(), key=lambda item: item["revenue"], reverse=True)[:8],
        "hourly_sales": sorted(hourly_sales.values(), key=lambda item: item["hour"]),
        "recent_orders": recent_order_groups,
        "orders": report_order_groups,
        "business_date": business_date or "all",
        "business_period": period or ("range" if from_date or to_date else ("daily" if business_date else "all")),
        "payment_totals": payment_totals,
        "payment_method_totals": payment_method_totals,
        "unpaid_total": unpaid_total,
        "creator_totals": sorted(creator_totals.values(), key=lambda item: item["revenue"], reverse=True),
        "waiter_totals": sorted(waiter_totals.values(), key=lambda item: item["revenue"], reverse=True),
    }


def cashier_handoff_event_key(payment: dict) -> str:
    metadata = payment.get("metadata") or {}
    event_id = str(metadata.get("payment_event_id") or "")
    reference = str(payment.get("reference") or "")
    if not event_id and re.match(r"^payment-.+-\d+$", reference):
        event_id = re.sub(r"-\d+$", "", reference)
    return event_id or f"payment-row-{payment.get('id')}"


def build_cashier_waiter_collection(tenant_id: str, session_id: str) -> dict:
    """Return only the waiter collection view needed by an active cashier."""
    orders = list_stored_orders(tenant_id, session_id)
    payments_by_order = list_order_payments_for_orders(tenant_id, [order["id"] for order in orders])
    sale_statuses = SALE_ORDER_STATUSES
    service_group_by_ticket = {
        int(ticket["id"]): group
        for group in group_order_tickets_by_service(orders)
        for ticket in group["tickets"]
    }
    totals: dict[str, dict[str, Any]] = {}
    for order in orders:
        if order.get("status") not in sale_statuses:
            continue
        service_group = service_group_by_ticket.get(int(order["id"]))
        service_root = service_group["root"] if service_group else order
        service_order_id = int(service_root["id"])
        waiter = first_name(service_root.get("waiter_name") or "Unassigned")
        record = totals.setdefault(waiter, {"name": waiter, "orders": 0, "order_total": 0.0, "paid": 0.0, "verified": 0.0, "pending_verification": 0.0, "unpaid": 0.0, "outstanding": 0.0, "pending_payments": [], "_payment_events": {}, "_service_order_ids": set()})
        order_total = calculate_order_total(order)
        payments = [payment for payment in payments_by_order.get(int(order["id"]), []) if payment.get("status") in {"authorized", "captured"}]
        waiter_processed_payments = [
            payment for payment in payments
            if "WAITER" in str(payment.get("processed_by_role") or "").upper()
        ]
        paid = sum(float(payment.get("amount", 0)) for payment in payments)
        verified = sum(float(payment.get("amount", 0)) for payment in payments if payment.get("verification_status") == "verified")
        if service_order_id not in record["_service_order_ids"]:
            record["_service_order_ids"].add(service_order_id)
            record["orders"] += 1
        record["order_total"] = round(record["order_total"] + order_total, 2)
        record["paid"] = round(record["paid"] + paid, 2)
        record["verified"] = round(record["verified"] + verified, 2)
        record["pending_verification"] = round(record["pending_verification"] + max(0.0, paid - verified), 2)
        record["unpaid"] = round(record["unpaid"] + max(0.0, order_total - paid), 2)
        record["outstanding"] = round(record["pending_verification"] + record["unpaid"], 2)
        for payment in waiter_processed_payments:
            metadata = payment.get("metadata") or {}
            event_id = cashier_handoff_event_key(payment)
            event = record["_payment_events"].setdefault(event_id, {
                "id": int(payment.get("id") or 0), "payment_event_id": event_id, "payment_ids": [],
                "amount": 0.0, "method": payment.get("method", ""), "received_amount": float(metadata.get("received_amount", 0) or 0),
                "tip_amount": float(metadata.get("tip_amount", 0) or 0), "ticket_numbers": [], "table_numbers": [],
                "order_total": 0.0, "created_at": payment.get("created_at", ""), "handoff_statuses": [],
                "cashier_received_amount": 0.0, "_order_totals": {},
            })
            payment_id = int(payment.get("id") or 0)
            event["id"] = min(event["id"], payment_id) if event["id"] else payment_id
            event["payment_ids"].append(payment_id)
            event["amount"] += float(payment.get("amount", 0) or 0)
            if "received_amount" in metadata:
                event["received_amount"] = max(event["received_amount"], float(metadata.get("received_amount") or 0))
            else:
                event["received_amount"] += float(payment.get("amount", 0) or 0)
            event["tip_amount"] = max(event["tip_amount"], float(metadata.get("tip_amount", 0) or 0))
            ticket = str(order.get("session_ticket_number") or order.get("id"))
            table = str(order.get("table_name") or order.get("table_number") or "Walk-in")
            if ticket not in event["ticket_numbers"]:
                event["ticket_numbers"].append(ticket)
            if table not in event["table_numbers"]:
                event["table_numbers"].append(table)
            event["_order_totals"][int(order["id"])] = order_total
            event["created_at"] = max(event["created_at"], str(payment.get("created_at", "")))
            event["handoff_statuses"].append(str(payment.get("cashier_handoff_status", "pending")))
            event["cashier_received_amount"] += float(payment.get("cashier_received_amount", 0) or 0)
    for record in totals.values():
        record.pop("_service_order_ids", None)
        for event in record.pop("_payment_events").values():
            event["amount"] = round(event["amount"], 2)
            event["received_amount"] = round(event["received_amount"] or event["amount"], 2)
            event["tip_amount"] = round(event["tip_amount"], 2)
            event["order_total"] = round(sum(event.pop("_order_totals").values()), 2)
            event["cashier_received_amount"] = round(event["cashier_received_amount"], 2)
            ticket_numbers = event.pop("ticket_numbers")
            event["ticket_label"] = ("Order #" if len(ticket_numbers) == 1 else "Orders ") + " + ".join(f"#{ticket}" for ticket in ticket_numbers)
            event["table"] = ", ".join(event.pop("table_numbers"))
            handoff_statuses = event.pop("handoff_statuses")
            event["handoff_status"] = "received" if handoff_statuses and all(status == "received" for status in handoff_statuses) else "pending"
            record["pending_payments"].append(event)
        record["pending_payments"].sort(key=lambda item: (item.get("created_at", ""), int(item.get("id", 0))), reverse=True)
    return {"session_id": session_id, "waiters": sorted(totals.values(), key=lambda item: item["outstanding"], reverse=True)}




@app.websocket("/ws/kds/{tenant_id}")
async def kds_websocket_endpoint(websocket: WebSocket, tenant_id: str, access_token: str = Query(default="")):
    try:
        require_kitchen_user(tenant_id, f"Bearer {access_token}")
    except HTTPException:
        await websocket.close(code=1008)
        return
    await kds_hub.connect(tenant_id, websocket)
    try:
        while True:
            # The server is authoritative for status changes. KDS clients only
            # receive broadcast events; status updates use the authenticated API.
            await websocket.receive_text()
    except WebSocketDisconnect:
        kds_hub.disconnect(tenant_id, websocket)


@app.websocket("/ws/pos/{tenant_id}")
async def pos_websocket_endpoint(websocket: WebSocket, tenant_id: str, access_token: str = Query(default="")):
    """POS terminals receive order status events but never change KDS tickets here."""
    try:
        require_pos_service_user(tenant_id, f"Bearer {access_token}")
    except HTTPException:
        await websocket.close(code=1008)
        return
    await pos_hub.connect(tenant_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pos_hub.disconnect(tenant_id, websocket)


def kitchen_order_payload(order: dict, tenant_id: str = "") -> dict:
    """Return the preparation data required by an authenticated kitchen display."""
    table_number = order.get("table_number", "")
    table_name = "Walk-in Customer" if str(table_number) in {"", "Walk-in", "99"} else str(table_number)
    if tenant_id and table_name != "Walk-in Customer":
        table = next((item for item in list_restaurant_tables(tenant_id) if str(item.get("id")) == str(table_number)), None)
        table_name = str((table or {}).get("name") or table_number)
    kitchen_items = []
    for item_index, item in enumerate(order.get("items", [])):
        if item.get("is_cancelled"):
            continue
        product = None
        if tenant_id and item.get("product_id") and (not item.get("category") or not item.get("category_label")):
            product = get_product(tenant_id, str(item["product_id"]))
        category = str(item.get("category") or (product or {}).get("category") or "")
        category_label = str(item.get("category_label") or (product or {}).get("category_label") or category)
        kitchen_item = {
            "kds_item_index": item_index,
            "product_id": item.get("product_id"),
            "name": item.get("name", ""), "qty": item.get("qty", 0), "recipe": item.get("recipe", ""),
            "status": item.get("status", "queued"), "entry_source": item.get("entry_source", "C"),
            "responsible_waiter": first_name(item.get("responsible_waiter") or order.get("waiter_name", "")),
            "note": item.get("note", ""), "routing": item.get("routing", "kds"),
            "category": category,
            "category_label": category_label,
        }
        kitchen_item["display_category"] = kitchen_display_category(kitchen_item)
        kitchen_item["display_category_label"] = KDS_DISPLAY_CATEGORY_LABELS[kitchen_item["display_category"]]
        kitchen_items.append(kitchen_item)
    return {
        "id": order["id"],
        "session_ticket_number": order.get("session_ticket_number", 0),
        "table_number": table_number,
        "table_name": table_name,
        "tab_label": order.get("tab_label") or order.get("metadata", {}).get("tab_label", ""),
        "waiter_name": first_name(order.get("waiter_name", "")),
        "guest_count": order.get("guest_count", 0),
        "status": order.get("status", "queued"),
        "ticket_type": order.get("metadata", {}).get("ticket_type", "original"),
        "parent_order_id": order.get("metadata", {}).get("parent_order_id"),
        "notes": order.get("notes", ""),
        "kitchen_station": order.get("kitchen_station", "Main Kitchen"),
        "created_at": order.get("created_at", ""),
        "updated_at": order.get("updated_at", ""),
        "items": kitchen_items,
    }


@app.get("/api/kds/{tenant_id}/orders")
async def kitchen_orders(tenant_id: str, authorization: str = Header(default="")):
    require_kitchen_user(tenant_id, authorization)
    active_session = get_active_pos_session(tenant_id)
    # KDS is an operational view of the current register only. Historical
    # tickets remain untouched in orders/reports and are deliberately excluded
    # when the register is closed or a new session starts.
    orders = list_stored_orders(tenant_id) if active_session else []
    if active_session:
        orders = [order for order in orders if str(order.get("session_id")) == str(active_session["id"])]
    # Drafts reserve a table but have not been sent to the kitchen. They must
    # never appear as queued tickets on the operational display.
    orders = [order for order in orders if order.get("status") != OrderStatus.draft.value]
    orders = [order for order in orders if order.get("status") not in {OrderStatus.cancelled.value, OrderStatus.refunded.value, OrderStatus.archived.value}]
    return {"orders": [kitchen_order_payload(order, tenant_id) for order in orders]}


@app.patch("/api/kds/{tenant_id}/orders/{order_id}/status")
@synchronized_pos_mutation
async def kitchen_order_status(tenant_id: str, order_id: int, status_update: OrderStatusUpdate, authorization: str = Header(default="")):
    user = require_kitchen_user(tenant_id, authorization)
    before = get_stored_order(tenant_id, order_id)
    if before is None:
        raise HTTPException(status_code=404, detail="Order not found")
    require_order_session_active(tenant_id, before)
    validate_kds_status_transition(before, status_update.status)
    order_record = set_stored_order_status(tenant_id, order_id, status_update.status)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")
    with get_db_connection() as connection:
        log_audit(
            connection, tenant_id, user["id"], "Kitchen Status Update", "orders", str(order_id),
            {"status": before.get("status", "") if before else ""}, {"status": order_record["status"]},
        )
    payload = kitchen_order_payload(order_record, tenant_id)
    await broadcast_order_event(tenant_id, {"event": "ORDER_STATUS_UPDATED", "data": payload})
    return {"status": "success", "order": payload}


@app.post("/api/auth/{tenant_id}/pin-login")
async def pin_login(tenant_id: str, credentials: PinLoginRequest):
    return authenticate_pin(tenant_id, credentials)


@app.post("/api/auth/{tenant_id}/logout")
async def logout(tenant_id: str, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    with get_db_connection() as connection:
        log_audit(connection, tenant_id, current_user["id"], "Logout", "auth", current_user["id"])
    return {"status": "success"}


@app.get("/api/auth/{tenant_id}/me")
async def current_user(tenant_id: str, authorization: str = Header(default="")):
    return {"user": get_current_user_from_header(tenant_id, authorization)}


@app.get("/api/attendance/{tenant_id}/report")
async def attendance_report(
    tenant_id: str,
    attendance_date: str = Query(default=""),
    period: str = Query(default="daily"),
    authorization: str = Header(default=""),
):
    require_system_admin_user(tenant_id, authorization)
    return get_attendance_report(tenant_id, attendance_date, period)


@app.post("/auth/pin-login")
async def pin_login_default_tenant(credentials: PinLoginRequest):
    return authenticate_pin("tenant_001", credentials)


@app.post("/auth/logout")
async def logout_default_tenant(authorization: str = Header(default="")):
    return await logout("tenant_001", authorization)


@app.get("/auth/me")
async def current_user_default_tenant(authorization: str = Header(default="")):
    return await current_user("tenant_001", authorization)


@app.get("/api/security/{tenant_id}/dashboard")
async def security_dashboard(tenant_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return get_security_dashboard(tenant_id)


@app.get("/api/users/{tenant_id}")
async def get_users(tenant_id: str, include_inactive: bool = Query(default=True), authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"users": list_users(tenant_id, include_inactive)}


@app.post("/api/users/{tenant_id}")
async def create_user(tenant_id: str, user: UserCreate, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    return {"status": "success", "user": create_user_record(tenant_id, user, actor)}


@app.get("/api/users/{tenant_id}/{user_id}")
async def get_user_endpoint(tenant_id: str, user_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    user = get_user(tenant_id, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return {"user": user}


@app.patch("/api/users/{tenant_id}/{user_id}")
async def update_user(tenant_id: str, user_id: str, user_update: UserUpdate, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    user = update_user_record(tenant_id, user_id, user_update, actor)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return {"status": "success", "user": user}


@app.post("/api/users/{tenant_id}/{user_id}/reset-pin")
async def reset_pin(tenant_id: str, user_id: str, payload: PinReset, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    user = reset_user_pin(tenant_id, user_id, payload.pin, actor)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return {"status": "success", "user": user}


@app.get("/api/users/{tenant_id}/{user_id}/pin")
async def view_user_pin(tenant_id: str, user_id: str, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    with get_db_connection() as connection:
        row = get_user_row(connection, tenant_id, user_id)
        if row is None:
            raise HTTPException(status_code=404, detail="User not found")
        pin = decrypt_pin(row["pin_ciphertext"] if "pin_ciphertext" in row.keys() else "")
        if not pin:
            raise HTTPException(status_code=409, detail="This account predates secure PIN viewing. Regenerate the PIN once to enable viewing.")
        log_audit(connection, tenant_id, actor, "View PIN", "users", user_id)
    return {"status": "success", "pin": pin}


@app.post("/api/users/{tenant_id}/{user_id}/deactivate")
async def deactivate_user_endpoint(tenant_id: str, user_id: str, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    user = deactivate_user(tenant_id, user_id, actor)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    return {"status": "success", "user": user}


@app.get("/users")
async def get_users_default_tenant(include_inactive: bool = Query(default=True), authorization: str = Header(default="")):
    return await get_users("tenant_001", include_inactive, authorization)


@app.post("/users")
async def create_user_default_tenant(user: UserCreate, authorization: str = Header(default="")):
    return await create_user("tenant_001", user, authorization)


@app.get("/users/{user_id}")
async def get_user_default_tenant(user_id: str, authorization: str = Header(default="")):
    return await get_user_endpoint("tenant_001", user_id, authorization)


@app.get("/api/roles/{tenant_id}")
async def get_roles(tenant_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"roles": list_roles(tenant_id)}


@app.post("/api/roles/{tenant_id}")
async def create_role(tenant_id: str, role: RoleCreate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "role": create_role_record(tenant_id, role)}


@app.get("/api/roles/{tenant_id}/{role_id}")
async def get_role_endpoint(tenant_id: str, role_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    role = get_role(tenant_id, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return {"role": role}


@app.patch("/api/roles/{tenant_id}/{role_id}")
async def update_role(tenant_id: str, role_id: str, role_update: RoleUpdate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    role = update_role_record(tenant_id, role_id, role_update)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return {"status": "success", "role": role}


@app.get("/roles")
async def get_roles_default_tenant(authorization: str = Header(default="")):
    return await get_roles("tenant_001", authorization)


@app.get("/roles/{role_id}")
async def get_role_default_tenant(role_id: str, authorization: str = Header(default="")):
    return await get_role_endpoint("tenant_001", role_id, authorization)


@app.get("/api/permissions/{tenant_id}")
async def get_permissions(tenant_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"permissions": list_permissions(tenant_id)}


@app.post("/api/permissions/{tenant_id}")
async def create_permission(tenant_id: str, permission: PermissionCreate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "permission": create_permission_record(tenant_id, permission)}


@app.get("/permissions")
async def get_permissions_default_tenant(authorization: str = Header(default="")):
    return await get_permissions("tenant_001", authorization)


@app.get("/api/data-scopes/{tenant_id}")
async def get_data_scopes(tenant_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"scopes": list_data_scopes(tenant_id)}


@app.post("/api/user-roles/{tenant_id}")
async def add_user_role(tenant_id: str, assignment: UserRoleAssignment, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    return {"status": "success", "user": assign_user_role(tenant_id, assignment, actor)}


@app.delete("/api/user-roles/{tenant_id}")
async def delete_user_role(tenant_id: str, assignment: UserRoleAssignment, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    return {"status": "success", "user": remove_user_role(tenant_id, assignment, actor)}


@app.post("/user-roles")
async def add_user_role_default_tenant(assignment: UserRoleAssignment, authorization: str = Header(default="")):
    return await add_user_role("tenant_001", assignment, authorization)


@app.post("/api/role-permissions/{tenant_id}")
async def add_role_permission(tenant_id: str, assignment: RolePermissionAssignment, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "role": assign_role_permission(tenant_id, assignment)}


@app.delete("/api/role-permissions/{tenant_id}")
async def delete_role_permission(tenant_id: str, assignment: RolePermissionAssignment, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "role": remove_role_permission(tenant_id, assignment)}


@app.post("/role-permissions")
async def add_role_permission_default_tenant(assignment: RolePermissionAssignment, authorization: str = Header(default="")):
    return await add_role_permission("tenant_001", assignment, authorization)


@app.post("/api/employees/{tenant_id}/{employee_id}/create-user")
async def create_employee_user(tenant_id: str, employee_id: str, payload: EmployeeUserCreate, authorization: str = Header(default="")):
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    return {"status": "success", "user": create_user_from_employee(tenant_id, employee_id, payload, actor)}


@app.post("/api/employees/{tenant_id}/{employee_id}/assign-role")
async def assign_employee_role(tenant_id: str, employee_id: str, assignment: UserRoleAssignment, authorization: str = Header(default="")):
    employee = get_employee(tenant_id, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    actor = require_system_admin_user(tenant_id, authorization)["id"]
    return {"status": "success", "user": assign_user_role(tenant_id, assignment, actor)}


@app.get("/api/products/{tenant_id}")
async def get_products(tenant_id: str, include_inactive: bool = Query(default=False)):
    return {"products": list_products(tenant_id, include_inactive)}


@app.post("/api/products/{tenant_id}")
async def create_product(tenant_id: str, product: ProductCreate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "product": create_stored_product(tenant_id, product)}


@app.patch("/api/products/{tenant_id}/{product_id}")
async def update_product(tenant_id: str, product_id: str, product_update: ProductUpdate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    product = update_stored_product(tenant_id, product_id, product_update)
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return {"status": "success", "product": product}


@app.delete("/api/products/{tenant_id}/{product_id}")
async def delete_product(tenant_id: str, product_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    if not delete_stored_product(tenant_id, product_id):
        raise HTTPException(status_code=404, detail="Product not found")
    return {"status": "success", "deleted_product_id": product_id}


@app.get("/api/reports/pos/{tenant_id}")
def get_pos_report(tenant_id: str, business_date: str = Query(default=""), period: str = Query(default=""), from_date: str = Query(default=""), to_date: str = Query(default=""), include_orders: bool = Query(default=True), authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    report = build_pos_report(tenant_id, business_date, period, from_date, to_date)
    if not include_orders:
        report.pop("orders", None)
    return report


@app.get("/api/reports/transactions/{tenant_id}")
def get_payment_transactions(tenant_id: str, session_id: str = Query(default=""), authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"transactions": build_payment_transaction_report(tenant_id, session_id)}


@app.post("/api/reports/transactions/{tenant_id}/{payment_id}/verify")
async def verify_payment_transaction(tenant_id: str, payment_id: int, payload: PaymentVerificationRequest, authorization: str = Header(default="")):
    verifier = require_pos_reporting_user(tenant_id, authorization)
    return {"status": "success", "payment": verify_order_payment(tenant_id, payment_id, verifier, payload.note)}


@app.post("/api/reports/transactions/{tenant_id}/{payment_id}/not-received")
async def mark_payment_not_received(tenant_id: str, payment_id: int, payload: PaymentNotReceivedRequest, authorization: str = Header(default="")):
    actor = require_pos_reporting_user(tenant_id, authorization)
    return {"status": "success", "payment": mark_order_payment_not_received(tenant_id, payment_id, actor, payload.note)}


@app.post("/api/reports/transactions/{tenant_id}/{payment_id}/bank-verify")
async def bank_verify_payment(tenant_id: str, payment_id: int, payload: PaymentVerificationRequest, authorization: str = Header(default="")):
    actor = require_pos_reporting_user(tenant_id, authorization)
    return {"status": "success", "payment": set_bank_reconciliation_status(tenant_id, payment_id, actor, "received", payload.note)}


@app.post("/api/reports/transactions/{tenant_id}/{payment_id}/bank-not-received")
async def bank_mark_payment_not_received(tenant_id: str, payment_id: int, payload: PaymentNotReceivedRequest, authorization: str = Header(default="")):
    actor = require_pos_reporting_user(tenant_id, authorization)
    return {"status": "success", "payment": set_bank_reconciliation_status(tenant_id, payment_id, actor, "not_received", payload.note)}


@app.get("/api/pos/{tenant_id}/sessions/active")
async def active_pos_session(tenant_id: str, authorization: str = Header(default="")):
    require_pos_service_user(tenant_id, authorization)
    return {"session": get_active_pos_session(tenant_id)}


@app.get("/api/pos/{tenant_id}/waiters")
async def pos_waiter_directory(tenant_id: str, authorization: str = Header(default="")):
    """Expose only names needed by a cashier assigning a restaurant ticket."""
    require_pos_service_user(tenant_id, authorization)
    names = sorted({
        first_name(employee.get("full_name", ""))
        for employee in list_employees(tenant_id, include_inactive=False)
        if "waiter" in str(employee.get("position", "")).lower()
    })
    return {"waiters": [name for name in names if name and name != "Unassigned"]}


@app.get("/api/pos/{tenant_id}/cashier/waiter-collection")
def cashier_waiter_collection(tenant_id: str, session_id: str = Query(default=""), authorization: str = Header(default="")):
    require_pos_register_control(tenant_id, authorization)
    session = get_pos_session(tenant_id, session_id) if session_id else get_active_pos_session(tenant_id)
    if session is None:
        return {"session_id": "", "waiters": []}
    return build_cashier_waiter_collection(tenant_id, session["id"])


@app.post("/api/pos/{tenant_id}/cashier/waiter-collection/{payment_id}/verify")
@synchronized_pos_mutation
async def cashier_verify_waiter_payment(tenant_id: str, payment_id: int, payload: PaymentVerificationRequest, authorization: str = Header(default="")):
    verifier = require_pos_register_control(tenant_id, authorization)
    if payload.received_amount is None:
        raise HTTPException(status_code=422, detail="Enter the amount received from the waiter")
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute("SELECT * FROM order_payments WHERE tenant_id = ? AND id = ?", (tenant_id, payment_id)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Payment transaction not found")
        target_payment = row_to_payment(row)
        if "WAITER" not in str(target_payment.get("processed_by_role") or "").upper():
            raise HTTPException(status_code=403, detail="Only waiter-processed payments can be received as a cashier handoff")
        group_orders = linked_order_group(tenant_id, int(row["order_id"]))
        order_ids = sorted({int(item["id"]) for item in group_orders}) or [int(row["order_id"])]
        placeholders = ",".join("?" for _ in order_ids)
        event_rows = connection.execute(
            f"SELECT * FROM order_payments WHERE tenant_id = ? AND order_id IN ({placeholders}) ORDER BY id ASC",
            (tenant_id, *order_ids),
        ).fetchall()
        payment_event_id = cashier_handoff_event_key(target_payment)
        matching_rows = [candidate for candidate in event_rows if cashier_handoff_event_key(row_to_payment(candidate)) == payment_event_id]
        if not matching_rows:
            matching_rows = [row]
        if any("WAITER" not in str(candidate["processed_by_role"] or "").upper() for candidate in matching_rows):
            raise HTTPException(status_code=409, detail="This cart payment event has inconsistent waiter ownership")
        if all(str(candidate["cashier_handoff_status"] or "pending") == "received" for candidate in matching_rows):
            raise HTTPException(status_code=409, detail="This waiter payment handoff is already received")
        matching_ids = sorted({int(candidate["id"]) for candidate in matching_rows})
        canonical_payment_id = matching_ids[0]
        matching_placeholders = ",".join("?" for _ in matching_ids)
        connection.execute(
            f"""UPDATE order_payments SET
                cashier_received_amount = CASE WHEN id = ? THEN ? ELSE 0 END,
                cashier_handoff_status = 'received', cashier_received_at = ?, cashier_received_by_user_id = ?
                WHERE tenant_id = ? AND id IN ({matching_placeholders})""",
            (canonical_payment_id, payload.received_amount, timestamp, str(verifier.get("id") or ""), tenant_id, *matching_ids),
        )
        updated_rows = connection.execute(
            f"SELECT * FROM order_payments WHERE tenant_id = ? AND id IN ({matching_placeholders}) ORDER BY id ASC",
            (tenant_id, *matching_ids),
        ).fetchall()
        updated = next((candidate for candidate in updated_rows if int(candidate["id"]) == canonical_payment_id), updated_rows[0])
        log_audit(connection, tenant_id, str(verifier.get("id") or ""), "Receive Waiter Payment Handoff", "order_payments", str(canonical_payment_id),
            {"payment_event_id": payment_event_id, "payment_ids": matching_ids, "handoff_status": "pending"},
            {"payment_event_id": payment_event_id, "payment_ids": matching_ids, "handoff_status": "received", "cashier_received_amount": payload.received_amount, "received_at": timestamp})
    return {"status": "success", "payment": row_to_payment(updated), "payment_event_id": payment_event_id, "payment_ids": matching_ids}


@app.get("/api/pos/{tenant_id}/sessions")
async def get_pos_sessions(tenant_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"sessions": list_pos_sessions(tenant_id)}


@app.get("/api/pos/{tenant_id}/sessions/{session_id}/report")
async def get_pos_session_report(tenant_id: str, session_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return build_pos_session_report(tenant_id, session_id)


@app.get("/api/pos/{tenant_id}/sessions/{session_id}/cash-movements")
async def get_pos_cash_movements(tenant_id: str, session_id: str, authorization: str = Header(default="")):
    require_pos_register_control(tenant_id, authorization)
    return {"movements": list_pos_cash_movements(tenant_id, session_id)}


@app.get("/api/pos/{tenant_id}/sessions/{session_id}/closing-check")
async def get_pos_session_closing_check(tenant_id: str, session_id: str, authorization: str = Header(default="")):
    require_pos_register_control(tenant_id, authorization)
    session = get_pos_session(tenant_id, session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="POS session not found")
    orders = get_session_unsettled_table_orders(tenant_id, session_id)
    return {"can_close": not orders, "orders": orders}


@app.post("/api/pos/{tenant_id}/cash-movements")
async def post_pos_cash_movement(tenant_id: str, payload: PosCashMovementCreate, authorization: str = Header(default="")):
    user = require_pos_register_control(tenant_id, authorization)
    movement = create_pos_cash_movement(tenant_id, payload, user["id"])
    return {
        "status": "success",
        "movement": movement,
        "session": get_pos_session(tenant_id, payload.session_id),
    }


@app.post("/api/pos/{tenant_id}/sessions/open")
@synchronized_pos_mutation
async def open_pos_session_endpoint(tenant_id: str, payload: PosSessionOpen, authorization: str = Header(default="")):
    user = require_pos_register_control(tenant_id, authorization)
    # The operator identity comes from the signed-in token, never the browser.
    payload.cashier_name = first_name(user.get("employee_name") or user.get("username") or "Main Cashier")
    return {"status": "success", "session": open_pos_session(tenant_id, payload, user["id"])}


@app.post("/api/pos/{tenant_id}/sessions/{session_id}/close")
@synchronized_pos_mutation
async def close_pos_session_endpoint(tenant_id: str, session_id: str, payload: PosSessionClose, authorization: str = Header(default="")):
    user = require_pos_register_control(tenant_id, authorization)
    session = close_pos_session(tenant_id, session_id, payload, user["id"])
    if session is None:
        raise HTTPException(status_code=404, detail="POS session not found")
    # Clear only the live kitchen display. Orders, payments, audit records, and
    # reports remain permanently available in the database.
    await broadcast_kds_event(tenant_id, {
        "event": "REGISTER_CLOSED",
        "data": {"session_id": session_id, "closed_at": session.get("closed_at", "")},
    })
    return {"status": "success", "session": session}


@app.get("/api/pos/{tenant_id}/sync-events")
async def pos_sync_events(tenant_id: str, limit: int = Query(default=50, ge=1, le=200), authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"events": list_pos_sync_events(tenant_id, limit)}


def list_kitchen_requisitions(tenant_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM kitchen_requisitions WHERE tenant_id = ? ORDER BY created_at DESC, id DESC",
            (tenant_id,),
        ).fetchall()
    items = {item["id"]: item for item in list_inventory_items(tenant_id, include_inactive=True)}
    result = []
    for row in rows:
        record = dict(row)
        lines = json.loads(record.pop("lines_json") or "[]")
        record["lines"] = [
            {**line, "item_name": items.get(line.get("item_id"), {}).get("name", line.get("item_id", "Item")),
             "unit": items.get(line.get("item_id"), {}).get("unit", line.get("unit", "unit"))}
            for line in lines
        ]
        record["issued_lines"] = json.loads(record.pop("issued_lines_json") or "[]")
        result.append(record)
    return result


@app.post("/api/kitchen-requisitions/{tenant_id}")
async def create_kitchen_requisition(tenant_id: str, payload: KitchenRequisitionCreate, authorization: str = Header(default="")):
    user = require_kitchen_user(tenant_id, authorization)
    inventory = {item["id"]: item for item in list_inventory_items(tenant_id, include_inactive=False)}
    lines = []
    for line in payload.lines:
        item = inventory.get(line.item_id)
        if not item:
            raise HTTPException(status_code=404, detail=f"Inventory item not found: {line.item_id}")
        lines.append({"item_id": line.item_id, "quantity": line.quantity, "item_name": item["name"], "unit": item["unit"]})
    now = datetime.now(timezone.utc).isoformat()
    requisition_id = f"REQ-{secrets.token_hex(4).upper()}"
    requester = user.get("display_name") or user.get("name") or user.get("username") or user.get("employee_id") or "Kitchen staff"
    with get_db_connection() as connection:
        connection.execute(
            "INSERT INTO kitchen_requisitions (tenant_id,id,department,requested_by,note,lines_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?,'pending',?,?)",
            (tenant_id, requisition_id, payload.department, str(requester), payload.note, json.dumps(lines), now, now),
        )
    return {"status": "success", "requisition": {"id": requisition_id, "department": payload.department, "requested_by": str(requester), "note": payload.note, "lines": lines, "status": "pending", "created_at": now}}


@app.get("/api/kitchen-requisitions/{tenant_id}/items")
async def get_kitchen_requisition_items(tenant_id: str, authorization: str = Header(default="")):
    require_kitchen_user(tenant_id, authorization)
    items = list_inventory_items(tenant_id, include_inactive=False)
    return {"items": [{"id": item["id"], "name": item["name"], "unit": item["unit"]} for item in items]}


@app.get("/api/kitchen-requisitions/{tenant_id}")
async def get_kitchen_requisitions(tenant_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"requisitions": list_kitchen_requisitions(tenant_id)}


@app.get("/api/inventory/{tenant_id}")
async def get_inventory_items(tenant_id: str, include_inactive: bool = Query(default=False)):
    return {"items": list_inventory_items(tenant_id, include_inactive)}


@app.post("/api/inventory/{tenant_id}")
async def add_inventory_item(tenant_id: str, item: InventoryItemCreate):
    return {"status": "success", "item": create_inventory_item(tenant_id, item)}


@app.patch("/api/inventory/{tenant_id}/{item_id}")
async def patch_inventory_item(tenant_id: str, item_id: str, item_update: InventoryItemUpdate):
    item = update_inventory_item(tenant_id, item_id, item_update)
    if item is None:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    return {"status": "success", "item": item}


@app.post("/api/inventory/{tenant_id}/adjustments")
async def add_inventory_adjustment(tenant_id: str, adjustment: InventoryAdjustment):
    return {"status": "success", "movement": create_inventory_adjustment(tenant_id, adjustment)}


@app.get("/api/inventory/{tenant_id}/movements")
async def get_inventory_movements(tenant_id: str, limit: int = Query(default=50, ge=1, le=200)):
    return {"movements": list_inventory_movements(tenant_id, limit)}


@app.get("/api/inventory/{tenant_id}/report")
async def get_inventory_report(tenant_id: str):
    return build_inventory_report(tenant_id)


@app.get("/api/inventory/{tenant_id}/locations")
async def get_stock_locations(tenant_id: str, include_inactive: bool = Query(default=False)):
    return {"locations": list_stock_locations(tenant_id, include_inactive)}


@app.post("/api/inventory/{tenant_id}/locations")
async def post_stock_location(tenant_id: str, location: StockLocationCreate):
    return {"status": "success", "location": create_stock_location(tenant_id, location)}


@app.get("/api/inventory/{tenant_id}/quants")
async def get_stock_quants(tenant_id: str):
    return {"quants": list_stock_quants(tenant_id)}


@app.post("/api/inventory/{tenant_id}/transfers")
async def post_stock_transfer(tenant_id: str, transfer: StockTransferCreate):
    return {"status": "success", "movements": create_stock_transfer(tenant_id, transfer)}


@app.get("/api/inventory/{tenant_id}/reservations")
async def get_stock_reservations(tenant_id: str, active_only: bool = Query(default=True)):
    return {"reservations": list_stock_reservations(tenant_id, active_only)}


@app.post("/api/inventory/{tenant_id}/reservations")
async def post_stock_reservation(tenant_id: str, reservation: StockReservationCreate):
    return {"status": "success", "reservation": create_stock_reservation(tenant_id, reservation)}


@app.post("/api/inventory/{tenant_id}/reservations/{reservation_id}/release")
async def release_stock_reservation_endpoint(tenant_id: str, reservation_id: int):
    reservation = release_stock_reservation(tenant_id, reservation_id)
    if reservation is None:
        raise HTTPException(status_code=404, detail="Reservation not found")
    return {"status": "success", "reservation": reservation}


@app.get("/api/modules/{tenant_id}/{module}")
async def get_module_records(tenant_id: str, module: str, search: str = Query(default="")):
    return {"records": list_erp_records(tenant_id, module, search)}


@app.post("/api/modules/{tenant_id}/{module}")
async def post_module_record(tenant_id: str, module: str, record: ErpRecordCreate):
    return {"status": "success", "record": create_erp_record(tenant_id, module, record)}


@app.get("/api/modules/{tenant_id}/{module}/report")
async def get_module_report(tenant_id: str, module: str):
    return build_erp_module_report(tenant_id, module)


@app.get("/api/modules/{tenant_id}/{module}/{record_id}")
async def get_module_record(tenant_id: str, module: str, record_id: str):
    record = get_erp_record(tenant_id, module, record_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Record not found")
    return {"record": record}


@app.patch("/api/modules/{tenant_id}/{module}/{record_id}")
async def patch_module_record(tenant_id: str, module: str, record_id: str, record_update: ErpRecordUpdate):
    record = update_erp_record(tenant_id, module, record_id, record_update)
    if record is None:
        raise HTTPException(status_code=404, detail="Record not found")
    return {"status": "success", "record": record}


@app.delete("/api/modules/{tenant_id}/{module}/{record_id}")
async def delete_module_record_endpoint(tenant_id: str, module: str, record_id: str):
    if not delete_erp_record(tenant_id, module, record_id):
        raise HTTPException(status_code=404, detail="Record not found")
    return {"status": "success"}


@app.get("/api/employees/{tenant_id}")
async def get_employees(
    tenant_id: str,
    search: str = Query(default=""),
    department_id: str = Query(default=""),
    manager_employee_id: str = Query(default=""),
    employment_status: str = Query(default=""),
    employment_type: str = Query(default=""),
    location: str = Query(default=""),
    include_inactive: bool = Query(default=False),
):
    return {
        "employees": list_employees(
            tenant_id,
            search,
            department_id,
            manager_employee_id,
            employment_status,
            employment_type,
            location,
            include_inactive,
        )
    }


@app.post("/api/employees/{tenant_id}")
async def post_employee(tenant_id: str, employee: EmployeeCreate):
    return {"employee": create_employee_record(tenant_id, employee)}


@app.get("/api/employees/{tenant_id}/report")
async def employee_report(tenant_id: str):
    return get_employee_report(tenant_id)


@app.get("/api/employees/{tenant_id}/structure")
async def employee_structure(tenant_id: str, manager_employee_id: str = Query(default="")):
    return get_team_structure(tenant_id, manager_employee_id)


@app.get("/api/employees/{tenant_id}/departments")
async def get_departments(tenant_id: str, include_inactive: bool = Query(default=False)):
    departments = list_departments(tenant_id, include_inactive)
    return {"departments": departments, "tree": build_department_tree(departments)}


@app.post("/api/employees/{tenant_id}/departments")
async def post_department(tenant_id: str, department: DepartmentCreate):
    return {"department": create_department_record(tenant_id, department)}


@app.patch("/api/employees/{tenant_id}/departments/{department_id}")
async def patch_department(tenant_id: str, department_id: str, department_update: DepartmentUpdate):
    department = update_department_record(tenant_id, department_id, department_update)
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found")
    return {"department": department}


@app.get("/api/employees/{tenant_id}/{employee_id}")
async def get_employee_detail(tenant_id: str, employee_id: str):
    employee = get_employee(tenant_id, employee_id)
    if employee is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    return {
        "employee": employee,
        "skills": list_employee_skills(tenant_id, employee_id),
        "documents": list_employee_documents(tenant_id, employee_id),
        "direct_reports": list_employees(tenant_id, manager_employee_id=employee_id, include_inactive=True),
    }


@app.patch("/api/employees/{tenant_id}/{employee_id}")
async def patch_employee(tenant_id: str, employee_id: str, employee_update: EmployeeUpdate):
    employee = update_employee_record(tenant_id, employee_id, employee_update)
    if employee is None:
        raise HTTPException(status_code=404, detail="Employee not found")
    return {"employee": employee}


@app.get("/api/employees/{tenant_id}/{employee_id}/skills")
async def get_employee_skills(tenant_id: str, employee_id: str):
    return {"skills": list_employee_skills(tenant_id, employee_id)}


@app.post("/api/employees/{tenant_id}/{employee_id}/skills")
async def post_employee_skill(tenant_id: str, employee_id: str, skill: EmployeeSkillCreate):
    skill.employee_id = employee_id
    return {"skill": create_employee_skill_record(tenant_id, skill)}


@app.get("/api/employees/{tenant_id}/{employee_id}/documents")
async def get_employee_documents(tenant_id: str, employee_id: str):
    return {"documents": list_employee_documents(tenant_id, employee_id)}


@app.post("/api/employees/{tenant_id}/{employee_id}/documents")
async def post_employee_document(tenant_id: str, employee_id: str, document: EmployeeDocumentCreate):
    document.employee_id = employee_id
    return {"document": create_employee_document_record(tenant_id, document)}


@app.get("/api/products/{tenant_id}/{product_id}/recipe")
async def get_recipe(tenant_id: str, product_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    if get_product(tenant_id, product_id) is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return {"recipe": get_product_recipe(tenant_id, product_id)}


@app.put("/api/products/{tenant_id}/{product_id}/recipe")
async def put_recipe(tenant_id: str, product_id: str, ingredients: list[RecipeIngredientUpsert], authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    recipe = replace_product_recipe(tenant_id, product_id, ingredients)
    if recipe is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return {"status": "success", "recipe": recipe}


@app.get("/api/settings/{tenant_id}")
async def get_tenant_settings(tenant_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"settings": get_settings(tenant_id)}


@app.put("/api/settings/{tenant_id}")
async def update_tenant_settings(tenant_id: str, settings: TenantSettings, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "settings": save_settings(tenant_id, settings)}


@app.get("/public/settings/{tenant_id}")
async def get_public_settings(tenant_id: str):
    settings = get_settings(tenant_id)
    return {
        "settings": {
            "restaurant_name": settings.get("restaurant_name", DEFAULT_SETTINGS["restaurant_name"]),
            "currency": settings.get("currency", DEFAULT_SETTINGS["currency"]),
            "receipt_footer": settings.get("receipt_footer", DEFAULT_SETTINGS["receipt_footer"]),
        }
    }


@app.get("/public/menu/{tenant_id}")
async def get_public_menu(tenant_id: str, limit: int = Query(default=500, ge=1, le=500)):
    def public_product_name(product: dict) -> str:
        name = product["name"]
        return re.sub(r"\bMeeka\b(?!'s)", "MEEKA'S", name, flags=re.IGNORECASE)

    products = []
    seen: set[tuple[str, str, float]] = set()
    for product in list_products(tenant_id):
        if product["category"].strip().lower() in {"extra", "extras", "management"}:
            continue
        public_name = public_product_name(product)
        dedupe_key = (product["category"], public_name.lower(), float(product["price"]))
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        products.append(
            {
                "id": product["id"],
                "category": product["category"],
                "category_label": product["category_label"],
                "name": public_name,
                "description": product["description"],
                "price": product["price"],
                "image_url": product["image_url"],
                "sort_order": product["sort_order"],
            }
        )
        if len(products) >= limit:
            break
    categories: dict[str, dict[str, Any]] = {}
    for product in products:
        category = product["category"]
        categories.setdefault(
            category,
            {
                "id": category,
                "label": product["category_label"],
                "count": 0,
            },
        )
        categories[category]["count"] += 1
    return {
        "categories": list(categories.values()),
        "products": products,
    }


@app.get("/public/order-context/{tenant_id}")
async def get_public_order_context(tenant_id: str):
    """Expose only the public availability needed by the mobile ordering page."""
    session = get_active_pos_session(tenant_id)
    return {
        "ordering_available": session is not None,
        "service": "table_service",
        "message": "Order at your table" if session else "Self-ordering is temporarily unavailable. Please ask a member of staff.",
    }


@app.get("/public/tables/{tenant_id}/{table_id}/qr.svg")
async def get_table_order_qr(tenant_id: str, table_id: str, request: Request):
    """Return a printable QR code that opens the public ordering menu for one table."""
    canonical_table_id = resolve_restaurant_table_id(tenant_id, table_id)
    table = next((item for item in list_restaurant_tables(tenant_id) if item["id"] == canonical_table_id), None)
    if table is None or canonical_table_id == "Walk-in":
        raise HTTPException(status_code=404, detail="Table not found")
    order_url = f"{str(request.base_url).rstrip('/')}/order.html?table={quote(canonical_table_id, safe='')}"
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=4)
    qr.add_data(order_url)
    qr.make(fit=True)
    image = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage)
    return Response(content=image.to_string(encoding="unicode"), media_type="image/svg+xml")


@app.post("/public/orders/{tenant_id}")
async def create_public_order(tenant_id: str, public_order: PublicOrderCreate):
    """Create a mobile self-order using live POS products, prices, and session state."""
    session = get_active_pos_session(tenant_id)
    if session is None:
        raise HTTPException(status_code=409, detail="Self-ordering is unavailable until the POS session is open")

    items: list[OrderItem] = []
    for requested_item in public_order.items:
        product = get_product(tenant_id, requested_item.product_id)
        if product is None or not product["is_active"]:
            raise HTTPException(status_code=404, detail="One or more menu items are no longer available")
        if product["category"].strip().lower() in {"extra", "extras", "management"}:
            raise HTTPException(status_code=403, detail="This item is not available for public ordering")
        items.append(OrderItem(
            product_id=product["id"],
            name=re.sub(r"\bMeeka\b(?!'s)", "MEEKA'S", product["name"], flags=re.IGNORECASE),
            price=float(product["price"]),
            qty=requested_item.qty,
            category=product["category"],
            category_label=product["category_label"],
        ))

    if not items:
        raise HTTPException(status_code=422, detail="Add at least one menu item before ordering")

    order_id = int(datetime.now(timezone.utc).timestamp() * 1000)
    while get_stored_order(tenant_id, order_id) is not None:
        order_id += 1
    table_number = public_order.table_number.strip()[:60]
    table_number = resolve_restaurant_table_id(tenant_id, table_number) or table_number
    table = next((item for item in list_restaurant_tables(tenant_id) if item["id"] == table_number), None)
    if table is None:
        raise HTTPException(status_code=404, detail="Scan the QR code on your table to start a self-order")
    if table["status"] in {"reserved", "cleaning"}:
        raise HTTPException(status_code=409, detail="This table is temporarily unavailable for self-ordering")
    fulfillment_type = public_order.fulfillment_type if public_order.fulfillment_type in {"dine_in", "pickup"} else "dine_in"
    order = OrderCreate(
        id=order_id,
        session_id=session["id"],
        client_order_uid=f"web-{secrets.token_urlsafe(12)}",
        order_ref=f"WEB-{order_id}",
        table_number=table_number,
        waiter_name="Self-order",
        items=items,
        payment_method="Cash",
        guest_count=public_order.guest_count,
        kitchen_station="Main Kitchen",
        source="self_order",
        fulfillment_type=fulfillment_type,
        notes=public_order.notes.strip(),
    )
    return await create_order(tenant_id, order)


@app.get("/api/orders/{tenant_id}")
def list_orders(
    tenant_id: str,
    search: str = Query(default=""),
    status: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=500),
    authorization: str = Header(default=""),
):
    current_user = require_pos_service_user(tenant_id, authorization)
    orders = list_stored_orders(tenant_id)
    if is_waiter_only_user(current_user):
        waiter_names = service_worker_order_names(current_user)
        orders = [order for order in orders if str(order.get("waiter_name") or "") in waiter_names]
    if status:
        orders = [order for order in orders if order["status"] == status]
    if search:
        needle = search.lower()
        orders = [
            order for order in orders
            if needle in str(order["id"]).lower()
            or needle in str(order.get("order_ref", "")).lower()
            or needle in str(order.get("table_number", "")).lower()
            or needle in str(order.get("waiter_name", "")).lower()
        ]
    return {"orders": orders[-limit:]}


@app.get("/api/orders/{tenant_id}/{order_id}")
async def get_order(tenant_id: str, order_id: int, authorization: str = Header(default="")):
    current_user = require_pos_service_user(tenant_id, authorization)
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if is_waiter_only_user(current_user):
        waiter_names = service_worker_order_names(current_user)
        if str(order_record.get("waiter_name") or "") not in waiter_names:
            raise HTTPException(status_code=403, detail="Waiters can only view their own orders")
    return {**order_record, **get_order_payment_summary(tenant_id, order_id)}


def linked_order_group(tenant_id: str, order_id: int) -> list[dict]:
    """Return one original ticket and all linked addition tickets."""
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        return []
    group = [order_record]
    seen = {int(order_record["id"])}
    parent_id = (order_record.get("metadata") or {}).get("parent_order_id")
    while parent_id is not None and int(parent_id) not in seen:
        parent = get_stored_order(tenant_id, int(parent_id))
        if parent is None:
            break
        group.insert(0, parent)
        seen.add(int(parent["id"]))
        parent_id = (parent.get("metadata") or {}).get("parent_order_id")
    changed = True
    while changed:
        changed = False
        known = {int(item["id"]) for item in group}
        for candidate in list_stored_orders(tenant_id):
            candidate_parent = (candidate.get("metadata") or {}).get("parent_order_id")
            if int(candidate["id"]) not in known and candidate_parent is not None and int(candidate_parent) in known:
                group.append(candidate)
                changed = True
    return [{**item, **get_order_payment_summary(tenant_id, int(item["id"]))} for item in group]


@app.get("/api/orders/{tenant_id}/{order_id}/group")
async def get_order_group(tenant_id: str, order_id: int, authorization: str = Header(default="")):
    current_user = require_pos_service_user(tenant_id, authorization)
    group = linked_order_group(tenant_id, order_id)
    if not group:
        raise HTTPException(status_code=404, detail="Order not found")
    if is_waiter_only_user(current_user):
        waiter_names = service_worker_order_names(current_user)
        if any(str(item.get("waiter_name") or "") not in waiter_names for item in group):
            raise HTTPException(status_code=403, detail="Waiters can only view their own orders")
    group_total = round(sum(calculate_order_total(item) for item in group), 2)
    paid_total = round(sum(float(item.get("paid_total") or 0) for item in group), 2)
    return {
        "orders": group,
        "group_total": group_total,
        "paid_total": paid_total,
        "balance_due": round(max(0.0, group_total - paid_total), 2),
    }


@app.post("/api/orders/{tenant_id}/{order_id}/cancellation-request")
@synchronized_pos_mutation
async def request_order_cancellation(tenant_id: str, order_id: int, payload: CancellationRequestCreate, authorization: str = Header(default="")):
    require_pos_service_user(tenant_id, authorization)
    raise HTTPException(status_code=409, detail="Select the specific menu item to request its cancellation.")


@app.post("/api/orders/{tenant_id}/{order_id}/items/{line_id}/cancellation-request")
@synchronized_pos_mutation
async def request_item_cancellation(tenant_id: str, order_id: int, line_id: str, payload: ItemCancellationRequestCreate, authorization: str = Header(default="")):
    requester = require_pos_service_user(tenant_id, authorization)
    order = get_stored_order(tenant_id, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    require_order_session_active(tenant_id, order)
    if is_waiter_only_user(requester) and str(order.get("waiter_name") or "") not in service_worker_order_names(requester):
        raise HTTPException(status_code=403, detail="Waiters can only request cancellation of their own orders")
    if order.get("status") in {OrderStatus.draft.value, OrderStatus.cancelled.value, OrderStatus.refunded.value, OrderStatus.archived.value}:
        raise HTTPException(status_code=409, detail="This order is already closed")
    item = next((line for line in order.get("items", []) if str(line.get("line_id") or "") == line_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="The selected menu item was not found on this ticket")
    if item.get("is_cancelled"):
        raise HTTPException(status_code=409, detail="This menu item has already been cancelled")
    is_appeal = item.get("cancellation_status") == "rejected"
    if item.get("cancellation_status") == "pending":
        raise HTTPException(status_code=409, detail="This menu item is already awaiting cancellation review")
    related_order_ids = [int(candidate["id"]) for candidate in linked_order_group(tenant_id, order_id)]
    if order_has_recorded_payment(tenant_id, related_order_ids):
        raise HTTPException(status_code=409, detail="This ticket already has a payment record. Resolve payment/refund separately before requesting an item cancellation.")
    if not is_waiter_only_user(requester):
        require_pos_register_control(tenant_id, authorization)
        sent_at = (order.get("metadata") or {}).get("kitchen_sent_at") or order.get("created_at")
        try:
            sent_datetime = datetime.fromisoformat(str(sent_at).replace("Z", "+00:00"))
            if sent_datetime.tzinfo is None:
                sent_datetime = sent_datetime.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            sent_datetime = datetime.now(timezone.utc)
        if not is_appeal and (datetime.now(timezone.utc) - sent_datetime).total_seconds() > 600:
            raise HTTPException(status_code=409, detail="Cashier cancellation requests are available for 10 minutes after the order is sent.")
    timestamp = datetime.now(timezone.utc).isoformat()
    request_id = f"icr-{secrets.token_urlsafe(15)}"
    roles = sorted(set(requester.get("roles") or []))
    item["cancellation_status"] = "pending"
    item["cancellation_request_id"] = request_id
    updated = copy_order_with_updates(order, items=order["items"])
    save_order(tenant_id, updated)
    with get_db_connection() as connection:
        connection.execute(
            """INSERT INTO pos_item_cancellation_requests (
                tenant_id,id,order_id,line_id,session_id,ticket_number,table_number,waiter_name,
                item_snapshot_json,reason,status,requested_by_user_id,requested_by_employee_id,
                requested_by_name,requested_by_role,requested_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (tenant_id, request_id, order_id, line_id, str(order.get("session_id") or ""),
             int(order.get("session_ticket_number") or 0), str(order.get("table_number") or ""),
             str(order.get("waiter_name") or ""), json.dumps(item), payload.reason.strip(), "pending",
             str(requester.get("id") or ""), str(requester.get("employee_id") or ""),
             str(requester.get("employee_name") or requester.get("username") or "Staff"),
             ",".join(roles), timestamp),
        )
    notification = create_notification_record(tenant_id, NotificationCreate(
        module="pos", title="Item cancellation awaiting review",
        message=f"{item.get('name', 'Menu item')} · Ticket #{order.get('session_ticket_number') or order_id}: {payload.reason.strip()}",
        severity="warning", metadata={"order_id": order_id, "line_id": line_id, "request_id": request_id,
            "session_id": order.get("session_id", ""), "table_number": order.get("table_number", "")},
    ))
    request = {"id": request_id, "order_id": order_id, "line_id": line_id, "session_id": str(order.get("session_id") or ""),
        "ticket_number": int(order.get("session_ticket_number") or 0), "table_number": str(order.get("table_number") or ""),
        "table_name": order.get("table_name") or order.get("table_number") or "Walk-in",
        "waiter_name": str(order.get("waiter_name") or ""), "item": item, "reason": payload.reason.strip(),
        "status": "pending", "requested_by_name": requester.get("employee_name") or requester.get("username") or "Staff",
        "requested_by_role": ",".join(roles), "requested_at": timestamp}
    await pos_hub.broadcast_order(tenant_id, {"event": "CANCELLATION_REQUESTED", "data": {
        "order_id": order_id, "line_id": line_id, "notification": notification, "request": request}})
    return {"status": "success", "order": updated, "request": request}


@app.post("/api/orders/{tenant_id}/{order_id}/cashier-cancel")
@synchronized_pos_mutation
async def cashier_cancel_order(tenant_id: str, order_id: int, payload: CancellationRequestCreate, authorization: str = Header(default="")):
    require_pos_register_control(tenant_id, authorization)
    raise HTTPException(status_code=409, detail="Select the specific menu item to request its cancellation.")


@app.get("/api/cancellation-requests/{tenant_id}")
def list_cancellation_requests(tenant_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"requests": get_pending_cancellation_requests(tenant_id)}


@app.get("/api/cancellation-requests/{tenant_id}/history")
async def list_cancellation_history(tenant_id: str, days: int = Query(default=7, ge=1, le=30), authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    business_zone = timezone(timedelta(hours=3))
    local_today = datetime.now(business_zone).date()
    cutoff = datetime.combine(local_today - timedelta(days=days - 1), datetime.min.time(), tzinfo=business_zone).astimezone(timezone.utc).isoformat()
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT * FROM pos_item_cancellation_requests WHERE tenant_id = ? AND requested_at >= ? ORDER BY requested_at DESC",
            (tenant_id, cutoff),
        ).fetchall()
    records = []
    for row in rows:
        request = cancellation_request_from_row(row)
        request["order"] = get_stored_order(tenant_id, int(row["order_id"]))
        request["table_name"] = (request["order"] or {}).get("table_name") or request.get("table_number") or "Walk-in"
        session = get_pos_session(tenant_id, str(row["session_id"] or ""))
        request["session_name"] = (session or {}).get("display_name") or (session or {}).get("cashier_name") or "Session unavailable"
        records.append(request)
    return {"requests": records}


@app.post("/api/cancellation-requests/{tenant_id}/{request_id}/decision")
@synchronized_pos_mutation
async def decide_cancellation_request(tenant_id: str, request_id: str, payload: CancellationDecisionRequest, authorization: str = Header(default="")):
    approver = require_pos_reporting_user(tenant_id, authorization)
    with get_db_connection() as connection:
        row = connection.execute("SELECT * FROM pos_item_cancellation_requests WHERE tenant_id = ? AND id = ?", (tenant_id, request_id)).fetchone()
    if row is None:
        # Legacy full-ticket requests are not approvable as item cancellations.
        raise HTTPException(status_code=404, detail="Item cancellation request not found")
    request = cancellation_request_from_row(row)
    if request.get("status") != "pending":
        raise HTTPException(status_code=409, detail="This cancellation request has already been decided")
    order_id = int(request["order_id"])
    order = get_stored_order(tenant_id, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")
    request["table_name"] = order.get("table_name") or request.get("table_number") or "Walk-in"
    item = next((line for line in order.get("items", []) if str(line.get("line_id") or "") == str(request["line_id"])), None)
    if item is None or item.get("is_cancelled") or str(item.get("cancellation_request_id") or "") != request_id:
        raise HTTPException(status_code=409, detail="The requested menu item changed or is no longer available")
    related_order_ids = [int(candidate["id"]) for candidate in linked_order_group(tenant_id, order_id)]
    if order_has_recorded_payment(tenant_id, related_order_ids):
        raise HTTPException(status_code=409, detail="The ticket has a payment record; item cancellation cannot change its settled amount")
    timestamp = datetime.now(timezone.utc).isoformat()
    role_names = ",".join(sorted(set(approver.get("roles") or [])))
    request_status = "approved" if payload.approve else "rejected"
    item["cancellation_status"] = request_status
    if payload.approve:
        item["is_cancelled"] = True
        # Keep the request's item snapshot in the cancellation ledger, but
        # remove only the approved line from the live POS order/cart.
        updated_items = [line for line in order.get("items", []) if str(line.get("line_id") or "") != str(request["line_id"])]
    else:
        # A declined item stays on the order. POS permits a new request with
        # additional reasoning, which keeps the appeal linked to this exact line.
        updated_items = order.get("items", [])
    active_items = [line for line in updated_items if not line.get("is_cancelled")]
    next_status = OrderStatus.cancelled.value if not active_items else order.get("status")
    updated = copy_order_with_updates(order, items=updated_items, status=next_status)
    save_order(tenant_id, updated)
    with get_db_connection() as connection:
        connection.execute(
            """UPDATE pos_item_cancellation_requests SET status = ?, decided_by_user_id = ?,
                decided_by_employee_id = ?, decided_by_name = ?, decided_by_role = ?,
                decision_note = ?, decided_at = ? WHERE tenant_id = ? AND id = ? AND status = 'pending'""",
            (request_status, str(approver.get("id") or ""), str(approver.get("employee_id") or ""),
             str(approver.get("employee_name") or approver.get("username") or "Admin"), role_names,
             payload.note.strip(), timestamp, tenant_id, request_id),
        )
    if payload.approve:
        restore_inventory_for_cancelled_item(tenant_id, order, item, request_id)
    if payload.approve and not active_items and str(order.get("table_number", "")) not in {"", "Walk-in"}:
        active_statuses = {OrderStatus.queued.value, OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value, OrderStatus.held.value}
        remaining = next((candidate for candidate in list_stored_orders(tenant_id) if candidate.get("id") != order_id and str(candidate.get("table_number")) == str(order.get("table_number")) and candidate.get("status") in active_statuses), None)
        with get_db_connection() as connection:
            set_restaurant_table_state(connection, tenant_id, str(order["table_number"]), "occupied" if remaining else "available", remaining.get("guest_count", 1) if remaining else 0, remaining.get("id") if remaining else None)
    request.update({"status": request_status, "decided_by_user_id": str(approver.get("id") or ""),
        "decided_by_employee_id": str(approver.get("employee_id") or ""), "decided_by_name": approver.get("employee_name") or approver.get("username") or "Admin",
        "decided_by_role": role_names, "decided_at": timestamp, "decision_note": payload.note.strip()})
    await pos_hub.broadcast_order(tenant_id, {"event": "CANCELLATION_DECIDED", "data": {"request": request, "order": updated}})
    await broadcast_order_event(tenant_id, {"event": "ORDER_UPDATED", "data": kitchen_order_payload(updated, tenant_id)})
    return {"status": "success", "order": updated, "request": request}


@app.post("/api/orders/{tenant_id}/drafts")
@synchronized_pos_mutation
async def create_order_draft(tenant_id: str, draft: DraftOrderUpsert, authorization: str = Header(default="")):
    actor = require_pos_service_user(tenant_id, authorization)
    if not draft.session_id:
        raise HTTPException(status_code=400, detail="A valid active POS session is required")
    session = get_pos_session(tenant_id, draft.session_id)
    if session is None or session["status"] != PosSessionStatus.active.value:
        raise HTTPException(status_code=409, detail="POS session is not active")
    if str(draft.table_number) in {"", "Walk-in"}:
        raise HTTPException(status_code=422, detail="Draft reservations require a table")
    canonical_table_id = resolve_restaurant_table_id(tenant_id, draft.table_number)
    if not canonical_table_id:
        raise HTTPException(status_code=404, detail="Table not found")
    draft.table_number = canonical_table_id
    if draft.kitchen_station not in KITCHEN_STATIONS:
        raise HTTPException(status_code=422, detail=f"Unsupported kitchen station. Allowed stations: {', '.join(KITCHEN_STATIONS)}")
    existing = get_stored_order(tenant_id, draft.id)
    if existing and existing.get("status") != OrderStatus.draft.value:
        raise HTTPException(status_code=409, detail="This order is no longer a draft")
    table = next((item for item in list_restaurant_tables(tenant_id) if str(item["id"]) == str(draft.table_number)), None)
    if table and table.get("current_order_id") not in {None, "", draft.id, int(draft.id)} and table.get("status") == "occupied":
        occupying = get_stored_order(tenant_id, int(table["current_order_id"]))
        active_table_statuses = {OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value, OrderStatus.preparing.value, OrderStatus.ready.value}
        if occupying and occupying.get("status") in active_table_statuses:
            raise HTTPException(status_code=409, detail="This table is already occupied by an active order")
    record = build_draft_order_record(tenant_id, draft, actor, existing)
    save_order(tenant_id, record)
    with get_db_connection() as connection:
        set_restaurant_table_state(connection, tenant_id, str(draft.table_number), "occupied", draft.guest_count, draft.id)
    await broadcast_order_event(tenant_id, {"event": "TABLE_UPDATED", "data": {"table_id": str(draft.table_number), "status": "occupied", "current_order_id": draft.id, "guest_count": draft.guest_count, "waiter_name": record.get("waiter_name", "")}})
    return {"status": "success", "order": record}


@app.put("/api/orders/{tenant_id}/{order_id}/draft")
@synchronized_pos_mutation
async def update_order_draft(tenant_id: str, order_id: int, draft: DraftOrderUpsert, authorization: str = Header(default="")):
    actor = require_pos_service_user(tenant_id, authorization)
    existing = get_stored_order(tenant_id, order_id)
    if existing is None or existing.get("status") != OrderStatus.draft.value:
        raise HTTPException(status_code=404, detail="Draft order not found")
    if draft.id != order_id:
        raise HTTPException(status_code=422, detail="Draft order ID mismatch")
    require_order_session_active(tenant_id, existing)
    canonical_table_id = resolve_restaurant_table_id(tenant_id, draft.table_number)
    if not canonical_table_id:
        raise HTTPException(status_code=404, detail="Table not found")
    draft.table_number = canonical_table_id
    record = build_draft_order_record(tenant_id, draft, actor, existing)
    save_order(tenant_id, record)
    with get_db_connection() as connection:
        old_table_id = str(existing.get("table_number") or "")
        new_table_id = str(draft.table_number or "")
        if old_table_id and old_table_id != new_table_id and old_table_id != "Walk-in":
            reconcile_restaurant_table_state(connection, tenant_id, old_table_id)
        set_restaurant_table_state(connection, tenant_id, str(draft.table_number), "occupied", draft.guest_count, order_id)
    if old_table_id and old_table_id != new_table_id and old_table_id != "Walk-in":
        await broadcast_order_event(tenant_id, {"event": "TABLE_UPDATED", "data": {"table_id": old_table_id, "status": "available", "current_order_id": None, "guest_count": 0, "waiter_name": ""}})
    await broadcast_order_event(tenant_id, {"event": "TABLE_UPDATED", "data": {"table_id": str(draft.table_number), "status": "occupied", "current_order_id": order_id, "guest_count": draft.guest_count, "waiter_name": record.get("waiter_name", "")}})
    return {"status": "success", "order": record}


@app.delete("/api/orders/{tenant_id}/{order_id}/draft")
@synchronized_pos_mutation
async def discard_order_draft(tenant_id: str, order_id: int, authorization: str = Header(default="")):
    actor = require_pos_service_user(tenant_id, authorization)
    existing = get_stored_order(tenant_id, order_id)
    if existing is None or existing.get("status") != OrderStatus.draft.value:
        raise HTTPException(status_code=404, detail="Draft order not found")
    metadata = dict(existing.get("metadata") or {})
    metadata.update({"draft": False, "draft_discarded": True, "discarded_by": str(actor.get("id") or "")})
    discarded = copy_order_with_updates(existing, status=OrderStatus.archived.value, metadata=metadata)
    save_order(tenant_id, discarded)
    table_id = str(existing.get("table_number") or "")
    if table_id and table_id != "Walk-in":
        with get_db_connection() as connection:
            table_state = reconcile_restaurant_table_state(connection, tenant_id, table_id)
        await broadcast_order_event(tenant_id, {"event": "TABLE_UPDATED", "data": {"table_id": table_id, **table_state, "waiter_name": ""}})
    return {"status": "success", "order": discarded}


@app.post("/api/orders/{tenant_id}")
@synchronized_pos_mutation
async def create_order(tenant_id: str, order: OrderCreate, authorization: str = Header(default="")):
    # Self-order checkout is deliberately unauthenticated; every staff-created
    # ticket must be tied to the authenticated service worker.
    current_user = None
    if order.source != "self_order":
        current_user = require_pos_service_user(tenant_id, authorization)
        if is_waiter_only_user(current_user):
            waiter_name = str(current_user.get("employee_name") or current_user.get("username") or "Waiter")
            order.waiter_name = waiter_name
            for item in order.items:
                item.entry_source = "W"
                item.entered_by = current_user["id"]
                item.entered_by_name = waiter_name
                item.responsible_waiter = waiter_name
    if not order.session_id:
        raise HTTPException(status_code=400, detail="A valid active POS session is required")
    session = get_pos_session(tenant_id, order.session_id)
    if session is None or session["status"] != PosSessionStatus.active.value:
        raise HTTPException(status_code=409, detail="POS session is not active")

    # A POS ticket is the single active ticket for a table. Concurrent staff
    # requests must reopen/update that ticket instead of creating a second
    # orphaned order that the floor plan cannot represent.
    if order.source == "pos" and str(order.table_number or "") not in {"", "Walk-in"}:
        canonical_table_id = resolve_restaurant_table_id(tenant_id, order.table_number)
        if not canonical_table_id:
            raise HTTPException(status_code=404, detail="Table not found")
        order.table_number = canonical_table_id
        table = next((item for item in list_restaurant_tables(tenant_id) if str(item.get("id")) == canonical_table_id), None)
        occupying_id = table.get("current_order_id") if table else None
        if occupying_id not in {None, "", order.id, int(order.id)}:
            occupying = get_stored_order(tenant_id, int(occupying_id))
            active_table_statuses = {OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value, OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value}
            # Addition tickets intentionally receive a new ID. They are valid
            # only when their declared parent belongs to this same table's
            # existing linked ticket group; unrelated new tickets must still
            # be rejected to protect one-table/one-service flow.
            addition_parent = get_stored_order(tenant_id, int(order.parent_order_id)) if order.ticket_type == "addition" and order.parent_order_id is not None else None
            linked_ids = {int(item["id"]) for item in linked_order_group(tenant_id, int(occupying_id))}
            valid_addition = bool(
                addition_parent
                and int(addition_parent["id"]) in linked_ids
                and str(addition_parent.get("table_number") or "") == canonical_table_id
                and addition_parent.get("status") in active_table_statuses
                and not order_is_settled(tenant_id, addition_parent)
            )
            if occupying and occupying.get("status") in active_table_statuses and not valid_addition:
                raise HTTPException(status_code=409, detail="This table already has an active order. Reopen it before adding items.")

    existing_by_uid = get_order_by_client_uid(tenant_id, order.client_order_uid)
    if existing_by_uid is not None:
        record_pos_sync_event(
            tenant_id,
            order.client_order_uid,
            "orders",
            order.model_dump(),
            SyncStatus.synced,
            str(existing_by_uid["id"]),
        )
        return {"status": "success", "order": existing_by_uid, "idempotent": True}

    if get_stored_order(tenant_id, order.id) is not None:
        raise HTTPException(status_code=409, detail="Order ID already exists")
    order.payment_method = validate_payment_method(order.payment_method)
    if order.kitchen_station not in KITCHEN_STATIONS:
        raise HTTPException(status_code=422, detail=f"Unsupported kitchen station. Allowed stations: {', '.join(KITCHEN_STATIONS)}")
    for payment in order.payments:
        validate_payment_method(str(payment.get("method", "")))

    order_record = order.model_dump()
    if current_user:
        current_roles = current_user.get("roles") or []
        order_record["created_by_user_id"] = str(current_user.get("id") or "")
        order_record["created_by_employee_id"] = str(current_user.get("employee_id") or "")
        order_record["created_by_role"] = ",".join(current_roles)
    else:
        order_record["created_by_user_id"] = ""
        order_record["created_by_employee_id"] = ""
        order_record["created_by_role"] = "PUBLIC"
    metadata = dict(order_record.get("metadata", {}))
    metadata["tab_label"] = str(order_record.get("tab_label") or "").strip()[:80]
    metadata["ticket_type"] = str(order.ticket_type or "original")
    if order.parent_order_id is not None:
        metadata["parent_order_id"] = int(order.parent_order_id)
    metadata["kitchen_sent_at"] = datetime.now(timezone.utc).isoformat()
    order_record["metadata"] = metadata
    if not order_record.get("session_ticket_number"):
        order_record["session_ticket_number"] = next_session_ticket_number(tenant_id, session["id"])
    order_record["waiter_name"] = first_name(order_record.get("waiter_name", ""))
    order_record["items"] = normalize_order_items(order_record["items"])
    order_record["status"] = OrderStatus.queued.value
    order_record["order_ref"] = order_record["order_ref"] or f"{session['id']}-T{order_record['session_ticket_number']}"
    order_record["created_at"] = datetime.now(timezone.utc).isoformat()
    order_record["updated_at"] = order_record["created_at"]

    for attempt in range(5):
        try:
            save_order(tenant_id, order_record)
            break
        except sqlite3.IntegrityError as exc:
            if "session_ticket" not in str(exc) or attempt == 4:
                raise
            order_record["session_ticket_number"] = next_session_ticket_number(tenant_id, session["id"])
            order_record["order_ref"] = f"{session['id']}-T{order_record['session_ticket_number']}"
    enqueue_kitchen_print_jobs(tenant_id, order_record)
    # Reserve the table before applying any payment included with order
    # creation. A fully paid upfront ticket can then reconcile it back to
    # available; setting it occupied after payment would resurrect a stale
    # table pointer.
    with get_db_connection() as connection:
        set_restaurant_table_state(
            connection,
            tenant_id,
            str(order.table_number),
            "occupied",
            order.guest_count,
            order.id,
        )
    for payment_payload in order.payments:
        add_order_payment(tenant_id, order.id, OrderPaymentCreate(**payment_payload), current_user)
    consume_inventory_for_order(tenant_id, order_record)
    record_pos_sync_event(
        tenant_id,
        order.client_order_uid,
        "orders",
        order_record,
        SyncStatus.synced,
        str(order_record["id"]),
    )

    print(f"New Order Received at POS: {order_record}")
    await broadcast_order_event(tenant_id, {
        "event": "NEW_ORDER",
        "data": kitchen_order_payload(order_record, tenant_id)
    })
    return {"status": "success", "order": order_record}


@app.patch("/api/orders/{tenant_id}/{order_id}/status")
@synchronized_pos_mutation
async def update_order_status(tenant_id: str, order_id: int, status_update: OrderStatusUpdate, authorization: str = Header(default="")):
    # Manual cancellation/correction is management work. Kitchen progression
    # uses the dedicated, kitchen-authorized KDS endpoint.
    require_system_admin_user(tenant_id, authorization)
    existing = get_stored_order(tenant_id, order_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if status_update.status == OrderStatus.cancelled:
        raise HTTPException(status_code=409, detail="Whole-ticket cancellation is disabled. Request cancellation for a specific menu item.")
    require_order_session_active(tenant_id, existing)
    order_record = set_stored_order_status(tenant_id, order_id, status_update.status)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")

    await broadcast_order_event(tenant_id, {
        "event": "ORDER_STATUS_UPDATED",
        "data": {
            "id": order_id,
            "status": order_record["status"],
            "updated_at": order_record["updated_at"],
        }
    })
    return {"status": "success", "order": order_record}


@app.put("/api/orders/{tenant_id}/{order_id}")
@synchronized_pos_mutation
async def update_order(
    tenant_id: str,
    order_id: int,
    order_update: OrderUpdate,
    authorization: str = Header(default=""),
):
    """Replace the editable contents of an open ticket and refresh its KDS card."""
    current_user = require_pos_service_user(tenant_id, authorization)
    existing = get_stored_order(tenant_id, order_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Order not found")
    require_order_session_active(tenant_id, existing)
    if existing["status"] in {"completed", "archived", "cancelled", "refunded"}:
        raise HTTPException(status_code=409, detail="This order can no longer be edited")
    if is_waiter_only_user(current_user):
        waiter_name = first_name(current_user.get("employee_name") or current_user.get("username") or "Waiter")
        if str(existing.get("waiter_name") or "") not in service_worker_order_names(current_user):
            raise HTTPException(status_code=403, detail="Waiters can only edit their own orders")
        order_update.waiter_name = waiter_name
        for item in order_update.items:
            item.entry_source = "W"
            item.entered_by = current_user["id"]
            item.entered_by_name = waiter_name
            item.responsible_waiter = waiter_name
    if not order_update.items:
        raise HTTPException(status_code=422, detail="An order must contain at least one item")
    if order_update.kitchen_station not in KITCHEN_STATIONS:
        raise HTTPException(status_code=422, detail=f"Unsupported kitchen station. Allowed stations: {', '.join(KITCHEN_STATIONS)}")

    updated = {
        **existing,
        **order_update.model_dump(),
        "id": order_id,
        "items": normalize_order_items([item.model_dump() for item in order_update.items]),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    existing_by_line = {str(item.get("line_id")): item for item in existing.get("items", [])}
    incoming_line_ids = {str(item.get("line_id")) for item in updated["items"]}
    for item in updated["items"]:
        prior = existing_by_line.get(str(item.get("line_id")))
        if prior:
            for key in ("is_cancelled", "cancellation_status", "cancellation_request_id"):
                item[key] = prior.get(key, item.get(key))
    if any(item.get("cancellation_status") == "pending" and str(item.get("line_id")) not in incoming_line_ids for item in existing.get("items", [])):
        raise HTTPException(status_code=409, detail="A menu item awaiting cancellation review cannot be removed or edited.")
    incoming_by_line = {str(item.get("line_id")): item for item in updated["items"]}
    protected_item_fields = ("product_id", "name", "price", "qty", "discount", "note")
    for prior in existing.get("items", []):
        if prior.get("cancellation_status") != "pending":
            continue
        incoming = incoming_by_line.get(str(prior.get("line_id"))) or {}
        if any(incoming.get(field) != prior.get(field) for field in protected_item_fields):
            raise HTTPException(status_code=409, detail="A menu item awaiting cancellation review cannot be changed until the administrator decides.")
    updated_metadata = dict(existing.get("metadata", {}))
    updated_metadata["tab_label"] = str(order_update.tab_label or existing.get("tab_label") or "").strip()[:80]
    was_draft = existing.get("status") == OrderStatus.draft.value
    if was_draft:
        updated_metadata["draft"] = False
        updated_metadata["kitchen_sent_at"] = datetime.now(timezone.utc).isoformat()
        updated["status"] = OrderStatus.queued.value
        updated["session_ticket_number"] = next_session_ticket_number(tenant_id, existing.get("session_id") or "")
        updated["order_ref"] = f"{existing.get('session_id')}-T{updated['session_ticket_number']}"
    else:
        updated_metadata.setdefault("kitchen_sent_at", existing.get("created_at") or datetime.now(timezone.utc).isoformat())
    updated["metadata"] = updated_metadata
    restore_inventory_for_order(tenant_id, existing)
    save_order(tenant_id, updated)
    consume_inventory_for_order(tenant_id, updated)
    if str(updated.get("table_number", "")) not in {"", "Walk-in"}:
        with get_db_connection() as connection:
            set_restaurant_table_state(connection, tenant_id, str(updated["table_number"]), "occupied", updated.get("guest_count", 1), order_id)
    enqueue_kitchen_print_jobs(tenant_id, updated)
    record_pos_sync_event(tenant_id, f"update-{order_id}-{updated['updated_at']}", "orders", updated, SyncStatus.synced, str(order_id))
    await broadcast_order_event(tenant_id, {"event": "ORDER_UPDATED", "data": kitchen_order_payload(updated, tenant_id)})
    return {"status": "success", "order": updated}


@app.patch("/api/orders/{tenant_id}/{order_id}/items/{item_index}/status")
@synchronized_pos_mutation
async def update_order_item_status(
    tenant_id: str,
    order_id: int,
    item_index: int,
    status_update: OrderItemStatusUpdate,
    authorization: str = Header(default=""),
):
    require_kitchen_user(tenant_id, authorization)
    existing = get_stored_order(tenant_id, order_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Order not found")
    require_order_session_active(tenant_id, existing)
    order_record = set_stored_order_item_status(
        tenant_id,
        order_id,
        item_index,
        status_update.status,
    )
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")

    await broadcast_order_event(tenant_id, {
        "event": "ORDER_ITEM_STATUS_UPDATED",
        "data": kitchen_order_payload(order_record, tenant_id)
    })
    return {"status": "success", "order": order_record}


@app.post("/api/orders/{tenant_id}/{order_id}/payments")
@synchronized_pos_mutation
async def post_order_payment(tenant_id: str, order_id: int, payment: OrderPaymentCreate, authorization: str = Header(default="")):
    current_user = require_pos_service_user(tenant_id, authorization)
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if is_waiter_only_user(current_user) and str(order_record.get("waiter_name") or "") not in service_worker_order_names(current_user):
        raise HTTPException(status_code=403, detail="Waiters can only take payment for their own orders")
    # Addition tickets are separate kitchen cards but remain one customer bill.
    # Allocate one cashier payment across the parent and its linked additions.
    group_orders = linked_order_group(tenant_id, order_id)
    group_order_ids = [int(candidate["id"]) for candidate in group_orders]
    request_event_id = str((payment.metadata or {}).get("payment_event_id") or "")
    if payment.reference or request_event_id:
        existing_by_order = list_order_payments_for_orders(tenant_id, group_order_ids)
        existing_event = []
        for candidate in group_orders:
            for existing in existing_by_order.get(int(candidate["id"]), []):
                existing_reference = str(existing.get("reference") or "")
                reference_matches = bool(payment.reference) and (
                    existing_reference == payment.reference
                    or re.fullmatch(re.escape(payment.reference) + r"-\d+", existing_reference) is not None
                )
                existing_event_id = str((existing.get("metadata") or {}).get("payment_event_id") or "")
                event_matches = bool(request_event_id) and existing_event_id == request_event_id
                if reference_matches or event_matches:
                    existing_event.append(existing)
        if existing_event:
            existing_event.sort(key=lambda item: int(item.get("id") or 0))
            group_paid = sum(get_order_payment_summary(tenant_id, int(candidate["id"]))["paid_total"] for candidate in group_orders)
            group_total = sum(calculate_order_total(candidate) for candidate in group_orders)
            event_metadata = existing_event[0].get("metadata") or {}
            received_amount = max(float(event_metadata.get("received_amount", 0) or 0), sum(float(item.get("amount", 0) or 0) for item in existing_event))
            tip_amount = max(float((item.get("metadata") or {}).get("tip_amount", 0) or 0) for item in existing_event)
            return {
                "status": "success",
                "payment": existing_event[-1],
                "payments": existing_event,
                "group_order_ids": group_order_ids,
                "paid_total": round(group_paid, 2),
                "group_total": round(group_total, 2),
                "balance_due": round(max(0.0, group_total - group_paid), 2),
                "received_amount": round(received_amount, 2),
                "tip_amount": round(tip_amount, 2),
                "idempotent_replay": True,
            }
    if any(item.get("cancellation_status") == "pending" for candidate in group_orders for item in candidate.get("items", [])):
        raise HTTPException(status_code=409, detail="A menu item cancellation is awaiting administrator review. Payment is paused until the request is decided.")
    group_outstanding = round(sum(
        max(0.0, calculate_order_total(candidate) - get_order_payment_summary(tenant_id, int(candidate["id"]))["paid_total"])
        for candidate in group_orders
    ), 2)
    if float(payment.amount) > group_outstanding + 0.01:
        raise HTTPException(status_code=422, detail="Payment amount cannot exceed the outstanding order total")
    received_amount = round(float(payment.received_amount if payment.received_amount is not None else payment.amount), 2)
    tip_amount = round(float(payment.tip_amount or 0), 2)
    expected_tip = round(received_amount - float(payment.amount), 2)
    if received_amount + 0.01 < float(payment.amount):
        raise HTTPException(status_code=422, detail="Received amount cannot be less than the amount applied to the order")
    if abs(tip_amount - expected_tip) > 0.01:
        raise HTTPException(status_code=422, detail="Tip must equal the amount received above the order total")
    # One request is one payment event, even when its amount is allocated over
    # the original ticket and addition tickets.
    payment_event_id = str((payment.metadata or {}).get("payment_event_id") or f"evt-{secrets.token_urlsafe(18)}")
    payment_metadata = {
        **(payment.metadata or {}),
        "payment_event_id": payment_event_id,
        "received_amount": received_amount,
        "tip_amount": tip_amount,
    }
    remaining_amount = float(payment.amount)
    payment_records = []
    for index, candidate in enumerate(group_orders):
        paid_total = get_order_payment_summary(tenant_id, int(candidate["id"]))["paid_total"]
        outstanding = max(0.0, round(calculate_order_total(candidate) - paid_total, 2))
        allocation = min(remaining_amount, outstanding)
        if allocation <= 0:
            continue
        reference = payment.reference
        if len(group_orders) > 1 and reference:
            reference = f"{reference}-{index}"
        payment_records.append(add_order_payment(
            tenant_id,
            int(candidate["id"]),
            OrderPaymentCreate(method=payment.method, amount=allocation, reference=reference, metadata=payment_metadata),
            current_user,
        ))
        remaining_amount = round(remaining_amount - allocation, 2)
        if remaining_amount <= 0:
            break
    if not payment_records:
        raise HTTPException(status_code=409, detail="This order group is already fully paid")
    group_paid = sum(get_order_payment_summary(tenant_id, int(candidate["id"]))["paid_total"] for candidate in group_orders)
    group_total = sum(calculate_order_total(candidate) for candidate in group_orders)
    payment_summary = {"payments": payment_records, "paid_total": round(group_paid, 2), "group_total": round(group_total, 2), "balance_due": round(max(0.0, group_total - group_paid), 2), "received_amount": received_amount, "tip_amount": tip_amount}
    response = {"status": "success", "payment": payment_records[-1], "group_order_ids": [item["id"] for item in group_orders], **payment_summary}
    if payment_summary["paid_total"] >= payment_summary["group_total"]:
        table_id = str(order_record.get("table_number") or "")
        if table_id and table_id != "Walk-in":
            table = next((item for item in list_restaurant_tables(tenant_id) if str(item.get("id")) == table_id), None)
            if table:
                response["table"] = table
                await broadcast_order_event(tenant_id, {"event": "TABLE_UPDATED", "data": {
                    "table_id": table_id,
                    "status": table.get("status", "available"),
                    "current_order_id": table.get("current_order_id"),
                    "guest_count": table.get("guest_count", 0),
                    "waiter_name": table.get("waiter_name", ""),
                }})
    return response


@app.get("/api/orders/{tenant_id}/{order_id}/payments")
async def get_order_payments(tenant_id: str, order_id: int, authorization: str = Header(default="")):
    current_user = require_pos_service_user(tenant_id, authorization)
    order_record = get_stored_order(tenant_id, order_id)
    if order_record is None:
        raise HTTPException(status_code=404, detail="Order not found")
    if is_waiter_only_user(current_user):
        waiter_names = service_worker_order_names(current_user)
        if str(order_record.get("waiter_name") or "") not in waiter_names:
            raise HTTPException(status_code=403, detail="Waiters can only view payments for their own orders")
    return get_order_payment_summary(tenant_id, order_id)


@app.post("/api/orders/{tenant_id}/{order_id}/receipt-reprints")
async def reprint_order_receipt(tenant_id: str, order_id: int, payload: OrderActionRequest, authorization: str = Header(default="")):
    actor = require_pos_register_control(tenant_id, authorization)
    if get_stored_order(tenant_id, order_id) is None:
        raise HTTPException(status_code=404, detail="Order not found")
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        row = connection.execute(
            """
            INSERT INTO receipt_reprints (tenant_id, order_id, printed_by, channel, created_at)
            VALUES (?, ?, ?, ?, ?)
            RETURNING *
            """,
            (tenant_id, order_id, str(actor.get("id") or ""), payload.reason or "thermal", timestamp),
        ).fetchone()
    return {"status": "success", "reprint": dict(row)}


@app.post("/api/orders/{tenant_id}/{order_id}/actions/{action}")
async def post_order_action(tenant_id: str, order_id: int, action: str, payload: OrderActionRequest, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    order = run_order_action(tenant_id, order_id, action, payload)
    return {"status": "success", "order": order}


@app.get("/api/payment-methods/{tenant_id}")
async def get_payment_methods(tenant_id: str):
    return {
        "methods": [
            {"id": method, "name": method, "adapter": PAYMENT_ADAPTERS[method].__class__.__name__, "enabled": True}
            for method in ALLOWED_PAYMENT_METHODS
        ]
    }


@app.get("/api/tables/{tenant_id}")
@synchronized_pos_mutation
async def get_tables(tenant_id: str):
    return {"tables": list_restaurant_tables(tenant_id)}


@app.get("/api/tables/{tenant_id}/{table_id}/tabs")
async def get_table_tabs(tenant_id: str, table_id: str, authorization: str = Header(default="")):
    raise HTTPException(status_code=410, detail="Table tabs are temporarily disabled")


@app.put("/api/tables/{tenant_id}/{table_id}")
async def put_table(tenant_id: str, table_id: str, table: RestaurantTableUpsert, authorization: str = Header(default="")):
    # Table definitions affect every service terminal.  Keep this separate from
    # the waiter/cashier permission used to work with an already configured table.
    require_system_admin_user(tenant_id, authorization)
    table.id = table_id
    return {"status": "success", "table": upsert_restaurant_table(tenant_id, table)}


@app.post("/api/tables/{tenant_id}/{table_id}/release")
async def release_table(tenant_id: str, table_id: str, authorization: str = Header(default="")):
    user = get_current_user_from_header(tenant_id, authorization)
    roles = set(user.get("roles", []))
    if not roles.intersection({"WAITER", "CASHIER", "DEPARTMENT_MANAGER", "SYSTEM_ADMIN"}) and "*" not in set(user.get("permissions", [])):
        raise HTTPException(status_code=403, detail="Only service staff can release a table")
    if str(table_id).strip() == "Walk-in":
        raise HTTPException(status_code=422, detail="Walk-in orders do not use a table")
    canonical_table_id = resolve_restaurant_table_id(tenant_id, table_id)
    if not canonical_table_id:
        raise HTTPException(status_code=404, detail="Table not found")
    table_id = canonical_table_id
    # A completed kitchen ticket may still be unpaid, so it continues to occupy
    # the table until payment or explicit cancellation.
    active_statuses = {
        OrderStatus.draft.value, OrderStatus.held.value, OrderStatus.queued.value,
        OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value,
    }
    active_orders = [
        order for order in list_stored_orders(tenant_id)
        if str(order.get("table_number")) == table_id and order.get("status") in active_statuses
        and not order_is_settled(tenant_id, order)
    ]
    if active_orders:
        raise HTTPException(status_code=409, detail="Table cannot be released while it has active orders")
    with get_db_connection() as connection:
        set_restaurant_table_state(connection, tenant_id, table_id, "available", 0, None)
        log_audit(connection, tenant_id, "", "Release Table", "restaurant_tables", table_id)
    return {"status": "success", "table": next(table for table in list_restaurant_tables(tenant_id) if table["id"] == table_id)}


@app.get("/api/reservations/{tenant_id}")
async def get_reservations(tenant_id: str, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"reservations": list_restaurant_reservations(tenant_id)}


@app.post("/api/reservations/{tenant_id}")
async def post_reservation(tenant_id: str, reservation: ReservationCreate, authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"status": "success", "reservation": create_restaurant_reservation(tenant_id, reservation)}


@app.get("/api/notifications/{tenant_id}")
async def get_notifications(tenant_id: str, unread_only: bool = Query(default=False), authorization: str = Header(default="")):
    require_pos_reporting_user(tenant_id, authorization)
    return {"notifications": list_notifications(tenant_id, unread_only)}


@app.post("/api/notifications/{tenant_id}")
async def post_notification(tenant_id: str, notification: NotificationCreate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    return {"status": "success", "notification": create_notification_record(tenant_id, notification)}


def message_participants(tenant_id: str, conversation_id: str) -> list[dict]:
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT participant.user_id, app_user.username, app_user.employee_id,
                   employee.first_name || ' ' || employee.last_name AS employee_name
            FROM message_participants participant
            JOIN users app_user ON app_user.tenant_id = participant.tenant_id AND app_user.id = participant.user_id
            LEFT JOIN employees employee ON employee.tenant_id = app_user.tenant_id AND employee.id = app_user.employee_id
            WHERE participant.tenant_id = ? AND participant.conversation_id = ?
            ORDER BY participant.joined_at ASC, participant.user_id ASC
            """,
            (tenant_id, conversation_id),
        ).fetchall()
    return [
        {
            "user_id": row["user_id"],
            "display_name": (row["employee_name"] or row["username"] or "ERP user").strip(),
            "employee_id": row["employee_id"] or "",
        }
        for row in rows
    ]


def require_message_participant(tenant_id: str, conversation_id: str, user_id: str) -> None:
    with get_db_connection() as connection:
        conversation = connection.execute(
            "SELECT id FROM message_conversations WHERE tenant_id = ? AND id = ?",
            (tenant_id, conversation_id),
        ).fetchone()
        participant = connection.execute(
            "SELECT 1 FROM message_participants WHERE tenant_id = ? AND conversation_id = ? AND user_id = ?",
            (tenant_id, conversation_id, user_id),
        ).fetchone()
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if participant is None:
        raise HTTPException(status_code=403, detail="You are not a participant in this conversation")


def message_conversation_summary(tenant_id: str, conversation_id: str, current_user_id: str) -> dict:
    participants = message_participants(tenant_id, conversation_id)
    with get_db_connection() as connection:
        conversation = connection.execute(
            "SELECT * FROM message_conversations WHERE tenant_id = ? AND id = ?",
            (tenant_id, conversation_id),
        ).fetchone()
        latest = connection.execute(
            "SELECT id, sender_user_id, body, created_at FROM messages WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
            (tenant_id, conversation_id),
        ).fetchone()
        participant = connection.execute(
            "SELECT last_read_at FROM message_participants WHERE tenant_id = ? AND conversation_id = ? AND user_id = ?",
            (tenant_id, conversation_id, current_user_id),
        ).fetchone()
        last_read_at = participant["last_read_at"] if participant else ""
        unread = connection.execute(
            "SELECT COUNT(*) FROM messages WHERE tenant_id = ? AND conversation_id = ? AND sender_user_id <> ? AND (? = '' OR created_at > ?)",
            (tenant_id, conversation_id, current_user_id, last_read_at, last_read_at),
        ).fetchone()[0]
    other = next((item for item in participants if item["user_id"] != current_user_id), None)
    return {
        "id": conversation_id,
        "current_user_id": current_user_id,
        "type": conversation["conversation_type"] if conversation else "direct",
        "participants": participants,
        "display_name": other["display_name"] if other else "Conversation",
        "last_message": dict(latest) if latest else None,
        "unread_count": int(unread or 0),
        "updated_at": conversation["updated_at"] if conversation else "",
    }


@app.get("/api/messages/{tenant_id}/users")
async def get_message_recipients(tenant_id: str, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    users = list_users(tenant_id, include_inactive=False)
    recipients = [
        {
            "id": user["id"],
            "display_name": (user.get("employee_name") or user.get("username") or "ERP user").strip(),
            "employee_id": user.get("employee_id", ""),
            "roles": user.get("roles", []),
        }
        for user in users
        if user["id"] != current_user["id"]
    ]
    return {"users": recipients}


@app.get("/api/messages/{tenant_id}/conversations")
async def get_message_conversations(tenant_id: str, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    with get_db_connection() as connection:
        rows = connection.execute(
            """
            SELECT conversation.id
            FROM message_conversations conversation
            JOIN message_participants participant
              ON participant.tenant_id = conversation.tenant_id AND participant.conversation_id = conversation.id
            WHERE conversation.tenant_id = ? AND participant.user_id = ?
            ORDER BY conversation.updated_at DESC, conversation.id DESC
            """,
            (tenant_id, current_user["id"]),
        ).fetchall()
    return {"conversations": [message_conversation_summary(tenant_id, row["id"], current_user["id"]) for row in rows]}


@app.post("/api/messages/{tenant_id}/conversations")
async def start_message_conversation(tenant_id: str, payload: MessageConversationCreate, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    recipient = get_user(tenant_id, payload.recipient_user_id)
    body = payload.body.strip()
    if recipient is None or not recipient["is_active"]:
        raise HTTPException(status_code=404, detail="ERP user not found or inactive")
    if recipient["id"] == current_user["id"]:
        raise HTTPException(status_code=400, detail="Choose another ERP user")
    if not body:
        raise HTTPException(status_code=422, detail="Message cannot be empty")

    now = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        existing = connection.execute(
            """
            SELECT conversation.id
            FROM message_conversations conversation
            JOIN message_participants sender
              ON sender.tenant_id = conversation.tenant_id AND sender.conversation_id = conversation.id AND sender.user_id = ?
            JOIN message_participants recipient
              ON recipient.tenant_id = conversation.tenant_id AND recipient.conversation_id = conversation.id AND recipient.user_id = ?
            WHERE conversation.tenant_id = ? AND conversation.conversation_type = 'direct'
              AND (SELECT COUNT(*) FROM message_participants count_participant WHERE count_participant.tenant_id = conversation.tenant_id AND count_participant.conversation_id = conversation.id) = 2
            ORDER BY conversation.updated_at DESC LIMIT 1
            """,
            (current_user["id"], recipient["id"], tenant_id),
        ).fetchone()
        if existing:
            conversation_id = existing["id"]
            connection.execute(
                "INSERT INTO messages (tenant_id, id, conversation_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (tenant_id, secrets.token_hex(12), conversation_id, current_user["id"], body, now),
            )
            connection.execute(
                "UPDATE message_conversations SET updated_at = ? WHERE tenant_id = ? AND id = ?",
                (now, tenant_id, conversation_id),
            )
            connection.execute(
                "UPDATE message_participants SET last_read_at = ? WHERE tenant_id = ? AND conversation_id = ? AND user_id = ?",
                (now, tenant_id, conversation_id, current_user["id"]),
            )
        else:
            conversation_id = f"MSG-{secrets.token_hex(8).upper()}"
            connection.execute(
                "INSERT INTO message_conversations (tenant_id, id, conversation_type, created_by_user_id, created_at, updated_at) VALUES (?, ?, 'direct', ?, ?, ?)",
                (tenant_id, conversation_id, current_user["id"], now, now),
            )
            connection.execute(
                "INSERT INTO message_participants (tenant_id, conversation_id, user_id, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, '')",
                (tenant_id, conversation_id, current_user["id"], now, now, tenant_id, conversation_id, recipient["id"], now),
            )
            connection.execute(
                "INSERT INTO messages (tenant_id, id, conversation_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (tenant_id, secrets.token_hex(12), conversation_id, current_user["id"], body, now),
            )
    return {"status": "success", "conversation": message_conversation_summary(tenant_id, conversation_id, current_user["id"])}


@app.get("/api/messages/{tenant_id}/conversations/{conversation_id}")
async def get_message_thread(tenant_id: str, conversation_id: str, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    require_message_participant(tenant_id, conversation_id, current_user["id"])
    now = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        rows = connection.execute(
            "SELECT id, sender_user_id, body, created_at FROM messages WHERE tenant_id = ? AND conversation_id = ? ORDER BY created_at ASC, id ASC LIMIT 200",
            (tenant_id, conversation_id),
        ).fetchall()
        connection.execute(
            "UPDATE message_participants SET last_read_at = ? WHERE tenant_id = ? AND conversation_id = ? AND user_id = ?",
            (now, tenant_id, conversation_id, current_user["id"]),
        )
    return {
        "conversation": message_conversation_summary(tenant_id, conversation_id, current_user["id"]),
        "messages": [dict(row) for row in rows],
    }


@app.post("/api/messages/{tenant_id}/conversations/{conversation_id}/messages")
async def post_message(tenant_id: str, conversation_id: str, payload: MessageSend, authorization: str = Header(default="")):
    current_user = get_current_user_from_header(tenant_id, authorization)
    require_message_participant(tenant_id, conversation_id, current_user["id"])
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=422, detail="Message cannot be empty")
    now = datetime.now(timezone.utc).isoformat()
    message_id = secrets.token_hex(12)
    with get_db_connection() as connection:
        connection.execute(
            "INSERT INTO messages (tenant_id, id, conversation_id, sender_user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (tenant_id, message_id, conversation_id, current_user["id"], body, now),
        )
        connection.execute(
            "UPDATE message_conversations SET updated_at = ? WHERE tenant_id = ? AND id = ?",
            (now, tenant_id, conversation_id),
        )
        connection.execute(
            "UPDATE message_participants SET last_read_at = ? WHERE tenant_id = ? AND conversation_id = ? AND user_id = ?",
            (now, tenant_id, conversation_id, current_user["id"]),
        )
    return {"status": "success", "message": {"id": message_id, "conversation_id": conversation_id, "sender_user_id": current_user["id"], "body": body, "created_at": now}}


@app.get("/api/kds/{tenant_id}/stations")
async def get_kitchen_stations(tenant_id: str, authorization: str = Header(default="")):
    require_kitchen_user(tenant_id, authorization)
    return {"stations": KITCHEN_STATIONS}


@app.get("/api/kds/{tenant_id}/print-jobs")
async def get_kitchen_print_jobs(tenant_id: str, status: str = Query(default=""), authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    with get_db_connection() as connection:
        if status:
            rows = connection.execute("SELECT * FROM kitchen_print_jobs WHERE tenant_id = ? AND status = ? ORDER BY created_at ASC", (tenant_id, status)).fetchall()
        else:
            rows = connection.execute("SELECT * FROM kitchen_print_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200", (tenant_id,)).fetchall()
    return {"jobs": [{"id": row["id"], "order_id": row["order_id"], "station": row["station"], "status": row["status"], "attempts": row["attempts"], "last_error": row["last_error"], "created_at": row["created_at"], "updated_at": row["updated_at"]} for row in rows]}


@app.get("/api/kds/{tenant_id}/printers")
async def get_kitchen_printers(tenant_id: str, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    with get_db_connection() as connection:
        rows = connection.execute("SELECT * FROM kitchen_printers WHERE tenant_id = ? ORDER BY name", (tenant_id,)).fetchall()
    return {"printers": [{"id": row["id"], "name": row["name"], "station": row["station"], "host": row["host"], "port": row["port"], "categories": safe_json_list(row["categories_json"]), "is_active": bool(row["is_active"]), "created_at": row["created_at"], "updated_at": row["updated_at"]} for row in rows]}


@app.post("/api/kds/{tenant_id}/printers")
async def create_kitchen_printer(tenant_id: str, printer: KitchenPrinterCreate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    printer_id = re.sub(r"[^a-z0-9-]+", "-", printer.name.lower()).strip("-") or secrets.token_hex(4)
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        connection.execute("INSERT INTO kitchen_printers (tenant_id, id, name, station, host, port, categories_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", (tenant_id, printer_id, printer.name.strip(), printer.station, printer.host.strip(), printer.port, json.dumps(printer.categories), int(printer.is_active), timestamp, timestamp))
    return {"status": "success", "id": printer_id}


@app.patch("/api/kds/{tenant_id}/printers/{printer_id}")
async def update_kitchen_printer(tenant_id: str, printer_id: str, printer: KitchenPrinterUpdate, authorization: str = Header(default="")):
    require_system_admin_user(tenant_id, authorization)
    timestamp = datetime.now(timezone.utc).isoformat()
    with get_db_connection() as connection:
        cursor = connection.execute("UPDATE kitchen_printers SET name = ?, station = ?, host = ?, port = ?, categories_json = ?, is_active = ?, updated_at = ? WHERE tenant_id = ? AND id = ?", (printer.name.strip(), printer.station, printer.host.strip(), printer.port, json.dumps(printer.categories), int(printer.is_active), timestamp, tenant_id, printer_id))
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Printer not found")
    return {"status": "success", "id": printer_id}


@app.get("/api/kds/{tenant_id}/performance")
async def get_kitchen_performance(tenant_id: str, authorization: str = Header(default="")):
    require_kitchen_user(tenant_id, authorization)
    orders = list_stored_orders(tenant_id)
    active = [order for order in orders if order["status"] in {OrderStatus.queued.value, OrderStatus.preparing.value, OrderStatus.ready.value, OrderStatus.completed.value}]
    by_station: dict[str, dict[str, Any]] = {}
    for order in active:
        station = order.get("kitchen_station") or "Main Kitchen"
        by_station.setdefault(station, {"station": station, "tickets": 0, "completed": 0, "items": 0})
        by_station[station]["tickets"] += 1
        by_station[station]["items"] += sum(float(item.get("qty", 0)) for item in order.get("items", []))
        if order["status"] == OrderStatus.completed.value:
            by_station[station]["completed"] += 1
    return {"stations": list(by_station.values()), "orders": active[-100:]}


@app.get("/", include_in_schema=False)
async def trading_homepage():
    """Serve the public MEEKAS Trading gateway at the root domain."""
    return FileResponse(FRONTEND_PATH / "landing.html")


@app.get("/healthz", include_in_schema=False)
async def healthz():
    """Lightweight readiness endpoint used by Docker and reverse proxy checks."""
    return {"status": "ok"}


if FRONTEND_PATH.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_PATH, html=True), name="frontend")
