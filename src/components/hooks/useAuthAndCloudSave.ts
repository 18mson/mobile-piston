'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractUsernameFromUser,
  getSupabaseClient,
  signOutAccount,
} from '../../game/auth/supabaseClient';
import { CloudSaveSync } from '../../game/auth/sync';
import type { GameEngine } from '../../game/engine';
import { defaultSave } from '../../game/save';
import { getTrack } from '../../game/track/tracks';
import type { SaveData, SavedCameraMode } from '../../game/types';
import { loadOrCreateGuestName } from '../GameAppHelpers';

export function useAuthAndCloudSave({
  engineRef,
  setCameraMode,
  setAnnouncement,
  onAccountUsername,
  onGuestFallback,
  onPageHideExtra,
  onDisposeExtra,
}: {
  engineRef: React.RefObject<GameEngine | null>;
  setCameraMode: (mode: SavedCameraMode) => void;
  setAnnouncement: (msg: string) => void;
  onAccountUsername: (username: string | null) => void;
  onGuestFallback: () => void;
  onPageHideExtra: () => void;
  onDisposeExtra: () => void;
}) {
  const [save, setSave] = useState<SaveData>(() => defaultSave());
  const saveRef = useRef(save);
  const [authUsername, setAuthUsername] = useState<string | null>(null);
  const authUsernameRef = useRef<string | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  const [storageWarning, setStorageWarning] = useState('');

  const cloudSyncRef = useRef<CloudSaveSync | null>(null);
  if (!cloudSyncRef.current) {
    cloudSyncRef.current = new CloudSaveSync({
      onStorageError: () => {
        setStorageWarning('Penyimpanan lokal browser penuh atau diblokir. Progres lokal mungkin tidak tersimpan.');
      },
      onSyncError: (msg) => {
        setStorageWarning(msg);
      },
    });
  }

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    authUsernameRef.current = authUsername;
  }, [authUsername]);

  const commitSave = useCallback((nextSave: SaveData) => {
    setSave(nextSave);
    saveRef.current = nextSave;
    const ok = cloudSyncRef.current?.saveLocalAndSchedule(nextSave, authUserIdRef.current) ?? true;
    if (ok) {
      setStorageWarning('');
    }
  }, []);

  const applySaveSnapshot = useCallback(
    (nextSave: SaveData) => {
      setSave(nextSave);
      saveRef.current = nextSave;
      if (nextSave.cameraMode) setCameraMode(nextSave.cameraMode);
      engineRef.current?.setMuted(nextSave.audioMuted);
      engineRef.current?.setTrack(getTrack(nextSave.selectedTrackId));
    },
    [engineRef, setCameraMode],
  );

  useEffect(() => {
    const client = getSupabaseClient();
    const sync = cloudSyncRef.current;

    const applyAccountSession = async (user: Parameters<typeof extractUsernameFromUser>[0]) => {
      if (!user) return;
      const username = extractUsernameFromUser(user);
      authUserIdRef.current = user.id;
      setAuthUsername(username);
      onAccountUsername(username);
      if (sync) {
        const merged = await sync.syncOnLogin(user.id);
        applySaveSnapshot(merged);
      }
    };

    let sub: { unsubscribe: () => void } | null = null;
    if (client) {
      void client.auth.getSession().then(({ data }) => {
        if (data.session?.user) {
          void applyAccountSession(data.session.user);
        }
      });
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        if (session?.user) {
          void applyAccountSession(session.user);
        } else if (authUserIdRef.current !== null) {
          authUserIdRef.current = null;
          setAuthUsername(null);
        }
      });
      sub = data.subscription;
    }

    const onOnline = () => {
      void sync?.flushPending();
    };
    const onPageHide = () => {
      void sync?.flushPending();
      onPageHideExtra();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      sub?.unsubscribe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      onDisposeExtra();
      sync?.dispose();
    };
  }, [applySaveSnapshot, onAccountUsername, onDisposeExtra, onPageHideExtra]);

  const handleLogout = useCallback(async () => {
    const currentUserId = authUserIdRef.current;
    if (currentUserId) {
      await cloudSyncRef.current?.flushPending(currentUserId);
    }
    await signOutAccount();
    authUserIdRef.current = null;
    setAuthUsername(null);
    onGuestFallback();
    const guestSave = cloudSyncRef.current?.handleLogout() ?? defaultSave();
    applySaveSnapshot(guestSave);
    setAnnouncement('Keluar dari akun. Bermain sebagai tamu.');
  }, [applySaveSnapshot, onGuestFallback, setAnnouncement]);

  return {
    save,
    setSave,
    saveRef,
    commitSave,
    authUsername,
    authUsernameRef,
    authUserIdRef,
    storageWarning,
    handleLogout,
    ensureGuestName: loadOrCreateGuestName,
  };
}
