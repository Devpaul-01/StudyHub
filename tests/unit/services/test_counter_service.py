from models import Post
from services.counter_service import bump
from tests.unit.factories import make_post, make_user


def test_bump_is_a_relative_update_and_clamps(db_session):
    author = make_user(db_session)
    post = make_post(db_session, author, positive_reactions_count=5)
    db_session.commit()

    # Simulate another worker changing the row after we loaded `post`.
    db_session.execute(Post.__table__.update().where(Post.id == post.id).values(positive_reactions_count=10))

    bump(post, "positive_reactions_count", 1)
    db_session.commit()
    assert Post.query.get(post.id).positive_reactions_count == 11  # not 6 (lost update)

    bump(post, "positive_reactions_count", -100)
    db_session.commit()
    assert Post.query.get(post.id).positive_reactions_count == 0   # clamped


def test_bump_handles_null_and_reloads_attribute(db_session):
    author = make_user(db_session)
    post = make_post(db_session, author)
    post.comments_count = None
    db_session.commit()
    bump(post, "comments_count", 2)
    assert post.comments_count == 2  # attribute expired + reloaded
