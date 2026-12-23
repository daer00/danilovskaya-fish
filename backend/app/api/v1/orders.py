"""Заказы (бот + общие операции)."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.v1.outbox import require_bot_token
from app.core.database import get_session
from app.enums import PICKUP_LABELS, STATUS_LABELS, OrderStatus, PickupSlot
from app.models.client import Client
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.batch_product import BatchProduct
from app.services.orders import (
    CutIn,
    active_batch,
    batch_placeholders,
    compose_items,
    fmt_money,
    get_msg,
    next_order_number,
    notify_admins,
    render,
)

router = APIRouter(dependencies=[Depends(require_bot_token)])


class CartItemIn(BaseModel):
    product_id: int
    quantity: Decimal
    cut: CutIn = None


class OrderCreate(BaseModel):
    telegram_id: str
    full_name: str = Field(min_length=2)
    phone: str
    comment: str | None = None
    pickup_slot: PickupSlot
    items: list[CartItemIn] = Field(min_length=1)
    promo_code: str | None = None


class OrderItemOut(BaseModel):
    product_id: int
    product_name: str
    unit_price: Decimal
    quantity: Decimal
    line_total: Decimal
    cut: str | None = None

    model_config = {"from_attributes": True}


class OrderOut(BaseModel):
    id: int
    number: int
    batch_id: int
    status: str
    status_label: str
    full_name: str
    phone: str
    comment: str | None
    pickup_slot: str | None = None
    pickup_label: str | None = None
    total: Decimal
    promo_code: str | None = None
    discount: Decimal = Decimal("0")
    cancel_reason: str | None
    items: list[OrderItemOut]
    состав: str = ""
    сумма: str = ""

    model_config = {"from_attributes": True}


def _out(o: Order) -> OrderOut:
    items = [OrderItemOut.model_validate(i) for i in o.items]
    return OrderOut(
        id=o.id,
        number=o.number,
        batch_id=o.batch_id,
        status=o.status,
        status_label=STATUS_LABELS.get(o.status, o.status),
        full_name=o.full_name,
        phone=o.phone,
        comment=o.comment,
        pickup_slot=o.pickup_slot,
        pickup_label=PICKUP_LABELS.get(o.pickup_slot or "", None),
        total=o.total,
        promo_code=o.promo_code,
        discount=o.discount or Decimal("0"),
        cancel_reason=o.cancel_reason,
        items=items,
        состав=compose_items(o.items),
        сумма=fmt_money(o.total),
    )


def _validate_qty(product: Product, qty: Decimal) -> Decimal:
    try:
        q = Decimal(qty)
    except InvalidOperation as e:
        raise HTTPException(400, "Неверное количество") from e
    if q <= 0:
        raise HTTPException(400, "Количество должно быть больше 0")
    allow_half = product.unit == "kg" or product.allow_halves
    if allow_half:
        if (q * 2) != (q * 2).to_integral_value():
            raise HTTPException(400, "half_step")
    else:
        if q != q.to_integral_value():
            raise HTTPException(400, "whole_only")
    return q


async def build_order_items(
    session: AsyncSession, rows: list[CartItemIn], batch_id: int
) -> tuple[list[OrderItem], Decimal]:
    items: list[OrderItem] = []
    total = Decimal("0")
    for row in rows:
        product = await session.get(Product, row.product_id)
        if not product or not product.is_active:
            raise HTTPException(400, "product_gone")
        bp = await session.scalar(
            select(BatchProduct).where(
                BatchProduct.batch_id == batch_id,
                BatchProduct.product_id == product.id,
                BatchProduct.enabled.is_(True),
            )
        )
        if not bp:
            raise HTTPException(400, f"Товар «{product.name}» не в этой партии")
        qty = _validate_qty(product, row.quantity)
        line = (bp.sale_price * qty).quantize(Decimal("0.01"))
        total += line
        items.append(
            OrderItem(
                product_id=product.id,
                product_name=product.name,
                unit_price=bp.sale_price,
                quantity=qty,
                line_total=line,
                cut=row.cut,
            )
        )
    return items, total


@router.post("", response_model=OrderOut)
async def create_order(payload: OrderCreate, session: Annotated[AsyncSession, Depends(get_session)]) -> OrderOut:
    batch = await active_batch(session)
    if not batch:
        raise HTTPException(400, "no_batch")
    now = datetime.now(UTC)
    dl = batch.deadline if batch.deadline.tzinfo else batch.deadline.replace(tzinfo=UTC)
    if now > dl:
        raise HTTPException(400, "deadline_passed")

    from app.services.clients import find_by_telegram

    client = await find_by_telegram(session, payload.telegram_id)
    if not client:
        raise HTTPException(404, "client_not_found")

    items, subtotal = await build_order_items(session, payload.items, batch.id)
    from app.services.promos import apply_promo, consume_promo

    processing = await session.scalar(
        select(Order)
        .where(
            Order.client_id == client.id,
            Order.batch_id == batch.id,
            Order.status == OrderStatus.PROCESSING,
        )
        .options(selectinload(Order.items))
        .order_by(Order.id.desc())
        .limit(1)
    )

    code = payload.promo_code or (processing.promo_code if processing else None)
    if not (code or "").strip():
        raise HTTPException(400, "Укажите промокод — без него заказ не оформить")
    promo, discount, total = await apply_promo(session, code, subtotal, for_update=True)
    if not promo:
        raise HTTPException(400, "Укажите промокод — без него заказ не оформить")

    client.full_name = payload.full_name
    client.phone = payload.phone

    if processing:
        for old in list(processing.items):
            await session.delete(old)
        await session.flush()
        processing.items = items
        processing.total = total
        processing.discount = discount
        processing.promo_code = promo.code if promo else None
        processing.full_name = payload.full_name
        processing.phone = payload.phone
        processing.comment = payload.comment
        processing.pickup_slot = payload.pickup_slot
        processing.status = OrderStatus.NEW
        order = processing
    else:
        order = Order(
            number=await next_order_number(session, batch.id),
            batch_id=batch.id,
            client_id=client.id,
            status=OrderStatus.NEW,
            full_name=payload.full_name,
            phone=payload.phone,
            comment=payload.comment,
            pickup_slot=payload.pickup_slot,
            total=total,
            promo_code=promo.code if promo else None,
            discount=discount,
            items=items,
        )
        session.add(order)
    await consume_promo(session, promo)
    await session.flush()

    ph = {
        "номер": str(order.number),
        "имя": order.full_name,
        "телефон": order.phone,
        "состав": compose_items(items),
        "сумма": fmt_money(total),
        "комментарий": order.comment or "—",
        "собрание": PICKUP_LABELS.get(order.pickup_slot or "", "—"),
        **batch_placeholders(batch),
    }
    admin_text = render(await get_msg(session, "admin_new_order"), **ph)
    if promo and discount > 0:
        admin_text += f"\nПромокод {promo.code}: −{fmt_money(discount)} ₽"
    await notify_admins(session, admin_text)
    await session.commit()
    order = await session.scalar(select(Order).where(Order.id == order.id).options(selectinload(Order.items)))
    assert order
    return _out(order)


@router.get("/by-telegram/{telegram_id}", response_model=list[OrderOut])
async def list_by_tg(telegram_id: str, session: Annotated[AsyncSession, Depends(get_session)]) -> list[OrderOut]:
    from app.services.clients import find_by_telegram

    client = await find_by_telegram(session, telegram_id)
    if not client:
        return []
    batch = await active_batch(session)
    q = select(Order).where(Order.client_id == client.id).options(selectinload(Order.items)).order_by(Order.id.desc())
    if batch:
        q = q.where(Order.batch_id == batch.id)
    rows = await session.scalars(q)
    return [_out(o) for o in rows]


@router.post("/{order_id}/cancel", response_model=OrderOut)
async def cancel_by_client(
    order_id: int,
    telegram_id: str,
    session: Annotated[AsyncSession, Depends(get_session)],
) -> OrderOut:
    from app.services.clients import parse_links

    order = await session.scalar(select(Order).where(Order.id == order_id).options(selectinload(Order.items)))
    if not order:
        raise HTTPException(404, "not_found")
    client = await session.get(Client, order.client_id)
    allowed = {client.telegram_id, *parse_links(client.linked_telegrams)} if client else set()
    if not client or telegram_id not in allowed:
        raise HTTPException(403, "forbidden")

    from app.models.batch import Batch

    batch = await session.get(Batch, order.batch_id)
    assert batch
    now = datetime.now(UTC)
    dl = batch.deadline if batch.deadline.tzinfo else batch.deadline.replace(tzinfo=UTC)
    if now > dl:
        raise HTTPException(400, "deadline_passed")
    if order.status not in (OrderStatus.NEW, OrderStatus.PROCESSING):
        raise HTTPException(400, "already_confirmed")

    from app.services.promos import promo_was_consumed, release_promo

    prev_status = order.status
    code = order.promo_code
    order.status = OrderStatus.CANCELLED
    if promo_was_consumed(prev_status):
        await release_promo(session, code)
    ph = {
        "номер": str(order.number),
        "имя": order.full_name,
        "сумма": fmt_money(order.total),
        **batch_placeholders(batch),
    }
    await notify_admins(session, render(await get_msg(session, "admin_client_cancel"), **ph))
    await session.commit()
    await session.refresh(order)
    return _out(order)
