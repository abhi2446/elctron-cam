const rtspInput = document.getElementById('rtspUrl');
const connectButton = document.getElementById('connectButton');
const disconnectButton = document.getElementById('disconnectButton');
const startButton = document.getElementById('startRecordingButton');
const stopButton = document.getElementById('stopRecordingButton');
const previewImage = document.getElementById('previewImage');
const statusText = document.getElementById('statusText');
const savePath = document.getElementById('savePath');

let previewUrl = '';
let isConnected = false;
let isRecording = false;

function setStatus(message, tone = 'neutral') {
  statusText.textContent = message;
  statusText.dataset.tone = tone;
}

function syncButtons() {
  connectButton.disabled = isRecording;
  disconnectButton.disabled = !isConnected || isRecording;
  startButton.disabled = !isConnected || isRecording;
  stopButton.disabled = !isRecording;
}

async function connectPreview() {
  const rtspUrl = rtspInput.value.trim();

  if (!rtspUrl) {
    setStatus('Enter an RTSP URL first.', 'error');
    return;
  }

  try {
    previewUrl = await window.cameraApp.getPreviewUrl(rtspUrl);
    previewImage.src = previewUrl;
    isConnected = true;
    setStatus('Live preview connected.', 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  }

  syncButtons();
}

function disconnectPreview() {
  previewImage.src = '';
  isConnected = false;
  previewUrl = '';
  setStatus('Preview disconnected.');
  syncButtons();
}

async function startRecording() {
  const rtspUrl = rtspInput.value.trim();

  try {
    const result = await window.cameraApp.startRecording(rtspUrl);
    isRecording = true;
    savePath.textContent = result.filePath;
    setStatus('Recording in progress...', 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  }

  syncButtons();
}

async function stopRecording() {
  try {
    const result = await window.cameraApp.stopRecording();
    isRecording = false;
    savePath.textContent = result.filePath;
    setStatus(`Recording saved to Desktop: ${result.filePath}`, 'success');
  } catch (error) {
    setStatus(error.message, 'error');
  }

  syncButtons();
}

connectButton.addEventListener('click', connectPreview);
disconnectButton.addEventListener('click', disconnectPreview);
startButton.addEventListener('click', startRecording);
stopButton.addEventListener('click', stopRecording);

window.cameraApp.onPreviewError((message) => {
  if (!message) {
    return;
  }

  setStatus(`Preview error: ${message.trim()}`, 'error');
});

window.cameraApp.onRecordingError((message) => {
  if (!message) {
    return;
  }

  setStatus(`Recording error: ${message.trim()}`, 'error');
});

syncButtons();