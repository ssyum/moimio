"""Persist short-lived participant email login codes.

Revision ID: 107g00000
Revises: 107f00000
Create Date: 2026-11-28
"""

from alembic import op
import sqlalchemy as sa


revision = "107g00000"
down_revision = "107f00000"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "participant_login_codes",
        sa.Column("email", sa.String(length=255), primary_key=True),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_table("participant_login_codes")
