// Talks to an original Nintendo Switch Joy-Con over WebHID.
// Protocol notes: https://github.com/dekuNukem/Nintendo_Switch_Reverse_Engineering
// (WebHID leaves out the report id, so byte numbers here are one lower than in those notes.)

export type JoyConSide = "left" | "right";

const NINTENDO = 0x057e;
const PRODUCT_SIDES: Record<number, JoyConSide> = { 0x2006: "left", 0x2007: "right" };

export const JOYCON_FILTERS: HIDDeviceFilter[] = Object.keys(PRODUCT_SIDES).map((productId) => ({
  vendorId: NINTENDO,
  productId: Number(productId),
}));

const OUTPUT_COMMAND = 0x01;
const OUTPUT_RUMBLE = 0x10;
const INPUT_COMMAND_REPLY = 0x21;
const INPUT_FULL = 0x30;
const INPUT_SIMPLE = 0x3f;

const COMMAND_DEVICE_INFO = 0x02;
const COMMAND_SET_INPUT_MODE = 0x03;
const COMMAND_SET_LIGHTS = 0x30;
const COMMAND_ENABLE_VIBRATION = 0x48;

const REPLY_TIMEOUT_MS = 1000;
const COMMAND_TRIES = 4;

// Rumble data has one half for each side, and a Joy-Con only reads its own half.
const RUMBLE_NEUTRAL = [0x00, 0x01, 0x40, 0x40];
const RUMBLE_STRONG = [0x68, 0xbe, 0xba, 0x6f]; // 141 Hz at 90%, from the table of safe values
const RUMBLE_STEP_MS = 100;
const RUMBLE_STEPS = 5;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let unnamedCount = 0;

export class JoyCon {
  readonly side: JoyConSide;
  /** MAC address such as "7C:BB:8A:EA:30:57". It stays the same every time this Joy-Con connects. */
  mac: string | null = null;
  /** The MAC address, or a made-up id that lasts until the page reloads if the Joy-Con didn't tell us. */
  id = "";
  onPress: () => void = () => {};

  private packetNumber = 0;
  private lastCommand: Promise<unknown> = Promise.resolve();
  // Full reports arrive all the time, so the first one only tells us what is already held down.
  // Simple reports arrive only when a button changes, so the first one is a real press.
  private heldFull: number | null = null;
  private heldSimple = 0;
  private replyListeners = new Map<number, (reply: DataView) => void>();

  private constructor(private readonly device: HIDDevice) {
    this.side = PRODUCT_SIDES[device.productId];
  }

  static isJoyCon(device: HIDDevice) {
    return device.vendorId === NINTENDO && device.productId in PRODUCT_SIDES;
  }

  static async open(device: HIDDevice): Promise<JoyCon> {
    const joyCon = new JoyCon(device);
    if (!device.opened) await device.open();
    device.addEventListener("inputreport", (event) => joyCon.handleReport(event));

    const info = await joyCon.sendCommand(COMMAND_DEVICE_INFO);
    if (info) {
      const bytes = Array.from({ length: 6 }, (_, i) => info.getUint8(18 + i));
      joyCon.mac = bytes.map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join(":");
    }
    joyCon.id = joyCon.mac ?? `unnamed-${++unnamedCount}`;

    await joyCon.sendCommand(COMMAND_ENABLE_VIBRATION, 0x01);
    await joyCon.sendCommand(COMMAND_SET_INPUT_MODE, INPUT_FULL);
    return joyCon;
  }

  /** Light the first `count` of the four player lights. */
  async setLights(count: number) {
    await this.sendCommand(COMMAND_SET_LIGHTS, (1 << count) - 1);
  }

  async rumble() {
    for (let step = 0; step < RUMBLE_STEPS; step++) {
      await this.sendRumble(RUMBLE_STRONG);
      await wait(RUMBLE_STEP_MS);
    }
    await this.sendRumble(RUMBLE_NEUTRAL);
  }

  private sendRumble(half: number[]) {
    return this.device.sendReport(OUTPUT_RUMBLE, new Uint8Array([this.nextPacketNumber(), ...half, ...half]));
  }

  /** Send a command and wait for the reply, one command at a time. */
  private sendCommand(command: number, ...args: number[]): Promise<DataView | null> {
    const result = this.lastCommand.then(() => this.tryCommand(command, args));
    this.lastCommand = result.catch(() => null);
    return result;
  }

  /** Joy-Cons sometimes miss a command, so try a few times before giving up. */
  private async tryCommand(command: number, args: number[]): Promise<DataView | null> {
    for (let attempt = 0; attempt < COMMAND_TRIES; attempt++) {
      const reply = new Promise<DataView | null>((resolve) => {
        this.replyListeners.set(command, resolve);
        setTimeout(() => resolve(null), REPLY_TIMEOUT_MS);
      });
      await this.device.sendReport(
        OUTPUT_COMMAND,
        new Uint8Array([this.nextPacketNumber(), ...RUMBLE_NEUTRAL, ...RUMBLE_NEUTRAL, command, ...args])
      );
      const data = await reply;
      if (data) return data;
    }
    console.warn(`Joy-Con did not answer command 0x${command.toString(16)}`);
    return null;
  }

  private nextPacketNumber() {
    this.packetNumber = (this.packetNumber + 1) & 0x0f;
    return this.packetNumber;
  }

  private handleReport({ reportId, data }: HIDInputReportEvent) {
    // Home and Capture are left out of both button masks: macOS can open other apps when they are pressed.
    if (reportId === INPUT_SIMPLE) {
      const held = data.getUint8(0) | ((data.getUint8(1) & 0xcf) << 8);
      const pressed = held & ~this.heldSimple;
      this.heldSimple = held;
      if (pressed) this.onPress();
      return;
    }

    if (reportId !== INPUT_FULL && reportId !== INPUT_COMMAND_REPLY) return;
    const held = data.getUint8(2) | ((data.getUint8(3) & 0x0f) << 8) | (data.getUint8(4) << 16);
    const pressed = this.heldFull === null ? 0 : held & ~this.heldFull;
    this.heldFull = held;
    if (pressed) this.onPress();

    if (reportId === INPUT_COMMAND_REPLY) {
      this.replyListeners.get(data.getUint8(13))?.(data);
    }
  }
}
