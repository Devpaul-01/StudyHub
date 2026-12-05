"""
Moderation helpers shared by the student routes that feed the moderation
queue (report a post / message, delete a post) and by the admin routes that
work it (routes/admin.py).

Keeping these in one place matters because a post can now be removed two
ways, by its author and by a moderator, and both must leave the database in
the same state.
"""

from sqlalchemy import and_, case, func, or_

from extensions import db
from models import (
    AIConversation, Bookmark, BookmarkFolder, Comment, CommentHelpfulMark, Mention,
    Notification, Post, PostFollow, PostReport, PostView, User,
)
from services.counter_service import bump
from services.post_service import collect_cloudinary_assets

# How much of the reported content a report keeps. The moderation queue
# shows a shorter preview; the snapshot only has to be enough to judge the
# report after the content is gone.
SNAPSHOT_CHARS = 500


def post_snapshot(post):
    return {
        "title": post.title,
        "excerpt": (post.text_content or "")[:SNAPSHOT_CHARS],
        "author_id": post.student_id,
    }


def message_snapshot(message):
    """What a message said when it was reported.

    Attachments are included (only when there are any) so the evidence still
    names the files after the sender "deletes for everyone".
    """
    snapshot = {
        "body": (message.body or "")[:SNAPSHOT_CHARS],
        "sender_id": message.sender_id,
    }
    if message.resources:
        snapshot["resources"] = message.resources
    return snapshot


def delete_post_with_dependents(post):
    """
    Delete a post and everything that hangs off it. Does NOT commit; the
    caller owns the transaction. Used by the author's delete route and by
    moderator removal, so the two cannot drift apart.

    Cascade deletes (via SQLAlchemy relationship cascade="all, delete-orphan"):
    comments, reactions/likes, bookmarks.

    The post's discussion thread is NOT deleted: it belongs to its members
    (their messages live in it), so it survives with post_id NULL — the ORM
    does that for loaded rows and the FK is ON DELETE SET NULL.

    Cleaned up here because the ORM cascades above do not cover them (H-3):
    - PostView / PostFollow: real foreign keys to posts.id, but neither
      relationship on Post declares a cascade.
    - Mention: mentioned_in_id is a plain Integer (a mention can point at a
      post, a comment or a thread message), so it can never be a real
      ForeignKey and the database cannot clean it up. Removed for the post
      itself and for every comment that is about to be cascade-deleted.
    - CommentHelpfulMark / AIConversation references: removed / detached so
      they cannot block the delete where foreign keys are enforced.
    - Notifications pointing at the post or its comments (they would 404).
    - BookmarkFolder.bookmark_count: the bookmark rows are cascade-deleted, so
      each folder's denormalised counter is lowered by what it loses.
    - Cloudinary files referenced by the post and its comments: the list is
      RETURNED so the caller can schedule their removal after the commit
      (services.post_service.enqueue_asset_cleanup).
    - PostReport: detached (post_id -> NULL), not deleted. The report keeps
      its content_snapshot so the decision record survives. The database
      does the same through ON DELETE SET NULL; doing it here as well keeps
      the behaviour identical where foreign keys are not enforced.
    """
    post_id = post.id

    comment_rows = db.session.query(Comment.id, Comment.resources).filter_by(post_id=post_id).all()
    comment_ids = [row[0] for row in comment_rows]
    assets = collect_cloudinary_assets([post.resources] + [row[1] for row in comment_rows])

    folder_losses = db.session.query(Bookmark.folder_id, func.count(Bookmark.id)).filter(
        Bookmark.post_id == post_id, Bookmark.folder_id.isnot(None)
    ).group_by(Bookmark.folder_id).all()

    PostView.query.filter_by(post_id=post_id).delete(synchronize_session=False)
    PostFollow.query.filter_by(post_id=post_id).delete(synchronize_session=False)

    mention_clauses = [
        and_(Mention.mentioned_in_type == "post", Mention.mentioned_in_id == post_id)
    ]
    if comment_ids:
        mention_clauses.append(
            and_(Mention.mentioned_in_type == "comment", Mention.mentioned_in_id.in_(comment_ids))
        )
    Mention.query.filter(or_(*mention_clauses)).delete(synchronize_session=False)

    PostReport.query.filter_by(post_id=post_id).update(
        {"post_id": None}, synchronize_session=False
    )

    if comment_ids:
        CommentHelpfulMark.query.filter(
            CommentHelpfulMark.comment_id.in_(comment_ids)).delete(synchronize_session=False)
        AIConversation.query.filter(AIConversation.related_comment_id.in_(comment_ids)).update(
            {"related_comment_id": None}, synchronize_session=False)
    AIConversation.query.filter_by(related_post_id=post_id).update(
        {"related_post_id": None}, synchronize_session=False)

    notif_clauses = [and_(Notification.related_type == "post", Notification.related_id == post_id)]
    if comment_ids:
        notif_clauses.append(
            and_(Notification.related_type == "comment", Notification.related_id.in_(comment_ids)))
    Notification.query.filter(or_(*notif_clauses)).delete(synchronize_session=False)

    author_id = post.student_id
    db.session.delete(post)
    db.session.flush()

    for folder_id, lost in folder_losses:
        folder = db.session.get(BookmarkFolder, folder_id)
        if folder is not None:
            bump(folder, "bookmark_count", -lost)

    # Atomic in SQL (a read-modify-write on the loaded row would lose a
    # concurrent change), never below zero.
    User.query.filter_by(id=author_id).update(
        {User.total_posts: case((User.total_posts > 0, User.total_posts - 1), else_=0)},
        synchronize_session=False,
    )
    # The author may already be loaded in this session (the author deleting
    # their own post): make the next read reload the counter.
    author = db.session.get(User, author_id)
    if author is not None:
        db.session.expire(author, ["total_posts"])

    return assets


# ============================================================================
# WARNINGS
# ============================================================================

WARNING_SEVERITIES = ("low", "medium", "high")
WARNING_DEDUPE_SECONDS = 60


def issue_warning(*, user, issued_by, reason, severity="low", description=None,
                  related_type=None, related_id=None, expires_in_days=None):
    """
    Create a warning and tell the warned user. Does NOT commit.

    Returns (warning, created). A repeat of the same warning (same issuer,
    subject, reason and related item) inside WARNING_DEDUPE_SECONDS returns
    the existing row with created=False, so a double click or a retried
    request does not warn the user twice.
    """
    from datetime import datetime, timedelta
    from models import UserWarning
    from services.notification_service import notify

    cutoff = datetime.utcnow() - timedelta(seconds=WARNING_DEDUPE_SECONDS)
    existing = UserWarning.query.filter(
        UserWarning.user_id == user.id,
        UserWarning.issued_by == issued_by.id,
        UserWarning.reason == reason,
        UserWarning.related_type.is_(None) if related_type is None
        else UserWarning.related_type == related_type,
        UserWarning.related_id.is_(None) if related_id is None
        else UserWarning.related_id == related_id,
        UserWarning.issued_at >= cutoff,
    ).first()
    if existing:
        return existing, False

    warning = UserWarning(
        user_id=user.id,
        issued_by=issued_by.id,
        reason=reason,
        severity=severity,
        description=description,
        related_type=related_type,
        related_id=related_id,
        expires_at=(datetime.utcnow() + timedelta(days=expires_in_days)) if expires_in_days else None,
    )
    db.session.add(warning)
    db.session.flush()

    notify(
        user.id,
        "You have received a warning",
        f"A moderator issued you a warning: {reason}",
        "moderation_warning",
        related_type="warning",
        related_id=warning.id,
    )
    return warning, True
