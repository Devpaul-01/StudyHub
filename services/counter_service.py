"""
services/counter_service.py

Atomic, clamped counter updates for denormalised count columns.

Updating a counter with ``obj.col += 1`` makes the *application* read the
value, add one and write the absolute result back. With several workers (or
two overlapping requests) both read the same value and one increment is lost.
``bump`` instead emits a single ``UPDATE t SET col = col + :delta`` so the
database serialises concurrent updates, and clamps at zero so a decrement can
never produce a negative count.
"""
from sqlalchemy import case, func

from extensions import db


def bump(obj, column, delta=1):
    """Atomically add ``delta`` to ``obj.<column>`` (clamped at 0).

    The instance's attribute is expired so the next access reloads the value
    the database actually holds. Returns the number of rows updated (0 if the
    row no longer exists).
    """
    model = type(obj)
    col = getattr(model, column)
    current = func.coalesce(col, 0)
    new_value = case((current + delta < 0, 0), else_=current + delta)
    rows = (
        db.session.query(model)
        .filter(model.id == obj.id)
        .update({col: new_value}, synchronize_session=False)
    )
    db.session.expire(obj, [column])
    return rows
