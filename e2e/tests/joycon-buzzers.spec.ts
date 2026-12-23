// @ts-check
import { expect, Page, test } from "@playwright/test";
import { getJoyCon, installFakeJoyCons, pressJoyCon, setJoyConConnected } from "./lib/fakeJoyCons.js";
import { Setup } from "./lib/Setup.js";
import { AdminPage } from "./models/AdminPage.js";
import { JoyConPanel } from "./models/JoyConPanel.js";

const LEFT_1 = "7C:BB:8A:EA:30:57";
const RIGHT_1 = "98:B6:E9:01:02:03";
const LEFT_2 = "7C:BB:8A:00:00:0A";
const RIGHT_2 = "98:B6:E9:FF:FE:FD";
const FOUR_JOYCONS = [
  { mac: LEFT_1, side: "left" as const },
  { mac: RIGHT_1, side: "right" as const },
  { mac: LEFT_2, side: "left" as const },
  { mac: RIGHT_2, side: "right" as const },
];

async function startGame(page: Page) {
  const adminPage = new AdminPage(page);
  await adminPage.openSettings();
  await adminPage.teamOneNameInput.fill("Alpha");
  await adminPage.teamTwoNameInput.fill("Beta");
  await adminPage.gameSelector.selectOption({ index: 1 });
  await adminPage.startRoundOneButton.click();
  await expect(adminPage.clearBuzzersButtonDisabled).toBeVisible();
  return adminPage;
}

async function addJoyCons(panel: JoyConPanel, count: number) {
  for (let i = 0; i < count; i++) {
    await panel.addButton.click();
    await expect(panel.joyCons[i].row).toHaveAttribute("data-connected", "true");
  }
}

async function hostWithJoyCons(setup: Setup, count: number, silent: string[] = []) {
  const { page } = await setup.host((context) => installFakeJoyCons(context, FOUR_JOYCONS, silent));
  const adminPage = await startGame(page);
  const panel = new JoyConPanel(page);
  await addJoyCons(panel, count);
  return { page, adminPage, panel };
}

test.describe("Joy-Con buzzers", () => {
  test("four Joy-Cons each buzz for their own team", async ({ browser }) => {
    const { page, adminPage, panel } = await hostWithJoyCons(new Setup(browser), 4);

    for (const [i, { mac, side }] of FOUR_JOYCONS.entries()) {
      const team = side === "left" ? "Alpha" : "Beta";
      await expect(panel.joyCons[i].mac).toHaveText(mac);
      await expect(panel.joyCons[i].teamButton).toContainText(team);
      await expect.poll(async () => (await getJoyCon(page, mac)).lights).toBe(side === "left" ? 0b1 : 0b11);

      await pressJoyCon(page, mac);
      await expect(adminPage.players.buzzed[0].teamName).toHaveText(team);
      await expect(panel.joyCons[i].row).toHaveAttribute("data-winner", "true");
      await expect(page.locator("[data-winner=true]")).toHaveCount(1);

      await adminPage.clearBuzzersButton.click();
      await expect(adminPage.clearBuzzersButtonDisabled).toBeVisible();
      await expect(page.locator("[data-winner=true]")).toHaveCount(0);
    }

    // Each one shook for its own win only.
    for (const { mac } of FOUR_JOYCONS) {
      await expect.poll(async () => (await getJoyCon(page, mac)).rumbles).toBe(5);
    }
  });

  test("only the first press counts until the buzzers are cleared", async ({ browser }) => {
    const { page, adminPage, panel } = await hostWithJoyCons(new Setup(browser), 2);

    await pressJoyCon(page, RIGHT_1);
    await expect(adminPage.players.buzzed[0].teamName).toHaveText("Beta");
    await pressJoyCon(page, LEFT_1);
    await expect(panel.joyCons[0].row).toHaveAttribute("data-lit", "true");
    await page.waitForTimeout(500);
    await expect(adminPage.players.buzzed[0].teamName).toHaveText("Beta");
    await expect(adminPage.players.buzzed[1].teamName).toHaveCount(0);
  });

  test("a changed team is remembered by MAC address", async ({ browser }) => {
    const { page, adminPage, panel } = await hostWithJoyCons(new Setup(browser), 3);

    await panel.joyCons[2].teamButton.click();
    await expect(panel.joyCons[2].teamButton).toContainText("Beta");
    await expect.poll(async () => (await getJoyCon(page, LEFT_2)).lights).toBe(0b11);

    await page.reload();
    const row = page.locator("li", { hasText: LEFT_2 });
    await expect(row).toContainText("Beta", { timeout: 10000 });
    await expect(page.locator("li", { hasText: LEFT_1 })).toContainText("Alpha");
    await pressJoyCon(page, LEFT_2);
    await expect(adminPage.players.buzzed[0].teamName).toHaveText("Beta");
    await expect(row).toHaveAttribute("data-winner", "true");
  });

  test("a Joy-Con that drops out comes back by itself", async ({ browser }) => {
    const { page, adminPage, panel } = await hostWithJoyCons(new Setup(browser), 2);

    await setJoyConConnected(page, LEFT_1, false);
    await expect(panel.joyCons[0].row).toHaveAttribute("data-connected", "false");
    await setJoyConConnected(page, LEFT_1, true);
    await expect(panel.joyCons[0].row).toHaveAttribute("data-connected", "true");
    await expect(panel.joyCons[2].row).toHaveCount(0);

    await pressJoyCon(page, LEFT_1);
    await expect(adminPage.players.buzzed[0].teamName).toHaveText("Alpha");
  });

  test("presses only light up when buzzers are off or on the title screen", async ({ browser }) => {
    const { page, adminPage, panel } = await hostWithJoyCons(new Setup(browser), 1);
    const pressWithoutBuzz = async () => {
      await pressJoyCon(page, LEFT_1);
      await expect(panel.joyCons[0].row).toHaveAttribute("data-lit", "true");
      await page.waitForTimeout(500);
      await expect(adminPage.clearBuzzersButtonDisabled).toBeVisible();
    };

    await panel.toggleButton.click();
    await expect(panel.toggleButton).toHaveAttribute("aria-checked", "false");
    await pressWithoutBuzz();

    await panel.toggleButton.click();
    await adminPage.titleCardButton.click();
    await pressWithoutBuzz();
  });

  test("a Joy-Con that never answers can still buzz", async ({ browser }) => {
    test.slow();
    const { page } = await new Setup(browser).host((context) =>
      installFakeJoyCons(context, [{ mac: LEFT_1, side: "left" }], [LEFT_1])
    );
    const adminPage = await startGame(page);
    const panel = new JoyConPanel(page);
    await panel.addButton.click();
    await expect(panel.joyCons[0].row).toHaveAttribute("data-connected", "true", { timeout: 20000 });
    await pressJoyCon(page, LEFT_1, 0x3f);
    await expect(adminPage.players.buzzed[0].teamName).toHaveText("Alpha");
  });

  test("says so when the browser can't use Joy-Cons", async ({ browser }) => {
    const { page } = await new Setup(browser).host((context) =>
      context.addInitScript(() => Object.defineProperty(navigator, "hid", { value: undefined }))
    );
    const panel = new JoyConPanel(page);
    await expect(panel.unsupportedText).toBeVisible();
    await expect(panel.addButton).toHaveCount(0);
  });
});
