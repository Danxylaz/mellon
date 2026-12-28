/**
 * YouTube (www.youtube.com), for watching on YouTube's own site rather than in the room's
 * embedded player: a video that refuses embedding, an age restriction (a signed-in viewer
 * is needed), or plain preference. The room's player stays the default.
 *
 * What comes from the generic adapter: the <video> element driven as it is
 * (PlatformPlayer; YouTube is fine with video.currentTime, unlike Netflix) and the tab URL
 * read every second (content.ts), which is enough for this single-page app: a new video
 * means a new URL, even without a reload. YouTube keeps the same <video> element from one
 * video to the next; the change of content id is what counts.
 *
 * What is specific to YouTube:
 *  - content id = the video id (`youtube:ID`, rule in shared/platforms.ts), like the
 *    room's player: a room created with youtu.be/ID, watch?v=ID&t=42 or watch?v=ID&list=…
 *    lands on the same content. Only /watch pages count (no Shorts, no home page);
 *  - the main video is the one in #movie_player, never the previews shown on hover;
 *  - ads play in the SAME <video> element: they are spotted by the player's « ad-showing »
 *    class (the room then waits, as for Netflix).
 *
 * Unlike the other platforms, the tab never joins a room on its own and the lobby panel
 * starts collapsed (see content.ts): people often watch YouTube alone.
 */
import { cleanTitle, PlatformPlayer, urlBased, type Adapter } from './base.ts';

/** Ad playing: YouTube adds these classes to its player for the whole ad. */
const AD_SELECTOR = '#movie_player.ad-showing, #movie_player.ad-interrupting';

export const youtube: Adapter = {
  kind: 'youtube',
  name: 'YouTube',
  matches: (loc) => /^(www\.|m\.)?youtube\.com$/.test(loc.hostname),
  detectVideo() {
    if (location.pathname !== '/watch') return null;
    const v = document.querySelector<HTMLVideoElement>('#movie_player video');
    return v && v.isConnected && v.readyState >= 1 ? v : null;
  },
  createPlayer: (video) => new PlatformPlayer(video, { isAd: () => !!document.querySelector(AD_SELECTOR) }),
  // The shared address rule (shared/platforms.ts): watch?v=ID → youtube:ID.
  ...urlBased('youtube'),
  source(url, tabTitle) {
    // « (3) Title - YouTube »: without the notification count or the site's name.
    return urlBased('youtube').source(url, tabTitle.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*-\s*YouTube$/, ''));
  },
};
