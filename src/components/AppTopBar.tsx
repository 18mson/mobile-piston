'use client';

import { getUserInitials } from './GameAppHelpers';

export default function AppTopBar({
  hidden,
  authUsername,
  playerName,
  trackName,
  audioMuted,
  isFullscreen,
  onOpenAuth,
  onLogout,
  onToggleMute,
  onToggleFullscreen,
  onOpenControls,
}: {
  hidden: boolean;
  authUsername: string | null;
  playerName: string;
  trackName: string;
  audioMuted: boolean;
  isFullscreen: boolean;
  onOpenAuth: () => void;
  onLogout: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onOpenControls: () => void;
}) {
  return (
    <header className="topbar" hidden={hidden}>
      <div className="topbar-left">
        <div
          className="brand-lockup"
          aria-label={authUsername ? `Masuk sebagai @${authUsername}` : `Bermain sebagai ${playerName}`}
        >
          <span className="brand-mark" aria-hidden="true">
            {getUserInitials(authUsername ?? playerName)}
          </span>
          <span className="brand-copy">
            <strong>{authUsername ? `@${authUsername}` : playerName}</strong>
            <small>{trackName}</small>
          </span>
        </div>
        {authUsername ? (
          <button
            className="btn btn-quiet btn-small btn-icon-only"
            type="button"
            onClick={onLogout}
            aria-label="Keluar"
            title="Keluar"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 17l5-5-5-5M21 12H9"
                stroke="currentColor"
                strokeWidth="2.1"
                fill="none"
                strokeLinecap="square"
                strokeLinejoin="miter"
              />
            </svg>
          </button>
        ) : (
          <button
            className="btn btn-small topbar-auth-btn"
            type="button"
            onClick={onOpenAuth}
            title="Progres tersimpan di browser ini. Ketuk untuk Masuk atau Daftar."
          >
            Masuk
          </button>
        )}
      </div>
      <div className="topbar-actions">
        <button
          className="btn btn-quiet btn-small btn-icon-only"
          type="button"
          onClick={onToggleMute}
          aria-label={audioMuted ? 'Nyalakan suara' : 'Matikan suara'}
          title={audioMuted ? 'Suara mati' : 'Suara nyala'}
        >
          {audioMuted ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 5L6 9H2V15H6L11 19V5Z" fill="currentColor" />
              <path d="M22 9L16 15M16 9L22 15" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 5L6 9H2V15H6L11 19V5Z" fill="currentColor" />
              <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.5 6C21 8.5 21 15.5 18.5 18" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
            </svg>
          )}
        </button>
        <button
          className="btn btn-quiet btn-small btn-icon-only"
          type="button"
          onClick={onToggleFullscreen}
          aria-label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
          title={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {isFullscreen ? (
              <path d="M9 4V9H4M15 4V9H20M9 20V15H4M15 20V15H20" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
            ) : (
              <path d="M4 9V4H9M20 9V4H15M4 15V20H9M20 15V20H15" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="square" />
            )}
          </svg>
        </button>
        <button
          className="btn btn-quiet btn-small btn-icon-only"
          type="button"
          onClick={onOpenControls}
          aria-label="Pengaturan dan kontrol"
          title="Pengaturan & Kontrol"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="2" fill="none" />
            <path
              d="M12 2.5v2.3M12 19.2v2.3M4.93 4.93l1.63 1.63M17.44 17.44l1.63 1.63M2.5 12h2.3M19.2 12h2.3M4.93 19.07l1.63-1.63M17.44 6.56l1.63-1.63"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="square"
            />
          </svg>
        </button>
      </div>
    </header>
  );
}
