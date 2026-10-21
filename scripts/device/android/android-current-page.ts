import { expect, type AndroidDevice, type Page } from '@playwright/test';

// webView({pkg}) can return the old cached view between process death and the
// next discovery event. Match the live process, and tolerate only pidof's
// normal 'not running yet' result while the new process is being created.
export async function androidCurrentPage(
  device: AndroidDevice,
  readPid: () => Promise<{ stdout: string }>,
) {
  let page: Page | undefined;

  await expect
    .poll(
      async () => {
        let result;

        try {
          result = await readPid();
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 1)
            return false;
          throw error;
        }

        const pid = Number(result.stdout.trim());
        if (!Number.isInteger(pid) || pid <= 0) return false;
        const view = device
          .webViews()
          .find(item => item.pkg() === 'app.speely.diary' && item.pid() === pid);
        if (!view) return false;
        const first = await view.page();

        // Activity recreation may retain a dead WebView target in the same PID.
        // Match a working native bridge, not just the process or page URL.
        for (const candidate of first.context().pages().reverse()) {
          try {
            const alive = await candidate.evaluate(async () => {
              const app = (
                window as unknown as {
                  Capacitor?: {
                    Plugins?: { App?: { getState: () => Promise<{ isActive: boolean }> } };
                  };
                }
              ).Capacitor?.Plugins?.App;
              if (!app) return false;
              let timer: ReturnType<typeof setTimeout> | undefined;

              try {
                return await Promise.race([
                  app.getState().then(state => typeof state.isActive === 'boolean'),
                  new Promise<boolean>(resolve => {
                    timer = setTimeout(() => resolve(false), 1000);
                  }),
                ]);
              } finally {
                clearTimeout(timer);
              }
            });

            if (alive) {
              page = candidate;
              return true;
            }
          } catch {}
        }

        return false;
      },
      { timeout: 30000 },
    )
    .toBe(true);

  return page!;
}
