import { Locator, Page } from "@playwright/test";

class JoyConPanel {
  page: Page;
  addButton: Locator;
  toggleButton: Locator;
  unsupportedText: Locator;
  joyCons: { row: Locator; mac: Locator; teamButton: Locator }[];

  constructor(page: Page) {
    this.page = page;
    this.addButton = page.getByTestId("addJoyConButton");
    this.toggleButton = page.getByTestId("joyConToggleButton");
    this.unsupportedText = page.getByTestId("joyConUnsupportedText");
    this.joyCons = Array.from({ length: 4 }, (_, i) => ({
      row: page.getByTestId(`joyCon${i}`),
      mac: page.getByTestId(`joyCon${i}MacText`),
      teamButton: page.getByTestId(`joyCon${i}TeamButton`),
    }));
  }
}

export { JoyConPanel };
