const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

let mainWindow;
let previewServer;
let previewPort;
let recordingSession = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 900,
    minHeight: 640,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

function sanitizeFileName(value) {
  return value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
}

function getTimestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');

  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate())
  ].join('-') + '_' + [
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds())
  ].join('-');
}

function sendStatus(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send(channel, payload);
}

function ensurePreviewServer() {
  if (previewServer) {
    return Promise.resolve(previewPort);
  }

  previewServer = http.createServer((req, res) => {
    const requestUrl = new URL(req.url, 'http://127.0.0.1');

    if (requestUrl.pathname !== '/stream') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const rtspUrl = requestUrl.searchParams.get('url');

    if (!rtspUrl || !/^rtsp:\/\//i.test(rtspUrl)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('A valid RTSP URL is required.');
      return;
    }

    res.writeHead(200, {
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Connection: 'close',
      'Content-Type': 'multipart/x-mixed-replace; boundary=electroncam'
    });

    const ffmpeg = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-rtsp_transport',
      'tcp',
      '-i',
      rtspUrl,
      '-an',
      '-vf',
      'fps=10,scale=960:-1',
      '-q:v',
      '5',
      '-f',
      'mpjpeg',
      '-boundary_tag',
      'electroncam',
      'pipe:1'
    ], {
      windowsHide: true
    });

    ffmpeg.stdout.pipe(res);

    ffmpeg.stderr.on('data', (chunk) => {
      sendStatus('preview-error', chunk.toString());
    });

    const closePreview = () => {
      if (!ffmpeg.killed) {
        ffmpeg.kill('SIGKILL');
      }
    };

    req.on('close', closePreview);
    res.on('close', closePreview);
    ffmpeg.on('close', () => {
      res.end();
    });
  });

  return new Promise((resolve, reject) => {
    previewServer.once('error', reject);
    previewServer.listen(0, '127.0.0.1', () => {
      previewPort = previewServer.address().port;
      resolve(previewPort);
    });
  });
}

async function moveFile(source, destination) {
  try {
    await fs.promises.rename(source, destination);
  } catch (error) {
    if (error.code !== 'EXDEV' && error.code !== 'EPERM') {
      throw error;
    }

    await fs.promises.copyFile(source, destination);
    await fs.promises.unlink(source);
  }
}

async function startRecording(_event, rtspUrl) {
  if (!rtspUrl || !/^rtsp:\/\//i.test(rtspUrl)) {
    throw new Error('Please enter a valid RTSP URL.');
  }

  if (recordingSession) {
    throw new Error('A recording is already in progress.');
  }

  const tempDir = path.join(app.getPath('temp'), 'electron-cam-recordings');
  await fs.promises.mkdir(tempDir, { recursive: true });

  const timestamp = getTimestamp();
  const tempFile = path.join(tempDir, `recording-${timestamp}.mp4`);
  const desktopFile = path.join(
    app.getPath('desktop'),
    sanitizeFileName(`camera-recording-${timestamp}.mp4`)
  );

  const ffmpeg = spawn('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-rtsp_transport',
    'tcp',
    '-i',
    rtspUrl,
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    '-y',
    tempFile
  ], {
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true
  });

  recordingSession = {
    desktopFile,
    ffmpeg,
    tempFile
  };

  ffmpeg.stderr.on('data', (chunk) => {
    sendStatus('recording-error', chunk.toString());
  });

  ffmpeg.on('close', (code) => {
    if (recordingSession && recordingSession.ffmpeg === ffmpeg) {
      sendStatus('recording-finished', {
        code,
        filePath: desktopFile,
        tempFile
      });
    }
  });

  return {
    filePath: desktopFile,
    isRecording: true
  };
}

async function stopRecording() {
  if (!recordingSession) {
    throw new Error('No active recording to stop.');
  }

  const { ffmpeg, tempFile, desktopFile } = recordingSession;
  recordingSession = null;

  const exitCode = await new Promise((resolve, reject) => {
    let settled = false;

    const finish = (value, isError) => {
      if (settled) {
        return;
      }

      settled = true;

      if (isError) {
        reject(value);
      } else {
        resolve(value);
      }
    };

    ffmpeg.once('error', (error) => finish(error, true));
    ffmpeg.once('close', (code) => finish(code, false));

    if (!ffmpeg.killed) {
      ffmpeg.stdin.write('q');
      ffmpeg.stdin.end();

      setTimeout(() => {
        if (!ffmpeg.killed) {
          ffmpeg.kill('SIGINT');
        }
      }, 2500);
    }
  });

  try {
    await fs.promises.access(tempFile, fs.constants.F_OK);
  } catch {
    throw new Error('Recording stopped, but no output file was created.');
  }

  await moveFile(tempFile, desktopFile);

  return {
    code: exitCode,
    filePath: desktopFile,
    isRecording: false
  };
}

ipcMain.handle('preview:get-url', async (_event, rtspUrl) => {
  if (!rtspUrl || !/^rtsp:\/\//i.test(rtspUrl)) {
    throw new Error('Please enter a valid RTSP URL.');
  }

  const port = await ensurePreviewServer();
  return `http://127.0.0.1:${port}/stream?url=${encodeURIComponent(rtspUrl)}`;
});

ipcMain.handle('recording:start', startRecording);
ipcMain.handle('recording:stop', stopRecording);

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  if (previewServer) {
    previewServer.close();
  }

  if (recordingSession && !recordingSession.ffmpeg.killed) {
    recordingSession.ffmpeg.kill('SIGINT');
  }
});