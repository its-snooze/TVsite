// Discord DM Exporter — Content Script
// Runs on discord.com and responds to messages from the popup.

const API = 'https://discord.com/api/v10';

// ---------------------------------------------------------------------------
// Auth / routing helpers
// ---------------------------------------------------------------------------

// Content scripts run in an isolated JS world, so window.webpackChunkdiscord_app
// isn't visible here. We inject a <script> tag into the real page context to
// pull the token via Discord's webpack module cache, then pass it back via a
// CustomEvent. localStorage is tried first as a fast path.
async function getToken() {
  // Fast path: Discord still writes the token to localStorage on most builds.
  const stored = localStorage.getItem('token');
  if (stored && stored.length > 20 && !stored.startsWith('{')) return stored;

  // Slow path: inject into the page's JS context and read from webpack.
  return new Promise((resolve, reject) => {
    const evtName = `__dme_token_${Date.now()}`;

    const handler = e => {
      document.removeEventListener(evtName, handler);
      clearTimeout(timer);
      if (e.detail?.token) {
        resolve(e.detail.token);
      } else {
        reject(new Error(
          'Could not retrieve Discord token. Make sure you are logged in at discord.com.'
        ));
      }
    };

    const timer = setTimeout(() => {
      document.removeEventListener(evtName, handler);
      reject(new Error('Token retrieval timed out. Try refreshing Discord.'));
    }, 4000);

    document.addEventListener(evtName, handler);

    const s = document.createElement('script');
    // Runs in real page context — can access webpackChunkdiscord_app
    s.textContent = `(function(){
      var t = null;
      try { t = localStorage.getItem('token'); } catch(_){}
      if (!t) {
        try {
          var m;
          window.webpackChunkdiscord_app.push([['__dme_probe'],{},function(r){m=r}]);
          var mods = Object.values(m.c || {});
          for (var i = 0; i < mods.length; i++) {
            var exp = mods[i] && mods[i].exports;
            if (!exp) continue;
            var fn = (exp.default && exp.default.getToken) || exp.getToken;
            if (typeof fn === 'function') {
              var tok = fn();
              if (tok && tok.length > 20) { t = tok; break; }
            }
          }
        } catch(_){}
      }
      document.dispatchEvent(new CustomEvent(${JSON.stringify(evtName)},{detail:{token:t}}));
    })();`;

    (document.head || document.documentElement).appendChild(s);
    s.remove();
  });
}

function getChannelId() {
  const m = window.location.pathname.match(/\/channels\/(?:@me|\d+)\/(\d+)/);
  if (!m) throw new Error('Please navigate to a DM conversation first.');
  return m[1];
}

// ---------------------------------------------------------------------------
// API utilities
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function apiGet(path, token) {
  while (true) {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: token } });

    if (res.status === 429) {
      const body = await res.json().catch(() => ({}));
      await sleep((body.retry_after ?? 1) * 1000 + 200);
      continue;
    }

    if (!res.ok) throw new Error(`Discord API error ${res.status} on ${path}`);
    return res.json();
  }
}

async function fetchChannelInfo(channelId, token) {
  return apiGet(`/channels/${channelId}`, token);
}

async function fetchMessageBatch(channelId, token, before = null) {
  const p = new URLSearchParams({ limit: '100' });
  if (before) p.set('before', before);
  return apiGet(`/channels/${channelId}/messages?${p}`, token);
}

async function fetchReactionUsers(channelId, messageId, emoji, token) {
  // Custom emoji: "name:id", unicode emoji: URL-encoded character
  const emojiStr = emoji.id
    ? `${encodeURIComponent(emoji.name)}:${emoji.id}`
    : encodeURIComponent(emoji.name);

  const users = [];
  let after = null;

  while (true) {
    const p = new URLSearchParams({ limit: '100', type: '0' });
    if (after) p.set('after', after);

    let batch;
    try {
      batch = await apiGet(
        `/channels/${channelId}/messages/${messageId}/reactions/${emojiStr}?${p}`,
        token
      );
    } catch {
      break; // reaction list unavailable — skip
    }

    if (!Array.isArray(batch) || batch.length === 0) break;
    users.push(...batch);
    if (batch.length < 100) break;
    after = batch[batch.length - 1].id;
  }

  return users;
}

// ---------------------------------------------------------------------------
// Data formatters
// ---------------------------------------------------------------------------

function avatarUrl(userId, hash) {
  if (!hash) return null;
  const ext = hash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${userId}/${hash}.${ext}`;
}

function formatUser(u) {
  return {
    id: u.id,
    username: u.username,
    display_name: u.global_name || u.username,
    avatar_url: avatarUrl(u.id, u.avatar)
  };
}

function extractGif(embed) {
  const url = embed.url || '';

  const tenorM = url.match(/tenor\.com\/view\/([^?#]+)/);
  if (tenorM) {
    const parts = tenorM[1].split('-');
    const id = parts[parts.length - 1];
    const name = parts.slice(0, -1).join(' ');
    return {
      source: 'tenor',
      name: name || null,
      id,
      page_url: url,
      video_url: embed.video?.url || null,
      proxy_video_url: embed.video?.proxy_url || null,
      width: embed.video?.width || null,
      height: embed.video?.height || null
    };
  }

  const giphyM = url.match(/giphy\.com\/(?:gifs|clips|media)\/(?:.+-)?([a-zA-Z0-9]+)(?:\/|$)/);
  if (giphyM) {
    return {
      source: 'giphy',
      name: embed.title || null,
      id: giphyM[1],
      page_url: url,
      video_url: embed.video?.url || null,
      width: embed.video?.width || null,
      height: embed.video?.height || null
    };
  }

  return {
    source: 'unknown',
    name: embed.title || null,
    id: null,
    page_url: url,
    video_url: embed.video?.url || null
  };
}

function isGifEmbed(embed) {
  return (
    embed.type === 'gifv' ||
    (embed.type === 'video' &&
      (embed.url?.includes('tenor.com') || embed.url?.includes('giphy.com')))
  );
}

function formatMessage(raw) {
  const msg = {
    id: raw.id,
    timestamp: raw.timestamp,
    edited_timestamp: raw.edited_timestamp || null,
    type: raw.type,
    author: formatUser(raw.author),
    content: raw.content || '',
    attachments: (raw.attachments || []).map(a => ({
      id: a.id,
      filename: a.filename,
      url: a.url,
      proxy_url: a.proxy_url || null,
      content_type: a.content_type || null,
      size_bytes: a.size,
      width: a.width || null,
      height: a.height || null,
      description: a.description || null
    })),
    gifs: [],
    embeds: [],
    stickers: (raw.sticker_items || []).map(s => ({
      id: s.id,
      name: s.name,
      format_type: s.format_type
    })),
    reactions: [],               // filled in during enrichment
    _raw_reactions: raw.reactions || [],  // temp field, deleted before export
    reply_to_message_id: raw.message_reference?.message_id || null,
    pinned: raw.pinned || false
  };

  for (const embed of raw.embeds || []) {
    if (isGifEmbed(embed)) {
      msg.gifs.push(extractGif(embed));
    } else {
      msg.embeds.push({
        type: embed.type || null,
        title: embed.title || null,
        description: embed.description || null,
        url: embed.url || null,
        color: embed.color || null,
        timestamp: embed.timestamp || null,
        image_url: embed.image?.url || null,
        thumbnail_url: embed.thumbnail?.url || null,
        video_url: embed.video?.url || null,
        author: embed.author ? { name: embed.author.name, url: embed.author.url || null } : null,
        footer: embed.footer ? { text: embed.footer.text } : null,
        fields: (embed.fields || []).map(f => ({ name: f.name, value: f.value, inline: f.inline }))
      });
    }
  }

  return msg;
}

function formatChannel(info) {
  const channel = {
    id: info.id,
    type: info.type === 1 ? 'DM' : info.type === 3 ? 'GROUP_DM' : `TYPE_${info.type}`
  };

  if (info.type === 1) {
    channel.recipient = info.recipients?.[0] ? formatUser(info.recipients[0]) : null;
  } else if (info.type === 3) {
    channel.name = info.name || null;
    channel.owner_id = info.owner_id || null;
    channel.recipients = (info.recipients || []).map(formatUser);
  }

  return channel;
}

// ---------------------------------------------------------------------------
// Reaction enrichment
// ---------------------------------------------------------------------------

async function enrichReactions(messages, channelId, token, onProgress) {
  const withReactions = messages.filter(m => m._raw_reactions.length > 0);
  if (withReactions.length === 0) return;

  onProgress({ stage: 'reactions', message: `Fetching reaction details (0/${withReactions.length})…`, current: 0, total: withReactions.length });

  for (let i = 0; i < withReactions.length; i++) {
    const msg = withReactions[i];

    for (const r of msg._raw_reactions) {
      const users = await fetchReactionUsers(channelId, msg.id, r.emoji, token);
      msg.reactions.push({
        emoji: r.emoji.name,
        emoji_id: r.emoji.id || null,
        emoji_animated: r.emoji.animated || false,
        count: r.count,
        me_reacted: r.me || false,
        users: users.map(formatUser)
      });
      await sleep(120); // stay comfortably within rate limits
    }

    onProgress({
      stage: 'reactions',
      message: `Fetching reaction details (${i + 1}/${withReactions.length})…`,
      current: i + 1,
      total: withReactions.length
    });
  }
}

// ---------------------------------------------------------------------------
// Core export logic
// ---------------------------------------------------------------------------

async function doExport(fetchAll, onProgress) {
  const token = await getToken();
  const channelId = getChannelId();

  onProgress({ stage: 'init', message: 'Connecting…' });

  const channelInfo = await fetchChannelInfo(channelId, token);
  const channel = formatChannel(channelInfo);

  // Fetch raw messages
  let rawMessages = [];

  if (fetchAll) {
    onProgress({ stage: 'fetching', message: 'Fetching message history…', count: 0 });
    let before = null;

    while (true) {
      const batch = await fetchMessageBatch(channelId, token, before);
      if (!batch.length) break;

      rawMessages.push(...batch);
      before = batch[batch.length - 1].id;

      onProgress({
        stage: 'fetching',
        message: `Fetched ${rawMessages.length} messages…`,
        count: rawMessages.length
      });

      if (batch.length < 100) break;
      await sleep(380); // polite pacing
    }
  } else {
    onProgress({ stage: 'fetching', message: 'Fetching recent messages…' });
    rawMessages = await fetchMessageBatch(channelId, token);
  }

  onProgress({ stage: 'processing', message: `Processing ${rawMessages.length} messages…` });
  const messages = rawMessages.map(formatMessage);

  await enrichReactions(messages, channelId, token, onProgress);

  // Clean temp fields and sort oldest-first
  for (const m of messages) delete m._raw_reactions;
  messages.sort((a, b) => (a.id < b.id ? -1 : 1));

  return {
    export_date: new Date().toISOString(),
    exporter_version: '1.0.0',
    channel,
    message_count: messages.length,
    messages
  };
}

// ---------------------------------------------------------------------------
// Download trigger (runs in page context, not extension context)
// ---------------------------------------------------------------------------

function triggerDownload(exportData, channelId) {
  const json = JSON.stringify(exportData, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const name =
    exportData.channel.recipient?.username ||
    exportData.channel.name ||
    channelId;
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `discord-dm-${name}-${ts}.json`;

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();

  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);

  return filename;
}

// ---------------------------------------------------------------------------
// Message listener
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action !== 'exportVisible' && message.action !== 'exportAll') return;

  const fetchAll = message.action === 'exportAll';

  doExport(fetchAll, progress => {
    // Send progress updates to popup (fire-and-forget)
    chrome.runtime.sendMessage({ action: 'progress', ...progress }).catch(() => {});
  })
    .then(data => {
      const filename = triggerDownload(data, getChannelId());
      sendResponse({ success: true, filename, messageCount: data.message_count });
    })
    .catch(err => {
      sendResponse({ success: false, error: err.message });
    });

  return true; // keep port open for async sendResponse
});
