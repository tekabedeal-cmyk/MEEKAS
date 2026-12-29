"""Core safety-net tests for MEEKA's ERP.

These tests always run against a temporary SQLite database and never touch
live restaurant data or backend/gezi.db.

Run with either:
    pytest
    python3 -m unittest discover -s tests -v
"""

import asyncio
import hashlib
import importlib
import json
import os
import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException


def _load_app_with_temp_db(tmp_dir: str):
    os.environ["GEZI_SQLITE_DB_PATH"] = str(Path(tmp_dir) / "test_gezi.db")
    os.environ.pop("DATABASE_URL", None)
    import backend.main as main_module

    main_module = importlib.reload(main_module)
    main_module.init_db()
    return main_module


class CoreInvariantsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="meekas_erp_tests_")
        cls.app_module = _load_app_with_temp_db(cls._tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_cors_defaults_exclude_null_origin(self):
        self.assertNotIn("null", self.app_module.GEZI_CORS_ORIGINS)
        self.assertTrue(len(self.app_module.GEZI_CORS_ORIGINS) >= 1)

    def test_calculate_order_total_basic_and_cancelled_items(self):
        order = {
            "items": [
                {"price": 100, "qty": 2, "discount": 0, "is_cancelled": False},
                {"price": 500, "qty": 1, "discount": 0, "is_cancelled": True},
                {"price": 200, "qty": 1, "discount": 10, "is_cancelled": False},
            ],
            "order_discount": 0,
            "service_charge_rate": 0,
        }
        # 200 + 180 = 380 (cancelled 500 item excluded)
        self.assertEqual(self.app_module.calculate_order_total(order), 380.0)

    def test_calculate_order_total_order_discount_and_service_charge(self):
        order = {
            "items": [{"price": 100, "qty": 2, "discount": 0}],
            "order_discount": 10,
            "service_charge_rate": 5,
        }
        # 200 * 0.9 = 180; 180 * 1.05 = 189.0
        self.assertEqual(self.app_module.calculate_order_total(order), 189.0)

    def test_validate_payment_method_aliases_and_rejection(self):
        self.assertEqual(self.app_module.validate_payment_method("cash"), "Cash")
        self.assertEqual(self.app_module.validate_payment_method("visa"), "Card")
        self.assertEqual(self.app_module.validate_payment_method("mastercard"), "Yagout")
        self.assertEqual(self.app_module.validate_payment_method("Telebirr"), "Telebirr")
        with self.assertRaises(HTTPException) as ctx:
            self.app_module.validate_payment_method("crypto-unknown")
        self.assertEqual(ctx.exception.status_code, 422)

    def test_password_hash_verify_roundtrip(self):
        hashed = self.app_module.hash_password("4821")
        self.assertNotEqual(hashed, "4821")
        self.assertTrue(self.app_module.verify_password("4821", hashed))
        self.assertFalse(self.app_module.verify_password("9999", hashed))

    def test_pin_encrypt_decrypt_roundtrip_and_tamper_detection(self):
        encrypted = self.app_module.encrypt_pin("7391")
        self.assertNotEqual(encrypted, "7391")
        self.assertEqual(self.app_module.decrypt_pin(encrypted), "7391")
        tampered = encrypted[:-2] + ("AA" if encrypted[-2:] != "AA" else "BB")
        self.assertIsNone(self.app_module.decrypt_pin(tampered))

    def test_init_db_seeds_defaults_cleanly(self):
        products = self.app_module.list_products("tenant_001")
        self.assertGreater(len(products), 0)
        tables = self.app_module.list_restaurant_tables("tenant_001")
        self.assertGreater(len(tables), 0)

    def test_tenant_isolation_for_products(self):
        t1_products = self.app_module.list_products("tenant_001")
        t2_products = self.app_module.list_products("tenant_isolated_empty")
        self.assertGreater(len(t1_products), 0)
        self.assertEqual(t2_products, [])

    def test_build_reorder_suggestions(self):
        items = [
            {
                "id": "sugar",
                "name": "Sugar",
                "supplier": "Local",
                "unit": "kg",
                "is_active": True,
                "forecasted_quantity": 2,
                "reorder_point": 5,
                "par_level": 20,
                "reorder_qty": 10,
                "unit_cost": 100,
                "status": "critical",
            },
            {
                "id": "salt",
                "name": "Salt",
                "supplier": "Local",
                "unit": "kg",
                "is_active": True,
                "forecasted_quantity": 15,
                "reorder_point": 5,
                "par_level": 20,
                "reorder_qty": 10,
                "unit_cost": 20,
                "status": "healthy",
            },
        ]
        suggestions = self.app_module.build_reorder_suggestions(items)
        self.assertEqual(len(suggestions), 1)
        self.assertEqual(suggestions[0]["item_id"], "sugar")
        self.assertEqual(suggestions[0]["suggested_quantity"], 18)
        self.assertEqual(suggestions[0]["estimated_cost"], 1800)

    def test_locked_session_report_sha256_integrity(self):
        m = self.app_module
        session = m.open_pos_session(
            "tenant_001",
            m.PosSessionOpen(cashier_name="Test Cashier", opening_balance=500, business_date="2026-12-26"),
        )
        closed = m.close_pos_session(
            "tenant_001",
            session["id"],
            m.PosSessionClose(counted_cash=500, note="clean close"),
        )
        self.assertEqual(closed["status"], "closed")
        with m.get_db_connection() as conn:
            row = conn.execute(
                "SELECT report_json, report_hash FROM pos_session_report_snapshots WHERE tenant_id = ? AND session_id = ?",
                ("tenant_001", session["id"]),
            ).fetchone()
        self.assertIsNotNone(row)
        expected_hash = hashlib.sha256(row["report_json"].encode("utf-8")).hexdigest()
        self.assertEqual(row["report_hash"], expected_hash)
        parsed = json.loads(row["report_json"])
        self.assertEqual(parsed["cash_control"]["opening_cash"], 500)

    def test_register_close_override_locks_unresolved_work_and_cash_difference(self):
        m = self.app_module
        tenant = "tenant_closeout_review_test"
        session = m.open_pos_session(
            tenant,
            m.PosSessionOpen(cashier_name="Test Cashier", opening_balance=100, business_date="2026-12-29"),
        )
        m.save_order(tenant, {
            "id": 9401,
            "table_number": "C 2",
            "items": [{"name": "Coffee", "price": 100, "qty": 1}],
            "status": m.OrderStatus.preparing.value,
            "session_id": session["id"],
            "created_at": "2026-12-29T10:00:00+00:00",
            "updated_at": "2026-12-29T10:00:00+00:00",
        })
        issues = m.get_session_unsettled_table_orders(tenant, session["id"])
        self.assertEqual(len(issues), 1)
        self.assertTrue(issues[0]["unpaid"])
        self.assertTrue(issues[0]["unfinished"])
        with self.assertRaises(HTTPException) as ctx:
            m.close_pos_session(tenant, session["id"], m.PosSessionClose(counted_cash=85))
        self.assertEqual(ctx.exception.status_code, 409)

        closed = m.close_pos_session(
            tenant,
            session["id"],
            m.PosSessionClose(counted_cash=85, proceed_with_unresolved=True),
        )
        self.assertEqual(closed["status"], "closed")
        report = m.get_locked_pos_session_report(tenant, session["id"])
        self.assertTrue(report["closeout_review"]["proceeded_with_unresolved"])
        self.assertEqual(report["closeout_review"]["unresolved_orders"][0]["id"], 9401)
        self.assertEqual(report["closeout_review"]["unpaid_total"], 100)
        self.assertEqual(report["closeout_review"]["cash_difference"], -15)

    def test_register_close_override_records_unsent_cart_snapshot(self):
        m = self.app_module
        tenant = "tenant_closeout_unsent_cart_test"
        session = m.open_pos_session(
            tenant,
            m.PosSessionOpen(cashier_name="Test Cashier", opening_balance=0, business_date="2026-12-29"),
        )
        unsent_cart = {
            "table_number": "C 2",
            "order_id": "draft-9402",
            "kitchen_status": "draft",
            "items": [{"name": "Coffee", "qty": 2, "price": 120, "discount": 10}],
        }
        with self.assertRaises(HTTPException) as ctx:
            m.close_pos_session(
                tenant,
                session["id"],
                m.PosSessionClose(counted_cash=0, unsent_cart=unsent_cart),
            )
        self.assertEqual(ctx.exception.status_code, 409)
        m.close_pos_session(
            tenant,
            session["id"],
            m.PosSessionClose(counted_cash=0, proceed_with_unresolved=True, unsent_cart=unsent_cart),
        )
        report = m.get_locked_pos_session_report(tenant, session["id"])
        self.assertTrue(report["closeout_review"]["proceeded_with_unresolved"])
        self.assertEqual(report["closeout_review"]["unsent_cart"]["table_number"], "C 2")
        self.assertEqual(report["closeout_review"]["unsent_cart_estimated_total"], 216)
        self.assertEqual(m.list_stored_orders(tenant, session["id"]), [])

    def test_table_reconciliation_ignores_paid_kitchen_ticket_but_keeps_unpaid(self):
        m = self.app_module
        tenant = "tenant_table_release_test"
        with m.get_db_connection() as conn:
            m.seed_default_restaurant_tables(conn, tenant)
        m.save_order(tenant, {
            "id": 9201,
            "table_number": "C 2",
            "guest_count": 2,
            "items": [{"name": "Tea", "price": 60, "qty": 1, "status": "queued"}],
            "status": m.OrderStatus.queued.value,
            "metadata": {"payment_state": "paid"},
            "session_id": "table-release-test",
            "created_at": "2026-12-29T00:00:00+00:00",
            "updated_at": "2026-12-29T00:00:00+00:00",
        })
        with m.get_db_connection() as conn:
            state = m.reconcile_restaurant_table_state(conn, tenant, "C 2")
        self.assertEqual(state["status"], "available")
        self.assertIsNone(state["current_order_id"])

        m.save_order(tenant, {
            "id": 9202,
            "table_number": "C 2",
            "guest_count": 2,
            "items": [{"name": "Coffee", "price": 100, "qty": 1, "status": "queued"}],
            "status": m.OrderStatus.queued.value,
            "metadata": {"payment_state": "unpaid"},
            "session_id": "table-release-test",
            "created_at": "2026-12-29T00:01:00+00:00",
            "updated_at": "2026-12-29T00:01:00+00:00",
        })
        with m.get_db_connection() as conn:
            state = m.reconcile_restaurant_table_state(conn, tenant, "C 2")
        self.assertEqual(state["status"], "occupied")
        self.assertEqual(state["current_order_id"], 9202)

    def test_fully_paid_order_creation_does_not_reoccupy_table(self):
        m = self.app_module
        tenant = "tenant_upfront_payment_table_test"
        with m.get_db_connection() as conn:
            m.seed_default_restaurant_tables(conn, tenant)
        session = m.open_pos_session(
            tenant,
            m.PosSessionOpen(cashier_name="Test Cashier", opening_balance=0, business_date="2026-12-29"),
        )
        order = m.OrderCreate(
            id=9301,
            table_number="C 2",
            waiter_name="Test Waiter",
            items=[{"name": "Tea", "price": 100, "qty": 1}],
            session_id=session["id"],
            source="self_order",
            vat_rate=0,
            payments=[{"method": "Cash", "amount": 100, "reference": "upfront-table-payment"}],
        )

        asyncio.run(m.create_order(tenant, order))

        table = next(item for item in m.list_restaurant_tables(tenant) if item["id"] == "C 2")
        stored_order = m.get_stored_order(tenant, 9301)
        self.assertEqual(stored_order["metadata"].get("payment_state"), "paid")
        self.assertEqual(table["status"], "available")
        self.assertIsNone(table["current_order_id"])

    def test_zero_value_completed_ticket_does_not_hold_table(self):
        m = self.app_module
        tenant = "tenant_zero_value_release_test"
        with m.get_db_connection() as conn:
            m.seed_default_restaurant_tables(conn, tenant)
        m.save_order(tenant, {
            "id": 9401,
            "table_number": "V-10",
            "guest_count": 1,
            "items": [],
            "status": m.OrderStatus.completed.value,
            "metadata": {},
            "session_id": "closed-zero-value-session",
            "created_at": "2026-12-19T14:32:28+00:00",
            "updated_at": "2026-12-19T14:32:28+00:00",
        })
        with m.get_db_connection() as conn:
            m.set_restaurant_table_state(conn, tenant, "V-10", "occupied", 1, 9401)
            state = m.reconcile_restaurant_table_state(conn, tenant, "V-10")
        self.assertEqual(state["status"], "available")
        self.assertIsNone(state["current_order_id"])

    def test_table_repair_uses_current_register_orders(self):
        m = self.app_module
        tenant = "tenant_table_session_filter_test"
        with m.get_db_connection() as conn:
            m.seed_default_restaurant_tables(conn, tenant)
        session = m.open_pos_session(
            tenant,
            m.PosSessionOpen(cashier_name="Test Cashier", opening_balance=0, business_date="2026-12-29"),
        )
        m.save_order(tenant, {
            "id": 9501,
            "table_number": "C 2",
            "guest_count": 2,
            "items": [{"name": "Tea", "price": 100, "qty": 1}],
            "status": m.OrderStatus.queued.value,
            "metadata": {},
            "session_id": session["id"],
            "created_at": "2026-12-29T10:00:00+00:00",
            "updated_at": "2026-12-29T10:00:00+00:00",
        })
        # A later timestamp in a closed register must not compete with the
        # current session's active service ticket for this table.
        m.save_order(tenant, {
            "id": 9502,
            "table_number": "C 2",
            "guest_count": 1,
            "items": [{"name": "Coffee", "price": 100, "qty": 1}],
            "status": m.OrderStatus.completed.value,
            "metadata": {},
            "session_id": "closed-older-register",
            "created_at": "2026-12-29T11:00:00+00:00",
            "updated_at": "2026-12-29T11:00:00+00:00",
        })

        table = next(item for item in m.list_restaurant_tables(tenant) if item["id"] == "C 2")
        self.assertEqual(table["status"], "occupied")
        self.assertEqual(table["current_order_id"], 9501)

    def test_payment_idempotency_and_closed_session_lock(self):
        m = self.app_module
        tenant = "tenant_payment_test"
        with m.get_db_connection() as conn:
            m.seed_default_locations(conn, tenant)
            m.seed_default_restaurant_tables(conn, tenant)
        session = m.open_pos_session(
            tenant,
            m.PosSessionOpen(cashier_name="Cashier A", opening_balance=100, business_date="2026-12-26"),
        )
        order = {
            "id": 9001,
            "table_number": "Walk-in",
            "waiter_name": "Sara",
            "items": [{"line_id": "ln1", "name": "Coffee", "price": 150, "qty": 2, "discount": 0}],
            "status": m.OrderStatus.queued.value,
            "session_id": session["id"],
            "created_at": "2026-12-26T10:00:00+00:00",
            "updated_at": "2026-12-26T10:00:00+00:00",
        }
        m.save_order(tenant, order)

        # Duplicate payment reference must be idempotent (no double charge)
        pay1 = m.add_order_payment(
            tenant, 9001, m.OrderPaymentCreate(method="Cash", amount=300, reference="ref-idem-1")
        )
        pay2 = m.add_order_payment(
            tenant, 9001, m.OrderPaymentCreate(method="Cash", amount=300, reference="ref-idem-1")
        )
        self.assertEqual(pay1["id"], pay2["id"])
        summary = m.get_order_payment_summary(tenant, 9001)
        self.assertEqual(summary["paid_total"], 300.0)
        self.assertEqual(len(summary["payments"]), 1)

        # This test isolates payment idempotency and closed-session locking;
        # kitchen work must be completed before a normal register close.
        order = m.get_stored_order(tenant, 9001)
        order["status"] = m.OrderStatus.completed.value
        m.save_order(tenant, order)

        # Closing the session locks the order against further payments
        m.close_pos_session(tenant, session["id"], m.PosSessionClose(counted_cash=400, note="done"))
        with self.assertRaises(HTTPException) as ctx:
            m.add_order_payment(
                tenant, 9001, m.OrderPaymentCreate(method="Cash", amount=10, reference="ref-after-close")
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_recipe_stock_consume_and_restore(self):
        m = self.app_module
        tenant = "tenant_recipe_test"
        with m.get_db_connection() as conn:
            m.seed_default_locations(conn, tenant)
        m.create_inventory_item(
            tenant,
            m.InventoryItemCreate(
                id="beans-test",
                name="Test Beans",
                category="Beverage",
                unit="g",
                quantity_on_hand=100,
                unit_cost=1.5,
            ),
        )
        m.create_stored_product(
            tenant,
            m.ProductCreate(
                id="espresso-test",
                category="coffee",
                category_label="Coffee",
                name="Test Espresso",
                price=120,
            ),
        )
        m.replace_product_recipe(
            tenant,
            "espresso-test",
            [m.RecipeIngredientUpsert(inventory_item_id="beans-test", quantity=20)],
        )
        order = {
            "id": 9101,
            "items": [{"product_id": "espresso-test", "name": "Test Espresso", "qty": 2, "is_cancelled": False}],
        }
        m.consume_inventory_for_order(tenant, order)
        self.assertEqual(m.get_inventory_item(tenant, "beans-test")["quantity_on_hand"], 60.0)
        m.restore_inventory_for_order(tenant, order)
        self.assertEqual(m.get_inventory_item(tenant, "beans-test")["quantity_on_hand"], 100.0)

    def test_tenant_isolation_for_orders_and_inventory(self):
        m = self.app_module
        self.assertEqual(m.list_stored_orders("tenant_isolated_empty"), [])
        self.assertEqual(m.list_inventory_items("tenant_isolated_empty"), [])


if __name__ == "__main__":
    unittest.main()
