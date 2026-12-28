/**
 * Invoice Repository - CRUD operations for the invoices table.
 *
 * WHY: The InvoiceService previously had no way to persist invoice records
 * or retrieve them later. This repo provides that persistence layer so that
 * generated invoices survive across app restarts.
 */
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
 * Returns the highest numeric sequence component across all existing invoice numbers.
 * Used by InvoiceService to resume the counter correctly after an app restart.
 *
 * @returns The last used counter value, or 1000 if no invoices exist yet.
 */
export function getLastInvoiceCounter(): number {
  try {
    const db = getConnection();
    // WHY: Invoice numbers follow the format PREFIX-YYYYMM-NNNN. We extract the
    // last 4-digit segment and find its maximum to resume the sequence.
    const row = db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(invoice_number, LENGTH(invoice_number) - 3) AS INTEGER)) AS max_seq
         FROM invoices
         WHERE invoice_number LIKE '%-%-%'`
      )
      .get() as { max_seq: number | null };

    return row?.max_seq ?? 1000;
  } catch {
    // WHY: Never block invoice generation due to a counter-read failure.
    return 1000;
  }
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
