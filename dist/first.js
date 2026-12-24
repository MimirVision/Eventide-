/* The first moment: shows the app as it looked when it was last opened, before anything else has been read. src/views/first.ts keeps the picture. */
(function () {
  var d = document;
  var root = d.documentElement;
  var p = null;
  try {
    var key = 'eventide.first.' + (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    if (localStorage.getItem('eventide.leaving') !== 'true') p = JSON.parse(localStorage.getItem(key) || 'null');
    if (!p) return;
    // A new version has just taken over from the one that made this: it is for this once.
    if (!p.v) localStorage.removeItem(key);
    // The colours hold for any screen and any day.
    for (var k in p.root) root.setAttribute(k, p.root[k]);
    d.querySelector('meta[name=theme-color]').content = p.top;
    d.querySelector('meta[name=viewport]').content = p.port;
    // The page is being read while this runs: the picture is in it before it is shown at all.
    customElements.define('first-moment', class extends HTMLElement {
      connectedCallback() {
        try {
          [d.body, d.querySelector('.status-strip')].forEach(function (x) { x.style.backgroundColor = p.top; });
          // Only for the same app on the same screen.
          if ((p.v && p.v !== d.querySelector('script[type=module]').src) || Math.abs(p.w - innerWidth) > 1 || innerHeight - p.h > 1) return;
          this.className = p.day === new Date().toDateString() ? '' : 'old';
          this.innerHTML = p.html;
          // Whatever happens, it does not stay in front of the app.
          setTimeout(this.remove.bind(this), 8000);
        } catch (e) {
          this.remove();
        }
      }
    });
  } catch (e) {
    /* then the app starts without it */
  }
})();
