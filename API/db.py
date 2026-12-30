"""
Database connection.

A connection pool keeps a few connections to Postgres open and lends one to each request,
which is much faster than opening a new connection every time.
Rows come back as dictionaries, e.g. {"id": ..., "name": "Celebi"}.
"""
from contextlib import contextmanager

from fastapi import HTTPException
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

import settings

pool = None
if settings.DATABASE_URL:
    # open=False + open(wait=False): the server still starts if the database is briefly unreachable
    pool = ConnectionPool(settings.DATABASE_URL, min_size=1, max_size=5,
                          kwargs={"row_factory": dict_row}, open=False)
    pool.open(wait=False)


@contextmanager
def connect():
    """Borrow a connection. Everything inside the `with` block is one transaction:
    it is saved when the block ends normally and undone if an error happens."""
    if pool is None:
        raise HTTPException(status_code=503, detail="The database is not set up on this server yet")
    with pool.connection() as conn:
        yield conn


def ensure_user(conn, user_id: str):
    """Create the users row the first time an account calls the API."""
    conn.execute("INSERT INTO users (id) VALUES (%s) ON CONFLICT (id) DO NOTHING", (user_id,))
