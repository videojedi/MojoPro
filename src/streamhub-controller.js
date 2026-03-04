const EventEmitter = require('events');
const https = require('https');
const http = require('http');

class StreamHubController extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = options.host || '127.0.0.1';
    this.port = options.port || 8896;
    this.apiKey = options.apiKey || '';
    this.useTls = options.useTls !== false;
    this.pollInterval = options.pollInterval || 3000;
    this.timeout = options.timeout || 10000;

    this.connected = false;
    this.serverInfo = null;
    this.inputs = [];
    this.selectedInputId = null;
    this.cameras = null;
    this.cameraSettings = null;
    this.pollTimer = null;
    this.pollCycle = 0;
    this._settingsUpdateTime = 0;
    this._consecutiveErrors = 0;
  }

  async connect() {
    const result = await this._request('GET', '/');
    if (result.status === 401) {
      throw new Error('Unauthorized - check API key');
    }
    if (result.status !== 200) {
      throw new Error(`StreamHub returned ${result.status}`);
    }
    this.connected = true;
    this.serverInfo = result.data;
    this.emit('connected', this.serverInfo);
    this._startPolling();
    return this.serverInfo;
  }

  async disconnect() {
    this._stopPolling();
    this.connected = false;
    this.serverInfo = null;
    this.inputs = [];
    this.cameras = null;
    this.cameraSettings = null;
    this.selectedInputId = null;
    this.emit('disconnected');
  }

  isConnected() {
    return this.connected;
  }

  getState() {
    return {
      connected: this.connected,
      serverInfo: this.serverInfo,
      inputs: this.inputs,
      selectedInputId: this.selectedInputId,
      cameras: this.cameras,
      cameraSettings: this.cameraSettings
    };
  }

  setSelectedInput(inputId) {
    this.selectedInputId = inputId;
    this.cameras = null;
    this.cameraSettings = null;
  }

  async fetchInputs() {
    const result = await this._request('GET', '/inputs');
    if (result.status === 200) {
      this.inputs = result.data?.inputs || result.data?.channels || [];
      if (!Array.isArray(this.inputs)) this.inputs = [];
      this.emit('inputs-updated', this.inputs);
    }
    return this.inputs;
  }

  async fetchInputDetail(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}`);
    if (result.status === 200) {
      return result.data;
    }
    throw new Error(`Failed to fetch input ${inputId}: ${result.status}`);
  }

  async fetchCameraList(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}/mojoPro/cameraList`);
    if (result.status === 200) {
      this.cameras = result.data;
      this.emit('camera-list-updated', { inputId, cameras: this.cameras });
      return this.cameras;
    }
    throw new Error(`Failed to fetch camera list: ${result.status}`);
  }

  async setActiveCamera(inputId, cameraName) {
    const result = await this._request('POST', `/inputs/${inputId}/mojoPro/camera/${encodeURIComponent(cameraName)}`);
    if (result.status === 200) {
      this.emit('camera-switched', { inputId, cameraName });
      return result.data;
    }
    throw new Error(`Failed to set camera: ${result.status}`);
  }

  async fetchCameraSettings(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}/mojoPro/cameraSettings`);
    if (result.status === 200) {
      // API returns { cameraSettings: "<JSON string>" } - need to parse the inner string
      let parsed = result.data;
      if (parsed && typeof parsed.cameraSettings === 'string') {
        try {
          parsed = JSON.parse(parsed.cameraSettings);
        } catch (e) {
          console.error('[StreamHub] Failed to parse cameraSettings JSON string:', e.message);
        }
      } else if (parsed && typeof parsed.cameraSettings === 'object') {
        parsed = parsed.cameraSettings;
      }
      this.cameraSettings = parsed;
      this.emit('camera-settings-updated', { inputId, settings: this.cameraSettings });
      return this.cameraSettings;
    }
    throw new Error(`Failed to fetch camera settings: ${result.status}`);
  }

  async updateCameraSettings(inputId, settingsObj) {
    // Suppress poll-driven settings fetches for 5s so the device has time to apply the change
    this._settingsUpdateTime = Date.now();
    const result = await this._request('POST', `/inputs/${inputId}/mojoPro/cameraSettings`, settingsObj);
    if (result.status === 200) {
      return result.data;
    }
    throw new Error(`Failed to update camera settings: ${result.status}`);
  }

  async setRecording(inputId, action) {
    const result = await this._request('GET', `/inputs/${inputId}/record/${action}`);
    if (result.status === 200) {
      this.emit('recording-changed', { inputId, action });
      return result.data;
    }
    throw new Error(`Failed to ${action} recording: ${result.status}`);
  }

  async setLive(inputId, action) {
    const result = await this._request('GET', `/inputs/${inputId}/live/${action}`);
    if (result.status === 200) {
      this.emit('live-changed', { inputId, action });
      return result.data;
    }
    throw new Error(`Failed to ${action} live: ${result.status}`);
  }

  async fetchPreview(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}/preview`);
    if (result.status === 200) {
      return result.data;
    }
    throw new Error(`Failed to fetch preview: ${result.status}`);
  }

  async fetchLiveProfile(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}/live/profile`);
    if (result.status === 200) {
      return result.data;
    }
    throw new Error(`Failed to fetch live profile: ${result.status}`);
  }

  async fetchLiveInfo(inputId) {
    const result = await this._request('GET', `/inputs/${inputId}/live/info`);
    if (result.status === 200) {
      return result.data;
    }
    throw new Error(`Failed to fetch live info: ${result.status}`);
  }

  // Private: HTTP request helper
  _request(method, urlPath, body = null) {
    return new Promise((resolve, reject) => {
      const mod = this.useTls ? https : http;
      const separator = urlPath.includes('?') ? '&' : '?';
      const fullPath = `${urlPath}${separator}api_key=${encodeURIComponent(this.apiKey)}`;

      const options = {
        hostname: this.host,
        port: this.port,
        path: fullPath,
        method,
        headers: {},
        rejectUnauthorized: false,
        timeout: this.timeout
      };

      if (body) {
        const bodyStr = JSON.stringify(body);
        options.headers['Content-Type'] = 'application/json';
        options.headers['Content-Length'] = Buffer.byteLength(bodyStr);
      }

      let settled = false;
      const req = mod.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (settled) return;
          settled = true;
          try {
            resolve({ status: res.statusCode, data: JSON.parse(data) });
          } catch (e) {
            resolve({ status: res.statusCode, data });
          }
        });
      });

      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
      req.on('timeout', () => {
        if (settled) return;
        settled = true;
        req.destroy();
        reject(new Error('Request timeout'));
      });

      if (body) {
        req.write(JSON.stringify(body));
      }
      req.end();
    });
  }

  // Private: polling
  _startPolling() {
    this._stopPolling();
    this.pollCycle = 0;
    this.pollTimer = setInterval(async () => {
      try {
        await this.fetchInputs();
        if (this.selectedInputId) {
          // Skip settings fetch for 5s after a settings update to let the device apply changes
          const settingsCooldown = Date.now() - this._settingsUpdateTime < 5000;
          if (!settingsCooldown) {
            await this.fetchCameraSettings(this.selectedInputId);
          }
          // Camera list changes rarely, fetch every 3rd cycle
          if (this.pollCycle % 3 === 0) {
            await this.fetchCameraList(this.selectedInputId);
          }
        }
        this.pollCycle++;
        this._consecutiveErrors = 0;
      } catch (err) {
        if (this._isNetworkError(err)) {
          this._consecutiveErrors++;
          if (this._consecutiveErrors >= 3) {
            this.connected = false;
            this._stopPolling();
            this.emit('disconnected');
          }
        } else {
          this.emit('error', err);
        }
      }
    }, this.pollInterval);
  }

  _stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _isNetworkError(err) {
    const msg = err.message || '';
    return msg.includes('ECONNREFUSED') ||
           msg.includes('ETIMEDOUT') ||
           msg.includes('ENOTFOUND') ||
           msg.includes('EHOSTUNREACH') ||
           msg.includes('Request timeout') ||
           msg.includes('socket hang up');
  }
}

module.exports = StreamHubController;
