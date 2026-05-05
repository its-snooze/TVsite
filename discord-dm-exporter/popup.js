const $ = id => document.getElementById(id);

const btnVisible     = $('btnVisible');
const btnAll         = $('btnAll');
const progressSection = $('progressSection');
const progressBar    = $('progressBar');
const progressMsg    = $('progressMsg');
const resultDiv      = $('result');

let busy = false;

// ---------------------------------------------------------------------------
// Progress updates pushed from content.js via chrome.runtime.sendMessage
// ---------------------------------------------------------------------------

const STAGE_PROGRESS = {
  init:       10,
  fetching:   30,
  processing: 70,
  reactions:  null // computed from current/total
};

chrome.runtime.onMessage.addListener(msg => {
  if (msg.action !== 'progress' || !busy) return;

  progressMsg.textContent = msg.message || '…';

  if (msg.stage === 'reactions' && typeof msg.current === 'number' && msg.total > 0) {
    const pct = 70 + (msg.current / msg.total) * 28;
    progressBar.style.width = `${pct}%`;
  } else {
    progressBar.style.width = `${STAGE_PROGRESS[msg.stage] ?? 50}%`;
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setUi(exporting) {
  busy = exporting;
  btnVisible.disabled = exporting;
  btnAll.disabled = exporting;
  progressSection.classList.toggle('hidden', !exporting);
  resultDiv.classList.add('hidden');
}

function showResult(success, text) {
  resultDiv.className = `result ${success ? 'success' : 'error'}`;
  resultDiv.textContent = text;
  resultDiv.classList.remove('hidden');
}

async function runExport(action) {
  if (busy) return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.url?.includes('discord.com')) {
    showResult(false, 'Open Discord (discord.com) in this tab first.');
    return;
  }

  if (!tab.url.includes('/channels/')) {
    showResult(false, 'Navigate to a DM conversation in Discord first.');
    return;
  }

  setUi(true);
  progressBar.style.width = '10%';
  progressMsg.textContent = 'Starting…';

  let response;
  try {
    response = await chrome.tabs.sendMessage(tab.id, { action });
  } catch (err) {
    setUi(false);
    const msg = err?.message || '';
    showResult(
      false,
      msg.includes('Could not establish connection')
        ? 'Cannot connect to Discord. Try refreshing the page and reopening this popup.'
        : `Error: ${msg}`
    );
    return;
  }

  progressBar.style.width = '100%';
  setUi(false);

  if (response?.success) {
    showResult(
      true,
      `✓ ${response.messageCount} messages exported\n${response.filename}`
    );
  } else {
    showResult(false, `Error: ${response?.error ?? 'Unknown error'}`);
  }
}

btnVisible.addEventListener('click', () => runExport('exportVisible'));
btnAll.addEventListener('click',     () => runExport('exportAll'));
