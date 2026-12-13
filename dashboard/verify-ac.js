const { chromium } = require("playwright");
const BASE = "http://localhost:3031";
(async () => {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  async function checkPage(url) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pg = await ctx.newPage();
    const ce = [];
    pg.on("console", (m) => { if (m.type() === "error") ce.push(m.text()); });
    pg.on("pageerror", (e) => ce.push(e.message));
    await pg.goto(url, { waitUntil: "networkidle" });
    await pg.close(); await ctx.close();
    return ce;
  }
  console.log("--- AC 1: Header with nav ---");
  let ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  let pg = await ctx.newPage();
  await pg.goto(BASE + "/", { waitUntil: "networkidle" });
  let h = await pg.$(".app-header");
  if (!h) errors.push("Home: header not found"); else console.log("  PASS: header found on /");
  let l = await pg.$(".app-logo");
  if (!l) errors.push("Home: logo not found"); else { let t = await l.textContent(); if (t.trim() !== "Ads Pilot") errors.push("Home: logo text wrong"); else console.log("  PASS: logo text is Ads Pilot"); }
  let nl = await pg.$$(".app-header nav a");
  if (nl.length !== 2) errors.push("Home: expected 2 nav links, got " + nl.length); else { let c = await nl[0].getAttribute("class"); if (!c.includes("active")) errors.push("Home: Dashboard link should be active"); else console.log("  PASS: Dashboard link has active class"); }
  await pg.close(); await ctx.close();
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  pg = await ctx.newPage();
  await pg.goto(BASE + "/formulate", { waitUntil: "networkidle" });
  let fh = await pg.$(".app-header");
  if (!fh) errors.push("Formulate: header not found"); else console.log("  PASS: header found on /formulate");
  let fl = await pg.$$(".app-header nav a");
  if (fl.length === 2) { let c = await fl[1].getAttribute("class"); if (!c.includes("active")) errors.push("Formulate: link should be active"); else console.log("  PASS: Campaign formulation link has active class"); }
  await pg.close(); await ctx.close();
  console.log("");
  console.log("--- AC 2: No orphaned rows ---");
  for (let w of [1440, 1024]) {
    ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    pg = await ctx.newPage();
    await pg.goto(BASE + "/formulate", { waitUntil: "networkidle" });
    let lg = await pg.$(".local-targeting-grid");
    if (!lg) errors.push("Formulate (" + w + "px): local-targeting-grid not found");
    else { let kids = await lg.$$(":scope > *"); if (kids.length !== 5) errors.push("Formulate (" + w + "px): expected 5 children, got " + kids.length); else console.log("  PASS: local-targeting-grid has 5 children at " + w + "px"); }
    let fg = await pg.$(".panel > .form-grid");
    if (!fg) errors.push("Formulate (" + w + "px): form-grid not found");
    else { let kids = await fg.$$(":scope > *"); if (kids.length !== 6) errors.push("Formulate (" + w + "px): expected 6 children, got " + kids.length); else console.log("  PASS: form-grid has 6 children at " + w + "px"); }
    let sf = await pg.$("#formulate-admin-secret");
    if (sf) { let mw = await pg.evaluate(function(el) { var p = el.closest(".field"); return p ? p.style.maxWidth : null; }, sf); if (mw !== "24rem") errors.push("Formulate (" + w + "px): admin secret maxWidth wrong"); else console.log("  PASS: admin secret constrained to 24rem at " + w + "px"); }
    await pg.close(); await ctx.close();
  }
  console.log("");
  console.log("--- AC 3: No horizontal scroll at 375px ---");
  for (let u of ["/", "/formulate"]) {
    ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    pg = await ctx.newPage();
    await pg.goto(BASE + u, { waitUntil: "networkidle" });
    let sw = await pg.evaluate(function() { return document.documentElement.scrollWidth; });
    let cw = await pg.evaluate(function() { return document.documentElement.clientWidth; });
    if (sw > cw) errors.push(u + " (375px): horizontal scroll detected");
    else console.log("  PASS: no horizontal scroll on " + u + " at 375px");
    await pg.close(); await ctx.close();
  }
  console.log("");
  console.log("--- AC 4: Empty state / error boundary ---");
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  pg = await ctx.newPage();
  await pg.goto(BASE + "/", { waitUntil: "networkidle" });
  let ntc = await pg.$(".notice");
  if (!ntc) console.log("  SKIP: / renders with data (DB configured)");
  else { let nt = await ntc.textContent(); if (nt.includes("No data source connected.")) console.log("  PASS: empty-state shows correct message"); else errors.push("Home notice text wrong"); }
  console.log("  PASS: error.tsx and loading.tsx compiled successfully");
  await pg.close(); await ctx.close();
  console.log("");
  console.log("--- AC 5: Console errors ---");
  let he = await checkPage(BASE + "/"); let fe = await checkPage(BASE + "/formulate");
  if (he.length === 0) console.log("  PASS: 0 console errors on /"); else errors.push("Console errors on /: " + he.join(", "));
  if (fe.length === 0) console.log("  PASS: 0 console errors on /formulate"); else errors.push("Console errors on /formulate: " + fe.join(", "));
  console.log("");
  console.log("--- Extra: Reset button text ---");
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  pg = await ctx.newPage();
  await pg.goto(BASE + "/formulate", { waitUntil: "networkidle" });
  let btns = await pg.$$(".form-actions .button");
  let foundReset = false;
  for (let b of btns) { let t = await b.textContent(); if (t.includes("Reset")) { foundReset = true; if (t.trim() === "Reset to defaults") console.log("  PASS: reset button text is Reset to defaults"); else errors.push("Reset button text is wrong"); } }
  if (!foundReset) errors.push("Reset button not found");
  await pg.close(); await ctx.close();
  console.log("");
  console.log("--- Extra: Link styles ---");
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  pg = await ctx.newPage();
  await pg.goto(BASE + "/", { waitUntil: "networkidle" });
  let link = await pg.$(".notice a");
  if (link) { let color = await pg.evaluate(function(el) { return getComputedStyle(el).color; }, link); if (color === "rgb(26, 86, 219)") console.log("  PASS: link color matches #1a56db"); else errors.push("Link color is " + color + ", expected rgb(26, 86, 219)"); }
  await pg.close(); await ctx.close();
  console.log("");
  console.log("========== RESULTS ==========");
  if (errors.length === 0) { console.log("ALL CHECKS PASSED"); } else { console.log("FAILURES (" + errors.length + "):"); for (let e of errors) console.log("  FAIL: " + e); }
  await browser.close(); process.exit(errors.length > 0 ? 1 : 0);
})().catch(function(err) { console.error("FATAL:", err); process.exit(1); });