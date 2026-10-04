'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('@playwright/test');

(async () => {
  let browser;
  const receipt = { stage: 'local_html_native_confirm', completed: false };
  try {
    browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
    const page = await browser.newPage();
    await page.setContent('<a href="/next" onclick="return confirm(\'Leave with unsaved edits?\')">Dashboard</a>');
    const click = page.getByRole('link', { name: 'Dashboard' }).click();
    const dialog = page.waitForEvent('dialog').then(async event => {
      receipt.dialogType = event.type();
      receipt.dialogMessage = event.message();
      await event.dismiss();
    });
    await Promise.all([click, dialog]);
    receipt.urlStayed = page.url() === 'about:blank';
    assert.equal(receipt.dialogType, 'confirm');
    assert.match(receipt.dialogMessage, /unsaved edits/);
    assert.equal(receipt.urlStayed, true);
    receipt.completed = true;
  } catch (error) {
    receipt.error = { name: error.name, code: error.code, message: error.message };
    process.exitCode = 1;
  } finally {
    await browser?.close();
    console.log(JSON.stringify(receipt));
  }
})();
