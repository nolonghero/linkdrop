# LinkDrop

A local-first media downloader with a browser interface and an optional Windows desktop wrapper. Analyze a public media link, choose an available quality or audio format, and save it through your browser.

LinkDrop uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) for supported sites and [FFmpeg](https://ffmpeg.org/) for audio conversion and video/audio merging. Direct media-file URLs also work without yt-dlp. Site availability and available formats depend on the source and your installed yt-dlp version.

## Features

- Analyze public media links and choose from the source's available resolutions.
- Download video, extract MP3 audio, or select other available formats.
- Keep analyzed links and a download catalog in your browser's local storage.
- Run a server bound to `127.0.0.1`, with no account or hosted backend required.
- Optionally build a Windows desktop app using Microsoft Edge WebView2.

## Run locally

Install [Node.js](https://nodejs.org/) 18 or newer; a maintained LTS release is recommended. LinkDrop has no npm runtime dependencies.

```sh
git clone https://github.com/nolonghero/linkdrop.git
cd linkdrop
npm start
```

Open <http://127.0.0.1:8787>. On Windows, you can also double-click `start-linkdrop.bat`; the launcher uses the default port, 8787.

For links handled by yt-dlp, install it using its [installation instructions](https://github.com/yt-dlp/yt-dlp#installation). If you use Python, one option is:

```sh
python -m pip install -U "yt-dlp[default]"
```

Install [FFmpeg](https://ffmpeg.org/download.html) for MP3 extraction, separate video/audio merging, and broader format compatibility. Put `ffmpeg` on your `PATH` or configure its executable path below. Without yt-dlp, the interface can still handle direct media-file links and shows a setup notice for extractor-backed links.

## Configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | Local server port; defaults to `8787`. Use `npm start` when setting a custom port. |
| `YT_DLP_PATH` | Path to the yt-dlp executable. |
| `FFMPEG_PATH` | Path to the FFmpeg executable. |
| `LINKDROP_PYTHON` | Python executable to probe for an installed `yt_dlp` module. |
| `LINKDROP_DATA_DIR` | Temporary download directory; defaults to `downloads/` beside the server. |
| `LINKDROP_NODE` | Node.js executable used by the Windows desktop wrapper. |

For example, in PowerShell:

```powershell
$env:YT_DLP_PATH = 'C:\MediaTools\yt-dlp.exe'
$env:FFMPEG_PATH = 'C:\MediaTools\ffmpeg.exe'
npm start
```

The server also detects `runtime/yt-dlp.exe` and `ffmpeg/bin/ffmpeg.exe` on Windows. Install external tools separately; their binaries are excluded from this source repository.

Downloaded files are temporarily staged on the server and cleaned up after the response completes. Your browser saves completed files to its normal download location. The link history and download catalog remain in that browser's local storage.

## Build the Windows desktop app

The desktop wrapper starts the local server in a hidden process and displays the interface in its own WebView2 window. It supports per-monitor DPI scaling.

Building requires Windows x64, PowerShell 7 (`pwsh`), the .NET Framework C# compiler, and internet access for the pinned Microsoft WebView2 SDK. Obtain the external media tools separately and place them at these paths before running the build:

```text
runtime/yt-dlp.exe
ffmpeg/bin/ffmpeg.exe
ffmpeg/bin/ffprobe.exe
```

Then run:

```sh
npm run build:desktop
```

The output is `LinkDropApp/LinkDrop.exe`. Keep the whole generated `LinkDropApp/` folder together. The destination PC needs Node.js 18 or newer and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). The build downloads the WebView2 SDK; it copies the media tools from the paths above.

Prebuilt executables, downloaded media, SDK packages, and generated app folders are not included in this repository.

## Development

```sh
npm run dev
```

This starts the server with Node's file watcher. The main source files are:

```text
server.js             Local HTTP server, media analysis, and downloads
public/               Browser interface
native/               Windows desktop wrapper and build script
build/                App icon assets and icon-generation script
start-linkdrop.bat    Windows browser launcher
```

## Scope

Use LinkDrop for public media you own or are allowed to save. The app does not provide cookie import, private-account access, DRM circumvention, paywall bypassing, or playlist downloading.

## License

LinkDrop's source code is available under the [MIT License](LICENSE). yt-dlp, FFmpeg, Microsoft WebView2, Node.js, and other external tools retain their own licenses.
