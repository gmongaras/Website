import { chromium } from 'playwright'

export const launchBrowser = async () => {
  const attempts = [{ channel: 'chrome' }, { channel: 'msedge' }, {}]

  for (const options of attempts) {
    try {
      return await chromium.launch({ headless: true, ...options })
    } catch {
      // Try the next installed browser.
    }
  }

  throw new Error('Could not launch Chromium. Install Chrome or run: npx playwright install chromium')
}