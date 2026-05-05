// ---------------------------------------------------------------------------
// Token capture via webRequest
//
// Every fetch Discord makes to its own API includes an Authorization header.
// We intercept those requests passively and cache the token in session storage
// so the content script can request it when the user clicks Export.
// ---------------------------------------------------------------------------

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    const auth = details.requestHeaders?.find(
      h => h.name.toLowerCase() === 'authorization'
    );
    if (auth?.value && auth.value.length > 20) {
      // chrome.storage.session clears when the browser closes (never hits disk)
      chrome.storage.session.set({ discordToken: auth.value }).catch(() => {
        // Fallback: store in local if session isn't available (Chrome < 102)
        chrome.storage.local.set({ discordToken: auth.value });
      });
    }
  },
  { urls: ['https://discord.com/api/*'] },
  ['requestHeaders', 'extraHeaders']
);

// Content script asks: "give me the token you've seen so far"
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action !== 'getToken') return;

  chrome.storage.session.get('discordToken', sessionResult => {
    const token = sessionResult?.discordToken;
    if (token) {
      sendResponse({ token });
      return;
    }
    // Fallback to local storage (Chrome < 102 path)
    chrome.storage.local.get('discordToken', localResult => {
      sendResponse({ token: localResult?.discordToken || null });
    });
  });

  return true; // keep port open for async response
});

// ---------------------------------------------------------------------------
// Icon (generated at install time — no PNG files needed)
// ---------------------------------------------------------------------------

function drawIcon(size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const r = size * 0.18;

  ctx.fillStyle = '#5865F2';
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'white';
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const cx = size / 2;
  const shaftTop = size * 0.18;
  const shaftBot = size * 0.54;
  const arrowTip = size * 0.70;
  const arrowW   = size * 0.22;
  const baseY    = size * 0.80;
  const baseX    = size * 0.22;

  ctx.beginPath();
  ctx.moveTo(cx, shaftTop);
  ctx.lineTo(cx, shaftBot);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - arrowW, shaftBot - arrowW * 0.4);
  ctx.lineTo(cx, arrowTip);
  ctx.lineTo(cx + arrowW, shaftBot - arrowW * 0.4);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.lineTo(size - baseX, baseY);
  ctx.stroke();

  return ctx.getImageData(0, 0, size, size);
}

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.action.setIcon({
      imageData: { 16: drawIcon(16), 48: drawIcon(48), 128: drawIcon(128) }
    });
  } catch {
    // Default puzzle-piece icon used as fallback
  }
});
