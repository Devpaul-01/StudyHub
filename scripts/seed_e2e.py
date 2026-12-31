"""
Reset the database named by DATABASE_NEW_URL and fill it with the small, fixed data set the
Playwright end-to-end suite (frontend/e2e) expects.

    DATABASE_NEW_URL=postgresql://... python scripts/seed_e2e.py

This DROPS EVERY TABLE first. It refuses to run unless the database name contains "e2e", so it
cannot be pointed at a development or production database by accident.

People (password for all of them: E2E_PASSWORD below)
    alice_codes  Computer Science, "Learner"   -- the main test user, connected to bob
    bob_math     Mathematics, "Newbie"         -- connected to alice
    carol_chem   Chemistry, "Newbie"           -- connected to nobody
"""
import datetime as dt
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

E2E_PASSWORD = "E2e-pass-123!"


def main() -> None:
    url = os.environ.get("DATABASE_NEW_URL", "")
    name = url.rsplit("/", 1)[-1].split("?")[0]
    if "e2e" not in name:
        sys.exit(f"Refusing to reset database {name!r}: its name must contain 'e2e'.")

    from werkzeug.security import generate_password_hash

    from app import create_app
    from extensions import db
    from models import Badge, Connection, OnboardingDetails, ReputationHistory, StudentProfile, User, UserBadge
    import redis

    from services import badge_service
    from tests.unit.factories import make_comment, make_post

    app, _ = create_app()
    with app.app_context():
        db.drop_all()
        # Cached lists are keyed by id, so an earlier run's cache would describe this run's users.
        redis.from_url(os.environ["REDIS_URL"]).flushdb()
        db.create_all()
        now = dt.datetime.utcnow()
        pin = generate_password_hash(E2E_PASSWORD)

        def person(username, name, department, class_name, reputation, level):
            user = User(
                username=username, email=f"{username}@e2e.test", pin=pin, name=name, role="student", status="approved",
                email_verified=True, reputation=reputation, reputation_level=level, bio=f"Hi, I'm {name}.",
                joined_at=now - dt.timedelta(days=20), last_active=now,
            )
            db.session.add(user)
            db.session.flush()
            db.session.add(StudentProfile(user_id=user.id, department=department, class_name=class_name))
            # Finishing registration creates this row; academic info and the study schedule are saved on it.
            db.session.add(OnboardingDetails(
                user_id=user.id, department=department, class_level=class_name,
                subjects=[], help_subjects=[], strong_subjects=[], study_preferences=[], study_schedule={},
            ))
            return user

        alice = person("alice_codes", "Alice Johnson", "Computer Science", "300 Level", 120, "Learner")
        bob = person("bob_math", "Bob Smith", "Mathematics", "200 Level", 40, "Newbie")
        carol = person("carol_chem", "Carol Davis", "Chemistry", "100 Level", 10, "Newbie")
        dana = person("dana_admin", "Dana Admin", "Computer Science", "400 Level", 0, "Newbie")
        dana.role = "admin"
        db.session.add(Connection(requester_id=alice.id, receiver_id=bob.id, status="accepted", responded_at=now))
        db.session.flush()
        # Help requests only notify connections who study the subject.
        OnboardingDetails.query.filter_by(user_id=bob.id).one().strong_subjects = ["Mathematics"]
        db.session.commit()

        badge_service.seed_badges()
        for badge in Badge.query.order_by(Badge.id).limit(3).all():
            db.session.add(UserBadge(user_id=alice.id, badge_id=badge.id, is_featured=(badge.id == 1)))

        rng = random.Random(7)
        for user, count in ((alice, 12), (bob, 6), (carol, 2)):
            total = 0
            for _ in range(count):
                points = rng.choice([2, 5, 10, 15])
                db.session.add(ReputationHistory(
                    user_id=user.id, action=rng.choice(["post_liked", "comment_helpful", "answer_accepted", "daily_login"]),
                    points_change=points, reputation_before=total, reputation_after=total + points,
                    created_at=now - dt.timedelta(days=rng.randint(0, 6), hours=rng.randint(0, 20)),
                ))
                total += points

        for i in range(4):
            post = make_post(db.session, alice, title=f"Study notes {i}")
            make_comment(db.session, post, bob)
        db.session.commit()
        print(f"Seeded {name}: alice={alice.id} bob={bob.id} carol={carol.id}")


if __name__ == "__main__":
    main()
