-- The inventory/content seed writes full room descriptions. Fresh schema.sql
-- still limits ghichu to 255 characters, so expand it before running the seed.
ALTER TABLE abc_resort1.phong ALTER COLUMN ghichu TYPE text;
