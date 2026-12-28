-- Migration 002: Add schedule system to profiles
-- Created: 2026-01-21
--
-- Description:
-- Adds schedule_json column to profiles table to store when shows are expected to run.
-- This enables the calendar to calculate expected vs processed shows and display status.
--
-- Schedule JSON Format:
-- {
--   "enabled": true,
--   "frequency": "daily" | "weekly" | "custom",
--   "daysOfWeek": [0, 1, 2, 3, 4, 5, 6], // Sunday = 0
--   "airtime": "08:00",
--   "deliveryWindowHours": 6
-- }

ALTER TABLE profiles ADD COLUMN schedule_json TEXT;
