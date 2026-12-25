// Ouvre réellement la page dans un navigateur sans écran : une erreur d'affichage doit aussi provoquer le retour en arrière.
const PLAYWRIGHT = process.env.PLAYWRIGHT_DIR || 'playwright-core';
module.exports = async function uiCheck(port, cookieValue) {
  const { chromium } = require(PLAYWRIGHT);
  const b = await chromium.launch({ headless: true });
  try {
    const c = await b.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    await c.addCookies([{ name: 'ba_session', value: cookieValue, url: `http://127.0.0.1:${port}/businessagent/` }]);
    const p = await c.newPage(), errs = []; p.setDefaultTimeout(8000);
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(`http://127.0.0.1:${port}/businessagent/`); await p.waitForSelector('#app:not(.hide)');
    for (const s of ['#q', '#send', '#burger']) if (!await p.locator(s).isVisible()) throw new Error('élément invisible : ' + s);
    await p.tap('#burger'); await p.waitForTimeout(400);
    for (const t of await p.locator('.tabs button').all()) { await t.tap(); await p.waitForTimeout(500); }
    if (errs.length) throw new Error('erreur dans la page : ' + errs[0].slice(0, 200));
  } finally { await b.close(); }
};
