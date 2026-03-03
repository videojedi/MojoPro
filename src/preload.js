const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mojoPro', {
  // Connection
  connectStreamHub: (config) => ipcRenderer.invoke('connect-streamhub', config),
  disconnectStreamHub: () => ipcRenderer.invoke('disconnect-streamhub'),
  getConnectionStatus: () => ipcRenderer.invoke('get-connection-status'),

  // Inputs
  getInputs: () => ipcRenderer.invoke('get-inputs'),
  getInputDetail: (inputId) => ipcRenderer.invoke('get-input-detail', inputId),
  selectInput: (inputId) => ipcRenderer.invoke('select-input', inputId),

  // Cameras
  getCameraList: (inputId) => ipcRenderer.invoke('get-camera-list', inputId),
  setActiveCamera: (inputId, cameraName) => ipcRenderer.invoke('set-active-camera', inputId, cameraName),

  // Camera settings
  getCameraSettings: (inputId) => ipcRenderer.invoke('get-camera-settings', inputId),
  updateCameraSettings: (inputId, settings) => ipcRenderer.invoke('update-camera-settings', inputId, settings),

  // Recording
  setRecording: (inputId, action) => ipcRenderer.invoke('set-recording', inputId, action),

  // Live streaming
  setLive: (inputId, action) => ipcRenderer.invoke('set-live', inputId, action),

  // Preview
  getPreview: (inputId) => ipcRenderer.invoke('get-preview', inputId),

  // Settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),

  // App info
  getVersion: () => ipcRenderer.invoke('get-version'),

  // Push event listeners
  onStreamHubConnected: (cb) => ipcRenderer.on('streamhub-connected', (_, info) => cb(info)),
  onStreamHubDisconnected: (cb) => ipcRenderer.on('streamhub-disconnected', () => cb()),
  onStreamHubError: (cb) => ipcRenderer.on('streamhub-error', (_, err) => cb(err)),
  onInputsUpdated: (cb) => ipcRenderer.on('inputs-updated', (_, inputs) => cb(inputs)),
  onCameraListUpdated: (cb) => ipcRenderer.on('camera-list-updated', (_, data) => cb(data)),
  onCameraSettingsUpdated: (cb) => ipcRenderer.on('camera-settings-updated', (_, data) => cb(data)),
  onCameraSwitched: (cb) => ipcRenderer.on('camera-switched', (_, data) => cb(data)),

  removeAllListeners: (channel) => ipcRenderer.removeAllListeners(channel)
});
