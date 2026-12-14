const { existsSync } = require("node:fs");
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

function levelCard(page, name) {
  return page.locator(".kabiru-card").filter({ has: page.getByRole("heading", { name }) });
}

test.beforeEach(async ({ page }) => {
  await setupStaticRoutes(page);
});

test("TC-BKL-A-009 pembatalan reset mempertahankan progres, bintang, dan akses Bekal 2", async ({ page }) => {
  await page.goto("/#level=bekal:1");
  await expect(page.getByRole("button", { name: "Jalankan", exact: true })).toBeVisible();

  // Selesaikan Bekal 1 menggunakan solusi contoh (5 bintang)
  await page.evaluate(() => {
    const lv = window.Petani.Config.levelById("bekal:1");
    window.Petani.Editor.setProgram(lv.sample);
  });
  await page.locator("#spd").fill("10");
  await page.getByRole("button", { name: "Jalankan", exact: true }).click();
  await expect(page.locator("#msg")).toContainText("Misi selesai!", { timeout: 15000 });

  // Kembali ke pemilih level dan tolak dialog konfirmasi Reset Progres
  await page.getByRole("button", { name: /Kembali ke Pilihan Level/ }).click();
  await expect(page.locator("#stats-progress-text")).toContainText("1/20 Selesai");
  const starsBefore = await page.locator("#stats-stars-count").textContent();

  page.once("dialog", (dialog) => dialog.dismiss());
  await page.locator("#btn-reset-progress").click();

  // Muat ulang halaman dan pastikan progres tetap terjaga
  await page.reload();
  await expect(page.locator("#stats-progress-text")).toContainText("1/20 Selesai");
  await expect(page.locator("#stats-stars-count")).toHaveText(starsBefore);

  // Pastikan Bekal 2 tetap terbuka
  await page.goto("/#quest=bekal");
  const bekalTwo = levelCard(page, /Level 2/);
  await expect(bekalTwo.getByRole("button", { name: "Mainkan" })).toBeEnabled();
});

test("TC-SMP-A-009 panel misi berganti dari Materi ke Petunjuk tanpa menyembunyikan editor", async ({ page }) => {
  await page.goto("/#level=sampah:1");
  await expect(page.locator("#mission-card")).toBeVisible();

  await page.locator("#btn-learn").click();
  await expect(page.locator("#mission-extra")).toBeVisible();
  await expect(page.locator("#mission-extra")).toContainText("Materi");

  await page.locator("#btn-hint").click();
  await expect(page.locator("#mission-extra")).toContainText("Petunjuk 1/");
  await expect(page.locator("#mission-extra")).not.toContainText("📘 Materi");
  await expect(page.locator("#blockly")).toBeVisible();
});

test("TC-SMP-M-006 (retest) petunjuk bertahap bertambah 1/3..3/3, menutup, lalu klik ulang kembali ke 1/3", async ({ page }) => {
  await page.goto("/#level=sampah:1");
  const hintBtn = page.locator("#btn-hint");
  const extraBox = page.locator("#mission-extra");

  await hintBtn.click();
  await expect(extraBox).toContainText("Petunjuk 1/3");
  await hintBtn.click();
  await expect(extraBox).toContainText("Petunjuk 2/3");
  await hintBtn.click();
  await expect(extraBox).toContainText("Petunjuk 3/3");
  await expect(hintBtn).toContainText("Tutup petunjuk");

  // Klik untuk menutup panel
  await hintBtn.click();
  await expect(extraBox).toBeHidden();

  // Klik lagi harus mulai kembali dari 1/3
  await hintBtn.click();
  await expect(extraBox).toBeVisible();
  await expect(extraBox).toContainText("Petunjuk 1/3");
});

test("TC-PTN-A-009 pemulihan dari infinite loop menampilkan peringatan dan tombol Jalankan aktif kembali", async ({ page }) => {
  await page.goto("/#level=petani:1");
  const runBtn = page.getByRole("button", { name: "Jalankan", exact: true });
  await expect(runBtn).toBeVisible();

  // Susun loop tanpa aksi: selama masih ada gandum -> body kosong
  await page.evaluate(() => {
    window.Petani.Editor.setProgram([{ t: "while", v: "any", body: [] }]);
  });
  await runBtn.click();

  await expect(page.locator("#msg")).toContainText(/infinite loop|terlalu panjang/i, { timeout: 15000 });
  await expect(runBtn).toBeEnabled();

  // Pastikan program valid tetap bisa dijalankan setelah pemulihan
  await page.evaluate(() => {
    const lv = window.Petani.Config.levelById("petani:1");
    window.Petani.Editor.setProgram(lv.sample);
  });
  await page.locator("#spd").fill("10");
  await runBtn.click();
  await expect(page.locator("#msg")).toContainText("Misi selesai!", { timeout: 15000 });
});

test("TC-LMP-A-009 jumlah baris tabel kebenaran Lampu Pintar adalah 2, 4, dan 8 untuk level 1, 2, dan 3", async ({ page }) => {
  await page.goto("/");
  await page.locator("#btn-toggle-unlock").click();

  for (const [levelKey, expectedRows] of [["1", 2], ["2", 4], ["3", 8]]) {
    await page.goto(`/#level=lampu:${levelKey}`);
    const bodyRows = page.locator("#field table tbody tr");
    await expect(bodyRows).toHaveCount(expectedRows);
  }
});

test("TC-LMP-A-010 tab seluler tampil pada lebar 899 dan 900 piksel lalu tersembunyi pada 901 piksel", async ({ page }) => {
  await page.goto("/#level=lampu:1");
  const mobileTabs = page.locator(".mobile-tabs");

  await page.setViewportSize({ width: 899, height: 800 });
  await expect(mobileTabs).toBeVisible();

  await page.setViewportSize({ width: 900, height: 800 });
  await expect(mobileTabs).toBeVisible();

  await page.setViewportSize({ width: 901, height: 800 });
  await expect(mobileTabs).toBeHidden();
});
