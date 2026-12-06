"""
StudyHub - Threads: Discovery/recommendation (department stats, popular, recommended, help suggestions, my-threads)

Split from threads.py per Document 1 (Architecture Refactor) §2.2 as part
of Phase 2 (God-file splitting). This is a pure move — function bodies,
decorators, routes, and logic are unchanged from the original threads.py.
See routes/student/threads/__init__.py for the sub-blueprint aggregation
that re-exposes all routes under the same paths as before.
"""

from flask import Blueprint, request, jsonify, current_app, render_template
from sqlalchemy import or_, and_, func, desc, case
import datetime
import mimetypes
import secrets
import json as _json
from collections import defaultdict

from services.storage import cloudinary_storage, supabase_storage, FilenameService
import bleach

from models import (
    User, StudentProfile, Thread, ThreadMember, ThreadJoinRequest,
    ThreadMessage, ThreadMessageReaction, ThreadMessageAttachment,
    Post, Notification, Connection,
    Mention, OnboardingDetails,
    ThreadMeetingNote,
)
from extensions import db
from routes.student.helpers import (
    token_required, success_response, error_response
)

from services.ai_provider_service import call_ai_response
from services.thread_authorization import is_moderator_or_creator, require_moderator_or_creator
# Plan §4.9/§17.8: split cache-aside for get_department_stats, mirroring
# §4.2.1's leaderboard-filters shared/viewer-specific split.
from services import cache_service
# Phase 5b (Document 4 §1): PUBLIC_READ for discovery/recommendation reads.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

import sys
import os
import re as _re
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

threads_discovery_bp = Blueprint("threads_discovery", __name__)
@threads_discovery_bp.route("/threads/departments", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_department_stats(current_user):
    """Get thread statistics by department. FIX: case() now imported."""
    try:
        # Plan §17.8: cache-aside, TTL 1800s — same staleness tolerance as
        # §4.2.1's leaderboard department-filter list, since both are
        # driven by the same underlying StudentProfile.department data,
        # which only changes on a profile edit (rare).
        #
        # Split shape mirrors §4.2.1 exactly: departments_data/
        # total_departments are shared across every viewer and are the
        # only piece cached, under the flat key below. your_department is
        # viewer-specific but costs nothing extra to compute (it's read
        # straight off the current_user's own StudentProfile, which this
        # route already loads) — so it stays outside the cached blob and
        # is composed live on every request, on both the hit and miss
        # paths, exactly like §4.2.1's your_department field.
        cache_key = "sh:1:thread:dept_stats"
        shared = cache_service.get(cache_key)

        if shared is None:
            department_stats = db.session.query(
                Thread.department,
                func.count(Thread.id).label('total_threads'),
                func.sum(
                    case(
                        (Thread.member_count < Thread.max_members, 1),
                        else_=0
                    )
                ).label('available_threads'),
                func.sum(Thread.member_count).label('total_members'),
                func.avg(Thread.member_count).label('avg_members')
            ).filter(
                Thread.is_open == True,
                Thread.department.isnot(None)
            ).group_by(Thread.department).order_by(desc('total_threads')).all()

            departments_data = []
            for dept, total, available, total_members, avg_members in department_stats:
                departments_data.append({
                    'department':             dept,
                    'total_threads':          total,
                    'available_threads':      available or 0,
                    'total_members':          total_members or 0,
                    'avg_members_per_thread': round(avg_members, 1) if avg_members else 0
                })

            shared = {
                'departments':       departments_data,
                'total_departments': len(departments_data),
            }
            cache_service.set(cache_key, shared, ttl_seconds=1800)

        profile   = StudentProfile.query.filter_by(user_id=current_user.id).first()
        user_dept = profile.department if profile else None

        return jsonify({
            'status': 'success',
            'data': {
                'departments':       shared['departments'],
                'your_department':   user_dept,
                'total_departments': shared['total_departments']
            }
        })

    except Exception as e:
        current_app.logger.error(f"Get department stats error: {str(e)}")
        return error_response("Failed to load department statistics")


# ============================================================================
# DISCOVERY: POPULAR THREADS
# ============================================================================

@threads_discovery_bp.route("/threads/popular", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_popular_threads_by_members(current_user):
    """Get most popular threads by member count (excluding user's department)."""
    try:
        limit       = request.args.get('limit', 20, type=int)
        limit       = 20 if (limit is None or limit < 1) else min(limit, 50)
        min_members = request.args.get('min_members', 3, type=int)
        min_members = 3 if min_members is None or min_members < 1 else min(min_members, 50)

        profile   = StudentProfile.query.filter_by(user_id=current_user.id).first()
        user_dept = profile.department if profile else None

        member_thread_ids = [
            m.thread_id for m in ThreadMember.query.filter_by(student_id=current_user.id).all()
        ]

        query = Thread.query.filter(
            Thread.is_open == True,
            Thread.member_count >= min_members,
            Thread.member_count < Thread.max_members,
            # TH-26: `department != x` is NULL (not true) for threads without a
            # department, which silently hid them; they are "other department" too.
            db.or_(Thread.department.is_(None), Thread.department != user_dept) if user_dept else True,
            ~Thread.id.in_(member_thread_ids) if member_thread_ids else True
        ).order_by(
            Thread.member_count.desc(),
            Thread.message_count.desc(),
            Thread.last_activity.desc()
        ).limit(limit)

        threads      = query.all()
        threads_data = []

        # ── Batch load creators + pending join requests for the whole
        # candidate set (Document 4 §4: 2 queries instead of N) ────────────
        creator_ids = list({t.creator_id for t in threads if t.creator_id})
        creators_map = {u.id: u for u in User.query.filter(User.id.in_(creator_ids)).all()} if creator_ids else {}

        thread_ids_for_page = [t.id for t in threads]
        pending_thread_ids = set()
        if thread_ids_for_page:
            pending_reqs = ThreadJoinRequest.query.filter(
                ThreadJoinRequest.thread_id.in_(thread_ids_for_page),
                ThreadJoinRequest.requester_id == current_user.id,
                ThreadJoinRequest.status == 'pending'
            ).all()
            pending_thread_ids = {pr.thread_id for pr in pending_reqs}

        for thread in threads:
            creator = creators_map.get(thread.creator_id)
            has_pending = thread.id in pending_thread_ids

            thread_age_days  = (datetime.datetime.utcnow() - thread.created_at).days or 1
            msgs_per_member  = (thread.message_count / thread.member_count) if thread.member_count > 0 else 0
            messages_per_day = thread.message_count / thread_age_days

            threads_data.append({
                'id': thread.id, 'title': thread.title,
                'description': thread.description,
                'department': thread.department,
                'tags': thread.tags or [],
                'member_count': thread.member_count,
                'max_members': thread.max_members,
                'message_count': thread.message_count,
                'requires_approval': thread.requires_approval,
                'is_standalone': thread.post_id is None,
                'avatar': thread.avatar,
                'created_at': thread.created_at.isoformat(),
                'last_activity': thread.last_activity.isoformat(),
                'creator': {
                    'id': creator.id, 'username': creator.username,
                    'name': creator.name, 'avatar': creator.avatar,
                    'reputation_level': creator.reputation_level
                } if creator else None,
                'popularity_metrics': {
                    'member_percentage':    round((thread.member_count / thread.max_members) * 100, 1),
                    'messages_per_member':  round(msgs_per_member, 1),
                    'messages_per_day':     round(messages_per_day, 1),
                    'age_days':             thread_age_days,
                    'is_trending':          messages_per_day > 5 and thread_age_days < 30
                },
                'cross_department':   True,
                'has_pending_request': has_pending
            })

        return jsonify({
            'status': 'success',
            'data': {
                'threads':             threads_data[:limit],
                'excluded_department': user_dept,
                'total_found':         len(threads_data),
                'discovery_mode':      'cross_department'
            },
            'message': 'Discover popular threads from other departments'
        })

    except Exception as e:
        current_app.logger.error(f"Get popular threads error: {str(e)}")
        return error_response("Failed to load popular threads")


# ============================================================================
# DISCOVERY: RECOMMENDED THREADS
# ============================================================================

@threads_discovery_bp.route("/threads/recommended", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_recommended_threads(current_user):
    """Get personalized thread recommendations. FIX: SQL pre-filter limits in-memory set."""
    try:
        limit = min(int(request.args.get('limit', 10)), 30)

        user       = User.query.get(current_user.id)
        profile    = StudentProfile.query.filter_by(user_id=current_user.id).first()
        onboarding = OnboardingDetails.query.filter_by(user_id=current_user.id).first()

        user_dept          = profile.department if profile else None
        user_subjects      = set(onboarding.subjects or [])      if onboarding else set()
        user_help_subjects = set(onboarding.help_subjects or []) if onboarding else set()

        connections  = Connection.query.filter(
            or_(
                Connection.requester_id == current_user.id,
                Connection.receiver_id  == current_user.id
            ),
            Connection.status == 'accepted'
        ).all()
        friend_ids = [
            c.receiver_id if c.requester_id == current_user.id else c.requester_id
            for c in connections
        ]

        member_thread_ids = [
            m.thread_id for m in ThreadMember.query.filter_by(student_id=current_user.id).all()
        ]

        # FIX: SQL pre-filter to cap in-memory set at 200 recently-active threads
        thirty_days_ago = datetime.datetime.utcnow() - datetime.timedelta(days=30)
        threads = Thread.query.filter(
            Thread.is_open == True,
            Thread.member_count < Thread.max_members,
            Thread.last_activity >= thirty_days_ago,
            ~Thread.id.in_(member_thread_ids) if member_thread_ids else True
        ).order_by(Thread.last_activity.desc(), Thread.id.desc()).limit(200).all()

        # FIX: preload all friend User objects in a single query to avoid N+1
        friend_user_map = {}
        if friend_ids:
            friend_user_map = {
                u.id: u
                for u in User.query.filter(User.id.in_(friend_ids)).all()
            }

        # ── Batch load ThreadMember rows + creator Users for the FULL
        # candidate set (Document 4 §4: 2 queries instead of N, replacing
        # the per-thread ThreadMember.query.filter_by(...).all() and
        # per-thread User.query.get(creator_id) calls below) ───────────────
        candidate_thread_ids = [t.id for t in threads]
        members_by_thread = defaultdict(list)
        if candidate_thread_ids:
            all_members = ThreadMember.query.filter(
                ThreadMember.thread_id.in_(candidate_thread_ids)
            ).all()
            for m in all_members:
                members_by_thread[m.thread_id].append(m)

        candidate_creator_ids = list({t.creator_id for t in threads if t.creator_id})
        creators_map = {
            u.id: u for u in User.query.filter(User.id.in_(candidate_creator_ids)).all()
        } if candidate_creator_ids else {}

        pending_by_thread = set()
        if candidate_thread_ids:
            pending_reqs = ThreadJoinRequest.query.filter(
                ThreadJoinRequest.thread_id.in_(candidate_thread_ids),
                ThreadJoinRequest.requester_id == current_user.id,
                ThreadJoinRequest.status == 'pending'
            ).all()
            pending_by_thread = {pr.thread_id for pr in pending_reqs}

        recommendations = []
        for thread in threads:
            score   = 0
            reasons = []

            if thread.department == user_dept:
                score += 35
                reasons.append("Your department")

            thread_tags         = set(thread.tags or [])
            all_user_subjects   = user_subjects | user_help_subjects
            subject_overlap     = thread_tags & all_user_subjects
            if subject_overlap:
                score += min(len(subject_overlap) * 10, 30)
                reasons.append(f"Matches: {', '.join(list(subject_overlap)[:2])}")

            thread_members     = members_by_thread.get(thread.id, [])
            thread_member_ids  = [m.student_id for m in thread_members]
            friends_in_thread  = set(friend_ids) & set(thread_member_ids)
            if friends_in_thread:
                score += min(len(friends_in_thread) * 10, 20)
                friend_names = [
                    friend_user_map[fid].name
                    for fid in list(friends_in_thread)[:2]
                    if fid in friend_user_map
                ]
                reasons.append(f"{', '.join(friend_names)} already in")

            hours_since = (datetime.datetime.utcnow() - thread.last_activity).total_seconds() / 3600
            if hours_since < 24:
                score += 10 - (hours_since / 24 * 10)
                if hours_since < 2:
                    reasons.append("Very active now")

            if thread.member_count < thread.max_members * 0.7:
                score += 5
                reasons.append("Good space available")

            if score > 20:
                creator = creators_map.get(thread.creator_id)
                has_pending = thread.id in pending_by_thread

                recommendations.append({
                    'score': score,
                    'thread': {
                        'id': thread.id, 'title': thread.title,
                        'description': thread.description,
                        'department': thread.department,
                        'tags': thread.tags or [],
                        'member_count': thread.member_count,
                        'max_members': thread.max_members,
                        'message_count': thread.message_count,
                        'requires_approval': thread.requires_approval,
                        'avatar': thread.avatar,
                        'created_at': thread.created_at.isoformat(),
                        'last_activity': thread.last_activity.isoformat(),
                        'creator': {
                            'id': creator.id, 'username': creator.username,
                            'name': creator.name, 'avatar': creator.avatar,
                            'reputation_level': creator.reputation_level
                        } if creator else None,
                        'recommendation_score': round(score, 1),
                        'reasons': reasons,
                        'has_pending_request': has_pending
                    }
                })

        recommendations.sort(key=lambda x: x['score'], reverse=True)
        top = recommendations[:limit]

        return jsonify({
            'status': 'success',
            'data': {
                'recommendations': [r['thread'] for r in top],
                'total_found':     len(recommendations),
                'showing':         len(top),
                'personalization': {
                    'has_onboarding': onboarding is not None,
                    'has_friends':    len(friend_ids) > 0,
                    'department':     user_dept
                }
            }
        })

    except Exception as e:
        current_app.logger.error(f"Get recommendation error: {e}", exc_info=True)
        return error_response("Failed to load recommendations")


# ============================================================================
# DISCOVERY: HELP SUGGESTIONS
# ============================================================================

@threads_discovery_bp.route("/threads/help/suggestions", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_help_suggestions(current_user):
    """Find users the current user can help based on onboarding details."""
    try:
        limit = request.args.get('limit', 10, type=int)
        limit = 10 if (limit is None or limit < 1) else min(limit, 50)

        user = User.query.get(current_user.id)
        if not user:
            return error_response("User not found")

        user_onboarding = OnboardingDetails.query.filter_by(user_id=user.id).first()
        if not user_onboarding:
            return error_response(
                "Complete your onboarding to get help suggestions",
                data={'redirect': '/student/onboard'}
            )

        user_strong_subjects = set(user_onboarding.strong_subjects or [])
        if not user_strong_subjects:
            return success_response("No strong subjects set", data={'suggestions': []})

        user_profile   = user.student_profile
        user_dept      = user_profile.department if user_profile else None
        user_schedule  = user_onboarding.study_schedule or {}

        existing_connections = [
            c.receiver_id if c.requester_id == current_user.id else c.requester_id
            for c in Connection.query.filter(
                or_(
                    Connection.requester_id == current_user.id,
                    Connection.receiver_id  == current_user.id
                ),
                Connection.status == 'accepted'
            ).all()
        ]

        potential_users = db.session.query(User, OnboardingDetails, StudentProfile).join(
            OnboardingDetails, OnboardingDetails.user_id == User.id
        ).outerjoin(
            StudentProfile, StudentProfile.user_id == User.id
        ).filter(
            User.id != current_user.id,
            User.status == 'approved',
            ~User.id.in_(existing_connections) if existing_connections else True
        ).order_by(
            # TH-23: score only the most recently active candidates instead of
            # loading every approved user (with onboarding + profile) per request.
            User.last_active.desc().nulls_last(), User.id.desc()
        ).limit(_HELP_CANDIDATE_CAP).all()

        # AUDIT ENG-7b FIX: batch-load every pending Connection between
        # current_user and any candidate up front — previously a
        # Connection.query inside the loop below ran once per candidate
        # that passed the subject-overlap filters, matching the same
        # batch-then-loop pattern add_members_to_thread (in this same
        # threads package) already uses for its accepted_connection_ids.
        candidate_ids = [cu.id for cu, _, _ in potential_users]
        pending_pairs = set()
        if candidate_ids:
            pending_conns = Connection.query.filter(
                or_(
                    and_(Connection.requester_id == current_user.id, Connection.receiver_id.in_(candidate_ids)),
                    and_(Connection.requester_id.in_(candidate_ids), Connection.receiver_id == current_user.id)
                ),
                Connection.status == 'pending'
            ).all()
            for c in pending_conns:
                other = c.receiver_id if c.requester_id == current_user.id else c.requester_id
                pending_pairs.add(other)

        suggestions = []
        for candidate_user, candidate_onboarding, candidate_profile in potential_users:
            if not candidate_onboarding:
                continue
            candidate_help_subjects = set(candidate_onboarding.help_subjects or [])
            if not candidate_help_subjects:
                continue

            matching_subjects = user_strong_subjects & candidate_help_subjects
            if not matching_subjects:
                continue

            score        = 0
            match_reasons = []

            subject_score = min(len(matching_subjects) * 10, 40)
            score += subject_score
            match_reasons.append(f"Can help with: {', '.join(list(matching_subjects)[:3])}")

            if candidate_profile and candidate_profile.department == user_dept:
                score += 30
                match_reasons.append(f"Same department: {user_dept}")

            candidate_schedule = candidate_onboarding.study_schedule or {}
            schedule_overlap   = 0
            for day, times in user_schedule.items():
                candidate_times = candidate_schedule.get(day, [])
                if candidate_times and times:
                    schedule_overlap += len(set(times) & set(candidate_times))
            if schedule_overlap > 0:
                score += min(schedule_overlap * 5, 20)
                match_reasons.append("Compatible study times")

            if candidate_profile and user_profile:
                if candidate_profile.class_name == user_profile.class_name:
                    score += 10
                    match_reasons.append(f"Same level: {user_profile.class_name}")

            # AUDIT ENG-7b FIX: was a per-candidate Connection.query inside
            # this loop — now a set membership check against pending_pairs,
            # pre-fetched once above.
            has_pending_request = candidate_user.id in pending_pairs

            suggestions.append({
                'score': score,
                'user': {
                    'id': candidate_user.id, 'username': candidate_user.username,
                    'name': candidate_user.name, 'avatar': candidate_user.avatar,
                    'reputation': candidate_user.reputation,
                    'reputation_level': candidate_user.reputation_level,
                    'bio': candidate_user.bio,
                    'department': candidate_profile.department if candidate_profile else None,
                    'class_level': candidate_profile.class_name if candidate_profile else None
                },
                'match_details': {
                    'can_help_with':    list(matching_subjects),
                    'total_subjects':   len(matching_subjects),
                    'match_score':      round(score, 1),
                    'reasons':          match_reasons,
                    'same_department':  candidate_profile and candidate_profile.department == user_dept,
                    'has_pending_request': has_pending_request
                },
                'their_needs': {
                    'help_subjects':     candidate_onboarding.help_subjects or [],
                    'study_preferences': candidate_onboarding.study_preferences or [],
                    'session_length':    candidate_onboarding.session_length
                }
            })

        suggestions.sort(key=lambda x: x['score'], reverse=True)
        top = suggestions[:limit]

        return jsonify({
            'status': 'success',
            'data': {
                'suggestions':    top,
                'your_strengths': list(user_strong_subjects),
                'total_found':    len(suggestions),
                'showing':        len(top)
            }
        })

    except Exception as e:
        current_app.logger.error(f"Get help suggestions error: {str(e)}")
        return error_response("Failed to load help suggestions")


# ============================================================================
# THREAD VIEWING — MEMBER MANAGEMENT
# ============================================================================

@threads_discovery_bp.route("/threads/my-threads", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_my_threads(current_user):
    """Get all threads user is a member of. Includes last_message preview."""
    try:
        memberships  = ThreadMember.query.filter_by(student_id=current_user.id).all()
        threads_data = []
        from services import thread_read_state
        unread_by_thread = thread_read_state.unread_counts(current_user.id)   # one query (TH-18/TH-23)

        # TH-23: batch everything the loop needs - threads, the newest message of
        # each thread and its sender - instead of ~4 queries per membership.
        from sqlalchemy import func
        thread_ids = [m.thread_id for m in memberships]
        threads_by_id = {t.id: t for t in Thread.query.filter(Thread.id.in_(thread_ids)).all()} if thread_ids else {}
        last_ids = [row[1] for row in db.session.query(
            ThreadMessage.thread_id, func.max(ThreadMessage.id)
        ).filter(
            ThreadMessage.thread_id.in_(thread_ids), ThreadMessage.is_deleted == False  # noqa: E712
        ).group_by(ThreadMessage.thread_id).all()] if thread_ids else []
        last_by_thread = {m.thread_id: m for m in ThreadMessage.query.filter(
            ThreadMessage.id.in_(last_ids)).all()} if last_ids else {}
        senders_by_id = {u.id: u for u in User.query.filter(
            User.id.in_({m.sender_id for m in last_by_thread.values()})).all()} if last_by_thread else {}

        for membership in memberships:
            thread = threads_by_id.get(membership.thread_id)
            if not thread:
                continue

            unread_count = unread_by_thread.get(thread.id, 0)
            last_msg     = last_by_thread.get(thread.id)

            last_message_preview = None
            if last_msg:
                if last_msg.attachment_url and not last_msg.text_content:
                    type_map     = {'image': '📷 Image', 'video': '🎬 Video', 'document': '📎 File'}
                    preview_text = type_map.get(last_msg.attachment_type, '📎 Attachment')
                elif last_msg.is_ai_response:
                    preview_text = f'🤖 {last_msg.text_content[:60]}'
                else:
                    preview_text = last_msg.text_content[:80] if last_msg.text_content else ''

                sender = senders_by_id.get(last_msg.sender_id)

                last_message_preview = {
                    "text":      preview_text,
                    "sender":    sender.name if sender else "Unknown",
                    "sender_id": last_msg.sender_id,
                    "sent_at":   last_msg.sent_at.isoformat() + "Z",
                    "status":    last_msg.status
                }

            threads_data.append({
                "id":            thread.id,
                "title":         thread.title,
                "avatar":        thread.avatar,
                "department":    thread.department,
                "tags":          thread.tags or [],
                "member_count":  thread.member_count,
                "max_members":   thread.max_members,
                "message_count": thread.message_count,
                "is_open":       thread.is_open,
                "is_creator":    thread.creator_id == current_user.id,
                "last_activity": thread.last_activity.isoformat(),
                "last_message":  last_message_preview,
                "unread_count":  unread_count,
                "your_role":     membership.role
            })

        threads_data.sort(key=lambda x: x["last_activity"], reverse=True)

        return jsonify({
            "status": "success",
            "data": {"threads": threads_data, "total": len(threads_data)}
        })

    except Exception as e:
        current_app.logger.error(f"Get my threads error: {str(e)}")
        return error_response("Failed to load your threads")


# ============================================================================
# PENDING REQUESTS (for creator's dashboard)
# ============================================================================

@threads_discovery_bp.route("/threads/open", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def open_thread(current_user):
    """List all open threads, ordered by department match then activity."""
    try:
        user = User.query.get(current_user.id)
        if not user:
            return error_response("User not found")

        profile   = StudentProfile.query.filter_by(user_id=user.id).first()
        user_dept = profile.department if profile else None

        limit  = request.args.get("limit", 30, type=int)
        limit  = 30 if (limit is None or limit < 1) else min(limit, 100)
        offset = max(request.args.get("offset", 0, type=int) or 0, 0)

        # TH-23: bounded + paginated (it used to return every open thread).
        dept_first = (Thread.department == user_dept).desc() if user_dept else Thread.last_activity.desc()
        page = (
            Thread.query
            .filter(Thread.is_open == True)
            .order_by(dept_first, Thread.last_activity.desc(), Thread.id.desc())
            .offset(offset).limit(limit + 1)
            .all()
        )
        has_more = len(page) > limit
        threads  = page[:limit]

        threads_data = []
        for thread in threads:
            threads_data.append({
                "id":                thread.id,
                "title":             thread.title,
                "description":       thread.description,
                "department":        thread.department,
                "tags":              thread.tags,
                "member_count":      thread.member_count,
                "max_members":       thread.max_members,
                "requires_approval": thread.requires_approval,
                "avatar":            thread.avatar,
                "last_activity":     thread.last_activity.isoformat(),
                "is_full":           thread.member_count >= thread.max_members
            })

        return jsonify({"status": "success", "data": {"threads": threads_data, "has_more": has_more, "next_offset": offset + limit if has_more else None}})

    except Exception as e:
        current_app.logger.error(f"Open threads error: {e}")
        return error_response("Failed to load open threads")


# ============================================================================
# GET SINGLE THREAD
# ============================================================================

@threads_discovery_bp.route("/threads/view/<int:thread_id>", methods=["GET"])
@token_required
def view_thread_page(current_user, thread_id):
    """
    Dedicated single-thread detail PAGE — same /<resource>/view/<id>
    convention as /posts/view/<id> and the pre-existing
    /profile/view/<username>, so it doesn't collide with the existing
    GET /threads/<id> JSON API directly below.

    Before this page existed, a thread opened from search.html could
    only show a read-only preview modal with no join/apply button at all
    (the old search.preview.js's showThreadPreview() literally said "This
    is a read-only preview. To join or message this thread, find it in
    the Threads section" — there was no way to apply from search). This
    page gives threads a real destination with the actual join flow
    (POST /threads/<id>/join, the same endpoint thread.delegation.js's
    'thread-join' action already uses inside the main app) wired up.

    The page fetches GET /threads/<id> via the browser's own request
    (see static/js/thread-view/thread-view.js), the same pattern
    profile-view.html and search.html already use.
    """
    return render_template("thread-view.html")


_HELP_CANDIDATE_CAP = 500


def _join_blocked(thread_id: int, user_id: int) -> bool:
    """
    True when the join endpoint would refuse this user because of their
    request history (pending request, pending invite, 24h rejection cooldown).
    Keeps `can_join` in step with request_join_thread (TH-04 / TH-26) so the
    UI never offers a Join button the server is going to reject.
    """
    req = ThreadJoinRequest.query.filter_by(
        thread_id=thread_id, requester_id=user_id
    ).first()
    if not req:
        return False
    status = getattr(req.status, "value", req.status)
    if status in ("pending", "invited"):
        return True
    if status == "rejected" and req.reviewed_at:
        return (datetime.datetime.utcnow() - req.reviewed_at) < datetime.timedelta(hours=24)
    return False


@threads_discovery_bp.route("/threads/<int:thread_id>", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_thread(current_user, thread_id):
    """
    Get full thread detail.
    - All users: basic thread info + user's membership status.
    - Members: full member list.
    - Creator / moderator: pending join requests included.
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        membership = ThreadMember.query.filter_by(
            thread_id=thread_id, student_id=current_user.id
        ).first()

        is_member  = bool(membership)
        is_creator = thread.creator_id == current_user.id

        pending_request = ThreadJoinRequest.query.filter_by(
            thread_id=thread_id, requester_id=current_user.id, status="pending"
        ).first()

        creator = User.query.get(thread.creator_id)

        post = None
        if thread.post_id:
            post_obj = Post.query.get(thread.post_id)
            if post_obj:
                post = {"id": post_obj.id, "title": post_obj.title, "post_type": post_obj.post_type}

        thread_data = {
            "id":               thread.id,
            "title":            thread.title,
            "description":      thread.description,
            "department":       thread.department,
            "tags":             thread.tags,
            "avatar":           thread.avatar,
            "is_open":          thread.is_open,
            "member_count":     thread.member_count,
            "max_members":      thread.max_members,
            "is_full":          thread.member_count >= thread.max_members,
            "requires_approval":thread.requires_approval,
            "created_at":       thread.created_at.isoformat(),
            "last_activity":    thread.last_activity.isoformat(),
            # creator_id exposed at the top level so the frontend can compare
            # directly without drilling into the nested creator object.
            "creator_id":       thread.creator_id,
            "creator": {
                "id":       creator.id,
                "username": creator.username,
                "name":     creator.name,
                "avatar":   creator.avatar
            } if creator else None,
            "post":        post,
            "is_standalone": thread.post_id is None
        }

        user_status = {
            "is_member":          is_member,
            "is_creator":         is_creator,
            "your_role":          membership.role if membership else None,
            "has_pending_request":bool(pending_request),
            "can_join": (
                not is_member and
                thread.is_open and
                thread.member_count < thread.max_members and
                not _join_blocked(thread_id, current_user.id)
            ),
            "requires_approval": bool(thread.requires_approval),
        }

        if is_member:
            members      = ThreadMember.query.filter_by(thread_id=thread_id).all()
            members_data = []
            member_users = {u.id: u for u in User.query.filter(
                User.id.in_([m.student_id for m in members])).all()} if members else {}
            for m in members:
                u = member_users.get(m.student_id)
                if u:
                    members_data.append({
                        "id":            u.id,
                        "username":      u.username,
                        "name":          u.name,
                        "avatar":        u.avatar,
                        "role":          m.role,
                        "joined_at":     m.joined_at.isoformat(),
                        "messages_sent": m.messages_sent
                    })
            thread_data["members"]       = members_data
            thread_data["message_count"] = thread.message_count

        if is_member and membership and is_moderator_or_creator(membership):
            pending_reqs  = ThreadJoinRequest.query.filter_by(
                thread_id=thread_id, status="pending"
            ).all()
            requests_data = []
            requester_users = {u.id: u for u in User.query.filter(
                User.id.in_([r.requester_id for r in pending_reqs])).all()} if pending_reqs else {}
            for req in pending_reqs:
                requester = requester_users.get(req.requester_id)
                if requester:
                    requests_data.append({
                        "request_id":   req.id,
                        "user": {
                            "id":       requester.id,
                            "username": requester.username,
                            "name":     requester.name,
                            "avatar":   requester.avatar
                        },
                        "message":      req.message,
                        "requested_at": req.requested_at.isoformat() if req.requested_at else None
                    })
            thread_data["pending_requests"] = requests_data

        return jsonify({
            "status": "success",
            "data": {"thread": thread_data, "user_status": user_status}
        })

    except Exception as e:
        current_app.logger.error(f"Get thread error: {e}")
        return error_response("Failed to load thread")


# ============================================================================
# JOIN REQUESTS
# ============================================================================

