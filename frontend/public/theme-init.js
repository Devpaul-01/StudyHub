// Apply the stored theme before first paint (avoids a flash). External file so the CSP can stay `script-src 'self'`.
try {
  var t = localStorage.getItem('studyhub.theme')
  if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t
} catch (e) {}
