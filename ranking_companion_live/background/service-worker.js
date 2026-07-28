/**
 * MoviePy Ranking Companion — Background Service Worker
 *
 * Responsibilities:
 *   1. Open the side panel when the extension icon is clicked.
 *   2. Keep background messaging channel open.
 */

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // PANEL_PING é respondido SÓ pelo painel: é assim que o content script
  // descobre se o painel desta extensão está aberto. Se o service worker
  // respondesse, a resposta seria sempre "sim" e as duas extensões MoviePy
  // desenhariam a caixinha de título ao mesmo tempo.
  if (message && message.type === "PANEL_PING") return false;
  sendResponse({ status: "received" });
  return true;
});
