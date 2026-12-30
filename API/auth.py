"""
Login checks.

The app signs users in with AWS Cognito and sends the Cognito *access token* with each request:
    Authorization: Bearer <token>

A token is a signed JSON Web Token (JWT). To trust it, the backend checks that:
  1. it was signed by our Cognito user pool (using the pool's public keys, the "JWKS"),
  2. it hasn't expired,
  3. it was issued for our app (client_id) and is an access token.
The user's ID is the token's "sub" claim, which never changes for that account.
"""
from dataclasses import dataclass
from typing import Optional

import jwt
from fastapi import Header, HTTPException

import settings


@dataclass
class User:
    id: str                       # Cognito "sub"
    access_token: Optional[str]   # needed to delete the Cognito account; None for dev logins


_issuer = None
_jwks = None
if settings.COGNITO_USER_POOL_ID:
    _issuer = f"https://cognito-idp.{settings.AWS_REGION}.amazonaws.com/{settings.COGNITO_USER_POOL_ID}"
    # Downloads the pool's public keys once and caches them
    _jwks = jwt.PyJWKClient(f"{_issuer}/.well-known/jwks.json", cache_keys=True)


def verify_token(token: str) -> User:
    """Turn a token into a User, or raise 401."""
    if settings.DEV_AUTH and token.startswith("dev-"):
        return User(id=token, access_token=None)
    if _jwks is None:
        raise HTTPException(status_code=503, detail="Login is not configured on this server")
    try:
        key = _jwks.get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=["RS256"], issuer=_issuer,
                            options={"require": ["exp", "iss", "sub", "token_use"]})
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Login expired; sign in again")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid login")
    if claims.get("token_use") != "access" or claims.get("client_id") != settings.COGNITO_CLIENT_ID:
        raise HTTPException(status_code=401, detail="Invalid login")
    return User(id=claims["sub"], access_token=token)


def _bearer(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Use 'Authorization: Bearer <token>'")
    return token


def optional_user(authorization: Optional[str] = Header(None)) -> Optional[User]:
    """For endpoints guests can use too (grading, identifying): a User if logged in, else None."""
    token = _bearer(authorization)
    return verify_token(token) if token else None


def require_user(authorization: Optional[str] = Header(None)) -> User:
    """For endpoints that need an account (collection, settings)."""
    if not settings.ACCOUNTS_ENABLED:
        raise HTTPException(status_code=503, detail="Accounts are not set up on this server yet")
    token = _bearer(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Sign in to use this feature")
    return verify_token(token)
