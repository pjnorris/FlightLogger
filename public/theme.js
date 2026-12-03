// Applies the saved light/dark choice before the page paints. 'auto' (no attribute) follows the device.
(function () {
  try {
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
})();
