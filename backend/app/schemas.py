import re
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator

CENT = Decimal("0.01")
PHONE_PATTERN = re.compile(r"^[+\d\s\-()]{5,30}$")


def quantize_money(value: Decimal | str | int | float) -> Decimal:
    return Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)


def ensure_utc_iso(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


class CustomerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=30)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("Customer name cannot be blank")
        return value

    @field_validator("phone")
    @classmethod
    def clean_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not value:
            return None
        if not PHONE_PATTERN.match(value) or sum(ch.isdigit() for ch in value) < 5:
            raise ValueError(
                "Phone number must be 5-30 characters, contain at least 5 digits, and use only digits, spaces, +, -, or parentheses"
            )
        return value


class CustomerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    phone: str | None
    balance: Decimal
    total_credit: Decimal = Decimal("0.00")
    total_paid: Decimal = Decimal("0.00")
    created_at: datetime | None = None

    @field_serializer("balance", "total_credit", "total_paid")
    def serialize_money(self, value: Decimal) -> str:
        return f"{quantize_money(value):.2f}"

    @field_serializer("created_at")
    def serialize_created_at(self, value: datetime | None) -> str | None:
        return ensure_utc_iso(value) if value is not None else None


class TransactionCreate(BaseModel):
    transaction_type: Literal["CREDIT", "PAYMENT"]
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    note: str | None = Field(default=None, max_length=250)

    @field_validator("amount")
    @classmethod
    def clean_amount(cls, value: Decimal) -> Decimal:
        if not value.is_finite():
            raise ValueError("Amount must be a finite number")
        quantized = quantize_money(value)
        if quantized <= Decimal("0.00"):
            raise ValueError("Amount must be greater than 0")
        return quantized

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value or None


class TransactionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    customer_id: int
    transaction_type: str
    amount: Decimal
    note: str | None
    created_at: datetime

    @field_serializer("amount")
    def serialize_amount(self, value: Decimal) -> str:
        return f"{quantize_money(value):.2f}"

    @field_serializer("created_at")
    def serialize_created_at(self, value: datetime) -> str:
        return ensure_utc_iso(value)


class RecentTransactionOut(TransactionOut):
    customer_name: str


class DashboardOut(BaseModel):
    customer_count: int
    total_credit: Decimal
    total_collected: Decimal
    outstanding: Decimal

    @field_serializer("total_credit", "total_collected", "outstanding")
    def serialize_money(self, value: Decimal) -> str:
        return f"{quantize_money(value):.2f}"
