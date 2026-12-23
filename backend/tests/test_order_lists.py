"""Списки для поставщика и курьера."""

from __future__ import annotations

from decimal import Decimal

from app.services.order_lists import ListRow, build_lists


def _row(client: str, qty: str, cut: str | None = None, pid: int = 1, name: str = "Семга 5/6кг", unit: str = "pcs"):
    return ListRow(client, pid, name, Decimal(qty), unit, cut)


def test_halves_paired_and_numbers_match():
    supplier, courier = build_lists([
        _row("Сысоевы", "1.00", "На филе"),
        _row("Юлия", "0.50", "на стейки"),
        _row("Франчуки", "1", "на стейки", 2, "Форель 3/4кг"),
        _row("Надя", "0.50", "На  стейки"),
    ])
    assert supplier.split("\n") == [
        "1 Семга 5/6кг на филе",
        "2.1 Семга 5/6кг на половины на стейки",
        "2.2 Семга 5/6кг на половины на стейки",
        "3 Форель 3/4кг на стейки",
    ]
    names = ["Сысоевы", "Юлия", "Надя", "Франчуки"]
    assert courier.split("\n") == [f"{s} — {c}" for s, c in zip(supplier.split("\n"), names, strict=True)]


def test_same_cut_first_then_different_cut():
    _, courier = build_lists([
        _row("А", "0.5", "на филе"),
        _row("Б", "0.5", "на стейки"),
        _row("В", "0.5", "на филе"),
        _row("Г", "0.5"),
    ])
    assert courier.split("\n") == [
        "1.1 Семга 5/6кг на половины на филе — А",
        "1.2 Семга 5/6кг на половины на филе — В",
        "2.1 Семга 5/6кг на половины на стейки — Б",
        "2.2 Семга 5/6кг на половины — Г",
    ]


def test_quantity_split_and_unpaired_half():
    supplier, courier = build_lists([_row("А", "2.5"), _row("Б", "0.5", pid=2, name="Форель")])
    assert [s.split()[0] for s in supplier.split("\n")] == ["1", "2", "3.1", "3.2", "4.1", "4.2"]
    assert courier.endswith("4.1 Форель на половины — Б\n4.2 Форель на половины — свободная половина")


def test_kg_not_split():
    assert build_lists([_row("А", "1.50", name="Икра", unit="kg")])[0] == "1 Икра 1,5 кг"


def test_empty():
    assert build_lists([]) == ("", "")
