import type { BrowserContext, Page } from "@playwright/test";

export interface FakeJoyCon {
  mac: string;
  side: "left" | "right";
}

interface FakeJoyConWindow {
  fakeJoyCons: {
    press: (mac: string, reportId?: number) => void;
    setConnected: (mac: string, connected: boolean) => void;
    get: (mac: string) => { lights: number; rumbles: number };
  };
}

/**
 * Replace WebHID with simulated Joy-Cons that answer in the same bytes as real ones.
 * Every click on "Add Joy-Con" picks the next one, and like in Chrome the choice survives a reload.
 * `silent` ones never answer a command.
 */
export async function installFakeJoyCons(context: BrowserContext, joyCons: FakeJoyCon[], silent: string[] = []) {
  await context.addInitScript(
    ({ joyCons, silent }) => {
      const GRANTED = "fakeGrantedJoyCons";
      const readGranted = (): string[] => JSON.parse(localStorage.getItem(GRANTED) ?? "[]");

      class Device extends EventTarget {
        vendorId = 0x057e;
        productId: number;
        opened = false;
        connected = true;
        buttons = 0;
        lights = 0;
        rumbles = 0;

        constructor(
          readonly mac: string,
          readonly side: "left" | "right"
        ) {
          super();
          this.productId = side === "left" ? 0x2006 : 0x2007;
        }

        async open() {
          this.opened = true;
        }

        emit(reportId: number, bytes: number[]) {
          const event = new Event("inputreport");
          Object.assign(event, { reportId, data: new DataView(new Uint8Array(bytes).buffer), device: this });
          this.dispatchEvent(event);
        }

        state() {
          const bytes = new Array(48).fill(0);
          // R is bit 0x40 of the right button byte, L is bit 0x40 of the left one.
          bytes[this.side === "right" ? 2 : 4] = this.buttons;
          return bytes;
        }

        async sendReport(reportId: number, data: Uint8Array) {
          if (reportId === 0x10) {
            // Anything but the neutral pattern makes it shake.
            if (data[2] !== 0x01) this.rumbles++;
            return;
          }
          if (silent.includes(this.mac)) return;
          const command = data[9];
          const reply = this.state();
          reply[12] = 0x80;
          reply[13] = command;
          if (command === 0x02) {
            reply[12] = 0x82;
            reply.splice(14, 4, 0x04, 0x33, this.side === "left" ? 1 : 2, 0x02);
            reply.splice(18, 6, ...this.mac.split(":").map((part) => parseInt(part, 16)));
          }
          if (command === 0x30) this.lights = data[10];
          setTimeout(() => this.emit(0x21, reply), 5);
        }
      }

      const devices = joyCons.map(({ mac, side }) => new Device(mac, side));
      const find = (mac: string) => devices.find((device) => device.mac === mac)!;

      class Hid extends EventTarget {
        async getDevices() {
          return devices.filter((device) => readGranted().includes(device.mac) && device.connected);
        }
        async requestDevice() {
          const next = devices.find((device) => !readGranted().includes(device.mac));
          if (!next) return [];
          localStorage.setItem(GRANTED, JSON.stringify([...readGranted(), next.mac]));
          return [next];
        }
      }
      const hid = new Hid();
      Object.defineProperty(navigator, "hid", { value: hid, configurable: true });

      // Real Joy-Cons send their state 60 times a second.
      setInterval(() => {
        devices
          .filter((device) => device.opened && !silent.includes(device.mac))
          .forEach((d) => d.emit(0x30, d.state()));
      }, 15);

      (window as unknown as FakeJoyConWindow).fakeJoyCons = {
        press: (mac, reportId = 0x30) => {
          const device = find(mac);
          if (reportId === 0x3f) {
            device.emit(0x3f, [0x01, 0x00, 0x08]);
            device.emit(0x3f, [0x00, 0x00, 0x08]);
            return;
          }
          device.buttons = 0x40;
          setTimeout(() => (device.buttons = 0), 60);
        },
        setConnected: (mac, connected) => {
          const device = find(mac);
          device.connected = connected;
          device.opened = false;
          const event = new Event(connected ? "connect" : "disconnect");
          hid.dispatchEvent(Object.assign(event, { device }));
        },
        get: (mac) => ({ lights: find(mac).lights, rumbles: find(mac).rumbles }),
      };
    },
    { joyCons, silent }
  );
}

export const pressJoyCon = (page: Page, mac: string, reportId?: number) =>
  page.evaluate(
    ([mac, reportId]) =>
      (window as unknown as FakeJoyConWindow).fakeJoyCons.press(mac as string, reportId as number | undefined),
    [mac, reportId]
  );

export const setJoyConConnected = (page: Page, mac: string, connected: boolean) =>
  page.evaluate(
    ([mac, connected]) =>
      (window as unknown as FakeJoyConWindow).fakeJoyCons.setConnected(mac as string, connected as boolean),
    [mac, connected]
  );

export const getJoyCon = (page: Page, mac: string) =>
  page.evaluate((mac) => (window as unknown as FakeJoyConWindow).fakeJoyCons.get(mac), mac);
