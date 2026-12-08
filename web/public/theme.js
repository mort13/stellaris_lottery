// Picks the look before the page paints. The site has two addresses on the same Worker and
// database: stellaris.<domain> is the green terminal, stellarris.<domain> (double R, like the
// logo) the loud blue RR theme from rr.css and rr.js. Sessions and players are the same on both.
//
// Local development has only one address, so there ?theme=rr and ?theme=green switch the tab.
(() => {
  const host = location.hostname;
  let rr = host.startsWith("stellarris.");
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost")) {
    try {
      const wanted = new URLSearchParams(location.search).get("theme");
      if (wanted) sessionStorage.setItem("sl-theme", wanted);
      rr ||= sessionStorage.getItem("sl-theme") === "rr";
    } catch {
      /* storage off: the address decides alone */
    }
  }
  if (!rr) return;
  const html = document.documentElement;
  html.classList.add("rr");
  document.title = "StellaRRis Lottery";
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) icon.href = "/rr-favicon.svg";
  // app.js imports rr.js once it runs; start fetching it now.
  const preload = document.createElement("link");
  preload.rel = "modulepreload";
  preload.href = "/rr.js";
  document.head.append(preload);
})();
