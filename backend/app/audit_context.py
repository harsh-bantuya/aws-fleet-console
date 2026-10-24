"""Who is behind the AWS call currently being made.

Set once per request by audit.AuditMiddleware and read by aws_client.get_client, which
stamps it into every boto3 call's User-Agent. CloudTrail records that User-Agent, so an
event made with an account's shared access key can still be traced to the app user (and
the exact app request) that caused it. Background work (billing sync, report jobs) has no
request and shows up as `aws-console-app/system`.
"""

import re
from contextvars import ContextVar

current_username: ContextVar[str | None] = ContextVar("current_username", default=None)
current_request_id: ContextVar[str | None] = ContextVar("current_request_id", default=None)

USER_AGENT_PREFIX = "aws-console-app"


def user_agent_marker() -> str:
    request_id = current_request_id.get()
    if not request_id:
        return f"{USER_AGENT_PREFIX}/system"
    # User-Agent tokens can't hold spaces or slashes; keep usernames readable but safe.
    username = re.sub(r"[^A-Za-z0-9._@-]", "_", current_username.get() or "anonymous")
    return f"{USER_AGENT_PREFIX}/{request_id} by/{username}"
