import type { AudioPlayer } from 'expo-audio';

export function audioCapabilities(platform: string, executionEnvironment: string) {
  // Android Expo Go is a prebuilt host, not our app's AudioControlsService.
  const androidExpoGo = platform === 'android' && executionEnvironment === 'storeClient';
  return { backgroundPlayback: !androidExpoGo, lockScreenControls: !androidExpoGo };
}

export function createLockScreenControls(player: Pick<AudioPlayer, 'setActiveForLockScreen' | 'clearLockScreenControls'>, enabled: boolean) {
  let available = enabled;
  return {
    activate(metadata: Parameters<AudioPlayer['setActiveForLockScreen']>[1]) {
      if (!available) return;
      try { player.setActiveForLockScreen(true, metadata, { showSeekBackward: true, showSeekForward: true }); }
      catch { available = false; } // Optional OS controls must not abort playback.
    },
    clear() {
      if (!available) return;
      try { player.clearLockScreenControls(); }
      catch { available = false; }
    },
  };
}
