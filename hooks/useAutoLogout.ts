
import { useEffect, useRef, useCallback, useState } from 'react';
import { useAppStore } from '../store';
import { addLog } from '../logger';

// 15 Minutes in milliseconds (Security Requirement)
const INACTIVITY_LIMIT = 15 * 60 * 1000;
// 20 Seconds countdown for UI warning
const WARNING_DURATION = 20;
// LocalStorage keys to persist activity & session events across tabs/reloads
const STORAGE_KEY = 'htos_last_active';
const SESSION_EVENT_KEY = 'htos_session_event';

function readLastActive(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLastActive(timestamp: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(timestamp));
  } catch {}
}

function clearLastActive(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export const useAutoLogout = () => {
  const { currentUser, logout } = useAppStore();

  // State for the UI
  const [isWarning, setIsWarning] = useState(false);
  const [timeLeft, setTimeLeft] = useState(WARNING_DURATION);

  // Timers & countdown refs (kept outside state updaters to avoid render-phase side effects)
  const inactivityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const remainingRef = useRef<number>(WARNING_DURATION);
  const loggingOutRef = useRef<boolean>(false);

  const clearTimers = useCallback(() => {
    if (inactivityTimerRef.current) {
      clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
  }, []);

  const performLogout = useCallback(() => {
    if (!currentUser || loggingOutRef.current) return;
    // Offline: signing back in needs the internet, so the idle sign-out waits until the connection returns.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsWarning(false);
      clearTimers();
      writeLastActive(Date.now());
      inactivityTimerRef.current = setTimeout(() => performLogoutRef.current(), INACTIVITY_LIMIT);
      return;
    }
    loggingOutRef.current = true;
    addLog('info', '💤 System: Auto-logout triggered due to inactivity');
    clearTimers();
    clearLastActive();
    setIsWarning(false);
    void logout();
  }, [clearTimers, currentUser, logout]);
  const performLogoutRef = useRef(performLogout);
  performLogoutRef.current = performLogout;

  const scheduleInactivityTimer = useCallback((delayMs: number) => {
    clearTimers();
    if (!currentUser) return;
    const safeDelay = Math.max(1000, delayMs);
    inactivityTimerRef.current = setTimeout(() => {
      // Re-check shared activity timestamp before warning in case another tab is active
      const lastActive = readLastActive();
      if (lastActive !== null) {
        const elapsed = Date.now() - lastActive;
        if (elapsed < INACTIVITY_LIMIT) {
          scheduleInactivityTimer(INACTIVITY_LIMIT - elapsed);
          return;
        }
      }

      remainingRef.current = WARNING_DURATION;
      setIsWarning(true);
      setTimeLeft(WARNING_DURATION);

      countdownIntervalRef.current = setInterval(() => {
        // If another tab recorded activity while warning was open, cancel warning
        const latest = readLastActive();
        if (latest !== null && Date.now() - latest < INACTIVITY_LIMIT) {
          setIsWarning(false);
          setTimeLeft(WARNING_DURATION);
          scheduleInactivityTimer(INACTIVITY_LIMIT - (Date.now() - latest));
          return;
        }

        const next = remainingRef.current - 1;
        remainingRef.current = Math.max(0, next);
        setTimeLeft(remainingRef.current);
        if (next <= 0) {
          performLogout();
        }
      }, 1000);
    }, safeDelay);
  }, [clearTimers, currentUser, performLogout]);

  // Called by user interaction (mouse/key) OR button click
  const resetSession = useCallback((persist = true) => {
    setIsWarning(false);
    setTimeLeft(WARNING_DURATION);
    remainingRef.current = WARNING_DURATION;

    if (persist) {
      writeLastActive(Date.now());
    }

    if (currentUser) {
      scheduleInactivityTimer(INACTIVITY_LIMIT);
    } else {
      clearTimers();
    }
  }, [clearTimers, currentUser, scheduleInactivityTimer]);

  // 1. Initial Load Check & cross-tab sync
  useEffect(() => {
    if (!currentUser) {
      clearTimers();
      setIsWarning(false);
      loggingOutRef.current = false;
      return;
    }

    loggingOutRef.current = false;
    const lastActive = readLastActive();
    if (lastActive !== null) {
      const elapsed = Date.now() - lastActive;
      if (elapsed > INACTIVITY_LIMIT) {
        performLogout();
        return;
      }
    }

    resetSession(true);

    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'click'];
    let lastResetTimestamp = Date.now();

    const onUserActivity = () => {
      const now = Date.now();
      if (now - lastResetTimestamp > 5000) {
        resetSession(true);
        lastResetTimestamp = now;
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_EVENT_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue);
          if (parsed?.type === 'logout') {
            performLogout();
          }
        } catch {}
        return;
      }
      if (event.key === STORAGE_KEY && event.newValue) {
        const parsed = parseInt(event.newValue, 10);
        if (Number.isFinite(parsed)) {
          const remaining = INACTIVITY_LIMIT - (Date.now() - parsed);
          if (remaining > 0) {
            setIsWarning(false);
            setTimeLeft(WARNING_DURATION);
            remainingRef.current = WARNING_DURATION;
            scheduleInactivityTimer(remaining);
          }
        }
      }
    };

    events.forEach(event => window.addEventListener(event, onUserActivity));
    window.addEventListener('storage', onStorage);

    return () => {
      clearTimers();
      events.forEach(event => window.removeEventListener(event, onUserActivity));
      window.removeEventListener('storage', onStorage);
    };
  }, [clearTimers, currentUser, performLogout, resetSession, scheduleInactivityTimer]);

  return {
    isWarning,
    timeLeft,
    keepAlive: () => resetSession(true),
    logoutNow: performLogout
  };
};
