/**
 * Database module - Re-exports all database functionality.
 *
 * Usage:
 *   import { profileRepo, jobRepo, historyRepo, getConnection } from "./database";
 *
 *   const profiles = profileRepo.getAllProfiles();
 *   const jobs = jobRepo.getRecentJobs(10);
 */

// Connection management
export { getConnection, closeConnection, isStubDatabase, getDatabaseLoadError } from "./connection";

// Repositories
export * as profileRepo from "./repositories/profileRepo";
export * as jobRepo from "./repositories/jobRepo";
export * as historyRepo from "./repositories/historyRepo";

// Re-export commonly used functions for convenience
export {
  getAllProfiles,
  getActiveProfiles,
  getProfileById,
  createProfile,
  updateProfile,
  saveProfile,
  deleteProfile,
  toggleProfileActive,
} from "./repositories/profileRepo";

export {
  createJob,
  updateJobStatus,
  getJobById,
  getJobsByProfileId,
  getRecentJobs,
} from "./repositories/jobRepo";
