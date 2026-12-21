import React, { useEffect, useState } from 'react';
import Island from './components/Island';
import DesktopPetWindow from './pets/DesktopPetWindow';
import WorkspaceApp from './components/workspace/WorkspaceApp';
import SettingsApp from './components/settings/SettingsApp';
import CompanionApp from './components/companion/CompanionApp';
import CinemaPlayer from './components/cinema/CinemaPlayer';
import CustomBarApp from './components/bar/CustomBarApp';
import { island, isMock } from './lib/bridge';
import { useClickThrough } from './hooks/useClickThrough';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Island render error caught by boundary:', error, errorInfo);
    island?.logLifecycle?.('renderer:error_boundary_caught', {
      error: error?.message,
      componentStack: errorInfo?.componentStack,
    });
    // Ensure transparent window NEVER captures clicks when an error occurs
    island?.setIgnoreMouse?.(true);
  }

  componentDidMount() {
    if (island?.on) {
      this.unsubOpen = island.on('hub:open', () => {
        if (this.state.hasError) {
          this.setState({ hasError: false, error: null });
        }
      });
      this.unsubToggle = island.on('hub:toggle', () => {
        if (this.state.hasError) {
          this.setState({ hasError: false, error: null });
        }
      });
    }
  }

  componentWillUnmount() {
    this.unsubOpen?.();
    this.unsubToggle?.();
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ pointerEvents: 'none', background: 'transparent' }} />
      );
    }
    return this.props.children;
  }
}

function DevBar() {
  const dev = island.dev;
  return (
    <div className="devbar" data-hit>
      <span>Browser preview</span>
      <button type="button" onClick={() => dev.notify({ title: 'Build finished', body: '42 tests passed in 3.1s', app: 'Terminal', kind: 'success' })}>Notify</button>
      <button type="button" onClick={() => dev.notify({ title: 'Deploy failed', body: 'Exit code 1 on step 4', app: 'GitHub', kind: 'error' })}>Error</button>
      <button type="button" onClick={dev.toggleMusic}>Music</button>
      <button type="button" onClick={() => island.scheduler.addTimer({ durationMs: 90000, label: 'Tea' })}>Timer</button>
      <button type="button" onClick={() => island.scheduler.addTimer({ durationMs: 5000, label: 'Quick' })}>5s timer</button>
      <button type="button" onClick={() => dev.ring('alarm')}>Ring alarm</button>
      <button type="button" onClick={() => { window.location.hash = '#workspace'; window.location.reload(); }}>Workspace</button>
      <button type="button" onClick={() => { window.location.hash = '#settings'; window.location.reload(); }}>Settings</button>
      <button type="button" onClick={() => { window.location.hash = ''; window.location.reload(); }}>Island</button>
    </div>
  );
}

export default function App() {
  const hash = window.location.hash || '';
  const isPetWin = hash === '#pet' || hash.startsWith('#pet?');
  const isWorkspaceWin = hash === '#workspace' || hash.startsWith('#workspace?');
  const isSettingsWin = hash === '#settings' || hash.startsWith('#settings?');
  const isCinemaWin = hash === '#cinema' || hash.startsWith('#cinema?');
  const isCompanionWin = hash === '#companion' || hash.startsWith('#companion?');
  const isBarWin = hash === '#bar' || hash.startsWith('#bar?');
  const isBarCcWin = hash === '#bar-cc' || hash.startsWith('#bar-cc?');

  useEffect(() => {
    if (isMock && !isPetWin && !isWorkspaceWin && !isSettingsWin && !isCinemaWin && !isCompanionWin && !isBarWin && !isBarCcWin) {
      document.body.classList.add('mock');
    }
  }, [isPetWin, isWorkspaceWin, isSettingsWin, isCinemaWin, isCompanionWin, isBarWin, isBarCcWin]);

  if (isPetWin) {
    return (
      <ErrorBoundary>
        <DesktopPetWindow />
      </ErrorBoundary>
    );
  }

  if (isWorkspaceWin) {
    return (
      <ErrorBoundary>
        <WorkspaceApp />
      </ErrorBoundary>
    );
  }

  if (isSettingsWin) {
    return (
      <ErrorBoundary>
        <SettingsApp />
      </ErrorBoundary>
    );
  }

  if (isCompanionWin) {
    return (
      <ErrorBoundary>
        <CompanionApp />
      </ErrorBoundary>
    );
  }

  if (isCinemaWin) {
    return (
      <ErrorBoundary>
        <CinemaPlayer />
      </ErrorBoundary>
    );
  }

  if (isBarWin) {
    return (
      <ErrorBoundary>
        <CustomBarApp mode="bar" />
      </ErrorBoundary>
    );
  }

  if (isBarCcWin) {
    return (
      <ErrorBoundary>
        <CustomBarApp mode="cc" />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <IslandApp />
    </ErrorBoundary>
  );
}

function IslandApp() {
  useClickThrough();
  return (
    <>
      <Island />
      {isMock && <DevBar />}
    </>
  );
}
