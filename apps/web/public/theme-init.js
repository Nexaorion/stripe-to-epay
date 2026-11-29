(function () {
  try {
    var s = localStorage.getItem('se_theme');
    var d = s === 'dark' || (s !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (d) document.documentElement.classList.add('dark');
  } catch {
    // Ignore storage access errors in restricted browsers.
  }
})();
