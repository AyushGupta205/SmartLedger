# SmartLedger

SmartLedger is a small-business credit and payment tracking application built with React, Vite, FastAPI, SQLAlchemy, and SQLite.

## Application Demo

![SmartLedger Dashboard](screenshots/smartledger-dashboard.png)

The **Payment overview** workspace brings together:
- **Dashboard metrics:** Real-time totals for outstanding balance, collected payments, credit given, and total customers.
- **Customer management:** Searchable directory with **All**, **Due**, and **Settled** filters and automatic selection of the first available customer.
- **Credit recording & payment tracking:** Dedicated **Add credit** and **Record payment** actions with exact balance breakdowns, a **Settled** / **Balance due** badge, and a clear manual-recording notice.
- **Transaction history:** Newest-first ledger entries showing transaction type, timestamp, note, and fixed two-decimal INR amounts.

## Problem Addressed

Many small retail shops, service providers, and local businesses track customer credit (*udhaar*) and partial repayments in paper notebooks or scattered chat messages. Paper ledgers make it hard to calculate exact outstanding balances, quickly see who still owes money, or prevent accidental overpayments.

SmartLedger provides a simple, fast, local web ledger where shopkeepers can add customers, log credit entries, record partial or full repayments, and always see accurate, up-to-date balances.

> **Important:** SmartLedger is a **manual ledger**. It does not connect to bank accounts, payment gateways, or UPI networks and does not verify payments automatically. Always confirm receipt independently before recording a payment.

## Features

- **Customer management:** Add customers with a name and optional phone number, search by name or phone (with LIKE-wildcard and SQL-injection safety), and filter by **All**, **Due**, or **Settled**.
- **Distinct credit & payment actions:** Dedicated **Add credit** and **Record payment** buttons on every customer ledger, a clear **Balance due** / **Settled** status badge, a one-click **Pay full** option, and a live projected-balance preview.
- **Overpayment prevention:** Payments exceeding a customer's outstanding balance are blocked both in the UI and atomically inside a SQLite write transaction (`BEGIN IMMEDIATE`), preventing negative balances even under concurrent requests.
- **Exact currency arithmetic:** The backend aggregates balances in integer paise and serializes fixed 2-decimal strings (e.g., `"300.25"`) to avoid floating-point drift.
- **Dashboard & recent activity:** View total outstanding balance, total collected, total credit given, total customers, and a keyboard-accessible **Recent transactions** table.
- **Customer ledger history:** Chronological transaction history (newest first) with credit/payment breakdowns and timezone-aware UTC timestamps.
- **Responsive & accessible UI:** Works on desktop, tablet, and mobile screens with loading, empty, error, and toast feedback states, keyboard-navigable rows, Escape-to-close modals, and explicit form labels.

## Technology Stack

- **Frontend:** React 18, Vite 6, JavaScript (ES Modules), CSS, Lucide React
- **Backend:** Python 3.13 (3.10+ supported), FastAPI, Uvicorn, SQLAlchemy 2, Pydantic 2
- **Database:** SQLite (with `PRAGMA foreign_keys=ON`, `PRAGMA busy_timeout=5000`, and `CHECK` constraints)
- **Testing:** pytest, httpx (FastAPI `TestClient`)

## Project Architecture

SmartLedger uses a straightforward three-layer local architecture:

```text
React + Vite Frontend (localhost:5173)
          │  HTTP / JSON (fetch via VITE_API_URL)
          ▼
FastAPI Backend (127.0.0.1:8000)
  • Pydantic v2 input validation & fixed 2-decimal money serialization
  • Integer-paise balance aggregation (no float drift)
  • SQLite BEGIN IMMEDIATE lock on writes to prevent overpayment races
          │  SQLAlchemy 2 ORM
          ▼
SQLite Database (backend/smartledger.db)
  • PRAGMA foreign_keys=ON & PRAGMA busy_timeout=5000
  • CHECK constraints on transaction_type and positive amounts
```

## Database Details

- **Engine:** SQLite (configurable via `SMARTLEDGER_DB_URL`). Tables are created automatically at startup via `Base.metadata.create_all(bind=engine)`.
- **`customers` table:**
  - `id` (`INTEGER`, primary key, indexed)
  - `name` (`VARCHAR(120)`, not null, indexed)
  - `phone` (`VARCHAR(30)`, nullable)
  - `created_at` (`DATETIME` with timezone, UTC default, not null)
- **`transactions` table:**
  - `id` (`INTEGER`, primary key, indexed)
  - `customer_id` (`INTEGER`, foreign key -> `customers.id` with `ON DELETE CASCADE`, not null, indexed)
  - `transaction_type` (`VARCHAR(10)`, not null, `CHECK (transaction_type IN ('CREDIT', 'PAYMENT'))`)
  - `amount` (`NUMERIC(12, 2)`, not null, `CHECK (amount > 0)`)
  - `note` (`VARCHAR(250)`, nullable)
  - `created_at` (`DATETIME` with timezone, UTC default, not null, indexed)
- **Local database hygiene:** `backend/smartledger.db` is created locally when the backend runs and is excluded from Git via `.gitignore`.

## Project Structure

```text
smartledger-project/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── database.py      # SQLAlchemy engine, session, SQLite pragmas
│   │   ├── main.py          # FastAPI app, routes, CORS, error handlers
│   │   ├── models.py        # Customer & LedgerTransaction ORM models
│   │   └── schemas.py       # Pydantic request/response schemas & validators
│   ├── tests/
│   │   └── test_api.py      # Automated API & database constraint tests
│   ├── requirements.txt
│   └── requirements-dev.txt
├── frontend/
│   ├── src/
│   │   ├── App.jsx          # Main UI (overview, customer directory, ledger, modals)
│   │   ├── main.jsx         # React entry point
│   │   └── styles.css       # Application styling & responsive layout
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   └── vite.config.js
├── .gitignore
└── README.md
```

## Setup Instructions

### Prerequisites

- Python 3.10+ (tested on Python 3.13.1)
- Node.js 18+ and npm

### Backend Setup

```bash
cd backend
python -m venv .venv

# Windows (PowerShell)
.venv\Scripts\Activate.ps1

# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
pip install -r requirements-dev.txt   # optional, for running pytest
```

### Frontend Setup

```bash
cd frontend
npm install
```

### Environment Variables

Example templates are provided at `backend/.env.example` and `frontend/.env.example`.

**Backend (`backend/.env` or shell environment):**
- `SMARTLEDGER_DB_URL` — SQLAlchemy database URL (defaults to `sqlite:///./smartledger.db`).
- `CORS_ORIGINS` — comma-separated list of allowed frontend origins (defaults to `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:5174`, `http://127.0.0.1:5174`).

**Frontend (`frontend/.env` or shell environment):**
- `VITE_API_URL` — backend API base URL (defaults to `http://127.0.0.1:8000`).

> Never commit `.env` files or local `*.db` files. Both are excluded in `.gitignore`, while `.env.example` placeholder templates are kept.

## Running Locally

### 1. Start the backend

```bash
cd backend
uvicorn app.main:app --reload
```

- API base URL: `http://127.0.0.1:8000`
- Interactive Swagger UI: `http://127.0.0.1:8000/docs`
- ReDoc: `http://127.0.0.1:8000/redoc`

### 2. Start the frontend

In a separate terminal:

```bash
cd frontend
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173`).

## API Usage

All monetary values are returned as fixed 2-decimal strings (e.g., `"500.50"`), and timestamps are returned in ISO 8601 UTC format.

### Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Health check (`{"status": "ok"}`) |
| `POST` | `/customers` | Create a new customer |
| `GET` | `/customers?search=...` | List customers with totals; optional case-insensitive search by name or phone |
| `GET` | `/customers/{customer_id}` | Get a single customer with totals |
| `POST` | `/customers/{customer_id}/transactions` | Record a `CREDIT` or `PAYMENT` entry |
| `GET` | `/customers/{customer_id}/transactions` | List a customer's transactions (newest first) |
| `GET` | `/transactions?limit=10` | List recent transactions across all customers (`limit` 1–100) |
| `GET` | `/dashboard` | Aggregate summary counts and totals |

### Examples

#### Create a customer

```bash
curl -X POST http://127.0.0.1:8000/customers \
  -H "Content-Type: application/json" \
  -d '{"name": "Rahul Sharma", "phone": "98765 43210"}'
```

Response (`201 Created`):

```json
{
  "id": 1,
  "name": "Rahul Sharma",
  "phone": "98765 43210",
  "balance": "0.00",
  "total_credit": "0.00",
  "total_paid": "0.00",
  "created_at": "2026-12-31T06:00:00+00:00"
}
```

#### Record a credit entry

```bash
curl -X POST http://127.0.0.1:8000/customers/1/transactions \
  -H "Content-Type: application/json" \
  -d '{"transaction_type": "CREDIT", "amount": "500.50", "note": "Monthly groceries"}'
```

#### Record a payment

```bash
curl -X POST http://127.0.0.1:8000/customers/1/transactions \
  -H "Content-Type: application/json" \
  -d '{"transaction_type": "PAYMENT", "amount": "200.25", "note": "Cash received"}'
```

#### Fetch dashboard summary

```bash
curl http://127.0.0.1:8000/dashboard
```

Response (`200 OK`):

```json
{
  "customer_count": 1,
  "total_credit": "500.50",
  "total_collected": "200.25",
  "outstanding": "300.25"
}
```

### Error Handling

- `400 Bad Request` — overpayment attempt (`Payment exceeds outstanding balance (...)`) or database constraint violation.
- `404 Not Found` — customer ID does not exist.
- `422 Unprocessable Entity` — validation failure (blank name, invalid phone, invalid customer ID, non-positive or >2-decimal amount, invalid `transaction_type`).
- `500 Internal Server Error` — unexpected database error with a safe generic message.

## Testing Results

### Automated Backend Tests

Command (run from project root):

```bash
pytest backend -v
```

Latest result (Python 3.13.1, pytest 8.4.2):

```text
12 passed in 6.58s
```

Tests covered in `backend/tests/test_api.py`:
- `test_health` — API health check
- `test_create_and_list_customers_with_search` — creation, whitespace normalization, listing, and name/phone search
- `test_customer_validation` — blank name, invalid phone, and symbol-only phone rejection
- `test_credit_partial_and_full_payments_and_balances` — exact decimal arithmetic (`0.10 + 0.20 = 0.30`), partial/full payments, and newest-first history
- `test_overpayment_prevention` — blocking payments against zero or insufficient balances
- `test_invalid_customer_ids_and_amounts` — `404`/`422` handling for invalid IDs, amounts, and transaction types
- `test_dashboard_and_recent_transactions` — dashboard aggregation and recent activity feed
- `test_sqlite_check_and_foreign_key_constraints` — `PRAGMA foreign_keys=ON` and `CHECK` constraint enforcement
- `test_concurrent_full_payments_prevent_overpayment` — 5 simultaneous full-payment requests result in exactly 1× `201`, 4× `400`, and final balance `0.00`
- `test_multiple_customers_independent_and_search_safe` — independent balances and SQL-injection / LIKE-wildcard-safe search
- `test_cors_disallows_credentials_and_allows_local_origin` — CORS preflight allows local origin without `Access-Control-Allow-Credentials`
- `test_note_sanitization_and_length_validation` — whitespace-only note normalization to `null` and >250-character rejection

### Frontend Production Build

Command (run inside `frontend/`):

```bash
npm run build
```

Latest result (Vite v6.4.6):

```text
✓ 1577 modules transformed.
dist/index.html                   0.62 kB │ gzip:  0.36 kB
dist/assets/index-C0-wAS3j.css   16.62 kB │ gzip:  4.23 kB
dist/assets/index-8EXx9-c9.js   171.76 kB │ gzip: 53.71 kB
✓ built in 5.46s
```

## Known Limitations

- **Manual payment recording only:** SmartLedger does not integrate with banks, payment gateways, or UPI networks and cannot automatically verify payments.
- **No authentication or multi-user access:** Intended for single-business local use on a trusted device.
- **Local SQLite database:** Stored in a local `smartledger.db` file. For multi-user cloud deployments, migrate to PostgreSQL with schema migrations (e.g., Alembic).
- **Append-only transactions:** Editing or deleting historical entries is not exposed in the UI to preserve ledger auditability.
- **No automated exports or reminders:** CSV/PDF statement export and payment reminders are not included in this version.

## License

Add a `LICENSE` file (e.g., MIT) before publishing if you want others to reuse or contribute to this project.
