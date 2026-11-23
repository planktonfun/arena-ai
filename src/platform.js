// ============================================================
// platform.js — what the game needs to know about where it runs.
//
// Locally the game is a plain web page (node server.js). On Astrocade it runs
// in a sandboxed 720×1280 iframe: no localStorage, nothing loaded from outside
// the platform's CDN, and a `lib` global for saves, the leaderboard and the
// phone's vibration motor. src/astrocade/entry.js turns `astrocade` on before
// the game boots; locally every hook below does nothing.
// ============================================================

export const platform = {
  astrocade: false,
  mode: 'play',          // 'play' | 'edit' (Astrocade's editor shows the title only)
};

/** vibrate for a physical moment: a shot, a hit, a pickup, a blast */
export function haptic(effect) {
  if (!platform.astrocade) return;
  lib.haptics.play(effect);
}

/**
 * THE END: post the clear time to the leaderboard (seconds, lower ranks
 * higher). Resolves to the player's rank, or null when there is no board,
 * no signed-in player, or no answer within `waitMs`.
 */
export async function submitClearTime(seconds, waitMs = 2500) {
  if (!platform.astrocade) return null;
  const post = (async () => {
    try {
      const res = await lib.addPlayerScoreToLeaderboard(seconds, 5);
      return res?.userRank ?? null;
    } catch (_) { return null; }
  })();
  const timeout = new Promise((r) => setTimeout(() => r(null), waitMs));
  return Promise.race([post, timeout]);
}
