/**
 * Invoice Repository - CRUD operations for the invoices table.
 *
 * WHY: The InvoiceService previously had no way to persist invoice records
 * or retrieve them later. This repo provides that persistence layer so that
 * generated invoices survive across app restarts.
 */
import path from "node:path";
import { getConnection } from "../connection";
import type { IInvoice } from "../../../shared/types";

interface InvoiceRow {
  id: number;
  invoice_number: string;
  profile_id: number;
  profile_name?: string;
  start_date: string;
  end_date: string;
  total_hours: number | null;
  hourly_rate: number | null;
  total_amount: number | null;
  pdf_path: string | null;
  created_at: string;
}

/**
 * Maps a DB row to the shared IInvoice type.
 */
function rowToInvoice(row: InvoiceRow): IInvoice {
  return {
    id: row.id,
    profileId: row.profile_id,
    profileName: row.profile_name ?? "",
    startDate: row.start_date,
    endDate: row.end_date,
    totalJobs: 0, // Not stored per-row; populated from jobs table if needed
    totalDurationSeconds: (row.total_hours ?? 0) * 3600,
    amount: row.total_amount ?? 0,
    createdAt: row.created_at,
    pdfPath: row.pdf_path ?? undefined,
  };
}

/**
 * Saves a new invoice record and returns its database ID.
 *
 * @param invoiceNumber - Unique invoice identifier (e.g. "ABC-202502-1001")
 * @param profileId     - Profile the invoice was generated for
 * @param startDate     - ISO date string (start of billing period)
 * @param endDate       - ISO date string (end of billing period)
 * @param totalHours    - Total audio duration in hours
 * @param totalAmount   - Calculated billing amount
 * @param pdfPath       - Filesystem path to the generated PDF (or text fallback)
 */
export function saveInvoice(
  invoiceNumber: string,
  profileId: number,
  startDate: string,
  endDate: string,
  totalHours: number,
  totalAmount: number,
  pdfPath: string
): number {
  const db = getConnection();
  const result = db
    .prepare(
      `INSERT INTO invoices
         (invoice_number, profile_id, start_date, end_date, total_hours, total_amount, pdf_path)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(invoiceNumber, profileId, startDate, endDate, totalHours, totalAmount, pdfPath);

  return result.lastInsertRowid as number;
}

/**
 * Reads the sequence from an invoice number ("ABC-202602-1001") or from the name of
 * its file ("invoice_ABC-202602-1001_Show.pdf"). Returns 0 when there isn't one.
 */
export function parseInvoiceSequence(text: string): number {
  return Number(/-\d{6}-(\d{4,})(?:_|$)/.exec(text)?.[1] ?? 0);
}

/**
 * Returns the highest invoice sequence on record, or 0 if there are no invoices.
 *
 * WHY two tables: invoices are recorded in `reports`, with their number in the file
 * name. Early versions used the `invoices` table.
 */
export function getLastInvoiceSequence(): number {
  const db = getConnection();
  const files = db
    .prepare(
      "SELECT file_path FROM reports WHERE report_type = 'billing' AND file_path IS NOT NULL"
    )
    .all() as { file_path: string }[];
  const numbers = db.prepare("SELECT invoice_number FROM invoices").all() as {
    invoice_number: string;
  }[];

  return [
    ...files.map((row) => path.win32.basename(row.file_path)),
    ...numbers.map((row) => row.invoice_number),
  ].reduce((highest, text) => Math.max(highest, parseInvoiceSequence(text)), 0);
}

/**
 * Returns all invoices ordered by most recently created first.
 */
export function getAllInvoices(): IInvoice[] {
  const db = getConnection();
  const rows = db
    .prepare(
      `SELECT i.*, p.name AS profile_name
       FROM invoices i
       LEFT JOIN profiles p ON p.id = i.profile_id
       ORDER BY i.created_at DESC`
    )
    .all() as InvoiceRow[];

  return rows.map(rowToInvoice);
}

/**
 * Returns invoices for a specific profile, most recent first.
 */
export function getInvoicesByProfile(profileId: number): IInvoice[] {
  const db = getConnection();
  const rows = db
    .prepare(
      `SELECT i.*, p.name AS profile_name
       FROM invoices i
       LEFT JOIN profiles p ON p.id = i.profile_id
       WHERE i.profile_id = ?
       ORDER BY i.created_at DESC`
    )
    .all(profileId) as InvoiceRow[];

  return rows.map(rowToInvoice);
}
