import os
from collections import defaultdict
from decimal import Decimal

from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from .database import Base, engine, get_db
from .models import Customer, LedgerTransaction
from .schemas import (
    CustomerCreate,
    CustomerOut,
    DashboardOut,
    RecentTransactionOut,
    TransactionCreate,
    TransactionOut,
    quantize_money,
)

Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="SmartLedger API",
    version="0.2.0",
    description="Small-business credit and payment tracking ledger API. Payments are manually recorded by the user and are not automatically bank- or UPI-verified.",
)

default_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
]
env_origins = os.getenv("CORS_ORIGINS", "")
allowed_origins = (
    [o.strip() for o in env_origins.split(",") if o.strip()]
    if env_origins
    else default_origins
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    messages = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", []) if part != "body")
        msg = err.get("msg", "Invalid value")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, "):]
        messages.append(f"{loc}: {msg}" if loc else msg)
    detail = "; ".join(messages) if messages else "Invalid request data"
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={"detail": detail},
    )


@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(_request: Request, _exc: SQLAlchemyError):
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "A database error occurred. Please try again."},
    )


def _to_paise(amount: Decimal | str | int | float) -> int:
    """Convert a decimal rupee amount into exact integer paise to avoid float drift."""
    return int(quantize_money(amount) * 100)


def _from_paise(paise: int) -> Decimal:
    return (Decimal(paise) / Decimal(100)).quantize(Decimal("0.01"))


def _compute_totals_by_customer(
    db: Session, customer_id: int | None = None
) -> dict[int, tuple[Decimal, Decimal, Decimal]]:
    """Return {customer_id: (total_credit, total_paid, balance)} using exact integer paise."""
    stmt = select(
        LedgerTransaction.customer_id,
        LedgerTransaction.transaction_type,
        LedgerTransaction.amount,
    )
    if customer_id is not None:
        stmt = stmt.where(LedgerTransaction.customer_id == customer_id)

    totals_paise: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    for cid, tx_type, amount in db.execute(stmt).all():
        paise = _to_paise(amount)
        if tx_type == "CREDIT":
            totals_paise[cid][0] += paise
        elif tx_type == "PAYMENT":
            totals_paise[cid][1] += paise

    result: dict[int, tuple[Decimal, Decimal, Decimal]] = {}
    for cid, (credit_p, paid_p) in totals_paise.items():
        credit = _from_paise(credit_p)
        paid = _from_paise(paid_p)
        balance = _from_paise(credit_p - paid_p)
        result[cid] = (credit, paid, balance)
    return result


def customer_balance(db: Session, customer_id: int) -> Decimal:
    totals = _compute_totals_by_customer(db, customer_id=customer_id)
    if customer_id not in totals:
        return Decimal("0.00")
    return totals[customer_id][2]


def _serialize_customer(
    customer: Customer,
    totals: tuple[Decimal, Decimal, Decimal] | None = None,
) -> CustomerOut:
    credit, paid, balance = totals or (
        Decimal("0.00"),
        Decimal("0.00"),
        Decimal("0.00"),
    )
    return CustomerOut(
        id=customer.id,
        name=customer.name,
        phone=customer.phone,
        balance=balance,
        total_credit=credit,
        total_paid=paid,
        created_at=customer.created_at,
    )


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post(
    "/customers",
    response_model=CustomerOut,
    status_code=status.HTTP_201_CREATED,
)
def create_customer(payload: CustomerCreate, db: Session = Depends(get_db)):
    customer = Customer(name=payload.name, phone=payload.phone)
    try:
        db.add(customer)
        db.commit()
        db.refresh(customer)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not create customer due to invalid data.",
        )
    except SQLAlchemyError:
        db.rollback()
        raise
    return _serialize_customer(customer)


@app.get("/customers", response_model=list[CustomerOut])
def list_customers(
    search: str | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
):
    stmt = select(Customer).order_by(func.lower(Customer.name), Customer.id)
    if search and search.strip():
        escaped = (
            search.strip()
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        term = f"%{escaped}%"
        stmt = stmt.where(
            or_(
                Customer.name.ilike(term, escape="\\"),
                Customer.phone.ilike(term, escape="\\"),
            )
        )
    customers = db.scalars(stmt).all()
    totals_map = _compute_totals_by_customer(db)
    return [_serialize_customer(c, totals_map.get(c.id)) for c in customers]


@app.get("/customers/{customer_id}", response_model=CustomerOut)
def get_customer(
    customer_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
):
    customer = db.get(Customer, customer_id)
    if not customer:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found"
        )
    totals_map = _compute_totals_by_customer(db, customer_id=customer_id)
    return _serialize_customer(customer, totals_map.get(customer.id))


@app.post(
    "/customers/{customer_id}/transactions",
    response_model=TransactionOut,
    status_code=status.HTTP_201_CREATED,
)
def create_transaction(
    payload: TransactionCreate,
    customer_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
):
    amount = quantize_money(payload.amount)

    try:
        # On SQLite, acquire a write lock before checking balance to prevent
        # concurrent payments from racing past the overpayment check.
        if db.bind is not None and db.bind.dialect.name == "sqlite" and not db.in_transaction():
            db.execute(text("BEGIN IMMEDIATE"))

        customer = db.get(Customer, customer_id)
        if not customer:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Customer not found",
            )

        current_balance = customer_balance(db, customer_id)

        if payload.transaction_type == "PAYMENT" and amount > current_balance:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Payment exceeds outstanding balance ({current_balance:.2f})",
            )

        transaction = LedgerTransaction(
            customer_id=customer_id,
            transaction_type=payload.transaction_type,
            amount=amount,
            note=payload.note,
        )
        db.add(transaction)
        db.commit()
        db.refresh(transaction)
        return transaction
    except HTTPException:
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Transaction violates database constraints.",
        )
    except SQLAlchemyError:
        db.rollback()
        raise


@app.get(
    "/customers/{customer_id}/transactions",
    response_model=list[TransactionOut],
)
def customer_transactions(
    customer_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
):
    if not db.get(Customer, customer_id):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Customer not found"
        )
    return db.scalars(
        select(LedgerTransaction)
        .where(LedgerTransaction.customer_id == customer_id)
        .order_by(LedgerTransaction.created_at.desc(), LedgerTransaction.id.desc())
    ).all()


@app.get("/transactions", response_model=list[RecentTransactionOut])
def recent_transactions(
    limit: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(LedgerTransaction, Customer.name)
        .join(Customer, LedgerTransaction.customer_id == Customer.id)
        .order_by(LedgerTransaction.created_at.desc(), LedgerTransaction.id.desc())
        .limit(limit)
    ).all()
    return [
        RecentTransactionOut(
            id=tx.id,
            customer_id=tx.customer_id,
            customer_name=customer_name,
            transaction_type=tx.transaction_type,
            amount=quantize_money(tx.amount),
            note=tx.note,
            created_at=tx.created_at,
        )
        for tx, customer_name in rows
    ]


@app.get("/dashboard", response_model=DashboardOut)
def dashboard(db: Session = Depends(get_db)):
    customers = db.scalar(select(func.count(Customer.id))) or 0
    credit_p = 0
    collected_p = 0
    for tx_type, amount in db.execute(
        select(LedgerTransaction.transaction_type, LedgerTransaction.amount)
    ).all():
        paise = _to_paise(amount)
        if tx_type == "CREDIT":
            credit_p += paise
        elif tx_type == "PAYMENT":
            collected_p += paise

    total_credit = _from_paise(credit_p)
    total_collected = _from_paise(collected_p)
    outstanding = _from_paise(credit_p - collected_p)
    return DashboardOut(
        customer_count=customers,
        total_credit=total_credit,
        total_collected=total_collected,
        outstanding=outstanding,
    )
