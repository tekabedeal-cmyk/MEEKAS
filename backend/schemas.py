"""Enums and Pydantic request/response schemas for MEEKA's ERP.

Extracted from backend/main.py with identical definitions and validation rules.
"""

from enum import Enum
import secrets
from typing import Any, List

from pydantic import BaseModel, Field


class OrderStatus(str, Enum):
    queued = "queued"
    preparing = "preparing"
    draft = "draft"
    held = "held"
    ready = "ready"
    completed = "completed"
    archived = "archived"
    cancelled = "cancelled"
    refunded = "refunded"


class PosSessionStatus(str, Enum):
    opening = "opening"
    active = "active"
    closing = "closing"
    closed = "closed"


class SyncStatus(str, Enum):
    pending = "pending"
    processing = "processing"
    synced = "synced"
    failed = "failed"
    conflict = "conflict"


class ItemStatus(str, Enum):
    queued = "queued"
    preparing = "preparing"
    ready = "ready"
    completed = "completed"


class OrderItem(BaseModel):
    line_id: str = Field(default_factory=lambda: secrets.token_hex(12))
    product_id: str | None = None
    name: str
    price: float = Field(ge=0)
    qty: float = Field(gt=0)
    discount: float = Field(default=0, ge=0, le=100)
    recipe: str = ""
    status: ItemStatus = ItemStatus.queued
    entered_by: str = ""
    entered_by_name: str = ""
    entry_source: str = Field(default="C", pattern=r"^[CW]$")
    responsible_waiter: str = ""
    note: str = ""
    category: str = ""
    category_label: str = ""
    routing: str = "kds"
    is_cancelled: bool = False
    cancellation_status: str = ""
    cancellation_request_id: str = ""


class OrderCreate(BaseModel):
    id: int
    table_number: int | str
    waiter_name: str = "Unassigned"
    items: List[OrderItem]
    session_id: str = ""
    client_order_uid: str = ""
    order_ref: str = ""
    session_ticket_number: int = 0
    payment_method: str = "Cash"
    guest_count: int = Field(default=1, ge=1)
    order_discount: float = Field(default=0, ge=0, le=100)
    service_charge_rate: float = Field(default=0, ge=0, le=100)
    vat_rate: float = Field(default=15, ge=0, le=100)
    priority: str = "normal"
    kitchen_station: str = "Main Kitchen"
    source: str = "pos"
    fulfillment_type: str = "dine_in"
    notes: str = ""
    tab_label: str = ""
    payments: list[dict[str, Any]] = Field(default_factory=list)
    parent_order_id: int | None = None
    ticket_type: str = "original"


class OrderUpdate(BaseModel):
    """Editable POS fields for a ticket that has already reached the kitchen."""
    waiter_name: str = "Unassigned"
    items: List[OrderItem]
    table_number: int | str
    payment_method: str = "Cash"
    guest_count: int = Field(default=1, ge=1)
    order_discount: float = Field(default=0, ge=0, le=100)
    service_charge_rate: float = Field(default=0, ge=0, le=100)
    vat_rate: float = Field(default=15, ge=0, le=100)
    priority: str = "normal"
    kitchen_station: str = "Main Kitchen"
    notes: str = ""
    tab_label: str = ""


class DraftOrderUpsert(BaseModel):
    """A local POS ticket persisted before it is released to the kitchen."""
    id: int
    table_number: int | str
    waiter_name: str = "Unassigned"
    items: List[OrderItem] = Field(default_factory=list)
    session_id: str = ""
    guest_count: int = Field(default=1, ge=1)
    order_discount: float = Field(default=0, ge=0, le=100)
    service_charge_rate: float = Field(default=0, ge=0, le=100)
    vat_rate: float = Field(default=15, ge=0, le=100)
    priority: str = "normal"
    kitchen_station: str = "Main Kitchen"
    notes: str = ""
    tab_label: str = ""


class PublicOrderItem(BaseModel):
    product_id: str
    qty: float = Field(gt=0, le=50)


class PublicOrderCreate(BaseModel):
    table_number: str = ""
    items: List[PublicOrderItem]
    guest_count: int = Field(default=1, ge=1, le=20)
    notes: str = Field(default="", max_length=500)
    fulfillment_type: str = "dine_in"


class PosSessionOpen(BaseModel):
    cashier_name: str = "Main Cashier"
    opening_balance: float = Field(default=0, ge=0)
    business_date: str = ""


class PosCloseoutCartItem(BaseModel):
    name: str = Field(max_length=160)
    qty: float = Field(gt=0)
    price: float = Field(ge=0)
    discount: float = Field(default=0, ge=0, le=100)


class PosCloseoutCartSnapshot(BaseModel):
    table_number: str = ""
    order_id: str = ""
    kitchen_status: str = ""
    items: List[PosCloseoutCartItem] = Field(default_factory=list, max_length=100)


class PosSessionClose(BaseModel):
    counted_cash: float = Field(ge=0)
    note: str = ""
    proceed_with_unresolved: bool = False
    unsent_cart: PosCloseoutCartSnapshot | None = None


class PosCashMovementCreate(BaseModel):
    session_id: str
    amount: float
    movement_type: str = "cash_in"
    note: str = ""


class OrderStatusUpdate(BaseModel):
    status: OrderStatus


class OrderPaymentCreate(BaseModel):
    method: str
    amount: float = Field(gt=0)
    received_amount: float | None = Field(default=None, gt=0)
    tip_amount: float = Field(default=0, ge=0)
    reference: str = ""
    metadata: dict[str, Any] = Field(default_factory=dict)


class PaymentVerificationRequest(BaseModel):
    note: str = ""
    received_amount: float | None = Field(default=None, ge=0)


class PaymentNotReceivedRequest(BaseModel):
    note: str = ""


class KitchenPrinterCreate(BaseModel):
    name: str
    station: str = "Main Kitchen"
    host: str = ""
    port: int = Field(default=9100, ge=1, le=65535)
    categories: list[str] = Field(default_factory=list)
    is_active: bool = True


class KitchenPrinterUpdate(KitchenPrinterCreate):
    pass


class OrderActionRequest(BaseModel):
    reason: str = ""
    authorized_by: str = ""
    target_order_id: int | None = None
    table_number: str = ""
    guest_count: int | None = Field(default=None, ge=1)
    item_indexes: list[int] = Field(default_factory=list)
    payment: OrderPaymentCreate | None = None


class CancellationRequestCreate(BaseModel):
    reason: str = Field(min_length=1, max_length=500)
    cancel_all: bool = False


class ItemCancellationRequestCreate(BaseModel):
    reason: str = Field(min_length=1, max_length=500)


class CancellationDecisionRequest(BaseModel):
    approve: bool
    note: str = ""


class RestaurantTableUpsert(BaseModel):
    id: str
    name: str
    zone: str = "Main Floor"
    status: str = "available"
    seats: int = Field(default=4, ge=1)
    guest_count: int = Field(default=0, ge=0)
    current_order_id: int | None = None
    estimated_wait_minutes: int = Field(default=0, ge=0)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ReservationCreate(BaseModel):
    id: str = ""
    customer_name: str
    phone: str = ""
    email: str = ""
    party_size: int = Field(default=1, ge=1)
    reservation_time: str
    status: str = "reserved"
    table_id: str = ""
    deposit_amount: float = Field(default=0, ge=0)
    source: str = "walk_in"
    notes: str = ""


class NotificationCreate(BaseModel):
    module: str
    title: str
    message: str = ""
    severity: str = "info"
    metadata: dict[str, Any] = Field(default_factory=dict)


class MessageConversationCreate(BaseModel):
    recipient_user_id: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=4000)


class MessageSend(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class OrderItemStatusUpdate(BaseModel):
    status: ItemStatus


class ProductUpdate(BaseModel):
    category: str | None = None
    category_label: str | None = None
    name: str | None = None
    description: str | None = None
    price: float | None = Field(default=None, ge=0)
    image_url: str | None = None
    sort_order: int | None = None
    is_active: bool | None = None


class ProductCreate(BaseModel):
    id: str
    category: str
    category_label: str
    name: str
    description: str = ""
    price: float = Field(ge=0)
    image_url: str = ""
    sort_order: int = 100
    is_active: bool = True


class InventoryItemCreate(BaseModel):
    id: str
    name: str
    category: str = "General"
    unit: str = "unit"
    quantity_on_hand: float = Field(default=0, ge=0)
    par_level: float = Field(default=0, ge=0)
    reorder_point: float = Field(default=0, ge=0)
    reorder_qty: float = Field(default=0, ge=0)
    unit_cost: float = Field(default=0, ge=0)
    supplier: str = ""
    storage_location: str = ""
    is_active: bool = True


class InventoryItemUpdate(BaseModel):
    name: str | None = None
    category: str | None = None
    unit: str | None = None
    par_level: float | None = Field(default=None, ge=0)
    reorder_point: float | None = Field(default=None, ge=0)
    reorder_qty: float | None = Field(default=None, ge=0)
    unit_cost: float | None = Field(default=None, ge=0)
    supplier: str | None = None
    storage_location: str | None = None
    is_active: bool | None = None


class InventoryAdjustment(BaseModel):
    item_id: str
    quantity_delta: float
    reason: str = "Manual adjustment"
    reference: str = ""
    location_id: str = "stock"


class RecipeIngredientUpsert(BaseModel):
    inventory_item_id: str
    quantity: float = Field(gt=0)


class StockLocationCreate(BaseModel):
    id: str
    name: str
    usage: str = "internal"
    parent_id: str = ""
    is_active: bool = True


class StockTransferLine(BaseModel):
    item_id: str
    quantity: float = Field(gt=0)


class StockTransferCreate(BaseModel):
    source_location_id: str
    destination_location_id: str
    reason: str = "Internal transfer"
    reference: str = ""
    lines: list[StockTransferLine]


class StockReservationCreate(BaseModel):
    item_id: str
    quantity: float = Field(gt=0)
    source_location_id: str = "stock"
    reference: str = ""
    expires_at: str = ""


class KitchenRequisitionLine(BaseModel):
    item_id: str
    quantity: float = Field(gt=0)


class KitchenRequisitionCreate(BaseModel):
    department: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=500)
    lines: list[KitchenRequisitionLine] = Field(min_length=1, max_length=100)


class DepartmentCreate(BaseModel):
    id: str
    name: str
    code: str
    parent_id: str = ""
    manager_employee_id: str = ""
    description: str = ""
    is_active: bool = True


class DepartmentUpdate(BaseModel):
    name: str | None = None
    code: str | None = None
    parent_id: str | None = None
    manager_employee_id: str | None = None
    description: str | None = None
    is_active: bool | None = None


class EmployeeCreate(BaseModel):
    id: str
    employee_id: str
    first_name: str
    middle_name: str = ""
    last_name: str
    preferred_name: str = ""
    profile_photo: str = ""
    gender: str = ""
    date_of_birth: str = ""
    nationality: str = ""
    marital_status: str = ""
    work_email: str = ""
    personal_email: str = ""
    work_phone: str = ""
    mobile_phone: str = ""
    emergency_contact: str = ""
    emergency_contact_relationship: str = ""
    employee_number: str = ""
    department_id: str = ""
    position: str = ""
    job_title: str = ""
    manager_employee_id: str = ""
    employment_type: str = "Full-time"
    employment_status: str = "Active"
    weekly_rest_days: list[str] = Field(default_factory=list)
    shift_start_time: str = "09:00"
    joining_date: str = ""
    probation_end_date: str = ""
    termination_date: str = ""
    work_location: str = ""
    company: str = ""
    branch: str = ""
    address: str = ""
    city: str = ""
    state: str = ""
    country: str = ""
    postal_code: str = ""
    national_id: str = ""
    passport_number: str = ""
    tax_number: str = ""
    bank_name: str = ""
    account_number: str = ""
    account_holder: str = ""
    payment_method: str = "Bank Transfer"
    linked_user_account: str = ""
    roles: list[str] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)
    is_active: bool = True


class EmployeeUpdate(BaseModel):
    employee_id: str | None = None
    first_name: str | None = None
    middle_name: str | None = None
    last_name: str | None = None
    preferred_name: str | None = None
    profile_photo: str | None = None
    gender: str | None = None
    date_of_birth: str | None = None
    nationality: str | None = None
    marital_status: str | None = None
    work_email: str | None = None
    personal_email: str | None = None
    work_phone: str | None = None
    mobile_phone: str | None = None
    emergency_contact: str | None = None
    emergency_contact_relationship: str | None = None
    employee_number: str | None = None
    department_id: str | None = None
    position: str | None = None
    job_title: str | None = None
    manager_employee_id: str | None = None
    employment_type: str | None = None
    employment_status: str | None = None
    weekly_rest_days: list[str] | None = None
    shift_start_time: str | None = None
    joining_date: str | None = None
    probation_end_date: str | None = None
    termination_date: str | None = None
    work_location: str | None = None
    company: str | None = None
    branch: str | None = None
    address: str | None = None
    city: str | None = None
    state: str | None = None
    country: str | None = None
    postal_code: str | None = None
    national_id: str | None = None
    passport_number: str | None = None
    tax_number: str | None = None
    bank_name: str | None = None
    account_number: str | None = None
    account_holder: str | None = None
    payment_method: str | None = None
    linked_user_account: str | None = None
    roles: list[str] | None = None
    permissions: list[str] | None = None
    is_active: bool | None = None


class EmployeeSkillCreate(BaseModel):
    employee_id: str
    category: str
    skill_name: str
    proficiency_level: str = "Intermediate"
    experience_years: float = Field(default=0, ge=0)
    certification: str = ""
    expiration_date: str = ""


class EmployeeDocumentCreate(BaseModel):
    employee_id: str
    document_type: str
    title: str
    file_name: str
    file_url: str = ""
    version: int = Field(default=1, ge=1)
    access_level: str = "HR"


class UserCreate(BaseModel):
    username: str
    email: str = ""
    employee_id: str = ""
    is_active: bool = True


class UserUpdate(BaseModel):
    username: str | None = None
    email: str | None = None
    employee_id: str | None = None
    is_active: bool | None = None


class PinReset(BaseModel):
    pin: str | None = Field(default=None, pattern=r"^\d{4}$")


class RoleCreate(BaseModel):
    name: str
    description: str = ""
    level: int = 10


class RoleUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    level: int | None = None


class PermissionCreate(BaseModel):
    code: str
    name: str
    module: str = "general"


class PinLoginRequest(BaseModel):
    user_id: str = ""
    pin: str = Field(pattern=r"^\d{4}$")


class AttendanceClockIn(BaseModel):
    note: str = ""


class UserRoleAssignment(BaseModel):
    user_id: str
    role_id: str


class RolePermissionAssignment(BaseModel):
    role_id: str
    permission_id: str


class EmployeeUserCreate(BaseModel):
    username: str = ""
    email: str = ""
    role_ids: list[str] = Field(default_factory=list)


class ErpRecordCreate(BaseModel):
    id: str = ""
    name: str
    status: str = "active"
    amount: float = 0
    metadata: dict[str, Any] = Field(default_factory=dict)


class ErpRecordUpdate(BaseModel):
    name: str | None = None
    status: str | None = None
    amount: float | None = None
    metadata: dict[str, Any] | None = None
