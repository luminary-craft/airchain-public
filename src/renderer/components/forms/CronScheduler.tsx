/**
 * CronScheduler Component - Visual cron expression builder.
 */
import React, { useState, useMemo } from "react";
import cronParser from "cron-parser";
import { useTheme } from "../../theme";
import { Select } from "../ui/Select";
import { Input } from "../ui/Input";

interface CronSchedulerProps {
  value: string;
  onChange: (cron: string) => void;
}

type Frequency = "every-minute" | "hourly" | "daily" | "weekly" | "custom";

const frequencyOptions = [
  { value: "every-minute", label: "Every Minute" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "custom", label: "Custom" },
];

/**
 * Format a 24h hour value into a 12h AM/PM label.
 *
 * WHY: Users think in "7 PM" faster than "19:00", but we must keep the cron hour (0-23).
 */
const formatHourLabel = (hour24: number): string => {
  const h = ((hour24 % 12) || 12).toString();
  const suffix = hour24 < 12 ? "AM" : "PM";
  return `${h}:00 ${suffix}`;
};

const hourOptions = Array.from({ length: 24 }, (_, i) => ({
  value: String(i),
  label: formatHourLabel(i),
}));

const minuteOptions = Array.from({ length: 60 }, (_, i) => ({
  value: String(i),
  label: i.toString().padStart(2, "0"),
}));

const dayOptions = [
  { value: "0", label: "Sunday" },
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
];

/**
 * Parses a cron expression and returns the frequency type and component values.
 */
const parseCron = (
  cron: string
): {
  frequency: Frequency;
  minute: string;
  hour: string;
  dayOfWeek: string;
} => {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) {
    return { frequency: "custom", minute: "0", hour: "8", dayOfWeek: "1" };
  }

  const [min, hr, , , dow] = parts;

  // Every minute: * * * * *
  if (min === "*" && hr === "*") {
    return { frequency: "every-minute", minute: "0", hour: "8", dayOfWeek: "1" };
  }

  // Hourly: N * * * * (minute is a number, hour is *)
  if (min !== "*" && hr === "*" && !isNaN(Number(min))) {
    return { frequency: "hourly", minute: min, hour: "8", dayOfWeek: "1" };
  }

  // Daily: N N * * * (minute and hour are numbers, day of week is *)
  if (min !== "*" && hr !== "*" && dow === "*" && !isNaN(Number(min)) && !isNaN(Number(hr))) {
    return { frequency: "daily", minute: min, hour: hr, dayOfWeek: "1" };
  }

  // Weekly: N N * * N (minute, hour, and day of week are numbers)
  if (
    min !== "*" &&
    hr !== "*" &&
    dow !== "*" &&
    !isNaN(Number(min)) &&
    !isNaN(Number(hr)) &&
    !isNaN(Number(dow))
  ) {
    return { frequency: "weekly", minute: min, hour: hr, dayOfWeek: dow };
  }

  // Fallback to custom for complex expressions
  return { frequency: "custom", minute: "0", hour: "8", dayOfWeek: "1" };
};

const NextRunPreview: React.FC<{ cron: string }> = ({ cron }) => {
  const { colors, tokens } = useTheme();

  // WHY useMemo (was useState + useEffect): the preview is a pure derivation
  // of the cron string; deriving during render avoids a cascading second render.
  const nextRun = useMemo(() => {
    try {
      // Use .parse() which is the correct method on CronExpressionParser
      const interval = cronParser.parse(cron);
      return interval.next().toDate().toLocaleString();
    } catch (e) {
      console.log("Cron validation error:", e, "for cron:", cron);
      return "Invalid cron expression";
    }
  }, [cron]);

  return (
    <div style={{ fontSize: tokens.fontSize.xs, color: colors.ink.light, marginTop: tokens.spacing.sm }}>
      Next run: <span style={{ color: colors.accent.primary }}>{nextRun}</span>
    </div>
  );
};

export const CronScheduler: React.FC<CronSchedulerProps> = ({ value, onChange }) => {
  const { colors, tokens } = useTheme();

  // Parse the initial value to set correct state
  const initial = parseCron(value);
  const [frequency, setFrequency] = useState<Frequency>(initial.frequency);
  const [minute, setMinute] = useState(initial.minute);
  const [hour, setHour] = useState(initial.hour);
  const [dayOfWeek, setDayOfWeek] = useState(initial.dayOfWeek);
  const [customCron, setCustomCron] = useState(value);

  // Parse incoming value when it changes externally (e.g., loading a profile).
  // WHY adjust-during-render (was a useEffect with a sync setState): this is
  // the documented React pattern for deriving state from a changed prop — it
  // re-renders immediately instead of committing a stale frame first.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    // Only re-parse if the value changed from outside (not from our own onChange)
    const parsed = parseCron(value);
    if (parsed.frequency === "custom") {
      setCustomCron(value);
    }
  }

  const containerStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  };

  const rowStyle: React.CSSProperties = {
    display: "flex",
    gap: "12px",
    alignItems: "flex-end",
  };

  const previewStyle: React.CSSProperties = {
    padding: "10px 14px",
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    fontFamily: "monospace",
    fontSize: tokens.fontSize.sm,
    color: colors.accent.primary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
  };

  // Helper to calculate and emit new cron string based on current selection
  const updateCron = (
    newFreq: Frequency,
    newMin: string,
    newHour: string,
    newDay: string,
    newCustom: string
  ) => {
    let cron: string;

    switch (newFreq) {
      case "every-minute":
        cron = "* * * * *";
        break;
      case "hourly":
        cron = `${newMin} * * * *`;
        break;
      case "daily":
        cron = `${newMin} ${newHour} * * *`;
        break;
      case "weekly":
        cron = `${newMin} ${newHour} * * ${newDay}`;
        break;
      case "custom":
        cron = newCustom;
        break;
      default:
        cron = "0 * * * *";
    }

    onChange(cron);
  };

  const handleFrequencyChange = (v: string) => {
    const newFreq = v as Frequency;
    setFrequency(newFreq);
    updateCron(newFreq, minute, hour, dayOfWeek, customCron);
  };

  const handleMinuteChange = (v: string) => {
    setMinute(v);
    updateCron(frequency, v, hour, dayOfWeek, customCron);
  };

  const handleHourChange = (v: string) => {
    setHour(v);
    updateCron(frequency, minute, v, dayOfWeek, customCron);
  };

  const handleDayChange = (v: string) => {
    setDayOfWeek(v);
    updateCron(frequency, minute, hour, v, customCron);
  };

  const handleCustomChange = (v: string) => {
    setCustomCron(v);
    updateCron(frequency, minute, hour, dayOfWeek, v);
  };

  return (
    <div style={containerStyle}>
      <Select
        label="Frequency"
        options={frequencyOptions}
        value={frequency}
        onChange={handleFrequencyChange}
      />

      {frequency !== "every-minute" && frequency !== "custom" && (
        <div style={rowStyle}>
          <Select label="Minute" options={minuteOptions} value={minute} onChange={handleMinuteChange} />
          {(frequency === "daily" || frequency === "weekly") && (
            <Select label="Hour" options={hourOptions} value={hour} onChange={handleHourChange} />
          )}
          {frequency === "weekly" && (
            <Select
              label="Day of Week"
              options={dayOptions}
              value={dayOfWeek}
              onChange={handleDayChange}
            />
          )}
        </div>
      )}

      {frequency === "custom" && (
        <Input
          label="Cron Expression"
          value={customCron}
          onChange={(e) => handleCustomChange(e.target.value)}
          placeholder="* * * * *"
          helperText="Format: minute hour day month weekday"
        />
      )}

      <div>
        <label style={{ fontSize: tokens.fontSize.sm, fontWeight: 500, color: colors.ink.medium }}>Preview</label>
        <div style={previewStyle}>{value || "* * * * *"}</div>
        <NextRunPreview cron={value || "* * * * *"} />
      </div>
    </div>
  );
};
