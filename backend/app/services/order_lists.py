"""Тексты партии для копирования: поставщику и курьеру (общая нумерация рыб)."""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from app.enums import ProductUnit
from app.services.orders import fmt_qty, norm_cut


@dataclass
class ListRow:
    client: str
    product_id: int
    product_name: str
    quantity: Decimal
    unit: str = ProductUnit.PCS
    cut: str | None = None


def build_lists(rows: list[ListRow]) -> tuple[str, str]:
    """Каждая рыба — свой номер n; половины одного товара сводятся в n.1 и n.2."""
    fishes: list[list[tuple[ListRow, str]]] = []  # рыба → её части (позиция, текст)
    halves: list[list[tuple[ListRow, str]]] = []
    for r in rows:
        cut = f" {norm}" if (norm := norm_cut(r.cut)) else ""
        if r.unit == ProductUnit.KG:
            fishes.append([(r, f"{r.product_name} {fmt_qty(r.quantity)} кг{cut}")])
            continue
        whole = int(r.quantity)
        fishes += [[(r, r.product_name + cut)] for _ in range(whole)]
        if r.quantity > whole:
            halves.append([(r, f"{r.product_name} на половины{cut}")])
            fishes.append(halves[-1])

    # Сначала пары с одинаковой разделкой, затем остатки того же товара с разной.
    for same_cut in (True, False):
        waiting: dict[tuple[int, str], list[tuple[ListRow, str]]] = {}
        for fish in halves:
            if len(fish) != 1:
                continue
            row, text = fish[0]
            key = (row.product_id, text.casefold() if same_cut else "")
            if key in waiting:
                waiting.pop(key).append(fish.pop())
            else:
                waiting[key] = fish
    for fish in halves:
        if len(fish) == 1:  # без пары: поставщику всё равно нужна целая рыба
            row = fish[0][0]
            free = ListRow("свободная половина", row.product_id, row.product_name, Decimal("0.5"))
            fish.append((free, f"{row.product_name} на половины"))

    supplier, courier = [], []
    for n, fish in enumerate(filter(None, fishes), 1):
        for k, (row, text) in enumerate(fish, 1):
            line = f"{n}.{k} {text}" if len(fish) > 1 else f"{n} {text}"
            supplier.append(line)
            courier.append(f"{line} — {row.client}")
    return "\n".join(supplier), "\n".join(courier)
