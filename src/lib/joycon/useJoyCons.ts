import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { JoyCon, JOYCON_FILTERS } from "./JoyCon";

export interface JoyConStatus {
  joyCon: JoyCon;
  connected: boolean;
}

interface JoyConHandlers {
  onPress: (joyCon: JoyCon) => void;
  onConnect: (joyCon: JoyCon) => void;
  onError: (error: unknown) => void;
}

/** Every Joy-Con this page may use. Chrome remembers the ones that were added before. */
export function useJoyCons(handlers: JoyConHandlers) {
  const [joyCons, setJoyCons] = useState<JoyConStatus[]>([]);
  const openedRef = useRef(new Map<HIDDevice, Promise<JoyCon>>());
  // Browsers without WebHID, and pages that are not on localhost or https, have no `navigator.hid`.
  const hid = typeof navigator === "undefined" ? undefined : navigator.hid;

  const onPress = useEffectEvent(handlers.onPress);
  const onConnect = useEffectEvent(handlers.onConnect);
  const onError = useEffectEvent(handlers.onError);

  const connectRef = useRef<(device: HIDDevice) => Promise<void>>(async () => {});

  useEffect(() => {
    if (!hid) return;
    const opened = openedRef.current;

    const connect = async (device: HIDDevice) => {
      if (!JoyCon.isJoyCon(device) || opened.has(device)) return;
      const opening = JoyCon.open(device);
      opened.set(device, opening);
      try {
        const joyCon = await opening;
        joyCon.onPress = () => onPress(joyCon);
        // A Joy-Con that comes back takes its old place in the list.
        setJoyCons((current) => {
          const known = current.some((status) => status.joyCon.id === joyCon.id);
          const status = { joyCon, connected: true };
          return known ? current.map((old) => (old.joyCon.id === joyCon.id ? status : old)) : [...current, status];
        });
        onConnect(joyCon);
      } catch (error) {
        opened.delete(device);
        onError(error);
      }
    };
    connectRef.current = connect;

    const handleConnect = ({ device }: HIDConnectionEvent) => void connect(device);
    const handleDisconnect = async ({ device }: HIDConnectionEvent) => {
      const opening = opened.get(device);
      opened.delete(device);
      const gone = await opening?.catch(() => undefined);
      setJoyCons((current) =>
        current.map((status) => (status.joyCon === gone ? { ...status, connected: false } : status))
      );
    };

    hid.addEventListener("connect", handleConnect);
    hid.addEventListener("disconnect", handleDisconnect);
    hid.getDevices().then((devices) => devices.forEach((device) => void connect(device)), onError);

    return () => {
      hid.removeEventListener("connect", handleConnect);
      hid.removeEventListener("disconnect", handleDisconnect);
      // The devices stay open, so stop them from buzzing in a room the host has left.
      opened.forEach((opening) => opening.then((joyCon) => (joyCon.onPress = () => {})).catch(() => {}));
      opened.clear();
    };
  }, [hid]);

  /** Open Chrome's device picker. It has to be called from a click. */
  const addJoyCon = useCallback(async () => {
    const devices = (await hid?.requestDevice({ filters: JOYCON_FILTERS })) ?? [];
    await Promise.all(devices.map((device) => connectRef.current(device)));
  }, [hid]);

  return { supported: hid !== undefined, joyCons, addJoyCon };
}
