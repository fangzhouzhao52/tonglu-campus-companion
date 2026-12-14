import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiscoveryPoint } from './types';

export type GeolocationStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';

export type GeolocationState = {
  status: GeolocationStatus;
  origin: DiscoveryPoint | null;
  error: string;
  request: () => void;
};

function environmentProblem() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return '当前环境无法获取定位，可手动选择起点。';
  if (!window.isSecureContext) return '浏览器只在 https 或 localhost 下允许定位，请用安全地址打开页面，或手动选择起点。';
  if (!('geolocation' in navigator)) return '当前浏览器不支持定位，可手动选择起点。';
  return '';
}

function describeFailure(code: number) {
  if (code === 1) return '已拒绝定位，可手动选择起点';
  if (code === 2) return '暂时无法获取位置（可能信号较弱），可重试或手动选择起点。';
  if (code === 3) return '定位超时，可重试或手动选择起点。';
  return '无法获取当前位置，请重试或手动选择起点。';
}

export function useGeolocation(): GeolocationState {
  const initialProblem = environmentProblem();
  const [status, setStatus] = useState<GeolocationStatus>(initialProblem ? 'unavailable' : 'idle');
  const [origin, setOrigin] = useState<DiscoveryPoint | null>(null);
  const [error, setError] = useState(initialProblem);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const request = useCallback(() => {
    const problem = environmentProblem();
    if (problem) {
      setStatus('unavailable');
      setError(problem);
      return;
    }
    setStatus('locating');
    setError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!aliveRef.current) return;
        const lng = position.coords.longitude;
        const lat = position.coords.latitude;
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || (lng === 0 && lat === 0)) {
          setStatus('unavailable');
          setError('定位返回的坐标无效，请重试或手动选择起点。');
          return;
        }
        setOrigin({ lng, lat });
        setStatus('granted');
        setError('');
      },
      (geoError) => {
        if (!aliveRef.current) return;
        setStatus(geoError.code === 1 ? 'denied' : 'unavailable');
        setError(describeFailure(geoError.code));
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  }, []);

  return { status, origin, error, request };
}
