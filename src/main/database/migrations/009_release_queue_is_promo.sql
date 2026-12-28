-- Add is_promo flag to release_queue.
-- WHY: When the release scheduler releases a file, it loads the profile from the DB
-- and applies profile.metadata.renaming.releaseTemplate. For promo files this produces
-- the MAIN show's release name, overwriting the main show file. With this flag the
-- scheduler can use promo.releaseFilename and promo.exportOverride.path instead.
ALTER TABLE release_queue ADD COLUMN is_promo INTEGER NOT NULL DEFAULT 0;
