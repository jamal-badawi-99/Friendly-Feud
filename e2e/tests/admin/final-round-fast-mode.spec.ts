import { PATHS } from "@/e2e/utils/constants";
import { expect, Page, test } from "@playwright/test";
import { PlayerType, Setup } from "../lib/Setup";
import { AdminPage } from "../models/AdminPage";
import { GamePage } from "../models/GamePage";

let page: Page;
let adminPage: AdminPage;
let tv: GamePage;

const byId = (id: string) => page.locator(`#${id}`);
const question = () => byId("fastModeQuestionText");
const mainButton = () => byId("fastModeMainButton");

test.beforeEach(async ({ browser }) => {
  const s = new Setup(browser);
  page = (await s.host()).page;
  adminPage = new AdminPage(page);
  tv = new GamePage((await s.addPlayer(PlayerType.SPECTATOR)).page);

  const fileChooserPromise = page.waitForEvent("filechooser");
  await adminPage.gamePickerFileUpload.click();
  await (await fileChooserPromise).setFiles(PATHS.GAME_JSON);
  await adminPage.startRoundOneButton.click();
  await adminPage.finalRound.button.click();
  await byId("finalRoundFastModeButton").click();
});

/** The survey answers of the question on screen, as [text, points]. */
async function surveyAnswers(): Promise<[string, string][]> {
  const buttons = await page.locator("[id^=fastModeAnswer]").all();
  return Promise.all(
    buttons.map(async (button) => {
      const parts = await button.locator("span").allTextContents();
      return [parts[0].trim().toUpperCase(), parts[1].trim()] as [string, string];
    })
  );
}

test("saves answers with one tap, then reveals them one by one", async () => {
  const count = await page.locator("[id^=fastModeStep]").count();
  const said: [string, string][] = [];
  await adminPage.startTimerButton.click();

  for (let i = 0; i < count; i++) {
    await expect(byId(`fastModeStep${i}Button`)).toHaveAttribute("aria-current", "step");
    said.push((await surveyAnswers())[1]);
    await byId("fastModeAnswer2Button").click();
  }

  // The clock stops by itself after the last answer.
  await expect(mainButton()).toHaveText("Reveal Answer");
  await expect(adminPage.startTimerButton).toBeVisible();

  let total = 0;
  for (let i = 0; i < count; i++) {
    await expect(tv.finalRound.answers[0][i]).toHaveCount(0);
    await mainButton().click();
    await expect(tv.finalRound.answers[0][i]).toHaveText(said[i][0], { ignoreCase: true });
    await expect(tv.finalRound.points[0][i]).toHaveCount(0);
    await expect(mainButton()).toHaveText("Award points");
    await mainButton().click();
    await expect(tv.finalRound.points[0][i]).toHaveText(said[i][1]);
    total += Number(said[i][1]);
    if (i < count - 1) await mainButton().click();
  }
  await expect(byId("fastModeDoneText")).toBeVisible();
  await expect(byId("finalRoundPointTotal2TotalText")).toHaveText(String(total));

  // The normal controls show the same answers.
  await byId("finalRoundFastModeButton").click();
  await expect(adminPage.finalRound.answers[0].input).toHaveValue(new RegExp(`^${said[0][0]}$`, "i"));
});

test("number keys, answers that are not on the list and passed questions", async () => {
  const count = await page.locator("[id^=fastModeStep]").count();
  const first = await question().innerText();
  const [topAnswer] = await surveyAnswers();

  await byId("fastModePassButton").click();
  await expect(question()).not.toHaveText(first);
  await page.keyboard.press("0");
  for (let i = 2; i < count; i++) {
    await expect(byId(`fastModeStep${i}Button`)).toHaveAttribute("aria-current", "step");
    await page.keyboard.press("1");
  }
  // The passed question comes back.
  await expect(question()).toHaveText(first);
  await page.keyboard.press("9"); // no such answer
  await expect(question()).toHaveText(first);
  await page.keyboard.press("1");

  await expect(byId("fastModeSaidInput")).toHaveValue(new RegExp(`^${topAnswer[0]}$`, "i"));
  await byId("fastModeStep1Button").click();
  await byId("fastModeSaidInput").fill("my own words");
  await mainButton().click();
  await expect(tv.finalRound.answers[0][1]).toHaveText("my own words", { ignoreCase: true });
  await mainButton().click();
  await expect(tv.finalRound.points[0][1]).toHaveText("0");

  // The host changes their mind. Their own words stay and the points follow the new pick.
  await byId("fastModeMatch1Button").click();
  await mainButton().click();
  await expect(tv.finalRound.answers[0][1]).toHaveText("my own words", { ignoreCase: true });
  await expect(tv.finalRound.points[0][1]).not.toHaveText("0");
});

test("a double click saves only one answer", async () => {
  await byId("fastModeAnswer1Button").dblclick();
  await expect(byId("fastModeStep1Button")).toHaveAttribute("aria-current", "step");
  await expect(byId("fastModeAnswer1Button")).toHaveAttribute("aria-pressed", "false");
});

test("player 2 can not repeat player 1's answer", async () => {
  await byId("fastModeAnswer1Button").click();
  await byId("fastModeStartRevealingButton").click();
  await adminPage.startFinalRound2Button.click();

  const first = await question().innerText();
  await expect(byId("fastModeAnswer1Button")).toContainText("Already Answered");
  await byId("fastModeAnswer1Button").click();
  await page.keyboard.press("1");
  await expect(question()).toHaveText(first);
  await byId("fastModeAnswer2Button").click();
  await expect(question()).not.toHaveText(first);
});

test("is remembered after a reload", async () => {
  await byId("fastModeAnswer1Button").click();
  await expect(byId("fastModeStep1Button")).toHaveAttribute("aria-current", "step");
  await page.reload();
  await expect(byId("finalRoundFastModeButton")).toHaveAttribute("aria-checked", "true");
  await expect(byId("fastModeStep1Button")).toHaveAttribute("aria-current", "step");
});
