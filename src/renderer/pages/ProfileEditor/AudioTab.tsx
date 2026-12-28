/**
 * AudioTab - Configure audio processing chain.
 */
import React from "react";
import { Card, Input, Select, Toggle } from "../../components";
import { ChainReorder, Waveform } from "../../components/audio";
import type { AudioProcessingConfig, ChainModule } from "../../../shared/types";

interface AudioTabProps {
  value: AudioProcessingConfig;
  onChange: (config: AudioProcessingConfig) => void;
}

const normTypeOptions = [
  { value: "ebu", label: "EBU R128 (Broadcast)" },
  { value: "peak", label: "Peak Normalization" },
];

export const AudioTab: React.FC<AudioTabProps> = ({ value, onChange }) => {
  // Removed local referenceFile state locally, using value.trim.sampleFile instead

  const sectionStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "20px",
  };

  const gridStyle: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
    gap: "16px",
  };

  const updateChainOrder = (newOrder: ChainModule[]) => {
    onChange({ ...value, chainOrder: newOrder });
  };

  const updateModuleEnabled = (module: ChainModule, enabled: boolean) => {
    const updated = { ...value };
    switch (module) {
      case "trim":
        updated.trim = { ...updated.trim, enabled };
        break;
      case "eq":
        updated.eq = { ...updated.eq, enabled };
        break;
      case "comp":
        updated.compression = { ...updated.compression, enabled };
        break;
      case "norm":
        updated.normalization = { ...updated.normalization, enabled };
        break;
    }
    onChange(updated);
  };

  const moduleStates: Record<ChainModule, boolean> = {
    trim: value.trim.enabled,
    eq: value.eq.enabled,
    comp: value.compression.enabled,
    norm: value.normalization.enabled,
  };
  return (
    <div style={sectionStyle}>
      {/* Processing Chain Order */}
      <Card title="Processing Chain" subtitle="Drag to reorder, toggle to enable/disable">
        <ChainReorder
          chainOrder={value.chainOrder}
          moduleStates={moduleStates}
          onOrderChange={updateChainOrder}
          onToggleModule={updateModuleEnabled}
        />
      </Card>
      {value.trim.enabled && (
        <Card title="Trim Settings" subtitle="Remove unwanted audio from start/end">
          <Waveform
            audioFile={value.trim.sampleFile}
            trimRegion={{ start: value.trim.start, end: value.trim.end }}
            onTrimChange={(region) =>
              onChange({
                ...value,
                trim: { ...value.trim, start: region.start, end: region.end },
              })
            }
            onFileSelect={(path) =>
              onChange({
                ...value,
                trim: { ...value.trim, sampleFile: path }
              })
            }
          />
        </Card>
      )}

      {/* EQ Settings */}
      {value.eq.enabled && (
        <Card title="Equalizer Settings" subtitle="Parametric EQ band">
          <div style={gridStyle}>
            <Input
              label="Frequency (Hz)"
              type="number"
              min={20}
              max={20000}
              value={value.eq.settings.frequency}
              onChange={(e) =>
                onChange({
                  ...value,
                  eq: {
                    ...value.eq,
                    settings: {
                      ...value.eq.settings,
                      frequency: parseFloat(e.target.value) || 1000,
                    },
                  },
                })
              }
            />
            <Input
              label="Q (Width)"
              type="number"
              min={0.1}
              max={10}
              step={0.1}
              value={value.eq.settings.q}
              onChange={(e) =>
                onChange({
                  ...value,
                  eq: {
                    ...value.eq,
                    settings: {
                      ...value.eq.settings,
                      q: parseFloat(e.target.value) || 1,
                    },
                  },
                })
              }
              helperText="Bandwidth of the EQ band. Low Q = wide/gentle. High Q = narrow/surgical. Common: 0.7 (shelf), 1–3 (mid cut)"
            />
            <Input
              label="Gain (dB)"
              type="number"
              min={-20}
              max={20}
              step={0.5}
              value={value.eq.settings.gain}
              onChange={(e) =>
                onChange({
                  ...value,
                  eq: {
                    ...value.eq,
                    settings: {
                      ...value.eq.settings,
                      gain: parseFloat(e.target.value) || 0,
                    },
                  },
                })
              }
            />
          </div>
        </Card>
      )}

      {/* Compression Settings */}
      {value.compression.enabled && (
        <Card title="Compressor Settings" subtitle="Dynamic range compression">
          <div style={gridStyle}>
            <Input
              label="Threshold (dB)"
              type="number"
              min={-60}
              max={0}
              value={value.compression.threshold}
              onChange={(e) =>
                onChange({
                  ...value,
                  compression: {
                    ...value.compression,
                    threshold: parseFloat(e.target.value) || -20,
                  },
                })
              }
            />
            <Input
              label="Ratio"
              type="number"
              min={1}
              max={20}
              step={0.5}
              value={value.compression.ratio}
              onChange={(e) =>
                onChange({
                  ...value,
                  compression: {
                    ...value.compression,
                    ratio: parseFloat(e.target.value) || 4,
                  },
                })
              }
            />
            <Input
              label="Attack (ms)"
              type="number"
              min={0.1}
              max={500}
              value={value.compression.attack}
              onChange={(e) =>
                onChange({
                  ...value,
                  compression: {
                    ...value.compression,
                    attack: parseFloat(e.target.value) || 20,
                  },
                })
              }
              helperText="How fast the compressor clamps down after audio exceeds the threshold. Common for speech: 5–50 ms"
            />
            <Input
              label="Release (ms)"
              type="number"
              min={10}
              max={2000}
              value={value.compression.release}
              onChange={(e) =>
                onChange({
                  ...value,
                  compression: {
                    ...value.compression,
                    release: parseFloat(e.target.value) || 250,
                  },
                })
              }
              helperText="How fast the compressor lets go after audio drops back below threshold. Common for speech: 100–500 ms"
            />
          </div>
        </Card>
      )}

      {/* Normalization Settings */}
      {value.normalization.enabled && (
        <Card title="Normalization Settings" subtitle="Loudness normalization">
          <div style={gridStyle}>
            <Select
              label="Type"
              options={normTypeOptions}
              value={value.normalization.type}
              onChange={(v) =>
                onChange({
                  ...value,
                  normalization: {
                    ...value.normalization,
                    type: v as "ebu" | "peak",
                  },
                })
              }
            />
            <Input
              label="Target LUFS"
              type="number"
              min={-30}
              max={0}
              value={value.normalization.targetLufs}
              onChange={(e) =>
                onChange({
                  ...value,
                  normalization: {
                    ...value.normalization,
                    targetLufs: parseFloat(e.target.value) || -16,
                  },
                })
              }
              helperText="Common: -16 (podcast), -23 (EBU)"
            />
            <Input
              label="True Peak (dBTP)"
              type="number"
              min={-10}
              max={0}
              step={0.1}
              value={value.normalization.truePeak}
              onChange={(e) =>
                onChange({
                  ...value,
                  normalization: {
                    ...value.normalization,
                    truePeak: parseFloat(e.target.value) || -1.5,
                  },
                })
              }
              helperText="Maximum allowed peak after encoding. Prevents digital clipping. Broadcast standard: -1.0 dBTP"
            />
            <Input
              label="LRA Target (LU)"
              type="number"
              min={1}
              max={20}
              value={value.normalization.lra}
              onChange={(e) =>
                onChange({
                  ...value,
                  normalization: {
                    ...value.normalization,
                    lra: parseFloat(e.target.value) || 11,
                  },
                })
              }
              helperText="Loudness Range — how much the loudness varies (1 = very flat, 20 = very dynamic). Broadcast standard: 7–12 LU"
            />
          </div>
        </Card>
      )}
    </div>
  );
};
