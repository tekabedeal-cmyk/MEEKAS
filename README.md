# MEEKA'S ERP

Restaurant ERP prototype with a cashier POS screen, kitchen display screen, inventory workspace, employees/HR workspace, admin dashboard, and FastAPI backend for live order, stock, and HR updates.

## Project Structure

```text
backend/
  main.py       FastAPI API and WebSocket server
  gezi.db       Local SQLite database, created automatically
frontend/
  index.html    Branded motion intro and anonymous four-digit PIN login
  apps.html     Authenticated app launcher
  pos.html      Cashier order entry screen
  kds.html      Kitchen display screen
  inventory.html Stock control, reorder queue, recipe costs, and movement ledger
  dashboard.html Admin dashboard for reporting, menu config, and settings
  employees.html Employee profiles, departments, skills, documents, and org structure
  erp.html      Shared Accounting, Customers, Suppliers, Purchasing, and Reports workspace
```

## Setup

Create and activate a virtual environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install dependencies:

```bash
python3 -m pip install -r requirements.txt
```

## Run

Start the backend:

```bash
python3 -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload
```

The backend also serves the frontend, so one server process is enough.

Open these URLs in a browser on the server computer:

- `http://127.0.0.1:8000/index.html` login entry
- `http://127.0.0.1:8000/apps.html` app launcher after login
- `http://127.0.0.1:8000/pos.html`
- `http://127.0.0.1:8000/kds.html`
- `http://127.0.0.1:8000/inventory.html`
- `http://127.0.0.1:8000/employees.html`
- `http://127.0.0.1:8000/dashboard.html`
- `http://127.0.0.1:8000/erp.html?module=accounting`
- `http://127.0.0.1:8000/erp.html?module=customers`

## Cross-Platform LAN Deployment

Yes, Windows, macOS, or Linux can be used as the local server. Run the backend on one computer, then other devices on the same Wi-Fi/LAN can open the server IP address and use POS, KDS, inventory, employees, dashboard, and ERP modules at the same time against the same `backend/gezi.db` database.

On Windows:

1. Open `deploy/Windows`.
2. Double-click `Setup-Windows.bat` once.
3. The setup wizard shows minimum requirements.
4. Click `Continue` to install.
5. Wait for the progress bar to finish.
6. Click `Done`; the wizard exits and opens MEEKA'S ERP.
7. Use the `MEEKA'S ERP` Desktop shortcut afterward.

On macOS/Linux:

1. Open `deploy/macOS` or `deploy/Linux`.
2. Run the visible setup file once: `Setup-macOS.command` or `Setup-Linux.sh`.
3. The setup wizard shows minimum requirements.
4. Click `Continue` to install.
5. Wait for the progress bar to finish.
6. Click `Done`; the wizard exits and opens MEEKA'S ERP.
7. Use the `MEEKA'S ERP` Desktop launcher afterward.

On staff devices:

1. Open `deploy/Staff-Client`.
2. Run `Setup-Client-Windows.bat` on Windows or `Setup-Client-macOS-Linux.sh` on macOS/Linux.
3. Enter the server computer IP address when asked.
4. Use the `MEEKA'S ERP` Desktop shortcut to access the shared system.

See `CROSS-PLATFORM-DEPLOYMENT.md` for firewall, backup, and static IP notes.

For a small local restaurant network, SQLite is acceptable. For heavier multi-terminal usage, PostgreSQL should be the next database upgrade.

## Manual Test

1. Start the backend.
2. Open the start page.
3. Use the app icons to open the kitchen display and POS screens.
4. Add one or more menu items to the ticket.
5. Click `Order to Kitchen`.
6. Confirm the new order appears in KDS.
7. Open inventory and confirm recipe ingredients were deducted from stock.
8. Move the order through `Ready` and `Completed`.
9. Open the dashboard and confirm POS reports, menu configuration, and settings load.

## API

List products:

```bash
curl http://127.0.0.1:8000/api/products/tenant_001
```

Create an order:

```bash
curl -X POST http://127.0.0.1:8000/api/orders/tenant_001 \
  -H 'Content-Type: application/json' \
  -d '{"id":301,"table_number":1,"items":[{"name":"MEEKA'S Signature Burger","price":450,"qty":1,"discount":0}]}'
```

List orders:

```bash
curl http://127.0.0.1:8000/api/orders/tenant_001
```

POS report:

```bash
curl http://127.0.0.1:8000/api/reports/pos/tenant_001
```

Inventory report:

```bash
curl http://127.0.0.1:8000/api/inventory/tenant_001/report
```

Employees report:

```bash
curl http://127.0.0.1:8000/api/employees/tenant_001/report
```

Adjust inventory:

```bash
curl -X POST http://127.0.0.1:8000/api/inventory/tenant_001/adjustments \
  -H 'Content-Type: application/json' \
  -d '{"item_id":"potatoes","quantity_delta":5,"reason":"Supplier delivery","reference":"delivery-001"}'
```

Settings:

```bash
curl http://127.0.0.1:8000/api/settings/tenant_001
```

Update order status:

```bash
curl -X PATCH http://127.0.0.1:8000/api/orders/tenant_001/301/status \
  -H 'Content-Type: application/json' \
  -d '{"status":"ready"}'
```
