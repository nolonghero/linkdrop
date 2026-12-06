const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { Readable } = require('stream');
const { URL } = require('url');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DOWNLOAD_DIR = process.env.LINKDROP_DATA_DIR || path.join(ROOT_DIR, 'downloads');
const PORT = Number(process.env.PORT || 8787);
const MAX_BODY_BYTES = 32 * 1024;
const ANALYZE_TIMEOUT_MS = 90 * 1000;
const DOWNLOAD_TIMEOUT_MS = 20 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

const FORMAT_PRESETS = {
  best: {
    label: 'Best quality',
    extension: 'mp4',
    ytArgs: ['--format', 'bv*+ba/b', '--merge-output-format', 'mp4']
  },
  mp4: {
    label: 'MP4 video',
    extension: 'mp4',
    ytArgs: [
      '--format',
      'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
      '--merge-output-format',
      'mp4'
    ]
  },
  mp3: {
    label: 'MP3 audio',
    extension: 'mp3',
    ytArgs: [
      '--format',
      'ba/b',
      '--extract-audio',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '0'
    ]
  },
  m4a: {
    label: 'M4A audio',
    extension: 'm4a',
    ytArgs: ['--format', 'ba[ext=m4a]/ba/b']
  },
  original: {
    label: 'Original stream',
    extension: 'bin',
    ytArgs: ['--format', 'best']
  }
};

function resolutionFromFormatKey(formatKey) {
  const match = /^(\d{2,4})p$/.exec(String(formatKey || ''));
  if (!match) return null;
  const height = Number(match[1]);
  return height >= 144 && height <= 4320 ? height : null;
}

function resolutionPreset(height) {
  return {
    label: height + 'p video',
    extension: 'mp4',
    ytArgs: [
      '--format',
      'bv*[height<=' + height + ']+ba/b[height<=' + height + ']',
      '--merge-output-format',
      'mp4'
    ]
  };
}

let engineCache;

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function getFirstLine(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
}

function findExecutable(name, envName) {
  const configuredPath = envName && process.env[envName];
  if (configuredPath && fs.existsSync(configuredPath)) {
    return configuredPath;
  }

  const lookup = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(lookup, [name], {
    encoding: 'utf8',
    timeout: 3000,
    windowsHide: true
  });

  if (result.status === 0) {
    return getFirstLine(result.stdout);
  }

  return null;
}

function cachedCodexRuntimePath(...parts) {
  const userProfile = process.env.USERPROFILE;
  if (!userProfile) {
    return '';
  }
  return path.join(
    userProfile,
    '.cache',
    'codex-runtimes',
    'codex-primary-runtime',
    'dependencies',
    ...parts
  );
}

function pythonHasYtDlp(python) {
  const probe = spawnSync(python, ['-c', 'import yt_dlp'], {
    encoding: 'utf8',
    timeout: 4000,
    windowsHide: true
  });
  return probe.status === 0;
}

function findYtDlp() {
  const binary = findExecutable('yt-dlp', 'YT_DLP_PATH');
  if (binary) {
    return { command: binary, prefix: [], name: 'yt-dlp' };
  }

  const packagedBinaryNames = process.platform === 'win32'
    ? ['yt-dlp.exe']
    : ['yt-dlp'];
  const packagedCandidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'runtime', packagedBinaryNames[0]),
    path.join(ROOT_DIR, 'runtime', packagedBinaryNames[0])
  ].filter(Boolean);

  for (const packagedBinary of packagedCandidates) {
    if (fs.existsSync(packagedBinary)) {
      return { command: packagedBinary, prefix: [], name: 'bundled yt-dlp' };
    }
  }

  const cachedBinary = cachedCodexRuntimePath(
    'python',
    'Scripts',
    process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
  );
  if (cachedBinary && fs.existsSync(cachedBinary)) {
    return { command: cachedBinary, prefix: [], name: 'yt-dlp' };
  }

  const pythonCandidates = [
    process.env.LINKDROP_PYTHON,
    findExecutable(process.platform === 'win32' ? 'python.exe' : 'python'),
    cachedCodexRuntimePath('python', process.platform === 'win32' ? 'python.exe' : 'python')
  ].filter(Boolean);

  for (const python of [...new Set(pythonCandidates)]) {
    if (pythonHasYtDlp(python)) {
      return { command: python, prefix: ['-m', 'yt_dlp'], name: 'python -m yt_dlp' };
    }
  }

  return null;
}

function findFfmpeg() {
  const configured = findExecutable('ffmpeg', 'FFMPEG_PATH');
  if (configured) {
    return configured;
  }

  const executableName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const localCandidates = [
    path.join(ROOT_DIR, 'ffmpeg', 'bin', executableName),
    process.resourcesPath ? path.join(process.resourcesPath, 'ffmpeg', 'bin', executableName) : ''
  ].filter(Boolean);
  for (const localFfmpeg of localCandidates) {
    if (fs.existsSync(localFfmpeg)) {
      return localFfmpeg;
    }
  }

  return findExecutable('ffmpeg');
}

function getEngine() {
  if (!engineCache) {
    engineCache = {
      ytDlp: findYtDlp(),
      ffmpeg: findFfmpeg()
    };
  }
  return engineCache;
}

function resetEngineCache() {
  engineCache = null;
}

function isPrivateAddress(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0'
  ) {
    return true;
  }

  const version = net.isIP(host);
  if (version === 4) {
    const parts = host.split('.').map(Number);
    return (
      parts[0] === 10 ||
      parts[0] === 127 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    );
  }

  if (version === 6) {
    return (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb')
    );
  }

  return false;
}

function parsePublicUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length < 8 || rawUrl.length > 4096) {
    throw new Error('Paste a complete http or https link.');
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('That does not look like a valid media link.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only http and https links are supported.');
  }

  if (parsed.username || parsed.password || isPrivateAddress(parsed.hostname)) {
    throw new Error('For safety, links with credentials or private network addresses are not supported.');
  }

  return parsed;
}

function isDirectMediaUrl(parsed) {
  const extension = path.extname(parsed.pathname).toLowerCase();
  return [
    '.mp4',
    '.m4v',
    '.webm',
    '.mov',
    '.mkv',
    '.avi',
    '.3gp',
    '.mp3',
    '.m4a',
    '.aac',
    '.wav',
    '.flac',
    '.ogg',
    '.oga',
    '.opus'
  ].includes(extension);
}

function extensionFromContentType(contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  const map = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/flac': 'flac',
    'audio/aac': 'aac'
  };
  return map[type] || '';
}

function humanDuration(seconds) {
  if (!Number.isFinite(Number(seconds))) {
    return 'Unknown duration';
  }

  const total = Math.max(0, Math.round(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return [hours, String(minutes).padStart(2, '0'), String(secs).padStart(2, '0')].join(':');
  }

  return [minutes, String(secs).padStart(2, '0')].join(':');
}

function humanBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) {
    return '';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Number(bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return value >= 10 || unit === 0 ? value.toFixed(0) + ' ' + units[unit] : value.toFixed(1) + ' ' + units[unit];
}

function platformFromInfo(info) {
  const value = String(info.extractor_key || info.extractor || info.webpage_url_domain || '').toLowerCase();
  if (value.includes('youtube')) return 'YouTube';
  if (value.includes('tiktok')) return 'TikTok';
  if (value.includes('twitter') || value.includes('x.com')) return 'X';
  if (value.includes('instagram')) return 'Instagram';
  if (value.includes('facebook') || value.includes('meta')) return 'Meta';
  if (value.includes('reddit')) return 'Reddit';
  if (value.includes('twitch')) return 'Twitch';
  if (value.includes('vimeo')) return 'Vimeo';
  if (value.includes('soundcloud')) return 'SoundCloud';
  if (value.includes('dailymotion')) return 'Dailymotion';
  return info.webpage_url_domain || 'Media link';
}

function remoteThumbnail(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) {
    return '';
  }

  try {
    const parsed = new URL(value);
    return isPrivateAddress(parsed.hostname) ? '' : parsed.toString();
  } catch {
    return '';
  }
}

function makeMediaRecord(info, sourceUrl) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const videoFormats = formats
    .filter((format) => {
      if (!format || !format.vcodec || format.vcodec === 'none') return false;
      const height = Number(format.height || 0);
      if (height < 144 || height > 4320) return false;
      const formatText = [format.format, format.format_note, format.format_id, format.vcodec]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (/storyboard|thumbnail|images?/.test(formatText)) return false;
      return Boolean(format.url || format.manifest_url || format.fragments);
    })
    .sort((a, b) => Number(b.height || 0) - Number(a.height || 0));
  const sourceHeight = Number(videoFormats[0] && videoFormats[0].height) || null;
  const videoResolutions = Array.from(
    new Set(
      videoFormats
        .map((format) => Number(format.height || 0))
        .filter(
          (height) =>
            height >= 144 &&
            height <= 4320 &&
            (!sourceHeight || height <= sourceHeight)
        )
    )
  ).sort((a, b) => b - a);
  const audioFormats = formats
    .filter((format) => format && format.acodec && format.acodec !== 'none')
    .sort((a, b) => Number(b.abr || 0) - Number(a.abr || 0));
  const bestVideo = videoFormats[0] || {};
  const bestAudio = audioFormats[0] || {};
  const domain = (() => {
    try {
      return new URL(sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return 'media link';
    }
  })();

  return {
    title: String(info.title || info.fulltitle || 'Untitled media'),
    uploader: String(info.uploader || info.channel || info.creator || domain),
    platform: platformFromInfo(info),
    duration: humanDuration(info.duration),
    durationSeconds: Number.isFinite(Number(info.duration)) ? Number(info.duration) : null,
    thumbnail: remoteThumbnail(info.thumbnail),
    webpageUrl: sourceUrl,
    extractor: String(info.extractor_key || info.extractor || ''),
    height: sourceHeight,
    sourceHeight,
    videoResolutions,
    videoExt: String(bestVideo.ext || ''),
    audioExt: String(bestAudio.ext || ''),
    audioBitrate: Number(bestAudio.abr || 0) || null,
    size: humanBytes(info.filesize || info.filesize_approx),
    direct: false
  };
}

function makeDirectRecord(parsed, contentType) {
  const extension =
    path.extname(parsed.pathname).replace('.', '').toLowerCase() ||
    extensionFromContentType(contentType) ||
    'bin';
  const isAudio =
    String(contentType || '').toLowerCase().startsWith('audio/') ||
    ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus'].includes(extension);
  const rawName = path.basename(parsed.pathname) || 'download';
  const title = rawName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Direct media file';

  return {
    title,
    uploader: parsed.hostname.replace(/^www\./, ''),
    platform: 'Direct file',
    duration: 'Unknown duration',
    durationSeconds: null,
    thumbnail: '',
    webpageUrl: parsed.toString(),
    extractor: 'direct',
    height: null,
    sourceHeight: null,
    videoResolutions: [],
    videoExt: isAudio ? '' : extension,
    audioExt: isAudio ? extension : '',
    audioBitrate: null,
    size: '',
    direct: true,
    contentType: contentType || ''
  };
}

function appendLimited(current, chunk, limit) {
  const next = current + chunk.toString();
  return next.length > limit ? next.slice(0, limit) : next;
}

function runYtDlp(args, timeoutMs) {
  const engine = getEngine().ytDlp;
  if (!engine) {
    return Promise.reject(Object.assign(new Error('The media engine is not installed.'), { code: 'ENGINE_MISSING' }));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(engine.command, engine.prefix.concat(args), {
      cwd: ROOT_DIR,
      windowsHide: true,
      env: Object.assign({}, process.env, { NO_COLOR: '1' })
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout = appendLimited(stdout, chunk, 12 * 1024 * 1024);
    });
    child.stderr.on('data', (chunk) => {
      stderr = appendLimited(stderr, chunk, 4 * 1024 * 1024);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut, stdout, stderr });
    });
  });
}

function parseYtJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(lines[index]);
      if (value && typeof value === 'object') {
        return value;
      }
    } catch {
      // yt-dlp can emit a non-JSON line before the metadata object.
    }
  }
  return null;
}

function friendlyEngineError(result) {
  if (result && result.timedOut) {
    return 'The source took too long to respond. Try the link again or use a shorter source.';
  }

  const raw = String((result && result.stderr) || '').trim();
  const lower = raw.toLowerCase();
  if (lower.includes('sign in') || lower.includes('login required') || lower.includes('private')) {
    return 'This source needs a sign-in or is private. LinkDrop only handles public, accessible media.';
  }
  if (lower.includes('unsupported url') || lower.includes('not a valid url')) {
    return 'This link is not supported by the media engine.';
  }
  if (lower.includes('no video could be found') || lower.includes('no video formats found')) {
    return 'This post does not contain an accessible video or audio stream. Try a post with an actual video, or paste the full post URL.';
  }
  if (lower.includes('ffmpeg')) {
    return 'This conversion needs FFmpeg. Install FFmpeg, then restart LinkDrop.';
  }
  return raw.split(/\r?\n/).filter(Boolean).slice(-1)[0] || 'The source could not be processed.';
}

function engineSetup() {
  return {
    ytDlp: 'python -m pip install -U yt-dlp',
    ffmpeg: 'Install FFmpeg and make sure ffmpeg is on your PATH',
    note: 'Restart LinkDrop after installing either tool.'
  };
}

async function fetchWithSafeRedirects(rawUrl, options) {
  let current = parsePublicUrl(rawUrl).toString();
  const requestOptions = Object.assign(
    {
      redirect: 'manual',
      headers: {
        'User-Agent': 'LinkDrop/1.0 (local media tool)'
      }
    },
    options || {}
  );

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = await fetch(current, requestOptions);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, url: current };
      }
      current = new URL(location, current).toString();
      parsePublicUrl(current);
      continue;
    }
    return { response, url: current };
  }

  throw new Error('The source redirected too many times.');
}

async function probeDirectMedia(parsed) {
  if (isDirectMediaUrl(parsed)) {
    return makeDirectRecord(parsed, '');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetchWithSafeRedirects(parsed.toString(), {
      method: 'HEAD',
      signal: controller.signal
    });
    const contentType = result.response.headers.get('content-type') || '';
    if (contentType.toLowerCase().startsWith('video/') || contentType.toLowerCase().startsWith('audio/')) {
      return makeDirectRecord(new URL(result.url), contentType);
    }
  } catch {
    // Some CDNs do not implement HEAD. The extraction engine gets the next chance.
  } finally {
    clearTimeout(timer);
  }

  return null;
}

async function analyzeUrl(rawUrl) {
  const parsed = parsePublicUrl(rawUrl);
  const direct = await probeDirectMedia(parsed);
  if (direct) {
    return direct;
  }

  const engine = getEngine();
  if (!engine.ytDlp) {
    const error = Object.assign(new Error('The media engine is not installed.'), {
      code: 'ENGINE_MISSING'
    });
    throw error;
  }

  const result = await runYtDlp(
    [
      '--ignore-config',
      '--no-playlist',
      '--no-warnings',
      '--dump-single-json',
      '--skip-download',
      parsed.toString()
    ],
    ANALYZE_TIMEOUT_MS
  );

  if (result.code !== 0) {
    throw Object.assign(new Error(friendlyEngineError(result)), { code: 'EXTRACTION_FAILED' });
  }

  const info = parseYtJson(result.stdout);
  if (!info) {
    throw Object.assign(new Error('The media engine returned no usable metadata.'), {
      code: 'EXTRACTION_FAILED'
    });
  }

  return makeMediaRecord(info, parsed.toString());
}

function sanitizeFilename(value) {
  const cleaned = String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 180) || 'linkdrop-media';
}

function fallbackFilename(value, extension) {
  const safe = sanitizeFilename(value);
  const ascii = safe.replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '').trim() || 'linkdrop-media';
  return extension && !ascii.toLowerCase().endsWith('.' + extension.toLowerCase())
    ? ascii + '.' + extension
    : ascii;
}

function temporaryJobDir() {
  const id = crypto.randomBytes(10).toString('hex');
  const directory = path.join(DOWNLOAD_DIR, id);
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

function removeJobDir(directory) {
  try {
    fs.rmSync(directory, { recursive: true, force: true });
  } catch {
    // Cleanup is best effort; the startup sweep handles leftovers.
  }
}

function sweepOldJobs() {
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  const now = Date.now();
  for (const entry of fs.readdirSync(DOWNLOAD_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const target = path.join(DOWNLOAD_DIR, entry.name);
    try {
      if (now - fs.statSync(target).mtimeMs > 60 * 60 * 1000) {
        removeJobDir(target);
      }
    } catch {
      // Ignore a job that is currently being finalized.
    }
  }
}

function outputFiles(directory) {
  return fs
    .readdirSync(directory)
    .map((name) => path.join(directory, name))
    .filter((filePath) => {
      try {
        return fs.statSync(filePath).isFile() && !/(\.part|\.ytdl|\.temp)$/i.test(filePath);
      } catch {
        return false;
      }
    })
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

async function handleDownload(req, res, parsedRequest) {
  const rawUrl = parsedRequest.searchParams.get('url') || '';
  const formatKey = parsedRequest.searchParams.get('format') || 'best';
  const resolutionHeight = resolutionFromFormatKey(formatKey);
  const preset = FORMAT_PRESETS[formatKey] || (resolutionHeight ? resolutionPreset(resolutionHeight) : null);

  if (!preset) {
    return json(res, 400, { error: 'That download format is not supported.' });
  }

  let parsedUrl;
  try {
    parsedUrl = parsePublicUrl(rawUrl);
  } catch (error) {
    return json(res, 400, { error: error.message });
  }

  const direct = await probeDirectMedia(parsedUrl);
  if (direct) {
    return streamDirect(res, parsedUrl.toString(), direct);
  }

  const engine = getEngine();
  if (!engine.ytDlp) {
    return json(res, 503, {
      error: 'The media engine is not installed yet.',
      code: 'ENGINE_MISSING',
      setup: engineSetup()
    });
  }

  if (formatKey === 'mp3' && !engine.ffmpeg) {
    return json(res, 503, {
      error: 'MP3 conversion needs FFmpeg.',
      code: 'FFMPEG_MISSING',
      setup: engineSetup()
    });
  }

  const jobDir = temporaryJobDir();
  const outputTemplate = path.join(jobDir, '%(title)s [%(id)s].%(ext)s');
  const downloadFormatArgs =
    !engine.ffmpeg && formatKey === 'best'
      ? ['--format', 'b']
      : !engine.ffmpeg && formatKey === 'mp4'
        ? ['--format', 'b[ext=mp4]/b']
        : !engine.ffmpeg && resolutionHeight
          ? ['--format', 'b[height<=' + resolutionHeight + ']']
        : preset.ytArgs;
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--no-warnings',
    '--no-mtime',
    '--restrict-filenames',
    '--newline',
    '--output',
    outputTemplate
  ].concat(downloadFormatArgs);

  if (engine.ffmpeg) {
    args.push('--ffmpeg-location', engine.ffmpeg);
  }
  args.push(parsedUrl.toString());

  try {
    const result = await runYtDlp(args, DOWNLOAD_TIMEOUT_MS);
    if (result.code !== 0) {
      removeJobDir(jobDir);
      return json(res, 502, {
        error: friendlyEngineError(result),
        code: 'DOWNLOAD_FAILED'
      });
    }

    const files = outputFiles(jobDir);
    if (!files.length) {
      removeJobDir(jobDir);
      return json(res, 502, {
        error: 'The source finished without producing a media file.',
        code: 'DOWNLOAD_EMPTY'
      });
    }

    const filePath = files[0];
    const fileName = path.basename(filePath);
    const stat = fs.statSync(filePath);
    const extension = path.extname(fileName).replace('.', '').toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES['.' + extension] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Content-Disposition':
        'attachment; filename="' +
        fallbackFilename(fileName, extension) +
        '"; filename*=UTF-8\'\'' +
        encodeURIComponent(sanitizeFilename(fileName)),
      'Cache-Control': 'no-store'
    });

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        json(res, 500, { error: 'The downloaded file could not be read.' });
      } else {
        res.destroy();
      }
    });
    stream.on('close', () => removeJobDir(jobDir));
    stream.pipe(res);
  } catch (error) {
    removeJobDir(jobDir);
    if (error.code === 'ENGINE_MISSING') {
      return json(res, 503, { error: error.message, code: error.code, setup: engineSetup() });
    }
    return json(res, 500, { error: error.message || 'The download could not be completed.' });
  }
}

function previewUrlFromOutput(stdout) {
  const urls = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\//i.test(line));
  return urls.length ? urls[urls.length - 1] : '';
}

async function streamPreview(req, res, rawUrl) {
  const controller = new AbortController();
  const requestHeaders = {
    'User-Agent': 'LinkDrop/1.0 (local media tool)'
  };
  if (req.headers.range) {
    requestHeaders.Range = req.headers.range;
  }

  try {
    const result = await fetchWithSafeRedirects(rawUrl, {
      headers: requestHeaders,
      signal: controller.signal
    });
    const response = result.response;
    if ((!response.ok && response.status !== 206) || !response.body) {
      return json(res, response.status || 502, {
        error: 'The media preview could not be opened.'
      });
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');
    const headers = {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Accept-Ranges': response.headers.get('accept-ranges') || 'bytes'
    };
    if (contentLength) {
      headers['Content-Length'] = contentLength;
    }
    if (contentRange) {
      headers['Content-Range'] = contentRange;
    }

    res.writeHead(response.status === 206 ? 206 : 200, headers);
    Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
    reqAbortOnClose(res, controller);
  } catch (error) {
    if (!res.headersSent) {
      return json(res, 502, { error: error.message || 'The media preview could not be opened.' });
    }
    res.destroy();
  }
}

async function handlePreview(req, res, parsedRequest) {
  const rawUrl = parsedRequest.searchParams.get('url') || '';
  let parsedUrl;
  try {
    parsedUrl = parsePublicUrl(rawUrl);
  } catch (error) {
    return json(res, 400, { error: error.message });
  }

  const direct = await probeDirectMedia(parsedUrl);
  if (direct) {
    return streamPreview(req, res, parsedUrl.toString());
  }

  const engine = getEngine();
  if (!engine.ytDlp) {
    return json(res, 503, {
      error: 'The media engine is not installed yet.',
      code: 'ENGINE_MISSING',
      setup: engineSetup()
    });
  }

  const result = await runYtDlp(
    [
      '--ignore-config',
      '--no-playlist',
      '--no-warnings',
      '--get-url',
      '--format',
      'b[ext=mp4]/b',
      parsedUrl.toString()
    ],
    ANALYZE_TIMEOUT_MS
  );

  if (result.code !== 0) {
    return json(res, 422, {
      error: friendlyEngineError(result),
      code: 'PREVIEW_FAILED'
    });
  }

  const previewUrl = previewUrlFromOutput(result.stdout);
  if (!previewUrl) {
    return json(res, 422, {
      error: 'This source did not expose a playable preview stream.',
      code: 'PREVIEW_EMPTY'
    });
  }

  try {
    parsePublicUrl(previewUrl);
  } catch {
    return json(res, 422, {
      error: 'The source returned an invalid preview stream.',
      code: 'PREVIEW_INVALID'
    });
  }

  return streamPreview(req, res, previewUrl);
}

async function streamDirect(res, rawUrl, media) {
  const controller = new AbortController();
  try {
    const result = await fetchWithSafeRedirects(rawUrl, {
      signal: controller.signal
    });
    const response = result.response;
    if (!response.ok || !response.body) {
      return json(res, response.status || 502, {
        error: 'The direct media link could not be opened.'
      });
    }

    const contentType = response.headers.get('content-type') || media.contentType || 'application/octet-stream';
    const contentLength = response.headers.get('content-length');
    const extension =
      path.extname(new URL(result.url).pathname).replace('.', '').toLowerCase() ||
      extensionFromContentType(contentType) ||
      'bin';
    const fileName = fallbackFilename(media.title, extension);
    const headers = {
      'Content-Type': contentType,
      'Content-Disposition':
        'attachment; filename="' +
        fileName +
        '"; filename*=UTF-8\'\'' +
        encodeURIComponent(sanitizeFilename(media.title) + '.' + extension),
      'Cache-Control': 'no-store'
    };
    if (contentLength) {
      headers['Content-Length'] = contentLength;
    }
    res.writeHead(200, headers);
    Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
    reqAbortOnClose(res, controller);
  } catch (error) {
    if (!res.headersSent) {
      return json(res, 502, { error: error.message || 'The direct media link could not be opened.' });
    }
    res.destroy();
  }
}

function reqAbortOnClose(res, controller) {
  res.on('close', () => {
    if (!res.writableFinished) {
      controller.abort();
    }
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request is too large.'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error('The request body is not valid JSON.'), { code: 'BAD_JSON' }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(res, pathname) {
  let relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  try {
    relative = decodeURIComponent(relative);
  } catch {
    return json(res, 400, { error: 'Invalid path.' });
  }

  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return json(res, 403, { error: 'Forbidden.' });
  }

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return json(res, 404, { error: 'Not found.' });
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    return json(res, 404, { error: 'Not found.' });
  }
}

async function handleRequest(req, res) {
  const parsedRequest = new URL(req.url, 'http://127.0.0.1:' + PORT);

  if (req.method === 'GET' && parsedRequest.pathname === '/api/health') {
    const engine = getEngine();
    return json(res, 200, {
      ready: Boolean(engine.ytDlp),
      ytDlp: Boolean(engine.ytDlp),
      ytDlpName: engine.ytDlp ? engine.ytDlp.name : '',
      ffmpeg: Boolean(engine.ffmpeg),
      directFiles: true
    });
  }

  if (req.method === 'POST' && parsedRequest.pathname === '/api/analyze') {
    let body;
    try {
      body = await readJson(req);
    } catch (error) {
      return json(res, error.code === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.message });
    }

    try {
      const media = await analyzeUrl(body.url);
      return json(res, 200, { media });
    } catch (error) {
      if (error.code === 'ENGINE_MISSING') {
        return json(res, 503, {
          error: error.message,
          code: error.code,
          setup: engineSetup(),
          directFiles: true
        });
      }
      return json(res, 422, {
        error: error.message || 'This link could not be analyzed.',
        code: error.code || 'ANALYZE_FAILED'
      });
    }
  }

  if (req.method === 'GET' && parsedRequest.pathname === '/api/preview') {
    return handlePreview(req, res, parsedRequest);
  }

  if (req.method === 'GET' && parsedRequest.pathname === '/api/download') {
    return handleDownload(req, res, parsedRequest);
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, parsedRequest.pathname);
  }

  return json(res, 405, { error: 'Method not allowed.' });
}

function start() {
  sweepOldJobs();
  resetEngineCache();
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (!res.headersSent) {
        json(res, 500, { error: error.message || 'Unexpected server error.' });
      } else {
        res.destroy();
      }
    });
  });

  server.listen(PORT, '127.0.0.1', () => {
    const engine = getEngine();
    console.log('LinkDrop running at http://127.0.0.1:' + PORT);
    console.log(engine.ytDlp ? 'Media engine: ' + engine.ytDlp.name : 'Media engine: not installed');
    console.log(engine.ffmpeg ? 'FFmpeg: available' : 'FFmpeg: not installed');
  });
  return server;
}

if (require.main === module) {
  start();
}

module.exports = { start };
