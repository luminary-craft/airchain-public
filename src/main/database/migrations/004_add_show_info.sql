-- Migration 004: Add show information fields to profiles
-- Created: 2026-01-22
--
-- Description:
-- Adds show_name and show_prefix columns to profiles table.
-- These fields are used for:
-- - show_name: Full show name for invoicing and display (e.g., "In Tune Radio")
-- - show_prefix: Short code extracted from filenames (e.g., "ITR", "ABCMS")
--
-- The show_prefix is auto-detected from filename patterns and used for
-- pattern matching and metadata substitution.

ALTER TABLE profiles ADD COLUMN show_name TEXT;
ALTER TABLE profiles ADD COLUMN show_prefix TEXT;

-- No data migration needed - existing profiles will have NULL values
-- which is fine as these are optional fields
