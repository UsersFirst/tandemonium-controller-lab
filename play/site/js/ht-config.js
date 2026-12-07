// House Tandem analytics for the games hub: the same PostHog project as housetandem.com and the
// lab, cookieless, through e.housetandem.com. The loader (js/ht-analytics.js) is copied from
// web/js at build time; this file only names the hub and keeps room keys out of events.
(function () {
  'use strict';
  var phone = /\/phone(\.html)?$/.test(location.pathname);
  // Phone and hand-off links carry the room's keys in the address (#k=…, #play=…, ?code=…):
  // send only the origin and path, never the query or fragment.
  var URL_PROPS = ['$current_url', '$referrer', '$initial_current_url', '$initial_referrer',
    '$session_entry_url', '$session_entry_referrer'];
  function bare(value) {
    if (typeof value !== 'string' || value === '$direct') return value;
    try { var u = new URL(value, location.origin); return u.origin + u.pathname; } catch (e) { return null; }
  }
  function strip(props) {
    if (!props) return;
    for (var i = 0; i < URL_PROPS.length; i++) if (URL_PROPS[i] in props) props[URL_PROPS[i]] = bare(props[URL_PROPS[i]]);
  }
  window.HT_ANALYTICS = Object.assign({
    key: 'phc_wF57Ro4Cw6sZoCX2sbcneXex6iUDZ7KzP8fE4qvxnsXE',
    game: 'play-hub',
    platform: phone ? 'phone' : 'web',
    options: {
      // The project turns these on server-side; the hub's security policy would block their
      // scripts anyway, so don't ask for them.
      capture_dead_clicks: false,
      capture_performance: false,
      before_send: function (event) {
        if (window.HT && window.HT.cleanEvent) event = window.HT.cleanEvent(event);
        if (!event) return event;
        strip(event.properties); strip(event.$set); strip(event.$set_once);
        return event;
      },
    },
  }, window.HT_ANALYTICS);
})();
