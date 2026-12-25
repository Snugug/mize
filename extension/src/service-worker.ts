/**
 * Stateless MV3 service worker: opens Mize Recipe Clipper side panel on toolbar icon click.
 */

function configureSidePanel(): void {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
}

configureSidePanel();

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
});
