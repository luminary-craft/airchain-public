/**
 * Reports Page — replaces the old Invoices tab.
 *
 * Three sections:
 * 1. Log Source Configuration: select automation system, log directory, import
 * 2. Generate Report: pick type, profile, date range, billing config, generate
 * 3. Report History: table of previously generated reports
 */
import React, { useState, useEffect } from "react";
import type { IShowProfile } from "../../shared/types";
import type {
  ImportStatus,
  ReportSummary,
  BillingConfig,
  IReport,
} from "../../shared/reportTypes";
import { ExperimentalNotice } from "../components/ui";

interface ReportsProps {
  onNavigate: (path: string) => void;
}

/**
 * Date preset helper — returns [startDate, endDate] as YYYY-MM-DD strings.
 * WHY manual date math: Using toISOString() would give UTC dates, which can
 * be wrong in late-evening local time (off-by-one day).
 */
function getDatePreset(preset: string): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();

  /** Formats a Date to YYYY-MM-DD using local timezone. */
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  switch (preset) {
    case "this-month":
      return [
        `${y}-${String(m + 1).padStart(2, "0")}-01`,
        fmt(new Date(y, m + 1, 0)),
      ];
    case "last-month":
      return [fmt(new Date(y, m - 1, 1)), fmt(new Date(y, m, 0))];
    case "this-quarter": {
      const qStart = Math.floor(m / 3) * 3;
      return [fmt(new Date(y, qStart, 1)), fmt(new Date(y, qStart + 3, 0))];
    }
    case "last-quarter": {
      const qStart = Math.floor(m / 3) * 3 - 3;
      return [fmt(new Date(y, qStart, 1)), fmt(new Date(y, qStart + 3, 0))];
    }
    default:
      return [`${y}-${String(m + 1).padStart(2, "0")}-01`, fmt(now)];
  }
}

export const Reports: React.FC<ReportsProps> = ({ onNavigate: _onNavigate }) => {
  // ─── Log Source State ────────────────────────────────────────────────────
  const [logDir, setLogDir] = useState("");
  const [parserType, setParserType] = useState("iMediaTouch");
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [importing, setImporting] = useState(false);

  // ─── Report Generation State ─────────────────────────────────────────────
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  const [reportType, setReportType] = useState("proof-of-airing");
  const [selectedProfile, setSelectedProfile] = useState<number | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [billingModel, setBillingModel] =
    useState<BillingConfig["model"]>("per-airing");
  const [billingRate, setBillingRate] = useState<number>(0);
  const [revenueShareAmount, setRevenueShareAmount] = useState<number>(0);
  const [preview, setPreview] = useState<ReportSummary | null>(null);
  const [generating, setGenerating] = useState(false);

  // ─── Report History State ────────────────────────────────────────────────
  const [reports, setReports] = useState<IReport[]>([]);

  // ─── Initial Load ────────────────────────────────────────────────────────
  useEffect(() => {
    loadProfiles();
    loadImportStatus();
    loadReportHistory();

    // Default to current month
    const [start, end] = getDatePreset("this-month");
    setStartDate(start);
    setEndDate(end);
  }, []);

  const loadProfiles = async () => {
    try {
      const result = await window.bridgeApi.getProfiles();
      if (result.success && result.data) {
        setProfiles(result.data);
      }
    } catch (err) {
      console.error("Failed to load profiles:", err);
    }
  };

  const loadImportStatus = async () => {
    try {
      const result = await window.bridgeApi.getImportStatus();
      if (result.success && result.data) {
        setImportStatus(result.data);
      }
    } catch (err) {
      console.error("Failed to load import status:", err);
    }
  };

  const loadReportHistory = async () => {
    try {
      const result = await window.bridgeApi.getReportHistory();
      if (result.success && result.data) {
        setReports(result.data);
      }
    } catch (err) {
      console.error("Failed to load report history:", err);
    }
  };

  // ─── Handlers ────────────────────────────────────────────────────────────

  const handlePickLogDir = async () => {
    try {
      // WHY: openFolder() returns IpcResponse<string | null>, not a raw string
      const result = await window.bridgeApi.openFolder();
      if (result.success && result.data) {
        setLogDir(result.data);
      }
    } catch (err) {
      console.error("Failed to pick log directory:", err);
    }
  };

  const handleImport = async () => {
    if (!logDir) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Missing Directory",
        message: "Please select a log directory first.",
      });
      return;
    }
    setImporting(true);
    try {
      const result = await window.bridgeApi.importLogs(logDir, parserType);
      if (result.success && result.data) {
        const { filesImported, entriesAdded, warnings } = result.data;
        await window.bridgeApi.showMessage({
          type: "info",
          title: "Import Complete",
          message: `Imported ${filesImported} file(s), ${entriesAdded} entries.${
            warnings.length > 0
              ? `\n\nWarnings:\n${warnings.join("\n")}`
              : ""
          }`,
        });
        loadImportStatus();
      } else if (result.error) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Import Failed",
          message: result.error,
        });
      }
    } finally {
      setImporting(false);
    }
  };

  const handlePreview = async () => {
    if (!startDate || !endDate) return;
    try {
      const billing: BillingConfig | undefined =
        reportType === "billing"
          ? {
              model: billingModel,
              rate: billingRate,
              revenueShareAmount:
                billingModel === "revenue-share"
                  ? revenueShareAmount
                  : undefined,
            }
          : undefined;

      const result = await window.bridgeApi.generateReportPreview(
        reportType,
        selectedProfile,
        startDate,
        endDate,
        billing
      );
      if (result.success && result.data) {
        setPreview(result.data);
      }
    } catch (err) {
      console.error("Failed to generate preview:", err);
    }
  };

  const handleGenerate = async () => {
    if (!startDate || !endDate) return;
    setGenerating(true);
    try {
      const billing: BillingConfig | undefined =
        reportType === "billing"
          ? {
              model: billingModel,
              rate: billingRate,
              revenueShareAmount:
                billingModel === "revenue-share"
                  ? revenueShareAmount
                  : undefined,
            }
          : undefined;

      const result = await window.bridgeApi.generateReport(
        reportType,
        selectedProfile,
        startDate,
        endDate,
        billing
      );
      if (result.success && result.data) {
        await window.bridgeApi.showMessage({
          type: "info",
          title: "Report Generated",
          message: `Report saved to:\n${result.data.filePath}`,
        });
        loadReportHistory();
      } else if (result.error) {
        await window.bridgeApi.showMessage({
          type: "error",
          title: "Generation Failed",
          message: result.error,
        });
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleDatePreset = (preset: string) => {
    const [start, end] = getDatePreset(preset);
    setStartDate(start);
    setEndDate(end);
  };

  // ─── Styles ──────────────────────────────────────────────────────────────

  const sectionStyle: React.CSSProperties = {
    backgroundColor: "var(--bg-secondary)",
    borderRadius: "2px",
    padding: "20px",
    marginBottom: "16px",
    border: "1px solid var(--border-primary)",
  };

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: "13px",
    color: "var(--ink-light)",
    marginBottom: "4px",
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: "var(--bg-primary)",
    border: "1px solid var(--border-primary)",
    borderRadius: "2px",
    padding: "6px 10px",
    color: "var(--ink-darkest)",
    fontSize: "13px",
    width: "100%",
  };

  const selectStyle: React.CSSProperties = { ...inputStyle };

  const buttonStyle: React.CSSProperties = {
    backgroundColor: "var(--ink-darkest)",
    // Text on an ink button is the panel colour, so it reads in both modes.
    color: "var(--bg-secondary)",
    border: "none",
    borderRadius: "2px",
    padding: "8px 16px",
    fontSize: "13px",
    cursor: "pointer",
  };

  const secondaryButtonStyle: React.CSSProperties = {
    ...buttonStyle,
    backgroundColor: "var(--bg-tertiary)",
    color: "var(--ink-darkest)",
  };

  const rowStyle: React.CSSProperties = {
    display: "flex",
    gap: "12px",
    alignItems: "flex-end",
    flexWrap: "wrap",
  };

  const fieldStyle: React.CSSProperties = { flex: "1", minWidth: "150px" };

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div style={{ padding: "24px", maxWidth: "1000px" }}>
      <h1
        style={{
          fontSize: "24px",
          color: "var(--ink-darkest)",
          marginBottom: "20px",
        }}
      >
        Reports
      </h1>

      <div style={{ marginBottom: "16px" }}>
        <ExperimentalNotice>
          Log importing, reports and invoices haven&apos;t been fully tested. Check every report
          against your own logs before you send it to anyone.
        </ExperimentalNotice>
      </div>

      {/* ── Section 1: Log Source ─────────────────────────────────────── */}
      <div style={sectionStyle}>
        <h2
          style={{
            fontSize: "16px",
            color: "var(--ink-darkest)",
            marginBottom: "12px",
          }}
        >
          Log Source
        </h2>
        <div style={rowStyle}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Automation System</label>
            <select
              style={selectStyle}
              value={parserType}
              onChange={(e) => setParserType(e.target.value)}
            >
              <option value="iMediaTouch">iMediaTouch</option>
            </select>
          </div>
          <div style={{ flex: "2", minWidth: "250px" }}>
            <label style={labelStyle}>Log Directory</label>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                style={inputStyle}
                value={logDir}
                onChange={(e) => setLogDir(e.target.value)}
                placeholder="Select log directory..."
              />
              <button style={secondaryButtonStyle} onClick={handlePickLogDir}>
                Browse
              </button>
            </div>
          </div>
          <div>
            <button
              style={buttonStyle}
              onClick={handleImport}
              disabled={importing || !logDir}
            >
              {importing ? "Importing..." : "Import Now"}
            </button>
          </div>
        </div>
        {importStatus && (
          <div
            style={{
              marginTop: "8px",
              fontSize: "12px",
              color: "var(--ink-light)",
            }}
          >
            {importStatus.lastImportTime
              ? `Last imported: ${new Date(importStatus.lastImportTime).toLocaleString()} — ${importStatus.totalDaysIndexed} days indexed`
              : "No logs imported yet"}
          </div>
        )}
      </div>

      {/* ── Section 2: Generate Report ────────────────────────────────── */}
      <div style={sectionStyle}>
        <h2
          style={{
            fontSize: "16px",
            color: "var(--ink-darkest)",
            marginBottom: "12px",
          }}
        >
          Generate Report
        </h2>

        <div style={{ ...rowStyle, marginBottom: "12px" }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Report Type</label>
            <select
              style={selectStyle}
              value={reportType}
              onChange={(e) => {
                setReportType(e.target.value);
                setPreview(null);
              }}
            >
              <option value="proof-of-airing">Proof of Airing</option>
              <option value="billing">Billing Invoice</option>
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Profile</label>
            <select
              style={selectStyle}
              value={selectedProfile ?? ""}
              onChange={(e) =>
                setSelectedProfile(
                  e.target.value ? Number(e.target.value) : null
                )
              }
            >
              <option value="">All Profiles (station-wide)</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Date Range */}
        <div style={{ ...rowStyle, marginBottom: "12px" }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Start Date</label>
            <input
              type="date"
              style={inputStyle}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>End Date</label>
            <input
              type="date"
              style={inputStyle}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
            {["this-month", "last-month", "this-quarter", "last-quarter"].map(
              (preset) => (
                <button
                  key={preset}
                  style={{
                    ...secondaryButtonStyle,
                    padding: "4px 8px",
                    fontSize: "11px",
                  }}
                  onClick={() => handleDatePreset(preset)}
                >
                  {preset
                    .replace("-", " ")
                    .replace(/\b\w/g, (c) => c.toUpperCase())}
                </button>
              )
            )}
          </div>
        </div>

        {/* Billing Fields (only shown for billing report type) */}
        {reportType === "billing" && (
          <div style={{ ...rowStyle, marginBottom: "12px" }}>
            <div style={fieldStyle}>
              <label style={labelStyle}>Billing Model</label>
              <select
                style={selectStyle}
                value={billingModel}
                onChange={(e) =>
                  setBillingModel(e.target.value as BillingConfig["model"])
                }
              >
                <option value="per-airing">Per Airing</option>
                <option value="per-minute">Per Minute</option>
                <option value="monthly-flat">Monthly Flat</option>
                <option value="revenue-share">Revenue Share</option>
              </select>
            </div>
            <div style={fieldStyle}>
              <label style={labelStyle}>
                {billingModel === "revenue-share"
                  ? "Share Amount ($)"
                  : "Rate ($)"}
              </label>
              <input
                type="number"
                style={inputStyle}
                value={
                  billingModel === "revenue-share"
                    ? revenueShareAmount
                    : billingRate
                }
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 0;
                  if (billingModel === "revenue-share") {
                    setRevenueShareAmount(val);
                  } else {
                    setBillingRate(val);
                  }
                }}
                min="0"
                step="0.01"
              />
            </div>
          </div>
        )}

        {/* Action buttons */}
        <div style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
          <button style={secondaryButtonStyle} onClick={handlePreview}>
            Generate Preview
          </button>
          <button
            style={buttonStyle}
            onClick={handleGenerate}
            disabled={generating}
          >
            {generating ? "Generating..." : "Generate Report"}
          </button>
        </div>

        {/* Preview display */}
        {preview && (
          <div
            style={{
              marginTop: "12px",
              padding: "12px",
              backgroundColor: "var(--bg-primary)",
              borderRadius: "2px",
              fontSize: "13px",
              color: "var(--ink-darkest)",
            }}
          >
            <strong>Preview:</strong> {preview.totalEntries} airings,{" "}
            {Math.round(preview.totalDurationSeconds / 60)} minutes total
            {preview.amount !== undefined &&
              ` — $${preview.amount.toFixed(2)}`}
          </div>
        )}
      </div>

      {/* ── Section 3: Report History ─────────────────────────────────── */}
      <div style={sectionStyle}>
        <h2
          style={{
            fontSize: "16px",
            color: "var(--ink-darkest)",
            marginBottom: "12px",
          }}
        >
          Report History
        </h2>

        {reports.length === 0 ? (
          <div style={{ color: "var(--ink-light)", fontSize: "13px" }}>
            No reports generated yet.
          </div>
        ) : (
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: "13px",
            }}
          >
            <thead>
              <tr
                style={{ borderBottom: "1px solid var(--border-primary)" }}
              >
                <th
                  style={{
                    textAlign: "left",
                    padding: "8px 4px",
                    color: "var(--ink-light)",
                  }}
                >
                  Date
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "8px 4px",
                    color: "var(--ink-light)",
                  }}
                >
                  Type
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "8px 4px",
                    color: "var(--ink-light)",
                  }}
                >
                  Profile
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "8px 4px",
                    color: "var(--ink-light)",
                  }}
                >
                  Period
                </th>
                <th
                  style={{
                    textAlign: "left",
                    padding: "8px 4px",
                    color: "var(--ink-light)",
                  }}
                >
                  Source
                </th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr
                  key={`${r.reportType}-${r.id}`}
                  style={{
                    borderBottom: "1px solid var(--border-primary)",
                    cursor: r.filePath ? "pointer" : "default",
                  }}
                  onClick={() => {
                    // Show the report file in the OS file explorer
                    if (r.filePath) {
                      window.bridgeApi.showInFolder(r.filePath);
                    }
                  }}
                >
                  <td
                    style={{
                      padding: "8px 4px",
                      color: "var(--ink-darkest)",
                    }}
                  >
                    {new Date(r.createdAt).toLocaleDateString()}
                  </td>
                  <td
                    style={{
                      padding: "8px 4px",
                      color: "var(--ink-darkest)",
                    }}
                  >
                    {r.reportType === "billing"
                      ? "Billing Invoice"
                      : r.reportType === "legacy-invoice"
                        ? "Legacy Invoice"
                        : "Proof of Airing"}
                  </td>
                  <td
                    style={{
                      padding: "8px 4px",
                      color: "var(--ink-darkest)",
                    }}
                  >
                    {r.profileName || "Station-wide"}
                  </td>
                  <td
                    style={{
                      padding: "8px 4px",
                      color: "var(--ink-light)",
                    }}
                  >
                    {r.startDate} to {r.endDate}
                  </td>
                  <td style={{ padding: "8px 4px" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        padding: "2px 6px",
                        borderRadius: "2px",
                        backgroundColor: r.autoGenerated
                          ? "var(--accent-secondary)"
                          : "var(--bg-tertiary)",
                        color: "var(--ink-darkest)",
                      }}
                    >
                      {r.autoGenerated ? "Auto" : "Manual"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
