-- Add source_type discriminator to download_history.
-- WHY: When promos are downloaded via FTP alongside main files, their
-- download history must be kept separate to prevent false "already
-- downloaded" matches during dedupe. 'main' is the default for all
-- existing rows (backward compatible).
ALTER TABLE download_history ADD COLUMN source_type TEXT NOT NULL DEFAULT 'main';
