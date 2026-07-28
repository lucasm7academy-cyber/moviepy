# Minimalist Password Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 100% local, Zero-Knowledge password manager (Web App + Chrome/Edge Manifest V3 Extension) using Vanilla JS and browser Web Crypto API (AES-256-GCM + PBKDF2).

**Architecture:** A standalone web app and extension pop-up sharing a core JS cryptography module. Data is encrypted using a Master Password with PBKDF2 key derivation and AES-256-GCM cipher before writing to storage or exporting to `.vault` files.

**Tech Stack:** HTML5, CSS3 (Modern Dark Glassmorphism), JavaScript (ES2022+), Web Crypto API (`window.crypto.subtle`), Chrome Extension Manifest V3.

## Global Constraints

- Zero external third-party JS library dependencies (uses native Web Crypto API).
- Storage format: JSON with `salt`, `iv`, and `ciphertext` encoded in hex strings.
- Zero plaintext passwords or master password stored persistently (kept strictly in memory state).
- All UI styled with sleek dark glassmorphism theme.

---

### Task 1: Core Cryptography Engine & Password Generator (`vault-app/crypto.js`)

**Files:**
- Create: `vault-app/crypto.js`
- Create: `vault-app/test_crypto.html` (Interactive browser-based test suite for crypto methods)

**Interfaces:**
- Consumes: Native `window.crypto.subtle` API
- Produces:
  - `VaultCrypto.deriveKey(masterPassword, saltHex)` -> Promise<CryptoKey>
  - `VaultCrypto.encryptVault(vaultDataObj, masterPassword, existingSaltHex)` -> Promise<{ salt, iv, ciphertext }>
  - `VaultCrypto.decryptVault(encryptedObj, masterPassword)` -> Promise<vaultDataObj>
  - `VaultCrypto.generatePassword(options)` -> string

- [ ] **Step 1: Create test_crypto.html to verify cryptography functionality**

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Vault Crypto Tests</title>
</head>
<body>
  <h1>Running Crypto Tests...</h1>
  <div id="logs"></div>
  <script src="crypto.js"></script>
  <script>
    async function runTests() {
      const logs = document.getElementById('logs');
      function log(msg, pass = true) {
        logs.innerHTML += `<p style="color: ${pass ? 'green' : 'red'}">${msg}</p>`;
      }
      try {
        const pass = "MasterSecret123!";
        const data = [{ id: "1", title: "TestSite", username: "admin", password: "SecretPassword!" }];
        
        const encrypted = await VaultCrypto.encryptVault(data, pass);
        log("1. Encryption succeeded");

        const decrypted = await VaultCrypto.decryptVault(encrypted, pass);
        log("2. Decryption succeeded. Data matches: " + (decrypted[0].password === "SecretPassword!"));

        try {
          await VaultCrypto.decryptVault(encrypted, "WrongPassword");
          log("3. Wrong password fail test FAILED", false);
        } catch (e) {
          log("3. Wrong password rejected as expected");
        }

        const genPass = VaultCrypto.generatePassword({ length: 16, uppercase: true, lowercase: true, numbers: true, symbols: true });
        log("4. Generated password length 16: " + (genPass.length === 16));

      } catch (err) {
        log("Test failed with error: " + err.message, false);
      }
    }
    runTests();
  </script>
</body>
</html>
```

- [ ] **Step 2: Implement VaultCrypto module in `vault-app/crypto.js`**

```javascript
const VaultCrypto = (function () {
  function bufferToHex(buffer) {
    return Array.from(new Uint8Array(buffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function hexToBuffer(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
    }
    return bytes.buffer;
  }

  async function deriveKey(masterPassword, salt) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(masterPassword),
      "PBKDF2",
      false,
      ["deriveKey"]
    );

    return window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt,
        iterations: 100000,
        hash: "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptVault(vaultDataObj, masterPassword, existingSaltHex = null) {
    const enc = new TextEncoder();
    const saltBytes = existingSaltHex ? new Uint8Array(hexToBuffer(existingSaltHex)) : window.crypto.getRandomValues(new Uint8Array(16));
    const ivBytes = window.crypto.getRandomValues(new Uint8Array(12));

    const key = await deriveKey(masterPassword, saltBytes);
    const encodedData = enc.encode(JSON.stringify(vaultDataObj));

    const encryptedBuffer = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: ivBytes },
      key,
      encodedData
    );

    return {
      version: 1,
      salt: bufferToHex(saltBytes),
      iv: bufferToHex(ivBytes),
      ciphertext: bufferToHex(encryptedBuffer)
    };
  }

  async function decryptVault(encryptedObj, masterPassword) {
    const saltBytes = hexToBuffer(encryptedObj.salt);
    const ivBytes = hexToBuffer(encryptedObj.iv);
    const cipherBuffer = hexToBuffer(encryptedObj.ciphertext);

    const key = await deriveKey(masterPassword, saltBytes);

    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(ivBytes) },
      key,
      cipherBuffer
    );

    const dec = new TextDecoder();
    return JSON.parse(dec.decode(decryptedBuffer));
  }

  function generatePassword(options = {}) {
    const length = options.length || 16;
    const uppercase = options.uppercase !== false;
    const lowercase = options.lowercase !== false;
    const numbers = options.numbers !== false;
    const symbols = options.symbols !== false;

    let chars = "";
    if (uppercase) chars += "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    if (lowercase) chars += "abcdefghijklmnopqrstuvwxyz";
    if (numbers) chars += "0123456789";
    if (symbols) chars += "!@#$%^&*()_+-=[]{}|;:,.<>?";

    if (!chars) chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

    const randomValues = new Uint32Array(length);
    window.crypto.getRandomValues(randomValues);

    let result = "";
    for (let i = 0; i < length; i++) {
      result += chars[randomValues[i] % chars.length];
    }
    return result;
  }

  return {
    deriveKey,
    encryptVault,
    decryptVault,
    generatePassword
  };
})();
```

- [ ] **Step 3: Run crypto tests in browser or runner to verify**

Run/open `vault-app/test_crypto.html` and verify all tests output GREEN success logs.

---

### Task 2: Core CSS Styling System (`vault-app/style.css`)

**Files:**
- Create: `vault-app/style.css`

**Interfaces:**
- Consumes: CSS variables for theme tokens.
- Produces: CSS classes for Layout, Glassmorphism Cards, Buttons, Inputs, Modals, Toasts, Badges.

- [ ] **Step 1: Create modern dark glassmorphism stylesheet in `vault-app/style.css`**

```css
:root {
  --bg-main: #0b0f19;
  --card-bg: rgba(22, 31, 51, 0.75);
  --card-border: rgba(255, 255, 255, 0.08);
  --primary: #6366f1;
  --primary-hover: #4f46e5;
  --accent: #8b5cf6;
  --text-main: #f8fafc;
  --text-muted: #94a3b8;
  --danger: #ef4444;
  --success: #10b981;
  --input-bg: rgba(15, 23, 42, 0.8);
  --radius: 12px;
  --font: 'Inter', system-ui, -apple-system, sans-serif;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  background: var(--bg-main);
  background-image: radial-gradient(circle at 10% 20%, rgba(99, 102, 241, 0.15) 0%, transparent 40%),
                    radial-gradient(circle at 90% 80%, rgba(139, 92, 246, 0.15) 0%, transparent 40%);
  color: var(--text-main);
  font-family: var(--font);
  min-height: 100vh;
  display: flex;
  justify-content: center;
  align-items: center;
}

.container {
  width: 100%;
  max-width: 800px;
  padding: 24px;
}

.glass-card {
  background: var(--card-bg);
  backdrop-filter: blur(16px);
  border: 1px solid var(--card-border);
  border-radius: var(--radius);
  padding: 24px;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.37);
}

h1, h2, h3 {
  font-weight: 700;
  letter-spacing: -0.02em;
}

.btn {
  background: var(--primary);
  color: #ffffff;
  border: none;
  border-radius: 8px;
  padding: 10px 18px;
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
  transition: all 0.2s ease;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.btn:hover {
  background: var(--primary-hover);
  transform: translateY(-1px);
}

.btn-secondary {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-main);
}

.btn-secondary:hover {
  background: rgba(255, 255, 255, 0.15);
}

.btn-danger {
  background: var(--danger);
}

.input-field {
  width: 100%;
  background: var(--input-bg);
  border: 1px solid var(--card-border);
  border-radius: 8px;
  padding: 12px 16px;
  color: var(--text-main);
  font-size: 14px;
  outline: none;
  transition: border-color 0.2s ease;
}

.input-field:focus {
  border-color: var(--primary);
}

.vault-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  background: rgba(15, 23, 42, 0.5);
  border: 1px solid var(--card-border);
  border-radius: 10px;
  margin-bottom: 10px;
  transition: all 0.2s ease;
}

.vault-item:hover {
  border-color: rgba(99, 102, 241, 0.4);
  background: rgba(15, 23, 42, 0.8);
}

.toast {
  position: fixed;
  bottom: 24px;
  right: 24px;
  background: #1e293b;
  border: 1px solid var(--primary);
  color: var(--text-main);
  padding: 12px 20px;
  border-radius: 8px;
  box-shadow: 0 10px 25px rgba(0,0,0,0.5);
  display: flex;
  align-items: center;
  gap: 10px;
  z-index: 9999;
  animation: slideUp 0.3s ease-out;
}

@keyframes slideUp {
  from { transform: translateY(20px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
```

---

### Task 3: Standalone Web App HTML & Logic (`vault-app/index.html` & `vault-app/app.js`)

**Files:**
- Create: `vault-app/index.html`
- Create: `vault-app/app.js`

**Interfaces:**
- Consumes: `VaultCrypto` module from `crypto.js`, `style.css`
- Produces: Web App interface for vault management, unlock screen, entry add/edit/delete, search, generator modal, export/import vault.

- [ ] **Step 1: Build `vault-app/index.html`**

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Cofre de Senhas Minimalista</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="container">
    <!-- Auth Card (Lock/Setup Screen) -->
    <div id="auth-screen" class="glass-card">
      <h2 id="auth-title" style="margin-bottom: 12px;">🔒 Cofre de Senhas</h2>
      <p id="auth-subtitle" style="color: var(--text-muted); margin-bottom: 20px; font-size: 14px;">Digite sua Senha Mestra para descriptografar o cofre.</p>
      
      <div style="margin-bottom: 16px;">
        <input type="password" id="master-password-input" class="input-field" placeholder="Sua Senha Mestra...">
      </div>
      
      <div id="confirm-pass-container" style="margin-bottom: 16px; display: none;">
        <input type="password" id="master-password-confirm" class="input-field" placeholder="Confirme a Senha Mestra...">
      </div>

      <button id="auth-btn" class="btn" style="width: 100%; justify-content: center;">Desbloquear Cofre</button>
    </div>

    <!-- Vault Main Screen (Hidden by default) -->
    <div id="vault-screen" class="glass-card" style="display: none;">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
        <h2>🔐 Meu Cofre</h2>
        <div style="display: flex; gap: 8px;">
          <button id="generator-open-btn" class="btn btn-secondary">⚡ Gerador</button>
          <button id="export-btn" class="btn btn-secondary">💾 Exportar</button>
          <button id="import-btn" class="btn btn-secondary">📥 Importar</button>
          <button id="lock-btn" class="btn btn-danger">🔒 Bloquear</button>
        </div>
      </div>

      <input type="file" id="import-file-input" style="display: none;" accept=".vault,.json">

      <div style="display: flex; gap: 10px; margin-bottom: 20px;">
        <input type="text" id="search-input" class="input-field" placeholder="🔍 Buscar serviço, usuário ou site...">
        <button id="add-entry-btn" class="btn">+ Nova Conta</button>
      </div>

      <!-- Entries List -->
      <div id="entries-list"></div>
    </div>
  </div>

  <!-- Modal Add/Edit Entry -->
  <div id="entry-modal" style="display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.7); backdrop-filter: blur(8px); justify-content: center; align-items: center; z-index: 1000;">
    <div class="glass-card" style="width: 100%; max-width: 450px;">
      <h3 id="modal-title" style="margin-bottom: 16px;">Adicionar Conta</h3>
      <input type="hidden" id="entry-id">
      
      <div style="margin-bottom: 12px;">
        <label style="font-size: 12px; color: var(--text-muted);">Serviço / Site</label>
        <input type="text" id="entry-title" class="input-field" placeholder="Ex: GitHub, Instagram">
      </div>
      <div style="margin-bottom: 12px;">
        <label style="font-size: 12px; color: var(--text-muted);">Usuário / Email / Login</label>
        <input type="text" id="entry-username" class="input-field" placeholder="seu@email.com">
      </div>
      <div style="margin-bottom: 12px; position: relative;">
        <label style="font-size: 12px; color: var(--text-muted);">Senha</label>
        <div style="display: flex; gap: 8px;">
          <input type="password" id="entry-password" class="input-field" placeholder="Senha da conta">
          <button id="gen-fill-btn" class="btn btn-secondary" title="Gerar senha forte">⚡</button>
        </div>
      </div>
      <div style="margin-bottom: 20px;">
        <label style="font-size: 12px; color: var(--text-muted);">URL do Site (opcional)</label>
        <input type="text" id="entry-url" class="input-field" placeholder="https://github.com">
      </div>

      <div style="display: flex; justify-content: flex-end; gap: 10px;">
        <button id="cancel-modal-btn" class="btn btn-secondary">Cancelar</button>
        <button id="save-entry-btn" class="btn">Salvar</button>
      </div>
    </div>
  </div>

  <script src="crypto.js"></script>
  <script src="app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Implement web app logic in `vault-app/app.js`**

```javascript
let currentMasterPassword = null;
let currentVaultData = [];
const STORAGE_KEY = 'vault_data_encrypted';

document.addEventListener('DOMContentLoaded', () => {
  initApp();
});

function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = `✨ <span>${msg}</span>`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

function initApp() {
  const storedEncrypted = localStorage.getItem(STORAGE_KEY);
  const authTitle = document.getElementById('auth-title');
  const authSubtitle = document.getElementById('auth-subtitle');
  const confirmContainer = document.getElementById('confirm-pass-container');

  if (!storedEncrypted) {
    authTitle.innerText = '🔑 Criar Senha Mestra';
    authSubtitle.innerText = 'Crie uma Senha Mestra forte. Ela é a ÚNICA forma de abrir seu cofre!';
    confirmContainer.style.display = 'block';
  } else {
    authTitle.innerText = '🔒 Cofre de Senhas';
    authSubtitle.innerText = 'Digite sua Senha Mestra para abrir seu cofre.';
    confirmContainer.style.display = 'none';
  }

  document.getElementById('auth-btn').onclick = handleAuth;
  document.getElementById('lock-btn').onclick = lockVault;
  document.getElementById('add-entry-btn').onclick = () => openModal();
  document.getElementById('cancel-modal-btn').onclick = closeModal;
  document.getElementById('save-entry-btn').onclick = saveEntry;
  document.getElementById('search-input').oninput = renderEntries;
  document.getElementById('gen-fill-btn').onclick = () => {
    document.getElementById('entry-password').value = VaultCrypto.generatePassword({ length: 18 });
  };
  document.getElementById('export-btn').onclick = exportVault;
  document.getElementById('import-btn').onclick = () => document.getElementById('import-file-input').click();
  document.getElementById('import-file-input').onchange = importVault;
}

async function handleAuth() {
  const pass = document.getElementById('master-password-input').value;
  const storedEncrypted = localStorage.getItem(STORAGE_KEY);

  if (!pass) return alert('Digite a Senha Mestra.');

  if (!storedEncrypted) {
    const passConfirm = document.getElementById('master-password-confirm').value;
    if (pass !== passConfirm) return alert('As senhas não coincidem!');
    
    currentMasterPassword = pass;
    currentVaultData = [];
    await saveVault();
    unlockVaultUI();
  } else {
    try {
      const encryptedObj = JSON.parse(storedEncrypted);
      currentVaultData = await VaultCrypto.decryptVault(encryptedObj, pass);
      currentMasterPassword = pass;
      unlockVaultUI();
    } catch (e) {
      alert('Senha Mestra incorreta ou cofre corrompido!');
    }
  }
}

function unlockVaultUI() {
  document.getElementById('auth-screen').style.display = 'none';
  document.getElementById('vault-screen').style.display = 'block';
  renderEntries();
}

function lockVault() {
  currentMasterPassword = null;
  currentVaultData = [];
  document.getElementById('master-password-input').value = '';
  document.getElementById('vault-screen').style.display = 'none';
  document.getElementById('auth-screen').style.display = 'block';
}

async function saveVault() {
  if (!currentMasterPassword) return;
  const encryptedObj = await VaultCrypto.encryptVault(currentVaultData, currentMasterPassword);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(encryptedObj));
}

function renderEntries() {
  const listEl = document.getElementById('entries-list');
  const query = document.getElementById('search-input').value.toLowerCase();
  listEl.innerHTML = '';

  const filtered = currentVaultData.filter(item => 
    item.title.toLowerCase().includes(query) || 
    item.username.toLowerCase().includes(query) || 
    (item.url && item.url.toLowerCase().includes(query))
  );

  if (filtered.length === 0) {
    listEl.innerHTML = `<p style="text-align: center; color: var(--text-muted); margin-top: 20px;">Nenhuma conta encontrada.</p>`;
    return;
  }

  filtered.forEach(item => {
    const div = document.createElement('div');
    div.className = 'vault-item';
    div.innerHTML = `
      <div>
        <strong style="font-size: 16px;">${escapeHtml(item.title)}</strong>
        <div style="font-size: 13px; color: var(--text-muted); margin-top: 4px;">👤 ${escapeHtml(item.username)}</div>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-secondary" onclick="copyText('${escapeHtml(item.username)}', 'Usuário')">📋 Usuário</button>
        <button class="btn btn-secondary" onclick="copyText('${escapeHtml(item.password)}', 'Senha')">🔑 Senha</button>
        <button class="btn btn-secondary" onclick="editEntry('${item.id}')">✏️</button>
        <button class="btn btn-danger" onclick="deleteEntry('${item.id}')">🗑️</button>
      </div>
    `;
    listEl.appendChild(div);
  });
}

function copyText(text, label) {
  navigator.clipboard.writeText(text);
  showToast(`${label} copiado!`);
}

function escapeHtml(str) {
  return (str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
}

function openModal(entry = null) {
  document.getElementById('entry-modal').style.display = 'flex';
  if (entry) {
    document.getElementById('modal-title').innerText = 'Editar Conta';
    document.getElementById('entry-id').value = entry.id;
    document.getElementById('entry-title').value = entry.title;
    document.getElementById('entry-username').value = entry.username;
    document.getElementById('entry-password').value = entry.password;
    document.getElementById('entry-url').value = entry.url || '';
  } else {
    document.getElementById('modal-title').innerText = 'Nova Conta';
    document.getElementById('entry-id').value = '';
    document.getElementById('entry-title').value = '';
    document.getElementById('entry-username').value = '';
    document.getElementById('entry-password').value = '';
    document.getElementById('entry-url').value = '';
  }
}

function closeModal() {
  document.getElementById('entry-modal').style.display = 'none';
}

async function saveEntry() {
  const id = document.getElementById('entry-id').value;
  const title = document.getElementById('entry-title').value;
  const username = document.getElementById('entry-username').value;
  const password = document.getElementById('entry-password').value;
  const url = document.getElementById('entry-url').value;

  if (!title || !password) return alert('Título e Senha são obrigatórios.');

  if (id) {
    const idx = currentVaultData.findIndex(item => item.id === id);
    if (idx !== -1) {
      currentVaultData[idx] = { ...currentVaultData[idx], title, username, password, url };
    }
  } else {
    currentVaultData.push({
      id: crypto.randomUUID(),
      title,
      username,
      password,
      url,
      createdAt: new Date().toISOString()
    });
  }

  await saveVault();
  closeModal();
  renderEntries();
  showToast('Conta salva com sucesso!');
}

async function deleteEntry(id) {
  if (!confirm('Deseja realmente excluir esta conta?')) return;
  currentVaultData = currentVaultData.filter(item => item.id !== id);
  await saveVault();
  renderEntries();
  showToast('Conta removida.');
}

function editEntry(id) {
  const item = currentVaultData.find(i => i.id === id);
  if (item) openModal(item);
}

function exportVault() {
  const data = localStorage.getItem(STORAGE_KEY);
  if (!data) return alert('Nenhum cofre para exportar.');
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `backup_cofre_${new Date().toISOString().slice(0,10)}.vault`;
  a.click();
  showToast('Arquivo de backup exportado!');
}

function importVault(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (evt) => {
    try {
      const content = evt.target.result;
      JSON.parse(content); // Test JSON parse
      localStorage.setItem(STORAGE_KEY, content);
      alert('Backup importado! Agora digite a Senha Mestra correspondente.');
      lockVault();
    } catch (err) {
      alert('Arquivo de backup inválido.');
    }
  };
  reader.readAsText(file);
}
```

---

### Task 4: Chrome Extension Manifest V3 & Extension Popup (`vault-app/manifest.json`, `vault-app/popup.html`, `vault-app/popup.js`, `vault-app/icons`)

**Files:**
- Create: `vault-app/manifest.json`
- Create: `vault-app/popup.html`
- Create: `vault-app/popup.js`
- Create: `vault-app/icons/icon16.png`, `icon48.png`, `icon128.png` (or SVG icon)

**Interfaces:**
- Consumes: Chrome Extension APIs (`chrome.tabs`, `chrome.storage.local`), `VaultCrypto` module
- Produces: Popup UI running inside extension toolbar with active tab domain match & auto-fill / copy options.

- [ ] **Step 1: Create `vault-app/manifest.json`**

```json
{
  "manifest_version": 3,
  "name": "Cofre de Senhas Minimalista",
  "version": "1.0.0",
  "description": "Gerenciador de senhas 100% local, seguro e minimalista.",
  "permissions": [
    "storage",
    "activeTab"
  ],
  "action": {
    "default_popup": "popup.html",
    "default_title": "Abrir Cofre"
  },
  "icons": {
    "16": "icons/icon16.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png"
  }
}
```

- [ ] **Step 2: Create `vault-app/popup.html`**

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <style>
    body {
      width: 340px;
      min-height: 400px;
      margin: 0;
      padding: 16px;
      background: #0b0f19;
      color: #f8fafc;
      font-family: 'Inter', system-ui, sans-serif;
    }
    .btn-small {
      padding: 6px 12px;
      font-size: 12px;
    }
  </style>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div id="ext-auth" class="glass-card" style="padding: 16px;">
    <h3 style="margin-bottom: 8px;">🔑 Desbloquear Cofre</h3>
    <input type="password" id="ext-master-pass" class="input-field" placeholder="Senha Mestra..." style="margin-bottom: 12px;">
    <button id="ext-auth-btn" class="btn" style="width: 100%; justify-content: center;">Entrar</button>
  </div>

  <div id="ext-vault" style="display: none;">
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
      <span style="font-size: 14px; font-weight: bold;">🔐 Cofre</span>
      <button id="ext-lock-btn" class="btn btn-secondary btn-small">Bloquear</button>
    </div>
    <div id="active-domain-badge" style="font-size: 12px; color: #8b5cf6; margin-bottom: 10px; font-weight: 600;"></div>
    <input type="text" id="ext-search" class="input-field" placeholder="🔍 Buscar..." style="margin-bottom: 12px; padding: 8px 12px;">
    <div id="ext-entries-list" style="max-height: 300px; overflow-y: auto;"></div>
  </div>

  <script src="crypto.js"></script>
  <script src="popup.js"></script>
</body>
</html>
```

- [ ] **Step 3: Create `vault-app/popup.js`**

```javascript
let extMasterPass = null;
let extVaultData = [];

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('ext-auth-btn').onclick = unlockExtVault;
  document.getElementById('ext-lock-btn').onclick = lockExtVault;
  document.getElementById('ext-search').oninput = renderExtEntries;
});

async function unlockExtVault() {
  const pass = document.getElementById('ext-master-pass').value;
  if (!pass) return;

  chrome.storage.local.get(['vault_data_encrypted'], async (result) => {
    let encryptedData = result.vault_data_encrypted;

    // Fallback check localStorage if extension storage empty
    if (!encryptedData && typeof localStorage !== 'undefined') {
      encryptedData = localStorage.getItem('vault_data_encrypted');
    }

    if (!encryptedData) {
      alert('Nenhum cofre encontrado. Abra o App Web para criar seu cofre primeiro.');
      return;
    }

    try {
      const encryptedObj = typeof encryptedData === 'string' ? JSON.parse(encryptedData) : encryptedData;
      extVaultData = await VaultCrypto.decryptVault(encryptedObj, pass);
      extMasterPass = pass;
      document.getElementById('ext-auth').style.display = 'none';
      document.getElementById('ext-vault').style.display = 'block';

      // Detect active tab domain
      if (chrome.tabs && chrome.tabs.query) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0] && tabs[0].url) {
            try {
              const domain = new URL(tabs[0].url).hostname.replace('www.', '');
              document.getElementById('active-domain-badge').innerText = `🌐 Site atual: ${domain}`;
              document.getElementById('ext-search').value = domain;
            } catch (e) {}
          }
          renderExtEntries();
        });
      } else {
        renderExtEntries();
      }
    } catch (e) {
      alert('Senha Mestra incorreta.');
    }
  });
}

function lockExtVault() {
  extMasterPass = null;
  extVaultData = [];
  document.getElementById('ext-master-pass').value = '';
  document.getElementById('ext-vault').style.display = 'none';
  document.getElementById('ext-auth').style.display = 'block';
}

function renderExtEntries() {
  const listEl = document.getElementById('ext-entries-list');
  const query = document.getElementById('ext-search').value.toLowerCase();
  listEl.innerHTML = '';

  const filtered = extVaultData.filter(item =>
    item.title.toLowerCase().includes(query) ||
    item.username.toLowerCase().includes(query) ||
    (item.url && item.url.toLowerCase().includes(query))
  );

  if (filtered.length === 0) {
    listEl.innerHTML = `<p style="font-size: 12px; color: var(--text-muted); text-align: center;">Nenhuma conta encontrada.</p>`;
    return;
  }

  filtered.forEach(item => {
    const div = document.createElement('div');
    div.className = 'vault-item';
    div.style.padding = '10px 12px';
    div.style.marginBottom = '6px';
    div.innerHTML = `
      <div style="overflow: hidden;">
        <strong style="font-size: 13px; display: block; text-overflow: ellipsis; white-space: nowrap; overflow: hidden;">${escapeHtml(item.title)}</strong>
        <span style="font-size: 11px; color: var(--text-muted);">${escapeHtml(item.username)}</span>
      </div>
      <div style="display: flex; gap: 4px;">
        <button class="btn btn-secondary btn-small" title="Copiar Usuário" onclick="copyExtText('${escapeHtml(item.username)}')">📋</button>
        <button class="btn btn-secondary btn-small" title="Copiar Senha" onclick="copyExtText('${escapeHtml(item.password)}')">🔑</button>
      </div>
    `;
    listEl.appendChild(div);
  });
}

function copyExtText(text) {
  navigator.clipboard.writeText(text);
  alert('Copiado!');
}

function escapeHtml(str) {
  return (str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
}
```

- [ ] **Step 4: Generate basic icons for Chrome Extension**
Generate 16x16, 48x48, 128x128 PNG icons using canvas/script.

---

### Task 5: End-to-End Verification & Documentation

**Files:**
- Create: `vault-app/README.md`

- [ ] **Step 1: Test cryptography test suite in browser (`vault-app/test_crypto.html`)**
- [ ] **Step 2: Test standalone Web App UI (`vault-app/index.html`)**
- [ ] **Step 3: Write user instructions in `vault-app/README.md` for loading extension in Chrome (`chrome://extensions`)**
