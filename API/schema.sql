-- GradeScan database schema (PostgreSQL 15+)
-- Run once against the `gradescan` database:
--   psql "$DATABASE_URL" -f schema.sql
-- Safe to re-run: everything uses IF NOT EXISTS.
-- Locally, Docker runs this file automatically the first time the database container starts
-- (docker-compose.yml mounts it into /docker-entrypoint-initdb.d).

CREATE EXTENSION IF NOT EXISTS pgcrypto;  -- gen_random_uuid()

-- ---------------------------------------------------------------------------
-- users: one row per Cognito account. `id` is the Cognito `sub` claim.
-- No email/password stored here; Cognito owns identity.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id                TEXT PRIMARY KEY,              -- Cognito sub (UUID string)
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    birth_year_ok     BOOLEAN NOT NULL DEFAULT FALSE, -- confirmed 13+ (or local minimum age)
    consent_training  BOOLEAN NOT NULL DEFAULT FALSE, -- default for new scans; can be changed any time
    consent_updated_at TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- cards: a card in a user's collection.
-- catalog/catalog_id keep this general (tcgdex today, One Piece later).
-- Name/set/image are copied from the catalog so the collection still shows
-- if the catalog is down or changes.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cards (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    catalog        TEXT NOT NULL DEFAULT 'tcgdex',   -- 'tcgdex', later 'onepiece', or 'manual'
    catalog_id     TEXT,                             -- e.g. 'swsh3-136'; NULL if added manually
    name           TEXT NOT NULL,
    set_name       TEXT,
    number         TEXT,                             -- text: numbers like 'TG12' or '136/189'
    variant        TEXT,                             -- holo, reverse, 1st edition, etc.
    image_url      TEXT,
    status         TEXT NOT NULL DEFAULT 'raw'
                   CHECK (status IN ('raw', 'sent_to_psa', 'graded')),
    sent_to_psa_at TIMESTAMPTZ,
    notes          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The user's own photos of the card (from "scan to add"), shown in their collection.
-- Added with ALTER so databases created from an earlier version of this file get them too.
ALTER TABLE cards ADD COLUMN IF NOT EXISTS front_s3_key TEXT;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS back_s3_key  TEXT;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS set_id       TEXT;   -- catalog set id, e.g. 'hgss3'
CREATE INDEX IF NOT EXISTS cards_user_idx    ON cards (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cards_catalog_idx ON cards (catalog, catalog_id);
-- Finds cards due for a "did you get your PSA grade?" reminder.
CREATE INDEX IF NOT EXISTS cards_psa_pending_idx ON cards (sent_to_psa_at)
    WHERE status = 'sent_to_psa';

-- ---------------------------------------------------------------------------
-- scans: one grading run (front + optional back photo) for a card.
-- Photos live in S3; only the keys are stored here.
-- consent_training is copied at scan time so later changes to the user's
-- default don't silently re-license old photos.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS scans (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id          UUID NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    front_s3_key     TEXT NOT NULL,
    back_s3_key      TEXT,
    model_grade      SMALLINT CHECK (model_grade  BETWEEN 1 AND 10),
    sonnet_grade     SMALLINT CHECK (sonnet_grade BETWEEN 1 AND 10),
    final_grade      SMALLINT NOT NULL CHECK (final_grade BETWEEN 1 AND 10),
    grade_low        SMALLINT CHECK (grade_low  BETWEEN 1 AND 10),
    grade_high       SMALLINT CHECK (grade_high BETWEEN 1 AND 10),
    centering        SMALLINT CHECK (centering BETWEEN 1 AND 10),
    corners          SMALLINT CHECK (corners   BETWEEN 1 AND 10),
    edges            SMALLINT CHECK (edges     BETWEEN 1 AND 10),
    surface          SMALLINT CHECK (surface   BETWEEN 1 AND 10),
    app_version      TEXT,
    model_version    TEXT,                           -- e.g. 'ensemble_v2+sonnet-5-6'
    consent_training BOOLEAN NOT NULL DEFAULT FALSE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scans_card_idx ON scans (card_id, created_at DESC);
CREATE INDEX IF NOT EXISTS scans_training_idx ON scans (created_at)
    WHERE consent_training;

-- ---------------------------------------------------------------------------
-- grade_reports: the real PSA grade a user reports after getting the card back.
-- cert_number is unique so one slab can't be reported twice.
-- verified = checked against PSA cert lookup or the label photo.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS grade_reports (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id            UUID NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    cert_number        TEXT NOT NULL UNIQUE,
    psa_grade          NUMERIC(3,1) NOT NULL
                       CHECK (psa_grade BETWEEN 1 AND 10),  -- allows PSA half grades (e.g. 8.5)
    label_photo_s3_key TEXT,
    verified           BOOLEAN NOT NULL DEFAULT FALSE,
    verified_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS grade_reports_card_idx ON grade_reports (card_id);

-- ---------------------------------------------------------------------------
-- Keep cards.updated_at current.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS cards_updated_at ON cards;
CREATE TRIGGER cards_updated_at BEFORE UPDATE ON cards
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Training view: consented scans that have a real PSA grade.
-- This is what the retraining pipeline reads.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW training_examples AS
SELECT s.id AS scan_id,
       s.front_s3_key,
       s.back_s3_key,
       s.final_grade AS predicted_grade,
       r.psa_grade,
       r.verified,
       c.catalog,
       c.catalog_id,
       s.created_at
FROM scans s
JOIN cards c         ON c.id = s.card_id
JOIN grade_reports r ON r.card_id = c.id
WHERE s.consent_training;
