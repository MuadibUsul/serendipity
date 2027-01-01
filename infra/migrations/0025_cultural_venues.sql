-- Expand safe public venue categories with cultural gathering spaces
-- (`public_library`, `vinyl_music_cafe`, `art_cinema_cafe`, `botanical_garden_cafe`),
-- add cultural interest tags for interest-aligned venue ranking, and add per-day
-- safe operating hours (`safe_hours_by_day` JSONB: { "mon": [600, 1200], "sun": null }).
--
-- Hard safety invariants from 0021 remain enforced:
--   * is_public_space MUST remain true
--   * safe_start_minute >= 600 (10:00) and <= 1200 (20:00)
--   * safe_end_minute   <= 1290 (21:30) and > safe_start_minute

-- Up Migration

ALTER TABLE app.venues
  DROP CONSTRAINT IF EXISTS venues_category_check;

ALTER TABLE app.venues
  ADD CONSTRAINT venues_category_check
    CHECK (
      category IN (
        'public_cafe',
        'bookstore_cafe',
        'museum_cafe',
        'hotel_lounge',
        'public_library',
        'vinyl_music_cafe',
        'art_cinema_cafe',
        'botanical_garden_cafe'
      )
    ),
  ADD COLUMN IF NOT EXISTS cultural_tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS safe_hours_by_day jsonb;

CREATE INDEX IF NOT EXISTS venues_cultural_tags_gin_idx
  ON app.venues USING gin (cultural_tags)
  WHERE status = 'active' AND is_public_space = true;

-- Down Migration

DROP INDEX IF EXISTS app.venues_cultural_tags_gin_idx;

UPDATE app.venues
SET category = 'public_cafe'
WHERE category NOT IN ('public_cafe', 'bookstore_cafe', 'museum_cafe', 'hotel_lounge');

ALTER TABLE app.venues
  DROP COLUMN IF EXISTS safe_hours_by_day,
  DROP COLUMN IF EXISTS cultural_tags,
  DROP CONSTRAINT IF EXISTS venues_category_check;

ALTER TABLE app.venues
  ADD CONSTRAINT venues_category_check
    CHECK (category IN ('public_cafe', 'bookstore_cafe', 'museum_cafe', 'hotel_lounge'));
