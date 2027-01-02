"""
Add one approved student to the end-to-end database and print it as JSON.

The browser tests that block, remove or delete things create their own people with this, so they
do not disturb the seeded ones that other tests rely on.

    DATABASE_NEW_URL=postgresql://.../studyhub_e2e python scripts/e2e_student.py <username> <name> [subject ...]
"""
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))


def main(username: str, name: str, strong_subjects: list[str]) -> None:
    database = os.environ.get("DATABASE_NEW_URL", "").rsplit("/", 1)[-1].split("?")[0]
    if "e2e" not in database:
        sys.exit(f"Refusing to write to database {database!r}: its name must contain 'e2e'.")

    from werkzeug.security import generate_password_hash

    from app import create_app
    from extensions import db
    from models import OnboardingDetails, StudentProfile, User
    from scripts.seed_e2e import E2E_PASSWORD

    app, _ = create_app()
    with app.app_context():
        now = dt.datetime.utcnow()
        user = User(
            username=username, email=f"{username}@e2e.test", pin=generate_password_hash(E2E_PASSWORD), name=name,
            role="student", status="approved", email_verified=True, reputation=0, reputation_level="Newbie",
            bio=f"Hi, I'm {name}.", joined_at=now, last_active=now,
        )
        db.session.add(user)
        db.session.flush()
        db.session.add(StudentProfile(user_id=user.id, department="History", class_name="200 Level"))
        db.session.add(OnboardingDetails(
            user_id=user.id, department="History", class_level="200 Level", subjects=strong_subjects,
            help_subjects=[], strong_subjects=strong_subjects, study_preferences=[], study_schedule={},
        ))
        db.session.commit()
        print("STUDENT " + json.dumps({"id": user.id, "username": username, "name": name}))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
