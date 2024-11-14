import { chromium, type Browser } from "playwright";

/** Uses the browser Playwright installed, or the one CHROME_PATH points to. */
export function launch(): Promise<Browser> {
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch(executablePath ? { executablePath } : {});
}
