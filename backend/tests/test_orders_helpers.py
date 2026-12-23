"""Smoke-тесты домена рыбы."""

from __future__ import annotations

from decimal import Decimal

from app.services.orders import compose_items, fmt_money, fmt_qty, norm_cut, render


class _Item:
    def __init__(self, name: str, qty: Decimal, price: Decimal, weight: Decimal | None = None, cut: str | None = None):
        self.product_name = name
        self.quantity = qty
        self.unit_price = price
        self.line_total = (price * qty).quantize(Decimal("0.01"))
        self.actual_weight_kg = weight
        self.cut = cut


def test_fmt_qty_half():
    assert fmt_qty(Decimal("0.5")) == "0,5"


def test_fmt_money():
    assert fmt_money(Decimal("5190")) == "5190"


def test_render_placeholder():
    assert render("Привет, {имя}!", имя="Анна") == "Привет, Анна!"


def test_compose():
    text = compose_items([_Item("Форель", Decimal("1"), Decimal("1000"))])
    assert "Форель" in text
    assert "1000" in text


def test_compose_with_weight():
    text = compose_items([_Item("Форель", Decimal("1"), Decimal("1000"), Decimal("2.450"))])
    assert "2,45 кг" in text


def test_compose_with_cut():
    text = compose_items([_Item("Форель", Decimal("1"), Decimal("1000"), cut="на стейки")])
    assert text.startswith("• Форель (на стейки) — 1 ×")


def test_norm_cut():
    assert norm_cut("  На   филе ") == "на филе"
    assert norm_cut("  ") is None
