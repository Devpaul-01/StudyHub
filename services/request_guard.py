"""
Reject request shapes that no route can use, before any route runs.

Without this each of them reaches route code or PostgreSQL and becomes a 500:
  * a JSON body that is not an object (routes call data.get(...));
  * a NUL character, which PostgreSQL text columns cannot store (SQLite, used by
    most tests, accepts it);
  * a paging number too large for the database's integers (clamped, not rejected).
"""

# Larger than any real page, offset or row id, and small enough that
# page * per_page still fits a 64-bit integer.
MAX_PAGING_NUMBER = 2**31 - 1
PAGING_PARAMS = frozenset({"page", "per_page", "limit", "offset", "before_id", "after_id", "days", "weeks"})


def contains_nul(value) -> bool:
    """True if any string (including a dict key) in a parsed JSON value holds NUL."""
    stack = [value]  # iterative: a deeply nested body must not overflow the stack
    while stack:
        item = stack.pop()
        if isinstance(item, str):
            if "\x00" in item:
                return True
        elif isinstance(item, dict):
            stack.extend(item.keys())
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return False


def _clamped(value: str) -> str:
    try:
        number = int(value)
    except ValueError:
        return value  # not a number: each route already falls back to its default
    return str(max(-MAX_PAGING_NUMBER, min(number, MAX_PAGING_NUMBER)))


def clamp_paging(request) -> None:
    """Pull absurd paging numbers into range (an empty page, not a database error)."""
    args = request.args
    if any(k in PAGING_PARAMS and _clamped(v) != v for k, v in args.items(multi=True)):
        request.args = type(args)(
            [(k, _clamped(v) if k in PAGING_PARAMS else v) for k, v in args.items(multi=True)])


def find_problem(request) -> str | None:
    """A message describing why the request cannot be processed, or None."""
    if contains_nul(list((request.view_args or {}).values())):
        return "Invalid characters in the address."
    for key, value in request.args.items(multi=True):
        if "\x00" in key or "\x00" in value:
            return "Invalid characters in the query."
    if request.is_json:
        body = request.get_json(silent=True)  # None for empty or malformed: routes handle that
        if body is not None and not isinstance(body, dict):
            return "The request body must be a JSON object."
        if contains_nul(body):
            return "Invalid characters in the request."
    # Multipart bodies are left alone on purpose: parsing one here would read an
    # upload before the route has authenticated the caller or checked its size.
    elif request.mimetype == "application/x-www-form-urlencoded":
        if any("\x00" in k or "\x00" in v for k, v in request.form.items(multi=True)):
            return "Invalid characters in the request."
    return None
