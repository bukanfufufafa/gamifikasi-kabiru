const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { expect, test } = require("@playwright/test");

function setupStaticRoutes(page) {
  return page.route("**/*", (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== "http://kabiru.test") return route.abort();

    const filename = pathname === "/" ? "index.html" : pathname.slice(1);
    if (!/^[\w-]+(?:\/[\w.-]+)*\.(?:html|css|js|json|svg|png|gif|cur|mp3)$/.test(filename)) {
      return route.fulfill({ status: 404 });
    }
    const filePath = join(__dirname, "..", filename);
    return existsSync(filePath) ? route.fulfill({ path: filePath }) : route.fulfill({ status: 404 });
  });
}

test.describe("Integrasi Kabiru LMS SDK, Mode Per-Level/Quest, EXP & Sandbox", () => {
  test("TC-KBR-A-001 mode standalone menyembunyikan tombol Kirim Skor ke Kabiru", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.goto("/");
    await expect(page.locator("#btn-kabiru-submit")).toBeHidden();
    await page.goto("/#level=bekal:1");
    await expect(page.locator("#btn-kabiru-submit-game")).toBeHidden();
  });

  test("TC-KBR-A-002 mode preview SDK mengirim payload bintang dan menampilkan pesan simulasi", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.addInitScript(() => {
      window.__sent = [];
      window.Kabiru = {
        onInit: (cb) => cb({ config: {}, maxScore: 100 }),
        onConfigUpdate: () => {},
        submitScore: () => {},
        complete: async (payload) => {
          window.__sent.push(payload);
          return { finalScore: 0, expEarned: 0, passed: false, isPreview: true };
        },
      };
    });

    await page.goto("/");
    const submitBtn = page.locator("#btn-kabiru-submit");
    await expect(submitBtn).toBeVisible();
    await submitBtn.click();

    await expect(page.locator("#kabiru-status")).toContainText("Mode Preview");
    const sent = await page.evaluate(() => window.__sent);
    expect(sent).toEqual([{ rawScore: 0, rawMax: 100, unit: "bintang" }]);
  });

  test("TC-KBR-A-003 mode siswa SDK menampilkan skor resmi dan EXP dari server Kabiru", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.addInitScript(() => {
      window.Kabiru = {
        onInit: (cb) => cb({ config: {}, maxScore: 100 }),
        onConfigUpdate: () => {},
        submitScore: () => {},
        complete: async () => ({ finalScore: 100, expEarned: 85, passed: true, isPreview: false }),
      };
    });

    await page.goto("/");
    await page.locator("#btn-kabiru-submit").click();
    await expect(page.locator("#kabiru-status")).toContainText("Nilai: 100/100");
    await expect(page.locator("#kabiru-status")).toContainText("+85 EXP (Lulus)");
  });

  test("TC-KBR-A-004 mode per-level langsung buka level target, sembunyikan tombol kembali, dan kirim otomatis saat menang", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.addInitScript(() => {
      window.__KABIRU_DEFAULT_CONFIG__ = { levelId: "bekal:1" };
      window.__completed = [];
      window.Kabiru = {
        onInit: (cb) => cb({ config: {}, maxScore: 100 }),
        onConfigUpdate: () => {},
        submitScore: () => {},
        complete: async (payload) => {
          window.__completed.push(payload);
          return { finalScore: 100, expEarned: 85, passed: true, isPreview: false };
        },
      };
    });

    await page.goto("/");
    await expect(page.locator("#view-gameplay")).toHaveClass(/active/);
    await expect(page.locator("#btn-back-to-selector")).toBeHidden();

    await page.evaluate(() => {
      const lv = window.Petani.Config.levelById("bekal:1");
      window.Petani.Editor.setProgram(lv.sample);
    });
    await page.locator("#spd").fill("10");
    await page.getByRole("button", { name: "Jalankan", exact: true }).click();

    await expect(page.locator("#msg")).toContainText("5/5 bintang", { timeout: 15000 });
    await expect(page.locator("#msg")).toContainText("150 EXP");
    await expect(page.locator("#kabiru-game-status")).toContainText("Nilai: 100/100");
    const completed = await page.evaluate(() => window.__completed);
    expect(completed).toEqual([{ rawScore: 5, rawMax: 5, unit: "bintang" }]);
  });

  test("TC-KBR-A-005 mode per-quest menyembunyikan pemilih jenjang dan membatasi skor ke quest terkait", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.addInitScript(() => {
      window.__KABIRU_DEFAULT_CONFIG__ = { questId: "petani" };
      window.Kabiru = {
        onInit: (cb) => cb({ config: {}, maxScore: 100 }),
        onConfigUpdate: () => {},
        submitScore: () => {},
        complete: async () => ({ finalScore: 0, expEarned: 0, passed: false, isPreview: true }),
      };
    });

    await page.goto("/");
    await expect(page.locator(".section-jenjang")).toBeHidden();
    await expect(page.locator("#btn-back-quests")).toBeHidden();
    await expect(page.locator("#stats-stars-max")).toHaveText("25");
    await expect(page.locator("#btn-kabiru-submit")).toContainText("0/25");
  });

  test("TC-KBR-A-006 popup info bintang menampilkan tabel 1-5 bintang beserta XP Misi (150/120/90/50/20 EXP)", async ({ page }) => {
    await setupStaticRoutes(page);
    await page.goto("/#level=bekal:1");
    await page.locator("#btn-star-info").click();

    const table = page.locator("#star-table");
    await expect(table).toBeVisible();
    for (const expText of ["150 EXP", "120 EXP", "90 EXP", "50 EXP", "20 EXP"]) {
      await expect(table).toContainText(expText);
    }
  });

  test("TC-KBR-A-007 bundle sandbox about:srcdoc berjalan tanpa SecurityError dan arena 3D tetap terlihat", async ({ page }) => {
    const bundleDir = join(__dirname, "..", "dist", "kabiru-level-bekal-1");
    const html = readFileSync(join(bundleDir, "index.html"), "utf8");
    const css = readFileSync(join(bundleDir, "style.css"), "utf8");
    const js = readFileSync(join(bundleDir, "script.js"), "utf8");

    const srcdoc = html
      .replace('<link rel="stylesheet" href="style.css">', () => `<style>${css}</style>`)
      .replace('<script src="script.js"></script>', () => `<script>${js}</script>`);

    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.setViewportSize({ width: 1200, height: 620 });
    await page.setContent(
      `<!doctype html><html><body style="margin:0"><iframe id="sb" sandbox="allow-scripts" style="width:100vw;height:560px;border:0"></iframe></body></html>`
    );
    await page.locator("#sb").evaluate((el, doc) => { el.srcdoc = doc; }, srcdoc);

    const frame = page.frameLocator("#sb");
    await expect(frame.locator("#view-gameplay")).toHaveClass(/active/, { timeout: 15000 });
    await expect(frame.locator("#field")).toBeVisible();
    const box = await frame.locator("#field").boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(240);
    expect(errors).toEqual([]);
  });

  test("TC-KBR-A-008 paket ekspor CMS di bawah 5 MB, bebas CDN eksternal, dan sprite Blockly ter-inline", async () => {
    for (const rel of ["dist/kabiru", "dist/kabiru-level-bekal-1", "dist/kabiru-quest-petani"]) {
      const dir = join(__dirname, "..", rel);
      const html = readFileSync(join(dir, "index.html"), "utf8");
      const css = readFileSync(join(dir, "style.css"), "utf8");
      const js = readFileSync(join(dir, "script.js"), "utf8");

      const totalBytes = Buffer.byteLength(html) + Buffer.byteLength(css) + Buffer.byteLength(js);
      expect(totalBytes).toBeLessThan(5 * 1024 * 1024);
      expect(html).not.toContain("cdnjs.cloudflare.com");
      expect(js).not.toContain("pathToMedia+ge.url");
      expect(js).toContain("data:image/svg+xml;base64,");
    }
  });
});
