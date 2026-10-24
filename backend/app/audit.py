"""Records who did what through the app — see models.AuditEvent.

A plain ASGI middleware (not BaseHTTPMiddleware) so it can see the raw request body
without consuming it, and still sees unhandled exceptions — boto3's ClientError surfaces
here as an exception, and its message is exactly what an audit reader wants.

What gets recorded: every state-changing request (POST/PUT/PATCH/DELETE — including
logins, failed logins, and permission denials) plus the GETs in SENSITIVE_READS, which
hand out data worth knowing who took (reports, invoices, the audit log itself). Plain
list/describe GETs aren't recorded; their AWS calls are still attributed via User-Agent.
"""

import json
import logging
import re
import time
import uuid
from datetime import datetime, timezone

from starlette.concurrency import run_in_threadpool

from . import models
from .audit_context import current_request_id, current_username
from .auth import SESSION_COOKIE_NAME, decode_session_token
from .database import SessionLocal

log = logging.getLogger(__name__)

SENSITIVE_READS = [
    re.compile(r"^/reports/[^/]+/download$"),
    re.compile(r"^/billing/invoices/zip$"),
    re.compile(r"^/billing/accounts/\d+/invoices/[^/]+/pdf$"),
    re.compile(r"^/audit/export$"),
    re.compile(r"^/audit/cloudtrail$"),
]

_REDACT = re.compile(r"password|secret|private_key|token|credential", re.I)
_MAX_BODY_BYTES = 64 * 1024
_MAX_VALUE_CHARS = 300

# Body fields that name the thing being acted on, in priority order, for requests whose
# path doesn't (e.g. POST /asg/accounts/1/regions/x/groups creates the group in the body).
_RESOURCE_FIELDS = (
    "name", "key_name", "user_name", "group_name", "role_name", "policy_name", "db_instance_identifier",
    "replica_identifier", "new_db_instance_identifier", "snapshot_id", "instance_id", "volume_id",
    "policy_arn", "username", "aws_account_id", "description", "module",
)
_ACCOUNT_IN_PATH = re.compile(r"/accounts/(\d+)(?:/|$)")


def _redact(value, key: str = ""):
    if _REDACT.search(key):
        return "[redacted]"
    if isinstance(value, dict):
        return {k: _redact(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [_redact(v, key) for v in value[:50]]
    if isinstance(value, str) and len(value) > _MAX_VALUE_CHARS:
        return value[:_MAX_VALUE_CHARS] + f"… ({len(value)} chars)"
    return value


def _parse_body(raw: bytes):
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return None


def _error_detail(raw: bytes) -> str | None:
    if not raw:
        return None
    try:
        detail = json.loads(raw).get("detail")
        return detail if isinstance(detail, str) else json.dumps(detail)[:1000]
    except (ValueError, AttributeError, UnicodeDecodeError):
        return raw[:1000].decode("utf-8", "replace")


def _should_record(method: str, path: str) -> bool:
    if method in ("GET", "HEAD", "OPTIONS"):
        return method == "GET" and any(p.match(path) for p in SENSITIVE_READS)
    return True


def _username_from_cookie(scope) -> str | None:
    for name, value in scope.get("headers", []):
        if name == b"cookie":
            for part in value.decode("latin-1").split(";"):
                k, _, v = part.strip().partition("=")
                if k == SESSION_COOKIE_NAME and v:
                    try:
                        return decode_session_token(v)
                    except Exception:
                        return None
    return None


def _header(scope, name: bytes) -> str | None:
    for k, v in scope.get("headers", []):
        if k == name:
            return v.decode("latin-1")
    return None


def _client_ip(scope) -> str | None:
    # The socket peer is the truth; X-Forwarded-For is client-supplied, so it's kept
    # alongside (useful behind a proxy) but never allowed to replace it.
    client = scope.get("client")
    peer = client[0] if client else None
    forwarded = _header(scope, b"x-forwarded-for")
    return f"{peer} (forwarded for {forwarded[:100]})" if forwarded else peer


def _write(event: dict, account_id: int | None, username: str | None) -> None:
    db = SessionLocal()
    try:
        if account_id is not None:
            account = db.get(models.Account, account_id)
            if account:
                event.update(account_name=account.name, aws_account_id=account.aws_account_id)
        if username:
            user = db.query(models.User).filter_by(username=username).first()
            if user:
                event["role_name"] = user.role.name
        db.add(models.AuditEvent(**event))
        db.commit()
    except Exception:
        # Never let the audit trail break the action itself — but say so loudly.
        log.exception("failed to write audit event %s", event.get("request_id"))
    finally:
        db.close()


class AuditMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        request_id = uuid.uuid4().hex[:16]
        username = _username_from_cookie(scope)
        # Set for every request — reads included — so all AWS calls carry the user in their User-Agent.
        tokens = (current_request_id.set(request_id), current_username.set(username))

        method, path = scope["method"], scope["path"]
        if not _should_record(method, path):
            try:
                return await self.app(scope, receive, send)
            finally:
                current_request_id.reset(tokens[0])
                current_username.reset(tokens[1])

        started = time.monotonic()
        body = bytearray()
        status = {"code": 500}
        response_body = bytearray()

        async def receive_wrapper():
            message = await receive()
            if message["type"] == "http.request" and len(body) < _MAX_BODY_BYTES:
                body.extend(message.get("body", b"")[: _MAX_BODY_BYTES - len(body)])
            return message

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                status["code"] = message["status"]
            elif message["type"] == "http.response.body" and status["code"] >= 400 and len(response_body) < 4096:
                response_body.extend(message.get("body", b"")[:4096])
            await send(message)

        error: str | None = None
        try:
            await self.app(scope, receive_wrapper, send_wrapper)
        except Exception as exc:
            status["code"] = 500
            error = str(exc) or exc.__class__.__name__
            raise
        finally:
            current_request_id.reset(tokens[0])
            current_username.reset(tokens[1])
            await self._record(scope, request_id, username, bytes(body), status["code"], error or _error_detail(bytes(response_body)), started)

    async def _record(self, scope, request_id, username, body, code, error, started):
        method, path = scope["method"], scope["path"]
        route = scope.get("route")  # set in place by the router once it matched
        params = dict(scope.get("path_params") or {})
        payload = _parse_body(body)

        if route is not None and getattr(route, "endpoint", None):
            tag = (getattr(route, "tags", None) or ["app"])[0]
            action = f"{tag}.{route.endpoint.__name__}"
        else:
            action = f"unmatched.{method.lower()}"

        if path == "/auth/login" and isinstance(payload, dict):
            username = username or str(payload.get("username") or "")[:100] or None

        account_id = params.get("account_id")
        if account_id is None and (m := _ACCOUNT_IN_PATH.search(path)):
            account_id = m.group(1)
        if account_id is None and isinstance(payload, dict) and isinstance(payload.get("account_id"), int):
            account_id = payload["account_id"]
        try:
            account_id = int(account_id) if account_id is not None else None
        except (TypeError, ValueError):
            account_id = None

        resource_parts = [str(v) for k, v in params.items() if k not in ("account_id", "region")]
        if not resource_parts and isinstance(payload, dict):
            resource_parts = [str(payload[f]) for f in _RESOURCE_FIELDS if payload.get(f) not in (None, "")][:1]
        query = scope.get("query_string", b"").decode("latin-1")

        redacted = _redact(payload) if payload is not None else None
        if query:
            redacted = {"query": query, **(redacted if isinstance(redacted, dict) else ({"body": redacted} if redacted is not None else {}))}

        outcome = "success" if code < 400 else "denied" if code in (401, 403, 429) else "failed"
        event = {
            "at": datetime.now(timezone.utc),
            "request_id": request_id,
            "username": username,
            "action": action,
            "method": method,
            "path": path,
            "account_id": account_id,
            "region": params.get("region"),
            "resource": "/".join(resource_parts)[:500] or None,
            "request_json": json.dumps(redacted, default=str)[:8000] if redacted is not None else None,
            "outcome": outcome,
            "status_code": code,
            "error": (error or None) and error[:2000],
            "ip": _client_ip(scope),
            "user_agent": (_header(scope, b"user-agent") or "")[:300] or None,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
        await run_in_threadpool(_write, event, account_id, username)
