-- Safe public venues, strict daytime/evening operating hours (10:00–21:30 local
-- time; zero late-night or early-morning dates), multi-currency AA pricing
-- (CNY / USD / CAD), and dietary accommodation metadata (ADR-0024).
--
-- Database-level safety invariants enforced on every venue row:
--   * is_public_space MUST be true (private residences/rooms cannot exist)
--   * safe_start_minute >= 600 (10:00) and <= 1200 (20:00 latest 60m start)
--   * safe_end_minute   <= 1290 (21:30 hard evening cutoff) and > safe_start_minute

-- Up Migration

ALTER TABLE app.venues
  ADD COLUMN category text NOT NULL DEFAULT 'public_cafe'
    CONSTRAINT venues_category_check
    CHECK (category IN ('public_cafe', 'bookstore_cafe', 'museum_cafe', 'hotel_lounge')),
  ADD COLUMN neighborhood text
    CONSTRAINT venues_neighborhood_check
    CHECK (neighborhood IS NULL OR char_length(neighborhood) BETWEEN 1 AND 120),
  ADD COLUMN safety_badge text NOT NULL DEFAULT '认证公共安全空间'
    CONSTRAINT venues_safety_badge_check
    CHECK (char_length(safety_badge) BETWEEN 1 AND 120),
  ADD COLUMN is_public_space boolean NOT NULL DEFAULT true
    CONSTRAINT venues_public_space_check
    CHECK (is_public_space = true),
  ADD COLUMN safe_start_minute integer NOT NULL DEFAULT 600
    CONSTRAINT venues_safe_start_check
    CHECK (safe_start_minute >= 600 AND safe_start_minute <= 1200),
  ADD COLUMN safe_end_minute integer NOT NULL DEFAULT 1290,
  ADD COLUMN amount_minor integer NOT NULL DEFAULT 8800
    CONSTRAINT venues_amount_minor_check
    CHECK (amount_minor >= 0),
  ADD COLUMN currency char(3) NOT NULL DEFAULT 'CNY'
    CONSTRAINT venues_currency_check
    CHECK (currency ~ '^[A-Z]{3}$'),
  ADD COLUMN accommodates text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT venues_safe_end_check
    CHECK (safe_end_minute <= 1290 AND safe_start_minute < safe_end_minute);

CREATE INDEX venues_safe_active_region_idx
  ON app.venues (region, category)
  WHERE status = 'active' AND is_public_space = true;

-- Down Migration

DROP INDEX app.venues_safe_active_region_idx;

ALTER TABLE app.venues
  DROP CONSTRAINT venues_safe_end_check,
  DROP CONSTRAINT venues_currency_check,
  DROP CONSTRAINT venues_amount_minor_check,
  DROP CONSTRAINT venues_safe_start_check,
  DROP CONSTRAINT venues_public_space_check,
  DROP CONSTRAINT venues_safety_badge_check,
  DROP CONSTRAINT venues_neighborhood_check,
  DROP CONSTRAINT venues_category_check,
  DROP COLUMN accommodates,
  DROP COLUMN currency,
  DROP COLUMN amount_minor,
  DROP COLUMN safe_end_minute,
  DROP COLUMN safe_start_minute,
  DROP COLUMN is_public_space,
  DROP COLUMN safety_badge,
  DROP COLUMN neighborhood,
  DROP COLUMN category;
