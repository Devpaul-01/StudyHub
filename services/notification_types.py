"""
Single source of truth for notification types (audit NOTIF-11).

Which filter chip each type belongs to used to be spread over three places that
had drifted apart: the backend filter, the frontend chip list and the
producers. Chips existed for types nobody produced ("messages", "helpful"),
while produced types matched no chip (instant_connection, homework_*,
help_*), and @mentions in threads showed under "Threads" but not "Mentions".

Rules enforced by tests/unit/test_notification_types.py:
- every type any producer emits is registered here
- every chip has at least one producing type
- static/js/notification/notification.constants.js lists exactly these chips
"""

# (chip value, chip label, notification types shown under that chip).
# A value of "" is the "All" chip and has no type restriction.
GROUPS = (
    ("", "All", None),
    ("engagements", "Engagement", (
        "comment", "like", "solution_accepted",
        "post_follow_comment", "post_follow_solution",
    )),
    ("mentions", "Mentions", (
        "mention", "thread_mention",
    )),
    ("connections", "Connections", (
        "connection_request", "connection_accepted", "instant_connection",
    )),
    ("threads", "Threads", (
        "thread_invite", "thread_invite_accepted", "thread_join_request",
        "thread_join_approved", "thread_member_added", "thread_member_left",
        "thread_removed", "thread_role_updated", "thread_deleted",
        "thread_join_rejected", "thread_invite_declined",
        "thread_member_joined", "thread_ownership_transferred",
    )),
    ("homework", "Homework", (
        "homework_help_offer", "homework_solution_submitted",
        "homework_feedback_received", "homework_help_cancelled",
        "help_request", "help_volunteer",
    )),
    ("badges", "Badges", (
        "badge_earned", "reputation_level_up",
    )),
)

# Shown under "All" only: no category fits them.
ALL_ONLY_TYPES = ("welcome",)

KNOWN_TYPES = frozenset(
    [t for _value, _label, types in GROUPS if types for t in types] + list(ALL_ONLY_TYPES)
)

# Notifications that must not link anywhere: the target no longer exists or the
# recipient can no longer open it.
NO_LINK_TYPES = frozenset({"thread_deleted", "thread_removed"})

# Types whose related object has no page of its own: they open the app home.
# (Help requests are not here: they have a route, see _derive_link.)
APP_HOME_TYPES = frozenset({
    "homework_help_offer", "homework_solution_submitted",
    "homework_feedback_received", "homework_help_cancelled",
})


def types_for_group(value: str | None):
    """The types shown under chip `value`, or None if `value` is not a chip."""
    for group_value, _label, types in GROUPS:
        if group_value and group_value == value:
            return types
    return None
