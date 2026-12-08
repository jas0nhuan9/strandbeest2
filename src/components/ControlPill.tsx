import React from 'react';
import { Cog, Pause, Play, Volume2, VolumeX, Wind } from 'lucide-react';
import type { TelemetryData } from './StrandbeestCanvas';

interface ControlPillProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  windSpeed: number;
  onWindSpeedChange: (value: number) => void;
  mechanismMode: boolean;
  onToggleMechanism: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  telemetry: TelemetryData;
}

export const ControlPill: React.FC<ControlPillProps> = ({
  isPlaying,
  onTogglePlay,
  windSpeed,
  onWindSpeedChange,
  mechanismMode,
  onToggleMechanism,
  soundEnabled,
  onToggleSound,
  telemetry,
}) => {
  return (
    <div className="control-pill-wrapper">
      {mechanismMode && (
        <div className="mechanism-caption" role="status">
          <span className="caption-dot amber" />
          <span>LEG 1 OF 26</span>
          <span className="caption-sep">·</span>
          <span className="caption-dot cyan" />
          <span>FOOT FLAT FOR 31% OF EACH TURN</span>
        </div>
      )}

      <div className="control-pill" role="region" aria-label="Simulation Controls">
        <button
          type="button"
          className="play-button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
          title={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={15} strokeWidth={2.5} />
          ) : (
            <Play size={15} strokeWidth={2.5} className="play-icon-offset" />
          )}
        </button>

        <div className="pill-divider" />

        <div className="wind-control">
          <Wind size={15} className="wind-icon" />
          <label htmlFor="wind-speed-slider" className="wind-label">
            Wind
          </label>
          <input
            id="wind-speed-slider"
            type="range"
            min={0}
            max={15}
            step={0.1}
            value={windSpeed}
            onChange={(e) => onWindSpeedChange(parseFloat(e.target.value))}
            className="wind-slider"
          />
          <span className="wind-value">{windSpeed.toFixed(1)} m/s</span>
        </div>

        <div className="pill-divider" />

        <div className="telemetry-readout" title="Walking speed and crankshaft speed">
          <span className="telemetry-metric">
            <strong>{telemetry.walkSpeed.toFixed(2)}</strong> m/s
          </span>
          <span className="telemetry-sep">/</span>
          <span className="telemetry-metric">
            <strong>{Math.round(telemetry.crankRpm)}</strong> RPM
          </span>
        </div>

        <div className="pill-divider" />

        <button
          type="button"
          className={`mode-button ${mechanismMode ? 'active-mechanism' : ''}`}
          onClick={onToggleMechanism}
          aria-pressed={mechanismMode}
        >
          <Cog size={14} strokeWidth={2.2} />
          <span>MECHANISM</span>
        </button>

        <button
          type="button"
          className={`mode-button ${soundEnabled ? 'active-sound' : ''}`}
          onClick={onToggleSound}
          aria-pressed={soundEnabled}
        >
          {soundEnabled ? <Volume2 size={14} strokeWidth={2.2} /> : <VolumeX size={14} strokeWidth={2.2} />}
          <span>SOUND</span>
        </button>
      </div>
    </div>
  );
};
