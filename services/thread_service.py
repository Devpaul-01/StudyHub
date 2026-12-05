"""
services/thread_service.py

Single place that creates the discussion thread attached to a post, so the
"create post with a thread" and "enable a thread on an existing post" paths
cannot drift apart (they used to differ in validation, creator membership and
member_count).

The caller validates the settings (see post_validation.clean_thread_settings)
and owns the transaction (this function only flushes).
"""
from extensions import db
from models import Thread, ThreadMember


def create_thread_for_post(post, creator_id, settings):
    """Create the thread for ``post`` with the creator as its first member.

    ``settings`` is the dict returned by post_validation.clean_thread_settings
    (title, description, max_members, requires_approval). Returns the Thread.
    """
    thread = Thread(
        creator_id=creator_id,
        post_id=post.id,
        title=settings.get("title") or post.title,
        description=settings.get("description") or "Study Discussion",
        max_members=settings["max_members"],
        requires_approval=settings["requires_approval"],
        department=post.department,
        member_count=1,
    )
    db.session.add(thread)
    db.session.flush()
    db.session.add(ThreadMember(thread_id=thread.id, student_id=creator_id, role="creator"))
    return thread
