// Advent of Strudel on a TV, opened from House Tandem Games (play.housetandem.com, lab #174).
// The hub hands over its phone-pad room in the address fragment. This page becomes the room's
// host, and the phones stay on the hub's phone page: their D-pad moves the focus here, OK
// presses the focused button (a day, Play, Hear the target, Check…), Back goes from a day to
// the calendar and from the calendar back to the games hub, with the phones.
// hub/*.js are identical copies of the hub's own files (test/play-hub.test.mjs checks).
import { takeHandoff, hubFromReferrer, backToGamesUrl, isHubRoom } from './hub/handoff.js';
import { HubHost, COLORS } from './hub/hub-net.js';
import { moveFocus, focusLabel } from './hub/tv-focus.js';

const ROOM = 'strudel.hub.room';
const HUB = 'strudel.hub';

const read = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } };

/**
 * Start the TV side if this tab came from the hub. onBack() handles Back inside the game
 * and returns true, or returns false at the top (the calendar), which goes back to the hub.
 * @param {{onBack: () => boolean, track?: (name: string, props?: object) => void}} opts
 */
export function startHubTv({ onBack, track = () => {} }) {
  const handed = takeHandoff();
  if (handed) {
    write(ROOM, JSON.stringify(handed));
    write(HUB, hubFromReferrer(document.referrer));
  }
  let room = null;
  try { room = JSON.parse(read(ROOM) || 'null'); } catch { /* none */ }
  if (!isHubRoom(room)) return null;
  const hub = read(HUB);

  const games = document.createElement('button');
  games.type = 'button';
  games.className = 'btn';
  games.id = 'hub-games';
  games.textContent = '← Games';
  games.title = 'Back to House Tandem Games, with the phones';
  document.querySelector('header nav')?.prepend(games);
  games.onclick = () => goGames();

  const host = new HubHost(room, {
    onPhones: (list) => list.forEach(hello),
    onNav: (n, a) => nav(a),
  });

  function hello(n) {
    host.send(n, { type: 'hub', phone: n, color: COLORS[n - 1], focus: label() });
  }
  function label() {
    const el = document.activeElement;
    return el && el !== document.body ? focusLabel(el) : 'Advent of Strudel';
  }
  function nav(a) {
    if (a === 'back') {
      if (!onBack()) goGames();
      return;
    }
    document.body.classList.add('tv-nav');
    moveFocus(a, { first: document.querySelector('#calendar:not([hidden]) .tile, #play') });
    for (const n of host.connected()) hello(n);
  }
  function goGames() {
    track('hub_back');
    host.close();
    location.href = backToGamesUrl(room, hub || undefined);
  }

  // Back from a day (or the browser's Back) reopens the page from the cache: take the room again.
  addEventListener('pageshow', (e) => { if (e.persisted) host.connect(); });
  host.connect();
  return host;
}
