import React, { useCallback, useState } from 'react';
import { StrandbeestCanvas, type TelemetryData } from './components/StrandbeestCanvas';
import { ControlPill } from './components/ControlPill';

export const App: React.FC = () => {
  const [isPlaying, setIsPlaying] = useState(true);
  const [windSpeed, setWindSpeed] = useState(7.5);
  const [mechanismMode, setMechanismMode] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryData>({
    walkSpeed: 0,
    crankRpm: 0,
  });

  const handleTelemetry = useCallback((data: TelemetryData) => {
    setTelemetry(data);
  }, []);

  return (
    <main className="app-shell">
      <StrandbeestCanvas
        isPlaying={isPlaying}
        windSpeed={windSpeed}
        mechanismMode={mechanismMode}
        soundEnabled={soundEnabled}
        onTelemetryUpdate={handleTelemetry}
      />
      <ControlPill
        isPlaying={isPlaying}
        onTogglePlay={() => setIsPlaying((prev) => !prev)}
        windSpeed={windSpeed}
        onWindSpeedChange={setWindSpeed}
        mechanismMode={mechanismMode}
        onToggleMechanism={() => setMechanismMode((prev) => !prev)}
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((prev) => !prev)}
        telemetry={telemetry}
      />
    </main>
  );
};

export default App;
