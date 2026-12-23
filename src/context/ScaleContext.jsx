import React, { createContext, useContext, useState, useEffect } from 'react';

const ScaleContext = createContext();

export function ScaleProvider({ children }) {
  const [card, setCard] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [gross, setGross] = useState('');
  const [tare, setTare] = useState('');
  const [nett, setNett] = useState('');
  
  const [isConnected, setIsConnected] = useState(true);
  
  const [signalGo, setSignalGo] = useState(false);
  const [signalStop, setSignalStop] = useState(true);
  const [signalAlert, setSignalAlert] = useState(false);

  // Auto calculate Nett when Gross or Tare changes (higher value - lower value = net)
  useEffect(() => {
    const g = parseFloat(gross) || 0;
    const t = parseFloat(tare) || 0;
    setNett(Math.abs(g - t).toString());
  }, [gross, tare]);

  // Optionally listen to Electron Netron Weight Scale globally
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const valStr = String(data.value);
        if (valStr.includes('Offline')) {
          setIsConnected(false);
        } else {
          setIsConnected(true);
          const numeric = valStr.replace(/[^0-9.-]/g, '');
          if (numeric) {
            setGross(numeric);
          }
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  return (
    <ScaleContext.Provider value={{
      card, setCard,
      vehicle, setVehicle,
      gross, setGross,
      tare, setTare,
      nett, setNett,
      signalGo, setSignalGo,
      signalStop, setSignalStop,
      signalAlert, setSignalAlert,
      isConnected, setIsConnected
    }}>
      {children}
    </ScaleContext.Provider>
  );
}

export function useScale() {
  return useContext(ScaleContext);
}
