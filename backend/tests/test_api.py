import concurrent.futures
import importlib
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """Create a fresh FastAPI TestClient backed by an isolated SQLite database."""
    db_path = tmp_path / "test_smartledger.db"
    monkeypatch.setenv("SMARTLEDGER_DB_URL", f"sqlite:///{db_path.as_posix()}")

    for module_name in ["app.main", "app.schemas", "app.models", "app.database"]:
        if module_name in sys.modules:
            del sys.modules[module_name]

    database = importlib.import_module("app.database")
    main = importlib.import_module("app.main")

    with TestClient(main.app) as test_client:
        yield test_client, database.SessionLocal

    database.engine.dispose()


def test_health(client):
    test_client, _ = client
    response = test_client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_create_and_list_customers_with_search(client):
    test_client, _ = client

    res1 = test_client.post(
        "/customers",
        json={"name": "  Rahul   Sharma  ", "phone": "  98765 43210  "},
    )
    assert res1.status_code == 201
    c1 = res1.json()
    assert c1["name"] == "Rahul Sharma"
    assert c1["phone"] == "98765 43210"
    assert c1["balance"] == "0.00"
    assert c1["total_credit"] == "0.00"
    assert c1["total_paid"] == "0.00"
    assert c1["created_at"] is not None

    res2 = test_client.post("/customers", json={"name": "Anita Verma", "phone": "   "})
    assert res2.status_code == 201
    assert res2.json()["phone"] is None

    all_customers = test_client.get("/customers")
    assert all_customers.status_code == 200
    names = [c["name"] for c in all_customers.json()]
    assert names == ["Anita Verma", "Rahul Sharma"]

    search_by_name = test_client.get("/customers", params={"search": "rahul"})
    assert search_by_name.status_code == 200
    assert [c["name"] for c in search_by_name.json()] == ["Rahul Sharma"]

    search_by_phone = test_client.get("/customers", params={"search": "43210"})
    assert search_by_phone.status_code == 200
    assert [c["name"] for c in search_by_phone.json()] == ["Rahul Sharma"]


def test_customer_validation(client):
    test_client, _ = client

    blank_name = test_client.post("/customers", json={"name": "   "})
    assert blank_name.status_code == 422
    assert isinstance(blank_name.json()["detail"], str)

    bad_phone = test_client.post("/customers", json={"name": "Test", "phone": "abc"})
    assert bad_phone.status_code == 422
    assert "phone" in bad_phone.json()["detail"].lower()

    symbol_only_phone = test_client.post("/customers", json={"name": "Test", "phone": "-----"})
    assert symbol_only_phone.status_code == 422
    assert "digits" in symbol_only_phone.json()["detail"].lower()


def test_credit_partial_and_full_payments_and_balances(client):
    test_client, _ = client

    customer = test_client.post(
        "/customers", json={"name": "Kiran Store", "phone": "9999900000"}
    ).json()
    cid = customer["id"]

    # Add two decimal credits that would drift under binary float arithmetic
    t1 = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "0.10", "note": "  Small item  "},
    )
    assert t1.status_code == 201
    assert t1.json()["amount"] == "0.10"
    assert t1.json()["note"] == "Small item"

    t2 = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "0.20"},
    )
    assert t2.status_code == 201

    after_credits = test_client.get(f"/customers/{cid}")
    assert after_credits.status_code == 200
    assert after_credits.json()["balance"] == "0.30"
    assert after_credits.json()["total_credit"] == "0.30"
    assert after_credits.json()["total_paid"] == "0.00"

    # Partial payment
    p1 = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "0.12", "note": "Cash"},
    )
    assert p1.status_code == 201

    after_partial = test_client.get(f"/customers/{cid}")
    assert after_partial.json()["balance"] == "0.18"
    assert after_partial.json()["total_paid"] == "0.12"

    # Full remaining payment
    p2 = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "0.18", "note": "Settled"},
    )
    assert p2.status_code == 201

    after_full = test_client.get(f"/customers/{cid}")
    assert after_full.json()["balance"] == "0.00"
    assert after_full.json()["total_credit"] == "0.30"
    assert after_full.json()["total_paid"] == "0.30"

    # Verify history ordering (newest first)
    history = test_client.get(f"/customers/{cid}/transactions")
    assert history.status_code == 200
    tx_list = history.json()
    assert len(tx_list) == 4
    assert tx_list[0]["id"] == p2.json()["id"]
    assert tx_list[-1]["id"] == t1.json()["id"]


def test_overpayment_prevention(client):
    test_client, _ = client

    customer = test_client.post("/customers", json={"name": "Meera Patel"}).json()
    cid = customer["id"]

    # Payment when balance is 0
    zero_overpay = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "1.00"},
    )
    assert zero_overpay.status_code == 400
    assert "exceeds outstanding balance" in zero_overpay.json()["detail"].lower()

    # Add 500.00 credit, attempt 500.01 payment
    test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "500.00"},
    )
    overpay = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "500.01"},
    )
    assert overpay.status_code == 400
    assert "500.00" in overpay.json()["detail"]

    # Balance remains unchanged
    refreshed = test_client.get(f"/customers/{cid}")
    assert refreshed.json()["balance"] == "500.00"


def test_invalid_customer_ids_and_amounts(client):
    test_client, _ = client

    # Non-existent customer
    assert test_client.get("/customers/999").status_code == 404
    assert test_client.get("/customers/999/transactions").status_code == 404
    assert (
        test_client.post(
            "/customers/999/transactions",
            json={"transaction_type": "CREDIT", "amount": "10.00"},
        ).status_code
        == 404
    )

    # Zero / negative customer ID
    assert test_client.get("/customers/0").status_code == 422
    assert test_client.get("/customers/-1").status_code == 422

    cid = test_client.post("/customers", json={"name": "Suresh"}).json()["id"]

    for bad_amount in ["0", "0.00", "-5.00", "abc", "10.123"]:
        resp = test_client.post(
            f"/customers/{cid}/transactions",
            json={"transaction_type": "CREDIT", "amount": bad_amount},
        )
        assert resp.status_code == 422, f"Expected 422 for amount={bad_amount}"

    bad_type = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "REFUND", "amount": "10.00"},
    )
    assert bad_type.status_code == 422


def test_dashboard_and_recent_transactions(client):
    test_client, _ = client

    c1 = test_client.post("/customers", json={"name": "Alpha"}).json()["id"]
    c2 = test_client.post("/customers", json={"name": "Beta"}).json()["id"]

    test_client.post(
        f"/customers/{c1}/transactions",
        json={"transaction_type": "CREDIT", "amount": "1000.50", "note": "Stock"},
    )
    test_client.post(
        f"/customers/{c1}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "400.25", "note": "UPI"},
    )
    test_client.post(
        f"/customers/{c2}/transactions",
        json={"transaction_type": "CREDIT", "amount": "250.75", "note": "Order"},
    )

    dash = test_client.get("/dashboard")
    assert dash.status_code == 200
    assert dash.json() == {
        "customer_count": 2,
        "total_credit": "1251.25",
        "total_collected": "400.25",
        "outstanding": "851.00",
    }

    recent = test_client.get("/transactions", params={"limit": 2})
    assert recent.status_code == 200
    rows = recent.json()
    assert len(rows) == 2
    assert rows[0]["customer_name"] == "Beta"
    assert rows[1]["customer_name"] == "Alpha"


def test_sqlite_check_and_foreign_key_constraints(client):
    _, SessionLocal = client
    with SessionLocal() as db:
        fk_on = db.execute(text("PRAGMA foreign_keys")).scalar()
        assert fk_on == 1

        with pytest.raises(Exception):
            db.execute(
                text(
                    "INSERT INTO transactions (customer_id, transaction_type, amount, created_at) "
                    "VALUES (99999, 'CREDIT', 10.0, datetime('now'))"
                )
            )
            db.commit()
        db.rollback()

        with pytest.raises(Exception):
            db.execute(
                text(
                    "INSERT INTO transactions (customer_id, transaction_type, amount, created_at) "
                    "VALUES (1, 'INVALID', 10.0, datetime('now'))"
                )
            )
            db.commit()
        db.rollback()


def test_concurrent_full_payments_prevent_overpayment(client):
    test_client, _ = client

    cid = test_client.post("/customers", json={"name": "Concurrent Customer"}).json()["id"]
    credit = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "100.00"},
    )
    assert credit.status_code == 201

    def attempt_payment(_):
        return test_client.post(
            f"/customers/{cid}/transactions",
            json={"transaction_type": "PAYMENT", "amount": "100.00"},
        ).status_code

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        status_codes = list(executor.map(attempt_payment, range(5)))

    assert status_codes.count(201) == 1
    assert status_codes.count(400) == 4
    assert test_client.get(f"/customers/{cid}").json()["balance"] == "0.00"


def test_multiple_customers_independent_and_search_safe(client):
    test_client, _ = client

    c1 = test_client.post("/customers", json={"name": "Alice"}).json()["id"]
    c2 = test_client.post("/customers", json={"name": "Bob"}).json()["id"]

    test_client.post(
        f"/customers/{c1}/transactions",
        json={"transaction_type": "CREDIT", "amount": "300.00"},
    )
    test_client.post(
        f"/customers/{c2}/transactions",
        json={"transaction_type": "CREDIT", "amount": "150.50"},
    )
    test_client.post(
        f"/customers/{c2}/transactions",
        json={"transaction_type": "PAYMENT", "amount": "50.25"},
    )

    assert test_client.get(f"/customers/{c1}").json()["balance"] == "300.00"
    assert test_client.get(f"/customers/{c2}").json()["balance"] == "100.25"

    # SQL injection and LIKE wildcard characters must be treated literally
    sqli = test_client.get("/customers", params={"search": "'; DROP TABLE customers; --"})
    assert sqli.status_code == 200
    assert sqli.json() == []

    wildcard = test_client.get("/customers", params={"search": "%"})
    assert wildcard.status_code == 200
    assert wildcard.json() == []

    # Table remains intact
    assert len(test_client.get("/customers").json()) == 2


def test_cors_disallows_credentials_and_allows_local_origin(client):
    test_client, _ = client
    resp = test_client.options(
        "/customers",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert resp.headers.get("access-control-allow-credentials") is None


def test_note_sanitization_and_length_validation(client):
    test_client, _ = client
    cid = test_client.post("/customers", json={"name": "Note Test"}).json()["id"]

    # Whitespace-only note normalizes to None
    t_blank = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "50.00", "note": "   "},
    )
    assert t_blank.status_code == 201
    assert t_blank.json()["note"] is None

    # Note longer than 250 characters is rejected
    t_long = test_client.post(
        f"/customers/{cid}/transactions",
        json={"transaction_type": "CREDIT", "amount": "10.00", "note": "x" * 251},
    )
    assert t_long.status_code == 422

