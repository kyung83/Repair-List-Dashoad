-- Display-only reverse-geocoded location for equipment not inside a Northern yard.
-- GPS, zone assignments and dispatch/yard routing remain owned by Geotab.
-- The location cache is updated only by the bounded, scheduled address resolver.
ALTER TABLE geotab_unit_state ADD COLUMN outside_zone_name TEXT NOT NULL DEFAULT '';
ALTER TABLE geotab_unit_state ADD COLUMN outside_city TEXT NOT NULL DEFAULT '';
ALTER TABLE geotab_unit_state ADD COLUMN outside_region TEXT NOT NULL DEFAULT '';
ALTER TABLE geotab_unit_state ADD COLUMN outside_lookup_latitude REAL;
ALTER TABLE geotab_unit_state ADD COLUMN outside_lookup_longitude REAL;
ALTER TABLE geotab_unit_state ADD COLUMN outside_location_checked_at TEXT;
