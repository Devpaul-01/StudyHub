"""
One structured, greppable log line per privileged admin action.

The request log records the route and IP but not who called it. This
records who did what, so "who ran that reconciliation / removed that post /
issued that warning" has an answer.

    admin_audit event=moderation_resolve actor_id=7 actor_role=moderator report_id=12 action=no_action
"""

from flask import current_app


def admin_audit(event, actor, **fields):
    details = " ".join(f"{key}={value}" for key, value in fields.items())
    current_app.logger.info(
        "admin_audit event=%s actor_id=%s actor_role=%s %s", event, actor.id, actor.role, details
    )
