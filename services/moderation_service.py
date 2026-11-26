"""
Moderation helpers shared by the student routes that feed the moderation
queue (report a post / message, delete a post) and by the admin routes that
work it (routes/admin.py).

Keeping these in one place matters because a post can now be removed two
ways, by its author and by a moderator, and both must leave the database in
the same state.
"""

from sqlalchemy import and_, case, or_

from extensions import db
from models import (
    Comment, Mention, Post, PostFollow, PostReport, PostView, User,
)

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
    return {
        "body": (message.body or "")[:SNAPSHOT_CHARS],
        "sender_id": message.sender_id,
    }


def delete_post_with_dependents(post):
    """
    Delete a post and everything that hangs off it. Does NOT commit; the
    caller owns the transaction. Used by the author's delete route and by
    moderator removal, so the two cannot drift apart.

    Cascade deletes (via SQLAlchemy relationship cascade="all, delete-orphan"):
    comments, reactions/likes, bookmarks, associated threads.

    Cleaned up here because the ORM cascades above do not cover them (H-3):
    - PostView / PostFollow: real foreign keys to posts.id, but neither
      relationship on Post declares a cascade.
    - Mention: mentioned_in_id is a plain Integer (a mention can point at a
      post, a comment or a thread message), so it can never be a real
      ForeignKey and the database cannot clean it up. Removed for the post
      itself and for every comment that is about to be cascade-deleted.
    - PostReport: detached (post_id -> NULL), not deleted. The report keeps
      its content_snapshot so the decision record survives. The database
      does the same through ON DELETE SET NULL; doing it here as well keeps
      the behaviour identical where foreign keys are not enforced.
    """
    post_id = post.id

    comment_ids = [
        row[0] for row in
        db.session.query(Comment.id).filter_by(post_id=post_id).all()
    ]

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

    author_id = post.student_id
    db.session.delete(post)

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
