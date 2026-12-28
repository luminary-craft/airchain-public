/**
 * MissionControl — TodayHalf
 *
 * Left pane of the Mission Control card. At-a-glance view of everything
 * pertaining to today: programs in flight, promos awaiting action,
 * exception alerts. Receives all data as props from the MissionControl
 * container — no IPC calls of its own.
 */
import React from "react";
import { Button } from "../ui/Button";
import { StatusLamp } from "../ui/StatusLamp";
import { useTheme } from "../../theme";
import { lampForDelivery } from "../../theme/statusColors";
import type { TodayLineupEntry, TodayLineupResponse } from "../../../shared/types";

interface TodayHalfProps {
  data: TodayLineupResponse | null;
  onOpenDayDetails: () => void;
  onApproveVerify: (releaseQueueId: number) => void;
  onScrollToManualRow: (releaseQueueId: number) => void;
  onOpenProfile: (profileId: number) => void;
}

/**
 * The lamp for one lineup row. A row that needs the operator (a promo to
 * verify or tag) is amber "Needs you" whatever its file's state, because that
 * is the thing to act on; otherwise the file's own state decides.
 */
const lampForEntry = (entry: TodayLineupEntry) => {
  if (entry.needsAttention === "verify") return lampForDelivery("awaiting_verification");
  if (entry.needsAttention === "tag") return lampForDelivery("manual_pending");
  return lampForDelivery(entry.pipelineState);
};

export const TodayHalf: React.FC<TodayHalfProps> = ({
  data,
  onOpenDayDetails,
  onApproveVerify,
  onScrollToManualRow,
  onOpenProfile,
}) => {
  const { colors, tokens } = useTheme();
  if (!data) {
    return (
      <div style={{ color: colors.ink.light, fontStyle: "italic", padding: "12px" }}>
        Loading today's lineup…
      </div>
    );
  }

  const totalPrograms = data.programs.length;
  const totalPromos = data.promos.length;
  const needsAttentionCount =
    data.programs.filter((e) => e.needsAttention != null).length +
    data.promos.filter((e) => e.needsAttention != null).length;

  const renderRow = (entry: TodayLineupEntry) => {
    const action = (() => {
      if (entry.needsAttention === "verify" && entry.releaseQueueId != null) {
        return (
          <Button variant="primary" size="sm" onClick={() => onApproveVerify(entry.releaseQueueId!)}>
            Approve
          </Button>
        );
      }
      if (entry.needsAttention === "tag" && entry.releaseQueueId != null) {
        return (
          <Button variant="secondary" size="sm" onClick={() => onScrollToManualRow(entry.releaseQueueId!)}>
            Place Cue
          </Button>
        );
      }
      if (entry.needsAttention === "retry") {
        return (
          <Button variant="ghost" size="sm" onClick={() => onOpenProfile(entry.profileId)}>
            Open profile
          </Button>
        );
      }
      return null;
    })();

    return (
      <div
        key={`${entry.profileId}-${entry.releaseQueueId ?? "na"}`}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          padding: "7px 2px",
          borderBottom: `1px solid ${colors.ink.faint}`,
        }}
      >
        {/* Airtime first, in the readout face: the lineup reads down the day. */}
        <span style={{ fontFamily: tokens.fontFamily.mono, fontSize: "12px", color: colors.ink.medium, width: "42px", flexShrink: 0 }}>
          {entry.airtime ?? "--:--"}
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontWeight: 500,
              color: colors.ink.darkest,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {entry.profileName}
          </div>
          <div
            style={{
              fontSize: "12px",
              color: colors.ink.medium,
              marginTop: "2px",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {entry.pipelineDetail}
          </div>
        </div>
        <StatusLamp lamp={lampForEntry(entry)} />
        {action}
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {/* Headline strip */}
      <div style={{ fontSize: "13px", color: colors.ink.medium }}>
        {totalPrograms} {totalPrograms === 1 ? "program" : "programs"}
        {totalPromos > 0 && ` · ${totalPromos} ${totalPromos === 1 ? "promo" : "promos"}`}
        {needsAttentionCount > 0 && (
          <>
            {" · "}
            <span style={{ color: colors.semantic.warning, fontWeight: 600 }}>
              {needsAttentionCount} need{needsAttentionCount === 1 ? "s" : ""} your attention
            </span>
          </>
        )}
      </div>

      {/* Lineup */}
      {totalPrograms === 0 && totalPromos === 0 ? (
        <div style={{ fontStyle: "italic", color: colors.ink.light, padding: "8px" }}>
          Nothing scheduled today.
        </div>
      ) : (
        <>
          {totalPrograms > 0 && (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {data.programs.map(renderRow)}
            </div>
          )}
          {totalPromos > 0 && (
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: tokens.fontFamily.label, fontSize: "11px", fontWeight: 600, color: colors.ink.medium, textTransform: "uppercase", letterSpacing: tokens.letterSpacing.wide, marginTop: "4px" }}>
                Promos
              </div>
              {data.promos.map(renderRow)}
            </div>
          )}
        </>
      )}

      {/* Alerts */}
      {(data.alerts.errorCount > 0 ||
        data.alerts.lateDeliveryCount > 0 ||
        data.alerts.missingFileCount > 0) ? (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {data.alerts.errorCount > 0 && (
            <StatusLamp lamp={lampForDelivery("error")} label={`${data.alerts.errorCount} error${data.alerts.errorCount === 1 ? "" : "s"}`} />
          )}
          {data.alerts.lateDeliveryCount > 0 && (
            <StatusLamp lamp={{ lamp: "amber", word: "Late" }} label={`${data.alerts.lateDeliveryCount} late deliver${data.alerts.lateDeliveryCount === 1 ? "y" : "ies"}`} />
          )}
          {data.alerts.missingFileCount > 0 && (
            <StatusLamp lamp={lampForDelivery("error")} label={`${data.alerts.missingFileCount} missing file${data.alerts.missingFileCount === 1 ? "" : "s"}`} />
          )}
        </div>
      ) : (
        <div style={{ fontSize: "12px", color: colors.ink.light }}>All clear for today</div>
      )}

      {/* Day details link */}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Button variant="ghost" size="sm" onClick={onOpenDayDetails}>
          Day details →
        </Button>
      </div>
    </div>
  );
};
