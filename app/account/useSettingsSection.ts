import { useEffect, useState } from 'react';
import { z } from 'zod';

export const settingsSections = [
  'password',
  'email',
  'capture',
  'categories',
  'rules',
  'patterns',
  'deletion',
] as const;

export type SettingsSection = (typeof settingsSections)[number];

const settingsEntrySchema = z.object({ settingsSection: z.enum(settingsSections) });

function sectionOfEntry(entry: unknown): SettingsSection | null {
  const parsed = settingsEntrySchema.safeParse(entry);
  return parsed.success ? parsed.data.settingsSection : null;
}

/**
 * Which settings sub-screen is open. Each one is a history entry, so the browser's back
 * and Android's hardware back (the WebView goes back in history) return to the index.
 */
export function useSettingsSection(): {
  section: SettingsSection | null;
  open: (next: SettingsSection) => void;
  close: () => void;
} {
  const [section, setSection] = useState<SettingsSection | null>(null);

  useEffect(() => {
    const followHistory = (event: PopStateEvent) => setSection(sectionOfEntry(event.state));
    addEventListener('popstate', followHistory);
    return () => removeEventListener('popstate', followHistory);
  }, []);

  function open(next: SettingsSection) {
    history.pushState({ settingsSection: next }, '');
    setSection(next);
  }

  function close() {
    setSection(null);
    // Leaving by any route consumes the sub-screen's entry, so a later back is never a dead press.
    if (sectionOfEntry(history.state) !== null) history.back();
  }

  return { section, open, close };
}
