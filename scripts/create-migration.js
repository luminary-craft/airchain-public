/**
 * Migration Creator Script
 * 
 * This script helps you create new migration files with proper naming.
 * 
 * Usage: node scripts/create-migration.js add_priority_field
 * Creates: src/main/database/migrations/002_add_priority_field.sql
 */

const fs = require("fs");
const path = require("path");

// Get the migration description from command line
const description = process.argv[2];

if (!description) {
    console.error("❌ Error: Please provide a migration description");
    console.log("Usage: node scripts/create-migration.js description_of_change");
    console.log("Example: node scripts/create-migration.js add_priority_field");
    process.exit(1);
}

// Clean the description (replace spaces with underscores, lowercase)
const cleanDescription = description.toLowerCase().replace(/\s+/g, "_");

// Get the migrations directory
const migrationsDir = path.join(__dirname, "..", "src", "main", "database", "migrations");

// Find the next migration number
const existingMigrations = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

let nextNumber = 1;
if (existingMigrations.length > 0) {
    // Get the last migration number and add 1
    const lastMigration = existingMigrations[existingMigrations.length - 1];
    const lastNumber = parseInt(lastMigration.split("_")[0]);
    nextNumber = lastNumber + 1;
}

// Format the number with leading zeros (001, 002, 003, etc.)
const paddedNumber = String(nextNumber).padStart(3, "0");

// Create the filename
const filename = `${paddedNumber}_${cleanDescription}.sql`;
const filepath = path.join(migrationsDir, filename);

// Create the migration file with a template
const template = `-- Migration ${paddedNumber}: ${cleanDescription.replace(/_/g, " ")}
-- Created: ${new Date().toISOString()}
--
-- Description:
-- [Explain what this migration does and why]
--
-- Example:
-- ALTER TABLE profiles ADD COLUMN priority INTEGER DEFAULT 1;

-- Your SQL here:

`;

fs.writeFileSync(filepath, template);

console.log("✅ Migration created successfully!");
console.log(`📄 File: ${filename}`);
console.log(`📁 Path: ${filepath}`);
console.log("");
console.log("Next steps:");
console.log("1. Edit the migration file and add your SQL");
console.log("2. Test by running the app (npm run dev)");
console.log("3. The migration will run automatically on startup");
