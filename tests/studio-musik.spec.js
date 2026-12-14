const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { expect, test } = require("@playwright/test");

const play = (instrument) => ({ t: "play", v: instrument });
const manualPattern = ["drum", "bell", "drum", "bell"].map(play);
const repeatedPattern = [{ t: "repeat", v: 2, body: [play("drum"), play("bell")] }];

function levelCard(page, name) {
  return page.locator(".kabiru-card").filter({ has: page.getByRole("heading", { name }) });
}

async function openQuest(page) {
  await page.goto("/");
  await page.getByRole("button", { name: /SD Awal/ }).click();
  await page.locator(".quest-card").filter({
    has: page.getByRole("heading", { name: "Studio Musik Pola", exact: true })
  }).getByRole("button", { name: "Mulai Quest" }).click();
}

async function openLevelOne(page) {
  await levelCard(page, /Sapa dengan Bunyi/).getByRole("button", { name: "Mainkan" }).click();
  await expect(page.getByRole("button", { name: "Jalankan", exact: true })).toBeVisible();
}

function setProgram(page, program) {
  return page.evaluate((blocks) => window.Petani.Editor.setProgram(blocks), program);
}

function runProgram(page) {
  return page.getByRole("button", { name: "Jalankan", exact: true }).click();
}

function backToLevels(page) {
  return page.getByRole("button", { name: /Kembali ke Pilihan Level/ }).click();
}

test.beforeEach(async ({ page }) => {
  // Render the real static files at an isolated origin for browser storage.
  await page.route("**/*", (route) => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== "http://kabiru.test") return route.abort();

    const filename = pathname === "/" ? "index.html" : pathname.slice(1);
    if (!/^[\w-]+(?:\/[\w.-]+)*\.(?:html|css|js|json|svg|png|gif|cur|mp3)$/.test(filename)) {
      return route.fulfill({ status: 404 });
    }
    const path = join(__dirname, "..", filename);
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404 });
  });
  await openQuest(page);
});

test("TC-01 pola benar mendapat lima bintang dan membuka level berikutnya", async ({ page }) => {
  const levelTwo = levelCard(page, /Irama Berulang/);
  await expect(levelTwo.getByRole("button", { name: /Level Terkunci/ })).toBeDisabled();

  await openLevelOne(page);
  await setProgram(page, repeatedPattern);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText(/Misi selesai.*5\/5 bintang \(4 blok\)/);
  await expect(page.getByRole("button", { name: /Level berikutnya/ })).toBeVisible();

  await backToLevels(page);
  await expect(levelTwo.getByRole("button", { name: "Mainkan" })).toBeEnabled();
});

test("TC-04 blok lepas tidak dijalankan dan tidak dihitung", async ({ page }) => {
  await openLevelOne(page);
  await setProgram(page, repeatedPattern);
  await page.evaluate(() => {
    const block = window.Blockly.getMainWorkspace().newBlock("petani_play");
    block.setFieldValue("drum", "INST");
    block.initSvg();
    block.render();
  });
  await runProgram(page);

  const output = page.getByRole("list", { name: "Urutan bunyi yang dimainkan" });
  await expect(output.getByRole("listitem")).toHaveCount(4);
  await expect(page.locator("#msg")).toContainText("5/5 bintang (4 blok)");
});

test("TC-05 hasil yang lebih baik memperbarui rekor", async ({ page }) => {
  await openLevelOne(page);
  await setProgram(page, manualPattern);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText("4/5 bintang");

  await setProgram(page, repeatedPattern);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText("5/5 bintang");

  await backToLevels(page);
  await expect(levelCard(page, /Sapa dengan Bunyi/).getByTitle("5 dari 5 bintang")).toBeVisible();
});

test("TC-06 hasil yang lebih rendah tidak menurunkan rekor setelah muat ulang", async ({ page }) => {
  await openLevelOne(page);
  await setProgram(page, repeatedPattern);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText("5/5 bintang");

  await setProgram(page, manualPattern);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText("4/5 bintang");
  await backToLevels(page);
  await page.reload();

  await expect(levelCard(page, /Sapa dengan Bunyi/).getByTitle("5 dari 5 bintang")).toBeVisible();
});

test("TC-09 bunyi tambahan ditolak dan level berikutnya terkunci", async ({ page }) => {
  await openLevelOne(page);
  await setProgram(page, [...repeatedPattern, play("drum")]);
  await runProgram(page);

  await expect(page.locator("#msg")).toContainText("Ada bunyi tambahan setelah pola selesai");
  await expect(page.getByRole("button", { name: /Level berikutnya/ })).toBeHidden();
  await backToLevels(page);
  await expect(levelCard(page, /Sapa dengan Bunyi/).getByTitle("0 dari 5 bintang")).toBeVisible();
  await expect(levelCard(page, /Irama Berulang/).getByRole("button", { name: /Level Terkunci/ })).toBeDisabled();
});

test("TC-10 program kosong menghasilkan pesan validasi", async ({ page }) => {
  await openLevelOne(page);
  await runProgram(page);
  await expect(page.locator("#msg")).toContainText("Program masih kosong");
});

test("TC-11 menghentikan program mengembalikan arena ke kondisi awal", async ({ page }) => {
  await openLevelOne(page);
  await page.getByRole("slider", { name: "Kecepatan" }).press("Home");
  await setProgram(page, repeatedPattern);
  await runProgram(page);

  await expect(page.getByRole("list", { name: "Urutan bunyi yang dimainkan" })).toBeVisible();
  await page.getByRole("button", { name: "Berhenti dan ulang" }).click();
  await expect(page.getByText(/Belum ada bunyi/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Jalankan", exact: true })).toBeEnabled();

  await backToLevels(page);
  await expect(levelCard(page, /Sapa dengan Bunyi/).getByTitle("0 dari 5 bintang")).toBeVisible();
});

test("TC-12 level berikutnya tidak bisa dibuka sebelum level pertama lulus", async ({ page }) => {
  const levelTwo = levelCard(page, /Irama Berulang/);
  await expect(levelTwo.getByRole("button", { name: /Level Terkunci/ })).toBeDisabled();
  await levelTwo.getByRole("heading").click();

  await expect(page.getByText(/Selesaikan level sebelumnya dulu/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Jalankan", exact: true })).toBeHidden();
});
