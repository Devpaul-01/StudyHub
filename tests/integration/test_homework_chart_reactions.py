"""Reactions stored by give-feedback must all show up in the homework charts."""
from models import HomeworkSubmission

REACTION_LABELS = {
    "thanks": "Thanks 🙏",
    "lifesaver": "Lifesaver 🔥",
    "mindblown": "Mind Blown 🧠",
    "perfect": "Perfect ⭐",
}


def _submission(db_session, requester, helper, assignment, reaction):
    sub = HomeworkSubmission(
        requester_id=requester.id, helper_id=helper.id, assignment_id=assignment.id,
        title=assignment.title, subject="Math", difficulty="medium", status="completed", reaction_type=reaction,
    )
    db_session.add(sub)
    db_session.flush()
    return sub


def test_every_reaction_the_feedback_endpoint_accepts_is_counted(
    client, make_user, make_student_profile, make_assignment, auth_headers, db_session
):
    requester, helper = make_user(), make_user()
    make_student_profile(requester)
    make_student_profile(helper)
    for reaction in REACTION_LABELS:
        _submission(db_session, requester, helper, make_assignment(requester), reaction)

    resp = client.get("/student/homework/stats/charts", headers=auth_headers(helper))

    assert resp.status_code == 200
    counts = {r["reaction"]: r["count"] for r in resp.get_json()["data"]["reactions_received"]}
    assert counts == {label: 1 for label in REACTION_LABELS.values()}
