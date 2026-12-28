/**
 * LocationPicker — forecast point + alert county coverage.
 *
 * Replaces the raw latitude/longitude inputs in the weather settings modal.
 *
 * WHY the forecast is a single point but alerts span counties: NWS area-level
 * forecast products return prose only (`name` + `detailedForecast`), with none
 * of the structured fields the script composer's rules run on. Alerts have no
 * such limitation, and a listening area spans counties — so the map does two
 * jobs at once, with an explicit mode switch so a click never means two things.
 */
import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Button, Input } from "../";
import { useTheme } from "../../theme";
import { toggleCounty, statesOf } from "./countySelection";
import { defaultAreaNounFor, formatAreaList } from "../../../shared/weatherAreaNames";
import type { AlertCounty } from "../../../shared/weatherTypes";

interface LocationPatch {
  latitude: number;
  longitude: number;
  forecastUrl: string;
  alertCounties: AlertCounty[];
  areaNoun: string;
}

interface LocationPickerProps {
  latitude: number;
  longitude: number;
  forecastUrl: string;
  alertCounties: AlertCounty[];
  areaNoun: string;
  onChange: (patch: Partial<LocationPatch>) => void;
}

type Mode = "map" | "coords";
/** What a map click means. Kept explicit so one click never does two things. */
type ClickAction = "county" | "point";

export const LocationPicker: React.FC<LocationPickerProps> = ({
  latitude,
  longitude,
  forecastUrl,
  alertCounties,
  areaNoun,
  onChange,
}) => {
  const { colors, tokens } = useTheme();

  const [mode, setMode] = useState<Mode>("map");
  const [clickAction, setClickAction] = useState<ClickAction>("county");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tilesBlocked, setTilesBlocked] = useState(false);
  /** True only while a pan is in progress, so the cursor can show `grabbing`. */
  const [dragging, setDragging] = useState(false);

  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  /** zoneId → drawn polygon, so deselecting removes exactly one layer. */
  const layersRef = useRef<Map<string, L.Layer>>(new Map());
  /** Latest props for use inside Leaflet handlers, which close over stale
   *  values otherwise (the map is initialized once and never re-bound). */
  const stateRef = useRef({ clickAction, alertCounties, areaNoun });
  stateRef.current = { clickAction, alertCounties, areaNoun };
  /** Set once the user edits the noun by hand — auto-defaulting then stops
   *  overwriting their wording on the next county change. */
  const nounTouched = useRef(false);

  // ── Map lifecycle ─────────────────────────────────────────────────────────
  // Initialize exactly once. Re-running this would leak handlers and throw
  // "Map container is already initialized".
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [latitude, longitude],
      zoom: 9,
      // The scroll wheel belongs to the modal's scroll container, not the map.
      scrollWheelZoom: false,
    });
    mapRef.current = map;

    const tiles = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 12,
      attribution: "&copy; OpenStreetMap contributors",
    });
    // Degrade, never break: a firewalled station keeps county outlines and the
    // marker, which is enough to work the picker.
    tiles.once("tileerror", () => {
      map.removeLayer(tiles);
      setTilesBlocked(true);
    });
    tiles.addTo(map);

    markerRef.current = L.marker([latitude, longitude], {
      // WHY divIcon: Leaflet's default marker loads PNGs by relative URL, which
      // breaks under electron-vite bundling. Inline HTML sidesteps assets.
      icon: L.divIcon({
        className: "",
        html: `<div style="width:16px;height:16px;border-radius:50%;
                 background:${colors.accent.primary};
                 border:3px solid ${colors.background.primary};
                 box-shadow:0 0 0 1px ${colors.ink.medium};"></div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
    }).addTo(map);

    map.on("click", (e: L.LeafletMouseEvent) => {
      void handleMapClick(e.latlng.lat, e.latlng.lng);
    });
    map.on("dragstart", () => setDragging(true));
    map.on("dragend", () => setDragging(false));

    // Capture the layer map now rather than reading the ref at teardown —
    // map.remove() drops the layers anyway, so this only clears our bookkeeping.
    const layers = layersRef.current;
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      layers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the marker in step with values typed in Coordinates mode.
  useEffect(() => {
    markerRef.current?.setLatLng([latitude, longitude]);
  }, [latitude, longitude]);

  // Leaflet measures the container on init; in a modal it is often still
  // hidden or mid-transition then, leaving a grey half-drawn map until a
  // resize. Re-measuring on mode switch fixes that.
  useEffect(() => {
    if (mode === "map") setTimeout(() => mapRef.current?.invalidateSize(), 0);
  }, [mode]);

  // Cursor should advertise what a click DOES here, not that the map pans.
  // Leaflet's default is `grab` (.leaflet-grab), which reads as "drag me" when
  // the primary interaction is clicking to select.
  //
  // Point mode uses Leaflet's own `leaflet-crosshair` class rather than an
  // inline style, because that rule also covers `.leaflet-interactive` — an
  // inline style on the container would not, so the crosshair would flip back
  // to `pointer` every time the mouse crossed a shaded county.
  //
  // County mode sets the cursor inline, which beats `.leaflet-grab`. That also
  // suppresses Leaflet's own `.leaflet-dragging` feedback, so panning is
  // restored explicitly here rather than left broken.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const crosshair = clickAction === "point" && !dragging;
    el.classList.toggle("leaflet-crosshair", crosshair);
    // "" hands control back to the class rule; anything else overrides it.
    el.style.cursor = dragging ? "grabbing" : crosshair ? "" : "pointer";
  }, [clickAction, dragging]);

  // Draw/undraw county shading to match the selection.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layers = layersRef.current;

    for (const [zoneId, layer] of layers) {
      if (!alertCounties.some((c) => c.zoneId === zoneId)) {
        map.removeLayer(layer);
        layers.delete(zoneId);
      }
    }

    for (const county of alertCounties) {
      if (layers.has(county.zoneId)) continue;
      // Claim the slot before awaiting so a double-click cannot draw twice.
      layers.set(county.zoneId, L.layerGroup().addTo(map));
      void (async () => {
        try {
          const res = await window.bridgeApi.weatherCountyGeometry(county.zoneId);
          if (!res.success || !res.data || !mapRef.current) return;
          const shape = L.geoJSON(
            { type: "Feature", geometry: res.data, properties: {} } as never,
            {
              style: {
                color: colors.accent.primary,
                weight: 2,
                fillColor: colors.accent.primary,
                fillOpacity: 0.2,
              },
            }
          );
          shape.bindTooltip(county.name);
          const placeholder = layers.get(county.zoneId);
          if (placeholder) mapRef.current.removeLayer(placeholder);
          shape.addTo(mapRef.current);
          layers.set(county.zoneId, shape);
        } catch {
          layers.delete(county.zoneId); // let a later render retry
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alertCounties]);

  // ── Actions ───────────────────────────────────────────────────────────────

  /** Recompute the area noun for a new selection unless the user edited it. */
  const nounFor = (counties: AlertCounty[]): string =>
    nounTouched.current ? areaNoun : defaultAreaNounFor(statesOf(counties));

  const setPoint = async (lat: number, lon: number) => {
    setBusy(true);
    setError(null);
    const patch: Partial<LocationPatch> = { latitude: lat, longitude: lon };
    try {
      const res = await window.bridgeApi.weatherResolveGridpoint(lat, lon);
      if (res.success && res.data) patch.forecastUrl = res.data;
      else setError(res.error || "Could not resolve the forecast gridpoint.");

      // Seed coverage with the home county so alerts work without a second
      // step for the common single-county station.
      if (stateRef.current.alertCounties.length === 0) {
        const c = await window.bridgeApi.weatherResolveCounty(lat, lon);
        if (c.success && c.data) {
          patch.alertCounties = [c.data];
          patch.areaNoun = nounFor([c.data]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      onChange(patch);
      setBusy(false);
    }
  };

  const handleMapClick = async (lat: number, lon: number) => {
    if (stateRef.current.clickAction === "point") {
      await setPoint(lat, lon);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await window.bridgeApi.weatherResolveCounty(lat, lon);
      if (!res.success || !res.data) {
        setError(res.error || "No county found at that spot.");
        return;
      }
      const next = toggleCounty(stateRef.current.alertCounties, res.data);
      onChange({ alertCounties: next, areaNoun: nounFor(next) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeCounty = (county: AlertCounty) => {
    const next = toggleCounty(alertCounties, county);
    onChange({ alertCounties: next, areaNoun: nounFor(next) });
  };

  // ── Styles ────────────────────────────────────────────────────────────────
  const mapStyle: React.CSSProperties = {
    height: "300px",
    width: "100%",
    borderRadius: tokens.borderRadius.md,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    // Leaflet panes stack above modal chrome without this.
    zIndex: 0,
  };

  const chipStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: `2px ${tokens.spacing.sm}`,
    borderRadius: tokens.borderRadius.sm,
    backgroundColor: colors.background.tertiary,
    border: `${tokens.brushStroke.thin} solid ${colors.ink.faint}`,
    fontSize: "13px",
    color: colors.ink.dark,
  };

  const noteStyle: React.CSSProperties = {
    fontSize: "12px",
    color: colors.ink.medium,
    marginTop: tokens.spacing.xs,
  };

  const errorStyle: React.CSSProperties = {
    fontSize: "12px",
    color: colors.semantic.error,
    marginTop: tokens.spacing.xs,
  };

  const previewNames = alertCounties.slice(0, 2).map((c) => c.name);

  return (
    <div>
      {/* Mode switch — coordinates are a first-class path, not a fallback. */}
      <div style={{ display: "flex", gap: tokens.spacing.xs, marginBottom: tokens.spacing.sm }}>
        <Button
          variant={mode === "map" ? "primary" : "ghost"}
          size="sm"
          onClick={() => setMode("map")}
        >
          Map
        </Button>
        <Button
          variant={mode === "coords" ? "primary" : "ghost"}
          size="sm"
          onClick={() => setMode("coords")}
        >
          Coordinates
        </Button>
      </div>

      {/* The map stays mounted in both modes: Leaflet cannot measure a
          container that was never laid out, and remounting loses tile cache. */}
      <div style={{ display: mode === "map" ? "block" : "none" }}>
        <div style={{ display: "flex", gap: tokens.spacing.xs, marginBottom: tokens.spacing.xs }}>
          <Button
            variant={clickAction === "county" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setClickAction("county")}
          >
            Add/remove counties
          </Button>
          <Button
            variant={clickAction === "point" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setClickAction("point")}
          >
            Set forecast point
          </Button>
        </div>
        <div ref={containerRef} style={mapStyle} />
        <div style={noteStyle}>
          {clickAction === "county"
            ? "Click a county to add or remove it from alert coverage."
            : "Click the map to move the forecast point."}
          {busy && " Working…"}
        </div>
        {tilesBlocked && (
          <div style={noteStyle}>
            Map tiles could not be loaded (offline or blocked). County shapes and the forecast point
            still work, or switch to Coordinates.
          </div>
        )}
      </div>

      {mode === "coords" && (
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: tokens.spacing.sm }}>
            <Input
              label="Latitude"
              type="number"
              step="0.0001"
              value={latitude}
              onChange={(e) => onChange({ latitude: parseFloat(e.target.value) || 0 })}
            />
            <Input
              label="Longitude"
              type="number"
              step="0.0001"
              value={longitude}
              onChange={(e) => onChange({ longitude: parseFloat(e.target.value) || 0 })}
            />
          </div>
          <div style={{ marginTop: tokens.spacing.sm }}>
            <Button
              variant="secondary"
              size="sm"
              loading={busy}
              onClick={() => void setPoint(latitude, longitude)}
            >
              Resolve gridpoint
            </Button>
          </div>
        </div>
      )}

      {error && <div style={errorStyle}>{error}</div>}

      <div style={{ marginTop: tokens.spacing.sm }}>
        <Input label="Forecast URL" value={forecastUrl} readOnly />
      </div>

      {/* Chips keep the feature reachable by keyboard and screen reader —
          the map alone would strand those users. */}
      <div style={{ marginTop: tokens.spacing.md }}>
        <div style={{ fontSize: "13px", color: colors.ink.dark, marginBottom: tokens.spacing.xs }}>
          Alert coverage ({alertCounties.length})
        </div>
        {alertCounties.length === 0 ? (
          <div style={noteStyle}>
            No counties selected — alerts fall back to the forecast point only.
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: tokens.spacing.xs }}>
            {alertCounties.map((c) => (
              <span key={c.zoneId} style={chipStyle}>
                {c.name}
                <button
                  type="button"
                  onClick={() => removeCounty(c)}
                  aria-label={`Remove ${c.name}`}
                  style={{
                    border: "none",
                    background: "none",
                    cursor: "pointer",
                    color: colors.ink.medium,
                    fontSize: "14px",
                    lineHeight: 1,
                    padding: 0,
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {alertCounties.length > 0 && (
        <div style={{ marginTop: tokens.spacing.md }}>
          <Input
            label="Spoken area word"
            value={areaNoun}
            placeholder="(none — reads a bare list)"
            onChange={(e) => {
              nounTouched.current = true;
              onChange({ areaNoun: e.target.value });
            }}
            helperText="NWS zone names are not all counties — Louisiana has parishes, Alaska boroughs, Puerto Rico municipios. Clear this to read a bare list."
          />
          {/* Hearing the sentence beats discovering its phrasing during a
              warning. Renders through the same helper the composer uses. */}
          <div style={{ ...noteStyle, marginTop: tokens.spacing.sm }}>
            <strong>On air, a partial-coverage alert reads:</strong>
            <div style={{ marginTop: "2px", color: colors.ink.dark }}>
              {`A Flood Warning is in effect for ${formatAreaList(previewNames, areaNoun)} until 8 PM this evening.`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
