/**
 * Invoices Page - Generate invoices from job history.
 */
import React, { useEffect, useState } from "react";
import { Card, Button, Select, Input } from "../components";
import { Header } from "../components/layout/Header";
import type { IShowProfile } from "../../shared/types";

interface InvoicesProps {
  onNavigate: (path: string) => void;
}

interface InvoicePreview {
  profileName: string;
  startDate: string;
  endDate: string;
  totalJobs: number;
  totalDuration: number;
  completed: number;
  failed: number;
}

export const Invoices: React.FC<InvoicesProps> = ({ onNavigate }) => {
  const [profiles, setProfiles] = useState<IShowProfile[]>([]);
  const [selectedProfile, setSelectedProfile] = useState<number | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [preview, setPreview] = useState<InvoicePreview | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadProfiles();
    // Set default date range to current month
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    setStartDate(firstDay.toISOString().split("T")[0]);
    setEndDate(lastDay.toISOString().split("T")[0]);
  }, []);

  const loadProfiles = async () => {
    try {
      const result = await window.bridgeApi.getProfiles();
      if (result.success && result.data) {
        setProfiles(result.data);
        if (result.data.length > 0) {
          setSelectedProfile(result.data[0].id);
        }
      }
    } catch (err) {
      console.error("Failed to load profiles:", err);
    }
  };

  const handleGeneratePreview = async () => {
    if (!selectedProfile || !startDate || !endDate) {
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Missing Information",
        message: "Please select a profile and date range.",
      });
      return;
    }

    setLoading(true);
    try {
      const result = await window.bridgeApi.getJobStats(selectedProfile, startDate, endDate);

      if (result.success && result.data) {
        const profile = profiles.find((p) => p.id === selectedProfile);
        setPreview({
          profileName: profile?.name || "Unknown",
          startDate,
          endDate,
          ...result.data,
        });
      }
    } catch (err) {
      console.error("Failed to generate preview:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleGeneratePdf = async () => {
    if (!selectedProfile || !startDate || !endDate) return;

    try {
      const result = await window.bridgeApi.generateInvoice(selectedProfile, startDate, endDate);

      if (result.success && result.data) {
        await window.bridgeApi
          .showMessage({
            type: "info",
            title: "Invoice Generated",
            message: `Invoice #${result.data.invoiceNumber} created successfully.`,
            detail: `Saved to: ${result.data.pdfPath}`,
            buttons: ["Show in Folder", "OK"],
          })
          .then((response) => {
            if (response.success && response.data === 0) {
              window.bridgeApi.showInFolder(result.data!.pdfPath);
            }
          });
      } else {
        throw new Error(result.error || "Unknown error");
      }
    } catch (err) {
      console.error("Failed to generate PDF:", err);
      await window.bridgeApi.showMessage({
        type: "error",
        title: "Generation Failed",
        message: "Failed to generate PDF invoice.",
        detail: String(err),
      });
    }
  };

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "24px",
  };

  const formGridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
    gap: "16px",
  };

  const previewStyle: React.CSSProperties = {
    backgroundColor: "#1a1a2e",
    borderRadius: "8px",
    padding: "24px",
    border: "1px solid #2a2a3e",
  };

  const previewRowStyle: React.CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    padding: "12px 0",
    borderBottom: "1px solid #2a2a3e",
  };

  const labelStyle: React.CSSProperties = {
    color: "#666",
  };

  const valueStyle: React.CSSProperties = {
    color: "#eee",
    fontWeight: 500,
  };

  const formatDuration = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
  };

  const profileOptions = profiles.map((p) => ({
    value: String(p.id),
    label: p.name,
  }));

  return (
    <div style={containerStyle}>
      <Header title="Invoices" subtitle="Generate billing invoices from job history" />

      {/* Invoice Generator */}
      <Card title="Generate Invoice" subtitle="Select a profile and date range">
        <div style={formGridStyle}>
          <Select
            label="Profile"
            options={profileOptions}
            value={selectedProfile ? String(selectedProfile) : ""}
            onChange={(v) => setSelectedProfile(parseInt(v, 10))}
          />
          <Input
            label="Start Date"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Input
            label="End Date"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>
        <div style={{ marginTop: "16px" }}>
          <Button onClick={handleGeneratePreview} loading={loading}>
            Generate Preview
          </Button>
        </div>
      </Card>

      {/* Invoice Preview */}
      {preview && (
        <Card title="Invoice Preview">
          <div style={previewStyle}>
            <h3
              style={{
                fontSize: "20px",
                fontWeight: 600,
                color: "#00d9ff",
                marginBottom: "20px",
              }}
            >
              {preview.profileName}
            </h3>

            <div style={previewRowStyle}>
              <span style={labelStyle}>Billing Period</span>
              <span style={valueStyle}>
                {new Date(preview.startDate).toLocaleDateString()} -{" "}
                {new Date(preview.endDate).toLocaleDateString()}
              </span>
            </div>

            <div style={previewRowStyle}>
              <span style={labelStyle}>Total Jobs</span>
              <span style={valueStyle}>{preview.totalJobs}</span>
            </div>

            <div style={previewRowStyle}>
              <span style={labelStyle}>Completed</span>
              <span style={{ ...valueStyle, color: "#2ed573" }}>{preview.completed}</span>
            </div>

            <div style={previewRowStyle}>
              <span style={labelStyle}>Failed</span>
              <span style={{ ...valueStyle, color: "#ff4757" }}>{preview.failed}</span>
            </div>

            <div style={previewRowStyle}>
              <span style={labelStyle}>Total Audio Duration</span>
              <span style={valueStyle}>{formatDuration(preview.totalDuration)}</span>
            </div>

            <div style={{ ...previewRowStyle, borderBottom: "none" }}>
              <span style={labelStyle}>Billable Shows</span>
              <span style={{ ...valueStyle, fontSize: "24px", color: "#00d9ff" }}>
                {preview.completed}
              </span>
            </div>
          </div>

          <div style={{ marginTop: "20px", display: "flex", gap: "12px" }}>
            <Button onClick={handleGeneratePdf}>Generate PDF Invoice</Button>
            <Button variant="secondary">Export CSV</Button>
          </div>
        </Card>
      )}

      {/* Instructions */}
      {!preview && (
        <Card title="Instructions">
          <div style={{ color: "#666", fontSize: "14px", lineHeight: 1.6 }}>
            <p>Use this page to generate billing invoices for your syndication contracts.</p>
            <ol style={{ marginTop: "12px", paddingLeft: "20px" }}>
              <li>Select the profile (show) you want to invoice for</li>
              <li>Choose the billing period (start and end dates)</li>
              <li>Click "Generate Preview" to see the summary</li>
              <li>Review the data and generate a PDF invoice</li>
            </ol>
          </div>
        </Card>
      )}
    </div>
  );
};
