import logging

import asyncpg
from fastapi import Depends, HTTPException, Request
from jose import JWTError, jwt

from memoryweave.auth.models import UserSession
from memoryweave.core.config import settings
from memoryweave.db.database import get_db, new_uuid

logger = logging.getLogger(__name__)

_COOKIE_NAME = "authjs.session-token"
_SECURE_COOKIE_NAME = "__Secure-authjs.session-token"  # Auth.js uses this prefix on HTTPS

# Fixed dev user returned when BYPASS_AUTH=true.  Never set this in production.
_DEV_USER = UserSession(
    user_id="00000000-0000-0000-0000-000000000001",
    email="dev@local",
    name="Dev User",
)


async def verify_session(
    request: Request,
    db: asyncpg.Connection = Depends(get_db),
) -> UserSession:
    # ── Dev bypass ────────────────────────────────────────────────────────────
    if settings.bypass_auth:
        logger.debug("verify_session: BYPASS_AUTH=true — returning dev user")
        # Ensure the dev user row exists so foreign-key constraints don't fail.
        await db.execute(
            """
            INSERT INTO users (id, google_sub, email, name, provider)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (id) DO NOTHING
            """,
            _DEV_USER.user_id, "dev-local", _DEV_USER.email, _DEV_USER.name, "bypass",
        )
        return _DEV_USER

    # ── Normal JWT path ───────────────────────────────────────────────────────
    all_cookies = list(request.cookies.keys())
    token = request.cookies.get(_SECURE_COOKIE_NAME) or request.cookies.get(_COOKIE_NAME)

    if not token:
        logger.warning("verify_session: no session cookie — cookies present: %s", all_cookies)
        raise HTTPException(status_code=401, detail="Not authenticated")

    try:
        payload = jwt.decode(token, settings.auth_secret, algorithms=["HS256"])
    except JWTError as exc:
        logger.warning(
            "verify_session: JWT decode failed (secret len=%d) — %s",
            len(settings.auth_secret), exc,
        )
        raise HTTPException(status_code=401, detail="Invalid session token")

    google_sub: str = payload.get("sub", "")
    email: str = payload.get("email", "")
    name: str = payload.get("name", "")
    provider: str = payload.get("provider", "google")

    row = await db.fetchrow(
        "SELECT id, email, name FROM users WHERE google_sub = $1 AND provider = $2",
        google_sub, provider,
    )
    if row is None:
        user_id = new_uuid()
        await db.execute(
            "INSERT INTO users (id, google_sub, email, name, provider) VALUES ($1, $2, $3, $4, $5)",
            user_id, google_sub, email, name, provider,
        )
    else:
        user_id = row["id"]

    return UserSession(user_id=user_id, email=email, name=name)
