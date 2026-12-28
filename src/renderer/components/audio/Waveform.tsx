/**
 * Waveform Component - Audio visualization with trim regions.
 * Uses wavesurfer.js for precise audio rendering.
 */
import React, { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { Region } from "wavesurfer.js/dist/plugins/regions.js";
import { useTheme } from "../../theme";
import { Input } from "../ui/Input";
import { Button } from "../ui/Button";

interface TrimRegion {
  start: number;
  end: number;
}

interface WaveformProps {
  audioFile?: string;
  trimRegion: TrimRegion;
  onTrimChange: (region: TrimRegion) => void;
  onFileSelect?: (path: string) => void;
  duration?: number;
}

export const Waveform: React.FC<WaveformProps> = ({
  audioFile,
  trimRegion,
  onTrimChange,
  onFileSelect,
  duration = 0,
}) => {
  const { colors, tokens } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);

  // Helper to convert hex to rgba for regions
  const hexToRgba = (hex: string, alpha: number) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  const wavesurferRef = useRef<WaveSurfer | null>(null);
  const regionsPluginRef = useRef<RegionsPlugin | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  /* State for Zoom level. 0 = fit to screen. > 0 = px per sec */
  const [zoom, setZoom] = useState(0);

  const containerStyle: React.CSSProperties = {
    display: "flex", // Keep flex to organize rows
    flexDirection: "column",
    gap: "16px",
    width: "100%", // Ensure full width
  };

  const waveformAreaStyle: React.CSSProperties = {
    height: "160px", // Increased height slightly
    backgroundColor: colors.background.tertiary,
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    position: "relative",
    overflow: "hidden", // Important so zoom works with scroll
    display: "flex",
    flexDirection: "column",
  };

  const placeholderStyle: React.CSSProperties = {
    color: colors.ink.medium,
    fontSize: tokens.fontSize.sm,
    textAlign: "center",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: "12px",
    flex: 1,
  };

  const trimControlsStyle: React.CSSProperties = {
    display: "flex",
    gap: "16px",
    alignItems: "flex-end",
  };

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  // Initialize WaveSurfer
  useEffect(() => {
    if (!containerRef.current || !audioFile) return;

    // Reset error state immediately when file changes
    setLoadError(null);

    // Create regions plugin
    const wsRegions = RegionsPlugin.create();
    regionsPluginRef.current = wsRegions;

    // Initialize WaveSurfer
    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: colors.ink.faint,
      progressColor: colors.accent.primary,
      cursorColor: colors.ink.darkest,
      height: 120, // Waveform height
      normalize: true,
      minPxPerSec: 0, // Default to fit
      fillParent: true, // Ensure it fills the container
      plugins: [wsRegions],
      interact: false, // Disable interaction except on regions? No, we want seek.
    });

    wavesurferRef.current = ws;

    // Load audio file using Bridge API to bypass file:// fetch restrictions
    const loadAudio = async () => {
      try {
        console.log("Loading reference audio via Bridge:", audioFile);
        const response = await window.bridgeApi.readAudioFile(audioFile);

        if (!response.success || !response.data) {
          throw new Error(response.error || "Failed to read file");
        }

        const base64Data = response.data.data;
        if (!base64Data) throw new Error("No data received");

        const byteCharacters = atob(base64Data);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: response.data.mimeType || "audio/mpeg" });
        const blobUrl = URL.createObjectURL(blob);

        await ws.load(blobUrl);

        // Cleanup blob URL handled by browser GC/refresh usually, but explicitly:
        // (Skipped for simplicity in this effect closure)
      } catch (err) {
        console.error("WaveSurfer load error:", err);
        setLoadError(`Failed to load: ${err instanceof Error ? err.message : String(err)}`);
      }
    };

    loadAudio();

    ws.on("ready", () => {
      // Add trim region
      const start = trimRegion.start;
      const end = trimRegion.end > 0 ? trimRegion.end : ws.getDuration();

      wsRegions.clearRegions();
      wsRegions.addRegion({
        start: start,
        end: end,
        color: hexToRgba(colors.accent.primary, 0.2),
        drag: true,
        resize: true,
      });

      // Initial zoom setting
      ws.zoom(zoom);
    });

    ws.on("play", () => setIsPlaying(true));
    ws.on("pause", () => setIsPlaying(false));
    ws.on("finish", () => {
      setIsPlaying(false);
      // Loop if region active?
      // For now, just stop.
    });

    // Handle region updates
    wsRegions.on("region-updated", (region: Region) => {
      onTrimChange({
        start: region.start,
        end: region.end,
      });
    });

    // Use audioprocess to check playhead position against region end
    // This is more reliable than region-out for stopping exactly at the end
    const onAudioProcess = () => {
      // Use ws.isPlaying() directly instead of React state to avoid stale closure
      if (!ws.isPlaying()) return;

      const currentTime = ws.getCurrentTime();
      const regions = wsRegions.getRegions();

      if (regions.length > 0) {
        const region = regions[0];
        // If we've passed the end, pause and seek to start
        if (currentTime >= region.end) {
          console.log("Region end reached. Stopping.", { currentTime, end: region.end });
          ws.pause();
          ws.setTime(region.start);
        }
      }
    };

    ws.on("audioprocess", onAudioProcess);

    // Also listen to seeking to ensure we stay in bounds if dragging?
    // Maybe not strictly needed if we just want playback control.

    return () => {
      ws.un("audioprocess", onAudioProcess);
      ws.destroy();
    };
  }, [audioFile]); // Re-init if file changes

  // Update zoom when state changes
  useEffect(() => {
    // Check if ready (duration > 0) to avoid "No audio loaded" error
    const ws = wavesurferRef.current;
    if (ws && ws.getDuration() > 0) {
      ws.zoom(zoom);
    }
  }, [zoom]);

  // Update region when props change (if not dragging)
  useEffect(() => {
    const ws = wavesurferRef.current;
    const regions = regionsPluginRef.current;

    if (ws && regions) {
      const existingRegions = regions.getRegions();
      if (existingRegions.length > 0) {
        const region = existingRegions[0];
        // Only update if significantly different to avoid loop
        if (
          Math.abs(region.start - trimRegion.start) > 0.1 ||
          Math.abs(region.end - trimRegion.end) > 0.1
        ) {
          // Removing and re-adding is sometimes safer than setOptions for full sync
          // But setOptions should work.
          region.setOptions({
            start: trimRegion.start,
            end: trimRegion.end,
          });
        }
      } else if (ws.getDuration() > 0) {
        // If no region but we have data, add it
        regions.addRegion({
          start: trimRegion.start,
          end: trimRegion.end > 0 ? trimRegion.end : ws.getDuration(),
          color: hexToRgba(colors.accent.primary, 0.2),
          drag: true,
          resize: true,
        });
      }
    }
  }, [trimRegion.start, trimRegion.end]);

  const handlePlayPause = () => {
    const ws = wavesurferRef.current;
    if (!ws) return;

    if (ws.isPlaying()) {
      ws.pause();
    } else {
      // If we have a region, play that region
      const regions = regionsPluginRef.current?.getRegions();
      if (regions && regions.length > 0) {
        regions[0].play();
      } else {
        ws.play();
      }
    }
  };

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(prev + 50, 500)); // Max 500px/sec
  };

  const handleZoomOut = () => {
    setZoom((prev) => Math.max(prev - 50, 0)); // Min 0 (fit)
  };

  const handleSelectFile = async () => {
    try {
      const result = await window.bridgeApi.openFile({
        title: "Select Audio File",
        filters: [{ name: "Audio Files", extensions: ["wav", "mp3", "flac", "ogg"] }],
      });

      if (result.success && result.data) {
        console.log("Selected audio:", result.data);
        onFileSelect?.(result.data);
      }
    } catch (err) {
      console.error("Failed to select file:", err);
    }
  };

  return (
    <div style={containerStyle}>
      <div style={waveformAreaStyle}>
        {!audioFile || loadError ? (
          <div style={placeholderStyle}>
            <p>{loadError || "No audio file loaded"}</p>
            <Button variant="secondary" size="sm" onClick={handleSelectFile}>
              Select Reference Audio
            </Button>
          </div>
        ) : (
          <>
            <div
              ref={containerRef}
              style={{
                flex: 1,
                width: "100%",
                overflowY: "hidden",
              }}
            />

            {/* Overlay Controls */}
            <div
              style={{
                position: "absolute",
                bottom: "10px",
                left: "10px",
                zIndex: 10,
                display: "flex",
                gap: "8px",
                backgroundColor: "rgba(0,0,0,0.5)",
                padding: "4px",
                borderRadius: "2px",
              }}
            >
              <Button size="sm" onClick={handlePlayPause}>
                {isPlaying ? "Pause" : "Play Region"}
              </Button>
            </div>

            <div
              style={{
                position: "absolute",
                bottom: "10px",
                right: "10px",
                zIndex: 10,
                display: "flex",
                gap: "8px",
                backgroundColor: "rgba(0,0,0,0.5)",
                padding: "4px",
                borderRadius: "2px",
              }}
            >
              <Button size="sm" variant="secondary" onClick={handleZoomOut} disabled={zoom <= 0}>
                -
              </Button>
              <span
                style={{
                  color: "white",
                  fontSize: "12px",
                  alignSelf: "center",
                  minWidth: "30px",
                  textAlign: "center",
                }}
              >
                {zoom === 0 ? "Fit" : `${zoom}px`}
              </span>
              <Button size="sm" variant="secondary" onClick={handleZoomIn}>
                +
              </Button>
            </div>
          </>
        )}
      </div>

      <div style={trimControlsStyle}>
        <div style={{ flex: 1 }}>
          <Input
            label="Trim Start (seconds)"
            type="number"
            min={0}
            step={0.1}
            value={trimRegion.start}
            onChange={(e) =>
              onTrimChange({
                ...trimRegion,
                start: parseFloat(e.target.value) || 0,
              })
            }
          />
        </div>
        <div style={{ flex: 1 }}>
          <Input
            label="Trim End (seconds)"
            type="number"
            min={0}
            step={0.1}
            value={trimRegion.end}
            onChange={(e) =>
              onTrimChange({
                ...trimRegion,
                end: parseFloat(e.target.value) || 0,
              })
            }
            helperText={duration > 0 ? `Duration: ${formatTime(duration)}` : undefined}
          />
        </div>
      </div>
    </div>
  );
};
