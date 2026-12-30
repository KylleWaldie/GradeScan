"""
All settings for the account, collection and storage features, read from environment variables.

On Hugging Face these come from Settings -> Variables and secrets.
Locally they come from docker-compose.yml.

Each feature switches itself off when its settings are missing, so the grading endpoints
keep working on a Space that has no AWS settings yet.
"""
import os

AWS_REGION = os.environ.get("AWS_REGION", "us-east-2")   # Ohio, where the AWS resources are

# ── Database (AWS RDS PostgreSQL, or the local Postgres container) ─────────────
DATABASE_URL = os.environ.get("DATABASE_URL")

# ── Photo storage (AWS S3, or the local S3Mock container) ──────────────────────
S3_BUCKET = os.environ.get("S3_BUCKET")
S3_ENDPOINT_URL = os.environ.get("S3_ENDPOINT_URL")                # local only, e.g. http://s3:9090
S3_PUBLIC_ENDPOINT_URL = os.environ.get("S3_PUBLIC_ENDPOINT_URL")  # local only: address the phone/browser uses
PHOTO_URL_SECONDS = 3600                                           # how long a photo link from the API works

# ── Login (AWS Cognito) ────────────────────────────────────────────────────────
COGNITO_USER_POOL_ID = os.environ.get("COGNITO_USER_POOL_ID")
COGNITO_CLIENT_ID = os.environ.get("COGNITO_CLIENT_ID")

# Local testing only: accept "Bearer dev-<name>" as a login, because Cognito can't run locally.
# Refused on Hugging Face (SPACE_ID is set there) so it can never be switched on in production.
DEV_AUTH = os.environ.get("DEV_AUTH") == "1" and not os.environ.get("SPACE_ID")

# ── Card identification ────────────────────────────────────────────────────────
IDENTIFY_MODEL = "claude-haiku-5-5"
IDENTIFY_DAILY_LIMIT = int(os.environ.get("IDENTIFY_DAILY_LIMIT", "100"))   # per user or device per day
TCGDEX_URL = "https://api.tcgdex.net/v2/en"

# ── Slab prices (eBay Browse API: current PSA listings) ────────────────────────
EBAY_CLIENT_ID = os.environ.get("EBAY_CLIENT_ID")
EBAY_CLIENT_SECRET = os.environ.get("EBAY_CLIENT_SECRET")

ACCOUNTS_ENABLED = bool(DATABASE_URL and (COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID or DEV_AUTH))
STORAGE_ENABLED = bool(S3_BUCKET)
PRICES_ENABLED = bool(EBAY_CLIENT_ID and EBAY_CLIENT_SECRET)
