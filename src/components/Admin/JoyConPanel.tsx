import ControlButton from "@/components/Admin/ControlButton";
import Panel from "@/components/Admin/Panel";
import { JoyCon } from "@/lib/joycon/JoyCon";
import { useJoyCons } from "@/lib/joycon/useJoyCons";
import { getTeamDisplayName } from "@/lib/utils";
import { Game, WSAction, WSEvent } from "@/types/game";
import { ArrowLeftRight, BellRing, Gamepad2, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

interface JoyConPanelProps {
  game: Game;
  send: (data: WSEvent) => void;
}

const PRESS_LIGHT_MS = 400;

/** State that this browser remembers. */
function useSavedState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") as T;
    } catch {
      return initial;
    }
  });
  const save = (next: T) => {
    localStorage.setItem(key, JSON.stringify(next));
    setValue(next);
  };
  return [value, save] as const;
}

export default function JoyConPanel({ game, send }: JoyConPanelProps) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useSavedState("joyConBuzzersOn", true);
  // Which team each Joy-Con plays for, by MAC address. Until the host changes it, left ones play for the
  // first team and right ones for the second.
  const [teams, setTeams] = useSavedState<Record<string, number>>("joyConTeams", {});
  const [adding, setAdding] = useState(false);
  const [lit, setLit] = useState<Record<string, boolean>>({});
  const [winnerId, setWinnerId] = useState<string | null>(null);
  const litTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const firstPressByTeam = useRef<Record<number, JoyCon>>({});

  const inQuestionRound = game.rounds != null && !game.title && !game.is_final_round;
  const firstBuzz = game.buzzed.at(0);

  const getTeam = (joyCon: JoyCon) => teams[joyCon.id] ?? (joyCon.side === "left" ? 0 : 1);

  const showTeamLights = (joyCon: JoyCon, team: number) => {
    joyCon.setLights(team + 1).catch((error) => console.warn("Could not set the Joy-Con lights", error));
  };

  const handlePress = (joyCon: JoyCon) => {
    setLit((current) => ({ ...current, [joyCon.id]: true }));
    clearTimeout(litTimers.current[joyCon.id]);
    litTimers.current[joyCon.id] = setTimeout(
      () => setLit((current) => ({ ...current, [joyCon.id]: false })),
      PRESS_LIGHT_MS
    );

    if (!enabled || !inQuestionRound || firstBuzz) return;
    const team = getTeam(joyCon);
    firstPressByTeam.current[team] ??= joyCon;
    send({ action: WSAction.BUZZER_SCREEN_BUZZ, team });
  };

  const { supported, joyCons, addJoyCon } = useJoyCons({
    onPress: handlePress,
    onConnect: (joyCon) => showTeamLights(joyCon, getTeam(joyCon)),
    onError: (error) => {
      console.error("Could not connect to a Joy-Con", error);
      toast.error(t("Could not connect to a Joy-Con. Turn it off, press a button on it and try again."));
    },
  });

  // The server decides which team was first, so wait for its answer before picking the winner.
  useEffect(() => {
    // A buzz from a phone has a player id. A buzz from a Joy-Con only has a team.
    const winner = firstBuzz && !firstBuzz.id ? firstPressByTeam.current[firstBuzz.team] : undefined;
    firstPressByTeam.current = {};
    setWinnerId(winner?.id ?? null);
    winner?.rumble().catch((error) => console.warn("Could not shake the Joy-Con", error));
  }, [firstBuzz?.time]);

  useEffect(() => {
    const timers = litTimers.current;
    return () => Object.values(timers).forEach(clearTimeout);
  }, []);

  const switchTeam = (joyCon: JoyCon) => {
    const team = 1 - getTeam(joyCon);
    setTeams({ ...teams, [joyCon.id]: team });
    showTeamLights(joyCon, team);
  };

  const handleAdd = async () => {
    setAdding(true);
    try {
      await addJoyCon();
    } finally {
      setAdding(false);
    }
  };

  return (
    <Panel
      id="joyConPanel"
      title={t("Joy-Con buzzers")}
      icon={<Gamepad2 size={20} />}
      actions={
        supported && (
          <ControlButton
            id="joyConToggleButton"
            role="switch"
            aria-checked={enabled}
            aria-label={t("Joy-Con buzzers")}
            size="sm"
            variant={enabled ? "success" : "neutral"}
            onClick={() => setEnabled(!enabled)}
          >
            {enabled ? t("On") : t("Off")}
          </ControlButton>
        )
      }
    >
      {!supported ? (
        <p id="joyConUnsupportedText" className="text-sm text-foreground opacity-60">
          {t("Joy-Con buzzers need Chrome or Edge, with this page open on localhost or an https address.")}
        </p>
      ) : (
        <>
          {joyCons.length > 0 && (
            <ul className="mb-2 flex flex-col gap-2">
              {joyCons.map(({ joyCon, connected }, i) => {
                const team = getTeam(joyCon);
                const highlighted = lit[joyCon.id] || winnerId === joyCon.id;
                return (
                  <li
                    key={joyCon.id}
                    id={`joyCon${i}`}
                    data-connected={connected}
                    data-lit={Boolean(lit[joyCon.id])}
                    data-winner={winnerId === joyCon.id}
                    className={`rounded-xl border-2 px-3 py-2 text-foreground transition-colors ${
                      highlighted ? "border-warning-500 bg-warning-200" : "border-secondary-500 bg-secondary-300"
                    } ${connected ? "" : "opacity-50"}`}
                  >
                    <div className="flex flex-row items-center justify-between gap-2">
                      <span className="text-sm font-semibold">
                        {joyCon.side === "left" ? t("Left Joy-Con") : t("Right Joy-Con")}
                      </span>
                      {winnerId === joyCon.id && <BellRing size={16} className="text-warning-900" />}
                    </div>
                    <p id={`joyCon${i}MacText`} className="font-mono text-xs opacity-70">
                      {connected ? joyCon.mac : t("Not connected")}
                    </p>
                    <ControlButton
                      id={`joyCon${i}TeamButton`}
                      size="sm"
                      className="mt-1.5 w-full"
                      icon={<ArrowLeftRight size={16} className="shrink-0" />}
                      title={t("Switch to the other team")}
                      onClick={() => switchTeam(joyCon)}
                    >
                      <span className="truncate">{getTeamDisplayName(game.teams[team].name, team, t)}</span>
                    </ControlButton>
                  </li>
                );
              })}
            </ul>
          )}

          <ControlButton
            id="addJoyConButton"
            size="sm"
            className="w-full"
            icon={<Plus size={16} />}
            disabled={adding}
            onClick={handleAdd}
          >
            {t("Add Joy-Con")}
          </ControlButton>
          <p className="mt-2 text-xs text-foreground opacity-60">
            {joyCons.length > 0
              ? t("Any button buzzes. One light on a Joy-Con means the first team, two lights the second.")
              : t("Pair your Joy-Cons with this computer over Bluetooth, then add them here one by one.")}
          </p>
        </>
      )}
    </Panel>
  );
}
