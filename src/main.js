const { app, BrowserWindow, ipcMain, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const StreamHubController = require('./streamhub-controller');

let mainWindow;
let controller = null;
let settings = {};

// macOS Local Network TCC probe — triggers the system permission prompt
let localNetworkProbed = false;
function probeLocalNetwork() {
  if (process.platform !== 'darwin' || localNetworkProbed) return;
  localNetworkProbed = true;
  try {
    const probePath = path.join(app.isPackaged
      ? process.resourcesPath
      : path.join(__dirname, 'native'), 'probe_local_network.node');
    const addon = require(probePath);
    addon.probe('_http._tcp');
  } catch (e) {
    console.error('Local network probe failed:', e.message);
  }
}

// Settings persistence
function getSettingsPath() {
  return path.join(app.getPath('userData'), 'mojo-pro-settings.json');
}

function loadSettings() {
  try {
    const data = fs.readFileSync(getSettingsPath(), 'utf-8');
    settings = JSON.parse(data);
  } catch (e) {
    settings = {
      connection: { host: '', port: 8896, apiKey: '', useTls: true },
      selectedInputId: null,
      pollInterval: 3000,
      autoConnect: false,
      activeTab: 'setup'
    };
  }
  if (!settings.connection) settings.connection = { host: '', port: 8896, apiKey: '', useTls: true };
}

function saveSettings() {
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2));
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

// Controller event wiring
function attachControllerEvents(ctrl) {
  ctrl.on('connected', (serverInfo) => {
    sendToRenderer('streamhub-connected', serverInfo);
  });

  ctrl.on('disconnected', () => {
    sendToRenderer('streamhub-disconnected');
  });

  ctrl.on('error', (err) => {
    sendToRenderer('streamhub-error', err.message || String(err));
  });

  ctrl.on('inputs-updated', (inputs) => {
    sendToRenderer('inputs-updated', inputs);
  });

  ctrl.on('camera-list-updated', (data) => {
    sendToRenderer('camera-list-updated', data);
  });

  ctrl.on('camera-settings-updated', (data) => {
    sendToRenderer('camera-settings-updated', data);
  });

  ctrl.on('camera-switched', (data) => {
    sendToRenderer('camera-switched', data);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: settings.windowWidth || 1100,
    height: settings.windowHeight || 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#1a1a2e',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('resize', () => {
    const [w, h] = mainWindow.getSize();
    settings.windowWidth = w;
    settings.windowHeight = h;
    saveSettings();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Register IPC handlers
function setupIPC() {
  // Connection
  ipcMain.handle('connect-streamhub', async (event, config) => {
    try {
      probeLocalNetwork();
      Object.assign(settings.connection, config);
      saveSettings();

      if (controller) {
        controller.removeAllListeners();
        await controller.disconnect().catch(() => {});
      }

      controller = new StreamHubController({
        host: config.host,
        port: config.port,
        apiKey: config.apiKey,
        useTls: config.useTls,
        pollInterval: settings.pollInterval || 3000,
        timeout: 10000
      });

      attachControllerEvents(controller);

      // Restore selected input if any
      if (settings.selectedInputId) {
        controller.setSelectedInput(settings.selectedInputId);
      }

      await controller.connect();
      return { success: true, data: controller.getState() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('disconnect-streamhub', async () => {
    try {
      if (controller) {
        controller.removeAllListeners();
        await controller.disconnect().catch(() => {});
        controller = null;
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('get-connection-status', () => {
    return {
      connected: controller?.isConnected() || false,
      serverInfo: controller?.serverInfo || null
    };
  });

  // Inputs
  ipcMain.handle('get-inputs', async () => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      const inputs = await controller.fetchInputs();
      return { success: true, data: inputs };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('get-input-detail', async (event, inputId) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      const detail = await controller.fetchInputDetail(inputId);
      return { success: true, data: detail };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('select-input', async (event, inputId) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      controller.setSelectedInput(inputId);
      settings.selectedInputId = inputId;
      saveSettings();

      // Fetch camera data for the selected input
      const cameras = await controller.fetchCameraList(inputId).catch(() => null);
      const cameraSettings = await controller.fetchCameraSettings(inputId).catch(() => null);
      return { success: true, data: { cameras, cameraSettings } };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Cameras
  ipcMain.handle('get-camera-list', async (event, inputId) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      const cameras = await controller.fetchCameraList(inputId);
      return { success: true, data: cameras };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('set-active-camera', async (event, inputId, cameraName) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      await controller.setActiveCamera(inputId, cameraName);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Camera settings
  ipcMain.handle('get-camera-settings', async (event, inputId) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      const cameraSettings = await controller.fetchCameraSettings(inputId);
      return { success: true, data: cameraSettings };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('update-camera-settings', async (event, inputId, settingsObj) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      await controller.updateCameraSettings(inputId, settingsObj);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Recording
  ipcMain.handle('set-recording', async (event, inputId, action) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      await controller.setRecording(inputId, action);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Live streaming
  ipcMain.handle('set-live', async (event, inputId, action) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      await controller.setLive(inputId, action);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Preview
  ipcMain.handle('get-preview', async (event, inputId) => {
    try {
      if (!controller?.isConnected()) return { success: false, error: 'Not connected' };
      const preview = await controller.fetchPreview(inputId);
      return { success: true, data: preview };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Settings
  ipcMain.handle('get-settings', () => {
    return settings;
  });

  ipcMain.handle('save-settings', (event, newSettings) => {
    try {
      Object.assign(settings, newSettings);
      saveSettings();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // App info
  ipcMain.handle('get-version', () => {
    return app.getVersion();
  });
}

// App lifecycle
app.whenReady().then(async () => {
  loadSettings();

  // Custom About window
  const iconsPath = path.join(__dirname, '..', 'icons');
  const buildPath = path.join(__dirname, '..', 'build');

  let aboutWindow = null;
  function showAboutWindow() {
    if (aboutWindow) { aboutWindow.focus(); return; }

    aboutWindow = new BrowserWindow({
      width: 380,
      height: 420,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#1a1a2e',
      titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
      title: 'About MojoPro',
      webPreferences: { nodeIntegration: false, contextIsolation: true }
    });

    const appIconB64 = fs.readFileSync(path.join(buildPath, 'icon.png')).toString('base64');
    const companyLogoB64 = fs.readFileSync(path.join(iconsPath, 'company-logo.png')).toString('base64');
    const version = app.getVersion();

    aboutWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!DOCTYPE html>
<html><head><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
    color: #e0e0e0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100vh;
    -webkit-app-region: drag;
    user-select: none;
    text-align: center;
    padding: 30px;
  }
  .app-icon { width: 96px; height: 96px; margin-bottom: 16px; }
  .app-name { font-size: 20px; font-weight: 600; margin-bottom: 4px; color: #fff; }
  .version { font-size: 13px; color: #888; margin-bottom: 20px; }
  .description { font-size: 12px; color: #999; line-height: 1.5; margin-bottom: 24px; max-width: 300px; }
  .divider { width: 60px; height: 1px; background: rgba(255,255,255,0.15); margin-bottom: 24px; }
  .company-logo { height: 40px; margin-bottom: 8px; opacity: 0.9; }
  .copyright { font-size: 11px; color: #666; }
</style></head><body>
  <img class="app-icon" src="data:image/png;base64,${appIconB64}">
  <div class="app-name">MojoPro</div>
  <div class="version">Version ${version}</div>
  <div class="description">Control MojoPro cameras via Haivision StreamHub REST API</div>
  <div class="divider"></div>
  <img class="company-logo" src="data:image/png;base64,${companyLogoB64}">
  <div class="copyright">\u00A9 2026 Video Walrus Ltd</div>
</body></html>`)}`);

    aboutWindow.setMenu(null);
    aboutWindow.on('closed', () => { aboutWindow = null; });
  }

  // Application menu
  const isMac = process.platform === 'darwin';
  const menuTemplate = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { label: 'About MojoPro', click: showAboutWindow },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' }, { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' }
        ] : [
          { role: 'close' }
        ])
      ]
    },
    ...(!isMac ? [{
      label: 'Help',
      submenu: [
        { label: 'About MojoPro', click: showAboutWindow }
      ]
    }] : [])
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  // Set up IPC handlers
  setupIPC();

  // Create window
  createWindow();
});

app.on('window-all-closed', () => {
  if (controller) {
    controller.removeAllListeners();
    controller.disconnect().catch(() => {});
    controller = null;
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
