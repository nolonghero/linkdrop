const state = {
  media: null,
  history: readHistory(),
  catalog: readCatalog(),
  analyzing: false,
  toastTimer: null
};

const elements = {
  form: document.getElementById('linkForm'),
  urlInput: document.getElementById('urlInput'),
  pasteButton: document.getElementById('pasteButton'),
  analyzeButton: document.getElementById('analyzeButton'),
  emptyState: document.getElementById('emptyState'),
  mediaResult: document.getElementById('mediaResult'),
  preview: document.getElementById('mediaPreview'),
  previewImage: document.getElementById('previewImage'),
  previewPlayButton: document.getElementById('previewPlayButton'),
  previewVideo: document.getElementById('previewVideo'),
  previewAudio: document.getElementById('previewAudio'),
  previewPlatform: document.getElementById('previewPlatform'),
  previewDuration: document.getElementById('previewDuration'),
  mediaTitle: document.getElementById('mediaTitle'),
  mediaUploader: document.getElementById('mediaUploader'),
  mediaQuality: document.getElementById('mediaQuality'),
  optionList: document.getElementById('optionList'),
  copyLinkButton: document.getElementById('copyLinkButton'),
  historyList: document.getElementById('historyList'),
  historyEmpty: document.getElementById('historyEmpty'),
  historyCount: document.getElementById('historyCount'),
  clearHistoryButton: document.getElementById('clearHistoryButton'),
  catalogList: document.getElementById('catalogList'),
  catalogEmpty: document.getElementById('catalogEmpty'),
  catalogCount: document.getElementById('catalogCount'),
  clearCatalogButton: document.getElementById('clearCatalogButton'),
  engineStatus: document.getElementById('engineStatus'),
  noticeBanner: document.getElementById('noticeBanner'),
  noticeTitle: document.getElementById('noticeTitle'),
  noticeMessage: document.getElementById('noticeMessage'),
  noticeClose: document.getElementById('noticeClose'),
  helpButton: document.getElementById('helpButton'),
  helpModal: document.getElementById('helpModal'),
  modalClose: document.getElementById('modalClose'),
  modalDone: document.getElementById('modalDone'),
  toast: document.getElementById('toast')
};

const platformSymbols = {
  YouTube: '▶',
  TikTok: '♪',
  X: '𝕏',
  Instagram: '◎',
  Meta: '◎',
  Reddit: 'R',
  Twitch: '▰',
  Vimeo: 'V',
  SoundCloud: '≋',
  'Direct file': '↘'
};

function readHistory() {
  try {
    const value = JSON.parse(localStorage.getItem('linkdrop-history') || '[]');
    return Array.isArray(value) ? value.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem('linkdrop-history', JSON.stringify(state.history.slice(0, 8)));
  } catch {
    // Private browsing can disable localStorage; the interface still works for this session.
  }
}

function readCatalog() {
  try {
    const value = JSON.parse(localStorage.getItem('linkdrop-catalog') || '[]');
    return Array.isArray(value) ? value.slice(0, 24) : [];
  } catch {
    return [];
  }
}

function saveCatalog() {
  try {
    localStorage.setItem('linkdrop-catalog', JSON.stringify(state.catalog.slice(0, 24)));
  } catch {
    // Keep the catalog working for the current session if storage is unavailable.
  }
}

function formatRelativeTime(timestamp) {
  const age = Math.max(0, Date.now() - Number(timestamp || Date.now()));
  const minutes = Math.floor(age / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes + 'm ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h ago';
  return Math.floor(hours / 24) + 'd ago';
}

function setEngineStatus(label, status) {
  elements.engineStatus.classList.remove('is-ready', 'is-warning');
  if (status === 'ready') elements.engineStatus.classList.add('is-ready');
  if (status === 'warning') elements.engineStatus.classList.add('is-warning');
  elements.engineStatus.innerHTML = '<span class="status-dot"></span>' + label;
}

function showNotice(title, message) {
  elements.noticeTitle.textContent = title;
  elements.noticeMessage.textContent = message;
  elements.noticeBanner.classList.remove('hidden');
}

function hideNotice() {
  elements.noticeBanner.classList.add('hidden');
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => elements.toast.classList.remove('is-visible'), 3000);
}

function setAnalyzing(value) {
  state.analyzing = value;
  elements.analyzeButton.disabled = value;
  elements.analyzeButton.classList.toggle('is-loading', value);
  elements.analyzeButton.querySelector('.button-label').textContent = value ? 'Inspecting' : 'Analyze link';
}

function setResultVisible(value) {
  elements.emptyState.classList.toggle('hidden', value);
  elements.mediaResult.classList.toggle('hidden', !value);
}

function setImageState(thumbnail) {
  [elements.previewVideo, elements.previewAudio].forEach((mediaElement) => {
    mediaElement.pause();
    mediaElement.onerror = null;
    mediaElement.removeAttribute('src');
    mediaElement.load();
    mediaElement.hidden = true;
  });

  elements.preview.classList.remove('has-image');
  elements.previewImage.removeAttribute('src');
  elements.previewImage.alt = '';
  elements.previewImage.classList.remove('hidden');
  elements.previewPlayButton.hidden = false;
  elements.previewVideo.poster = thumbnail || '';

  if (thumbnail) {
    elements.previewImage.src = thumbnail;
    elements.previewImage.alt = 'Media preview';
    elements.previewImage.onload = () => {
      elements.preview.classList.add('has-image');
    };
    elements.previewImage.onerror = () => {
      elements.previewImage.removeAttribute('src');
      elements.preview.classList.remove('has-image');
    };
  }
}

function previewFailed(mediaElement) {
  mediaElement.pause();
  mediaElement.hidden = true;
  mediaElement.removeAttribute('src');
  mediaElement.load();
  elements.previewImage.classList.remove('hidden');
  elements.previewPlayButton.hidden = false;
  showToast('This source does not have a playable preview.');
}

async function startPreview() {
  if (!state.media) return;

  const isAudio = !state.media.videoExt && Boolean(state.media.audioExt);
  const mediaElement = isAudio ? elements.previewAudio : elements.previewVideo;
  const otherElement = isAudio ? elements.previewVideo : elements.previewAudio;
  const previewUrl = '/api/preview?url=' + encodeURIComponent(state.media.webpageUrl);

  otherElement.pause();
  otherElement.hidden = true;
  mediaElement.onerror = () => previewFailed(mediaElement);
  mediaElement.src = previewUrl;
  if (!isAudio && state.media.thumbnail) {
    mediaElement.poster = state.media.thumbnail;
  }
  elements.previewImage.classList.add('hidden');
  elements.previewPlayButton.hidden = true;
  mediaElement.hidden = false;
  mediaElement.load();

  try {
    await mediaElement.play();
  } catch {
    showToast('Preview is ready. Press play in the controls.');
  }
}

function downloadHref(formatKey, url) {
  return '/api/download?format=' + encodeURIComponent(formatKey || 'best') + '&url=' + encodeURIComponent(url);
}

function recordCatalogEntry(media, option) {
  if (!media || !media.webpageUrl) return;

  const entry = {
    id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    title: media.title || 'Untitled media',
    platform: media.platform || 'Media link',
    url: media.webpageUrl,
    formatKey: option.key || 'best',
    formatLabel: option.title || 'Download',
    kind: option.kind || '',
    timestamp: Date.now()
  };
  const identity = entry.url + '|' + entry.formatKey;
  state.catalog = [entry]
    .concat(state.catalog.filter((item) => item.url + '|' + (item.formatKey || 'best') !== identity))
    .slice(0, 24);
  saveCatalog();
  renderCatalog();
}

function markDownloadStarted(link, media, option) {
  recordCatalogEntry(media, option);
  link.textContent = 'Preparing…';
  link.classList.add('is-preparing');
  setTimeout(() => {
    link.textContent = 'Download';
    link.classList.remove('is-preparing');
  }, 4500);
  showToast('Download started. Added to your catalog.');
}

function optionData(media) {
  if (media.direct) {
    const extension = media.videoExt || media.audioExt || 'file';
    const isAudio = Boolean(media.audioExt);
    return [
      {
        key: 'original',
        badge: extension.toUpperCase(),
        kind: isAudio ? 'audio' : 'original',
        title: 'Save original file',
        subtitle: 'Direct download · ' + extension.toUpperCase()
      }
    ];
  }

  const sourceHeight = Number(media.sourceHeight || media.height || 0);
  const reportedResolutions = Array.isArray(media.videoResolutions)
    ? media.videoResolutions
    : [];
  const resolutions = Array.from(
    new Set(reportedResolutions.concat(sourceHeight ? [sourceHeight] : []))
  )
    .map((height) => Number(height || 0))
    .filter(
      (height) =>
        height >= 144 &&
        height <= 4320 &&
        (!sourceHeight || height <= sourceHeight)
    )
    .sort((a, b) => b - a);

  const resolutionOptions = resolutions.map((height) => ({
    key: height + 'p',
    badge: height + 'P',
    kind: '',
    title: height + 'p video',
    subtitle:
      'MP4 · ' +
      (height === sourceHeight ? 'source maximum' : 'source offers ' + height + 'p'),
    resolution: height
  }));

  const options = [
    {
      key: 'best',
      badge: media.height ? (media.height >= 2160 ? '4K' : media.height >= 1440 ? '2K' : 'HD') : 'HD',
      kind: '',
      title: 'Best quality',
      subtitle: sourceHeight
        ? 'Highest source format · ' + sourceHeight + 'p'
        : 'Highest available · MP4'
    },
    {
      key: 'mp4',
      badge: 'MP4',
      kind: '',
      title: 'MP4 video',
      subtitle: 'Most compatible · video'
    },
    {
      key: 'mp3',
      badge: 'MP3',
      kind: 'audio',
      title: 'MP3 audio',
      subtitle: 'Sound only · requires FFmpeg'
    }
  ];

  options.splice(1, 0, ...resolutionOptions);

  if (media.audioExt === 'm4a') {
    options.push({
      key: 'm4a',
      badge: 'M4A',
      kind: 'audio',
      title: 'M4A audio',
      subtitle: 'Original audio stream · no re-encode'
    });
  }

  return options;
}

function createOption(option, media) {
  const row = document.createElement('div');
  row.className = 'download-option';

  const badge = document.createElement('span');
  badge.className = 'format-icon ' + option.kind;
  badge.textContent = option.badge;

  const copy = document.createElement('span');
  copy.className = 'option-copy';

  const title = document.createElement('strong');
  title.textContent = option.title;
  const subtitle = document.createElement('span');
  subtitle.textContent = option.subtitle;
  copy.append(title, subtitle);

  const link = document.createElement('a');
  link.className = 'download-link';
  link.href = downloadHref(option.key, media.webpageUrl);
  link.textContent = 'Download';
  link.setAttribute('aria-label', 'Download ' + option.title);
  link.addEventListener('click', () => markDownloadStarted(link, media, option));

  row.append(badge, copy, link);
  return row;
}

function renderMedia(media) {
  state.media = media;
  setResultVisible(true);
  setImageState(media.thumbnail);
  elements.previewPlayButton.setAttribute(
    'aria-label',
    !media.videoExt && media.audioExt ? 'Play audio preview' : 'Play video preview'
  );
  elements.previewPlatform.textContent = media.platform || 'Media link';
  elements.previewDuration.textContent = media.duration || '—';
  elements.mediaTitle.textContent = media.title || 'Untitled media';
  elements.mediaUploader.textContent = media.uploader || 'Unknown creator';

  const quality = media.direct
    ? 'Direct file · ' + (media.videoExt || media.audioExt || 'original').toUpperCase()
    : media.sourceHeight || media.height
      ? (media.sourceHeight || media.height) + 'p source maximum'
      : 'Multiple formats available';
  elements.mediaQuality.textContent = quality;

  elements.optionList.replaceChildren(...optionData(media).map((option) => createOption(option, media)));
  elements.copyLinkButton.title = media.webpageUrl;
}

function addHistory(media) {
  const next = {
    title: media.title,
    platform: media.platform,
    url: media.webpageUrl,
    timestamp: Date.now()
  };
  state.history = [next].concat(state.history.filter((item) => item.url !== next.url)).slice(0, 8);
  saveHistory();
  renderHistory();
}

function renderHistory() {
  elements.historyList.replaceChildren();
  elements.historyCount.textContent = String(state.history.length);
  elements.clearHistoryButton.classList.toggle('hidden', state.history.length === 0);

  if (!state.history.length) {
    elements.historyList.append(elements.historyEmpty);
    return;
  }

  state.history.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const symbol = document.createElement('span');
    symbol.className = 'history-platform';
    symbol.textContent = platformSymbols[item.platform] || '↗';

    const copy = document.createElement('span');
    copy.className = 'history-copy';
    const title = document.createElement('strong');
    title.textContent = item.title || 'Untitled media';
    const time = document.createElement('span');
    time.textContent = (item.platform || 'Media link') + ' · ' + formatRelativeTime(item.timestamp);
    copy.append(title, time);

    const open = document.createElement('button');
    open.className = 'history-open';
    open.type = 'button';
    open.title = 'Analyze again';
    open.setAttribute('aria-label', 'Analyze ' + (item.title || 'this link') + ' again');
    open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13m-5-5 5 5-5 5" /></svg>';
    open.addEventListener('click', () => {
      elements.urlInput.value = item.url;
      elements.form.requestSubmit();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    row.append(symbol, copy, open);
    elements.historyList.append(row);
  });
}

function renderCatalog() {
  elements.catalogList.replaceChildren();
  elements.catalogCount.textContent = String(state.catalog.length);
  elements.clearCatalogButton.classList.toggle('hidden', state.catalog.length === 0);

  if (!state.catalog.length) {
    elements.catalogList.append(elements.catalogEmpty);
    return;
  }

  state.catalog.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'catalog-item';

    const symbol = document.createElement('span');
    symbol.className = 'catalog-platform';
    symbol.textContent = platformSymbols[entry.platform] || '↗';

    const copy = document.createElement('span');
    copy.className = 'catalog-copy';
    const title = document.createElement('strong');
    title.textContent = entry.title || 'Untitled media';
    title.title = entry.title || 'Untitled media';
    const meta = document.createElement('span');
    meta.textContent =
      (entry.platform || 'Media link') +
      ' · ' +
      (entry.formatLabel || 'Download') +
      ' · ' +
      formatRelativeTime(entry.timestamp);
    copy.append(title, meta);

    const media = {
      title: entry.title,
      platform: entry.platform,
      webpageUrl: entry.url
    };
    const option = {
      key: entry.formatKey || 'best',
      title: entry.formatLabel || 'Download',
      kind: entry.kind || ''
    };
    const download = document.createElement('a');
    download.className = 'catalog-download';
    download.href = downloadHref(option.key, entry.url);
    download.setAttribute('aria-label', 'Download ' + (entry.title || 'this media') + ' again');
    download.title = 'Download again';
    download.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13m-5-5 5 5-5 5" /></svg>';
    download.addEventListener('click', () => markDownloadStarted(download, media, option));

    const remove = document.createElement('button');
    remove.className = 'catalog-remove';
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + (entry.title || 'this media') + ' from catalog');
    remove.title = 'Remove from catalog';
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.catalog = state.catalog.filter((item) => item.id !== entry.id);
      saveCatalog();
      renderCatalog();
      showToast('Removed from your catalog.');
    });

    row.append(symbol, copy, download, remove);
    elements.catalogList.append(row);
  });
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Something went wrong.');
    error.payload = body;
    error.status = response.status;
    throw error;
  }
  return body;
}

async function checkHealth() {
  try {
    const health = await getJson('/api/health');
    if (health.ytDlp) {
      setEngineStatus(health.ffmpeg ? 'Engine ready' : 'Engine ready · FFmpeg optional', 'ready');
      if (!health.ffmpeg) {
        showNotice('FFmpeg is optional', 'Video downloads work now. Install FFmpeg later to unlock MP3 conversion and wider format merging.');
      }
    } else {
      setEngineStatus('Setup needed', 'warning');
      showNotice(
        'Media engine setup needed',
        'Direct media files work without setup. For YouTube, TikTok, X, Meta, and other social links, install yt-dlp with “python -m pip install -U yt-dlp”, then restart LinkDrop.'
      );
    }
  } catch {
    setEngineStatus('Server unavailable', 'warning');
    showNotice('LinkDrop is not connected', 'Start the local server with “npm start”, then refresh this page.');
  }
}

async function analyze() {
  const url = elements.urlInput.value.trim();
  if (!url || state.analyzing) return;

  setAnalyzing(true);
  hideNotice();

  try {
    const body = await getJson('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    renderMedia(body.media);
    addHistory(body.media);
    showToast('Media found. Pick a format to download.');
  } catch (error) {
    if (error.payload && error.payload.code === 'ENGINE_MISSING') {
      showNotice(
        'Install the media engine to unlock social links',
        'Run “python -m pip install -U yt-dlp” in a terminal, then restart LinkDrop. Direct media file links still work.'
      );
    } else {
      showNotice('Could not analyze that link', error.message);
    }
    setResultVisible(false);
  } finally {
    setAnalyzing(false);
  }
}

async function pasteFromClipboard() {
  try {
    const value = await navigator.clipboard.readText();
    if (value) {
      elements.urlInput.value = value.trim();
      elements.urlInput.focus();
      showToast('Link pasted from clipboard.');
    } else {
      showToast('Your clipboard is empty.');
    }
  } catch {
    elements.urlInput.focus();
    showToast('Paste with Ctrl + V into the link field.');
  }
}

async function copySourceLink() {
  if (!state.media || !state.media.webpageUrl) return;
  try {
    await navigator.clipboard.writeText(state.media.webpageUrl);
    showToast('Source link copied.');
  } catch {
    showToast('Copy the link from the field above.');
  }
}

function closeHelp() {
  elements.helpModal.classList.add('hidden');
}

elements.form.addEventListener('submit', (event) => {
  event.preventDefault();
  analyze();
});

elements.pasteButton.addEventListener('click', pasteFromClipboard);
elements.previewPlayButton.addEventListener('click', startPreview);
elements.copyLinkButton.addEventListener('click', copySourceLink);
elements.clearHistoryButton.addEventListener('click', () => {
  state.history = [];
  saveHistory();
  renderHistory();
  showToast('Recent links cleared.');
});
elements.clearCatalogButton.addEventListener('click', () => {
  state.catalog = [];
  saveCatalog();
  renderCatalog();
  showToast('Download catalog cleared.');
});
elements.noticeClose.addEventListener('click', hideNotice);
elements.helpButton.addEventListener('click', () => elements.helpModal.classList.remove('hidden'));
elements.modalClose.addEventListener('click', closeHelp);
elements.modalDone.addEventListener('click', closeHelp);
elements.helpModal.addEventListener('click', (event) => {
  if (event.target === elements.helpModal) closeHelp();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeHelp();
});

renderHistory();
renderCatalog();
checkHealth();
