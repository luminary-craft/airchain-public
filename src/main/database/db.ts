/**
 * @deprecated This file is maintained for backward compatibility.
 * Use imports from "./database" or "./database/repositories" instead.
 */

export { getConnection as getDatabase } from "./connection";
export { getAllProfiles as loadProfiles, saveProfile } from "./repositories/profileRepo";
