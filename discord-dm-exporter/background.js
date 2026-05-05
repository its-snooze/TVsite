// Generates and sets the extension icon via OffscreenCanvas (no PNG files needed)
function drawIcon(size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const r = size * 0.18;

  // Rounded square, Discord purple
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

  // Download arrow (shaft + head + base line)
  ctx.strokeStyle = 'white';
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const cx = size / 2;
  const shaftTop = size * 0.18;
  const shaftBot = size * 0.54;
  const arrowTip = size * 0.70;
  const arrowW = size * 0.22;
  const baseY = size * 0.80;
  const baseX = size * 0.22;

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
      imageData: {
        16: drawIcon(16),
        48: drawIcon(48),
        128: drawIcon(128)
      }
    });
  } catch {
    // Falls back to Chrome's default puzzle-piece icon
  }
});
