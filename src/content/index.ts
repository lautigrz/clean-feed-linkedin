import type { ExtensionMessage, SettingsResponse } from "../types/messages";
import { DEFAULT_SETTINGS } from "../types/settings";
import { FeedObserver } from "./observer";
import { PostManager } from "./post-manager";

async function bootstrap(): Promise<void> {
  let settings = DEFAULT_SETTINGS;
  try {
    const response = (await chrome.runtime.sendMessage({
      type: "GET_SETTINGS",
    } satisfies ExtensionMessage)) as SettingsResponse | undefined;
    if (response?.ok && response.settings) {
      settings = response.settings;
    }
  } catch {
    // Fallback to defaults if background is still waking up
  }

  const manager = new PostManager(settings);
  const observer = new FeedObserver({
    debounceMs: 250,
    onFeedMutation: () => manager.scanFeed(),
    onNavigation: () => manager.scanFeed(),
  });

  chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
    if (message.type === "SETTINGS_CHANGED") {
      manager.updateSettings(message.settings);
    } else if (message.type === "RESTORE_POST_IN_TAB") {
      manager.restoreByHash(message.hash);
    }
  });

  console.info(
    `[LinkedIn Clean Feed] Iniciado en LinkedIn (activo: ${settings.enabled}, modo: ${settings.mode})`,
  );
  observer.start();
}

void bootstrap();
