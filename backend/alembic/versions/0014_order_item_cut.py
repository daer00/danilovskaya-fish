"""order_items.cut — разделка позиции

Revision ID: 0014_order_item_cut
Revises: 0013_promo_validity
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0014_order_item_cut"
down_revision = "0013_promo_validity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("order_items", sa.Column("cut", sa.String(length=255), nullable=True))
    # Раньше разделку писали в комментарий заказа — переносим, сам комментарий не трогаем.
    op.execute(
        """
        UPDATE order_items SET cut = left(trim(o.comment), 255)
        FROM orders o, products p
        WHERE o.id = order_items.order_id AND p.id = order_items.product_id AND p.unit <> 'kg'
          AND (o.comment ILIKE '%стейк%' OR o.comment ILIKE '%филе%')
        """
    )


def downgrade() -> None:
    op.drop_column("order_items", "cut")
