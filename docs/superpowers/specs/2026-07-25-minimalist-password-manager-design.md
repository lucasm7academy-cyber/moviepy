# Especificação de Design: Gerenciador de Senhas Minimalista & Seguro (App Web + Extensão V3)

**Data:** 2026-07-25  
**Status:** Aprovado pelo Usuário  

---

## 1. Visão Geral

Desenvolvimento de um gerenciador de senhas minimalista, 100% local, altamente seguro e sem dependência de servidores externos (Arquitetura Zero-Knowledge). O projeto é composto por:
1. **App Web Standalone (`index.html`):** Cofre visual completo com gerador de senhas, gerenciamento de contas e exportação/importação de backups.
2. **Extensão de Navegador Chrome/Edge Manifest V3 (`popup.html`):** Acesso rápido às credenciais filtradas automaticamente pelo domínio da aba ativa do navegador.

---

## 2. Arquitetura de Segurança (Zero-Knowledge)

### 2.1 Criptografia
- **Derivação de Chave:** PBKDF2 com HMAC-SHA-256, 100.000 iterações e Salt aleatório de 16 bytes.
- **Criptografia de Dados:** AES-GCM (256-bit) com IV (Initialization Vector) de 12 bytes gerado a cada salvamento via `window.crypto.getRandomValues`.
- **Formato dos Dados Armazenados:**
  ```json
  {
    "version": 1,
    "salt": "hex_string",
    "iv": "hex_string",
    "ciphertext": "hex_string"
  }
  ```
- **Texto Puro (Descriptografado em memória RAM):**
  ```json
  [
    {
      "id": "uuid_v4",
      "title": "Nome do Serviço",
      "username": "usuario@email.com",
      "password": "senha_segura_123",
      "url": "https://exemplo.com",
      "notes": "Notas opcionais",
      "updatedAt": "2026-07-25T17:21:50-03:00"
    }
  ]
  ```

---

## 3. Design Visual & UI System

- **Tema:** Dark / Sleek Minimalist com elementos de vidro (*glassmorphism*).
- **Cores Principais:**
  - Fundo: `#0f172a` (Slate 900)
  - Card / Painéis: `#1e293b` (Slate 800) com bordas `#334155` (Slate 700)
  - Destaques / Ação: `#6366f1` (Indigo 500) e `#8b5cf6` (Violet 500)
  - Texto Primário: `#f8fafc`
  - Texto Secundário: `#94a3b8`
- **Componentes:**
  - Modal de adicionar/editar conta.
  - Toasts discretos para feedback ("Copiado para a área de transferência!").
  - Alternador de visibilidade de senha com máscara (`••••••••`).

---

## 4. Estrutura de Arquivos

O projeto será mantido no diretório `vault-app/`:

- `vault-app/manifest.json`: Configuração Manifest V3 para Extensão Chrome/Edge.
- `vault-app/index.html`: Interface do App Web.
- `vault-app/popup.html`: Interface Pop-up da Extensão.
- `vault-app/style.css`: Estilos CSS universais responsivos.
- `vault-app/crypto.js`: Módulo de criptografia (PBKDF2, AES-GCM, Gerador de Senhas).
- `vault-app/app.js`: Controlador da interface do App Web.
- `vault-app/popup.js`: Controlador da Extensão (com detecção do domínio da aba ativa).
- `vault-app/icons/`: Ícones (16x16, 48x48, 128x128 em SVG/PNG).

---

## 5. Funcionalidades Detalhadas

1. **Configuração Inicial & Desbloqueio:**
   - Criação de Senha Mestra (com confirmação).
   - Validação de Senha Mestra com tentativa de descriptografia de teste.
2. **Gerenciamento de Credenciais:**
   - Adicionar, editar, buscar e remover credenciais.
   - Cópia com 1-clique para usuário e senha.
3. **Gerador de Senhas Forte:**
   - Slider de 8 a 32 caracteres.
   - Alternadores para maiúsculas, minúsculas, números e símbolos especiais.
4. **Backup e Recuperação (Import / Export):**
   - Exportar cofre criptografado em arquivo `.vault`.
   - Importar cofre existente fornecendo a Senha Mestra associada.
5. **Integração com Extensão (Manifest V3):**
   - Leitura de `chrome.tabs.query` para obter a URL da página atual.
   - Filtragem automática de credenciais cujo domínio coincida com a URL ativa.
