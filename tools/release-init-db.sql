\set ON_ERROR_STOP on
SET search_path TO abc_resort1, public;

-- schema.sql already defines node_sessions and its primary key. Migration 001
-- would add a second primary key, so the schema bootstrap already covers it.
\ir /release-migrations/002_add_room_location.sql
\ir /release-migrations/003_add_destination_location_search.sql
\ir /release-migrations/004_add_tour_packages.sql
\ir /release-migrations/005_add_accommodation_types.sql
\ir /release-migrations/006_seed_discount_codes.sql
\ir /release-migrations/007_seed_vietnam_nationwide_marketplace.sql
\ir /release-migrations/008_seed_vung_tau_marketplace.sql
\ir /release-migrations/009_add_system_notifications.sql
\ir /release-migrations/010_seed_kien_giang_ha_tien_marketplace.sql
\ir /release-migrations/011_expand_room_description.sql
