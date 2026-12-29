import ControlButton from "@/components/Admin/ControlButton";
import FinalRoundPointTotals from "@/components/Admin/GameDisplay/FinalRoundPointTotals";
import {
  awardFinalAnswer,
  getPickedFinalAnswer,
  isFinalAnswerAwarded,
  isFinalRoundPointsGiven,
  pickFinalAnswer,
  revealFinalAnswer,
  updateActiveFinalRow,
} from "@/lib/utils";
import { FinalRound, Game, WSEvent } from "@/src/types/game";
import { ArrowLeft, ArrowRight, Award, Eye, Repeat, SkipForward, X } from "lucide-react";
import { Dispatch, MouseEvent, SetStateAction, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

interface FinalRoundFastModeProps {
  game: Game;
  setGame: Dispatch<SetStateAction<Game | null>>;
  send: (data: WSEvent) => void;
  timerCompleted: boolean;
  /** Called once every question has an answer. */
  onAllAnswered: () => void;
}

function getActiveRows(game: Game): FinalRound[] {
  return (game.is_final_second ? game.final_round_2 : game.final_round) ?? [];
}

/** "Not on the list" counts as answered: it picks no answer, which is stored as -1 and not as 0. */
function isAnswered(row: FinalRound) {
  return row.selection !== 0 || row.input !== "" || row.revealed;
}

/** The first row after `index` that matches, going around to the start and ending with `index` itself. */
function findNext(rows: FinalRound[], index: number, matches: (row: FinalRound) => boolean) {
  return rows.map((_, step) => (index + 1 + step) % rows.length).find((i) => matches(rows[i]));
}

/** The second click of a double click would land on the next question or skip the pause before the points. */
function isDoubleClick(event: MouseEvent) {
  return event.detail > 1;
}

interface RevealRowProps {
  row: FinalRound;
  locked: boolean;
  /** Undefined when this was the last answer. */
  onNext?: () => void;
  change: (change: (row: FinalRound) => FinalRound) => void;
  send: (data: WSEvent) => void;
}

/** One answer: reveal it, award its points, go to the next one. All with the same button. */
function RevealRow({ row, locked, onNext, change, send }: RevealRowProps) {
  const { t } = useTranslation();
  const [said, setSaid] = useState(row.input);
  const picked = getPickedFinalAnswer(row);
  const awarded = isFinalAnswerAwarded(row);

  function pick(nextPicked: number) {
    // Keep the host's own words, but replace text that came from tapping an answer.
    const isOwnText = said !== "" && !row.answers.some((answer) => String(answer[0]) === said);
    const input = isOwnText ? said : nextPicked !== 0 ? String(row.answers[nextPicked - 1][0]) : "";
    setSaid(input);
    change((r) => ({ ...pickFinalAnswer(r, nextPicked), input, points: 0 }));
  }

  return (
    <>
      <input
        id="fastModeSaidInput"
        aria-label={t("What did the player say?")}
        className={`w-full border-2 bg-black px-4 py-3 text-3xl font-bold uppercase text-white outline-none placeholder:font-sans placeholder:text-base placeholder:font-normal placeholder:normal-case placeholder:text-blue-300 ${
          row.revealed ? "border-white" : "border-dashed border-blue-300"
        }`}
        placeholder={t("Type what the player said")}
        value={said}
        onChange={(e) => setSaid(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={() => {
          if (said !== row.input) change((r) => ({ ...r, input: said }));
        }}
      />

      <div className="flex flex-row flex-wrap gap-2 font-sans" role="group" aria-label={t("Matching answer")}>
        {[[t("No Answer"), 0], ...row.answers].map((answer, i) => (
          <button
            key={`match-${i}`}
            id={`fastModeMatch${i}Button`}
            type="button"
            aria-pressed={picked === i}
            disabled={locked}
            className={`rounded-lg border-2 px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${
              picked === i
                ? "border-warning-900 bg-warning-500 text-black"
                : "border-blue-300 bg-blue-950 text-white hover:bg-blue-800"
            }`}
            onClick={() => pick(i)}
          >
            {answer[0]} {answer[1]}
          </button>
        ))}
      </div>

      {awarded && !onNext ? (
        <p id="fastModeDoneText" className="py-4 text-center font-sans text-xl font-semibold text-white">
          {t("All answers are revealed.")}
        </p>
      ) : (
        <ControlButton
          id="fastModeMainButton"
          size="lg"
          className="w-full"
          variant={row.revealed && !awarded ? "success" : "primary"}
          disabled={row.revealed && !awarded && locked}
          icon={!row.revealed ? <Eye /> : !awarded ? <Award /> : <ArrowRight />}
          onClick={(e) => {
            if (isDoubleClick(e)) return;
            if (!row.revealed) {
              change((r) => revealFinalAnswer({ ...r, input: said }));
              send({ action: "final_reveal" });
            } else if (!awarded) {
              change(awardFinalAnswer);
              send({ action: picked !== 0 ? "final_submit" : "mistake" });
            } else {
              onNext?.();
            }
          }}
        >
          {!row.revealed ? t("Reveal Answer") : !awarded ? t("Award points") : t("Next")}
        </ControlButton>
      )}
    </>
  );
}

/**
 * The final round for a host who is on their own. While the clock runs, one tap saves what the player said
 * and shows the next question. The answers are revealed one by one afterwards.
 */
export default function FinalRoundFastMode({
  game,
  setGame,
  send,
  timerCompleted,
  onAllAnswered,
}: FinalRoundFastModeProps) {
  const { t } = useTranslation();
  const rows = getActiveRows(game);
  const [revealing, setRevealing] = useState(() => rows.some((row) => row.revealed) || rows.every(isAnswered));
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      rows.findIndex((row) => (revealing ? !isFinalAnswerAwarded(row) : !isAnswered(row)))
    )
  );

  const row = rows[index];
  const partner = game.is_final_second ? game.final_round[index] : null;
  // Once this player's points were given to their team, their score must not change.
  const locked = game.settings.final_round_teams && isFinalRoundPointsGiven(game, game.is_final_second ? 1 : 0);

  function change(changeRow: (row: FinalRound) => FinalRound) {
    const next = updateActiveFinalRow(game, index, changeRow);
    setGame(next);
    send({ action: "data", data: next });
    return getActiveRows(next);
  }

  function startRevealing() {
    setRevealing(true);
    setIndex(0);
  }

  /** `picked` is the survey answer counted from 1, or 0 when it is not on the list. */
  function saveAnswer(picked: number) {
    if (picked !== 0 && partner && getPickedFinalAnswer(partner) === picked) {
      send({ action: "duplicate" });
      return;
    }
    const nextRows = change((r) => ({
      ...pickFinalAnswer(r, picked),
      input: picked !== 0 ? String(r.answers[picked - 1][0]) : "",
      points: 0,
    }));
    const nextIndex = findNext(nextRows, index, (r) => !isAnswered(r));
    if (nextIndex === undefined) {
      startRevealing();
      onAllAnswered();
    } else {
      setIndex(nextIndex);
    }
  }

  useEffect(() => {
    if (revealing || !row || locked) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !/^\d$/.test(e.key)) return;
      if (e.target instanceof Element && e.target.closest("input, select, textarea")) return;
      const picked = Number(e.key);
      if (picked <= row.answers.length) saveAnswer(picked);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  if (!row) return null;

  const nextToReveal = findNext(rows, index, (r) => !isFinalAnswerAwarded(r));

  return (
    <div id="finalRoundFastMode" className="font-oswald flex flex-col gap-4 rounded-2xl bg-blue-900 p-3 sm:p-4">
      {/* ONE BOX PER QUESTION */}
      <div className="grid gap-1.5 font-sans" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((r, i) => (
          <button
            key={`step-${i}`}
            id={`fastModeStep${i}Button`}
            type="button"
            aria-current={i === index ? "step" : undefined}
            title={r.question}
            className={`flex min-w-0 flex-col items-center rounded-lg border-2 px-2 py-1 text-white ${
              i === index ? "border-warning-500 bg-blue-700" : "border-blue-700 bg-blue-950 hover:bg-blue-800"
            }`}
            onClick={() => setIndex(i)}
          >
            <span className="text-lg font-bold">{t("number", { count: i + 1 })}</span>
            <span className="flex h-5 w-full items-center justify-center truncate text-xs">
              {revealing && isFinalAnswerAwarded(r)
                ? t("number", { count: r.points })
                : r.input || (isAnswered(r) && <X size={14} />)}
            </span>
          </button>
        ))}
      </div>

      <p className="text-center font-sans text-sm text-white opacity-80">
        {revealing
          ? t("Reveal each answer, then award its points. You can still change what the player said.")
          : t(
              "Read each question out, then tap what the player said or press its number. Nothing shows on the TV yet."
            )}
      </p>

      <h3
        id="fastModeQuestionText"
        className="text-balance text-center text-3xl font-bold leading-snug text-white lg:text-4xl"
      >
        {row.question}
      </h3>

      {partner && (
        <div className="flex flex-row items-center justify-center gap-2 font-sans text-sm text-white">
          <span>
            {game.settings.final_round_teams ? t("Other Team's Answer") : t("Partner's Answer")}:{" "}
            <b className="uppercase">{partner.input || `(${t("No Answer")})`}</b>
          </span>
          {partner.input && (
            <ControlButton
              id="fastModeAlreadyAnsweredButton"
              variant="warning"
              size="sm"
              title={t("Play the duplicate answer sound")}
              icon={<Repeat size={14} />}
              onClick={() => send({ action: "duplicate" })}
            >
              {t("Already Answered")}
            </ControlButton>
          )}
        </div>
      )}

      {revealing ? (
        <RevealRow
          key={index}
          row={row}
          locked={locked}
          change={change}
          send={send}
          onNext={nextToReveal === undefined ? undefined : () => setIndex(nextToReveal)}
        />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {row.answers.map((answer, i) => {
            const isPartners = partner !== null && getPickedFinalAnswer(partner) === i + 1;
            const isPicked = getPickedFinalAnswer(row) === i + 1;
            return (
              <button
                key={`answer-${i}`}
                id={`fastModeAnswer${i + 1}Button`}
                type="button"
                aria-pressed={isPicked}
                disabled={locked}
                className={`flex min-w-0 flex-row items-center gap-3 border-2 px-3 py-3 text-left text-2xl font-bold uppercase disabled:opacity-50 ${
                  isPartners
                    ? "border-warning-900 bg-warning-500 text-black hover:bg-warning-700"
                    : isPicked
                      ? "border-warning-500 bg-primary-900 text-white"
                      : "border-white bg-primary-700 text-white hover:bg-primary-900"
                }`}
                onClick={(e) => {
                  if (!isDoubleClick(e)) saveAnswer(i + 1);
                }}
              >
                <kbd className="flex size-8 shrink-0 items-center justify-center rounded bg-black/40 text-lg text-white">
                  {t("number", { count: i + 1 })}
                </kbd>
                <span className="min-w-0 grow truncate">{answer[0]}</span>
                <span className="shrink-0 font-sans text-xs font-semibold normal-case">
                  {isPartners ? t("Already Answered") : t("number", { count: Number(answer[1]) || 0 })}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-row flex-wrap justify-between gap-2 font-sans">
        {!revealing ? (
          <>
            <div className="flex flex-row flex-wrap gap-2">
              <ControlButton
                id="fastModeNotListedButton"
                variant="danger"
                disabled={locked}
                icon={<X size={18} />}
                onClick={(e) => {
                  if (!isDoubleClick(e)) saveAnswer(0);
                }}
              >
                {t("Not on the list")} ({t("number", { count: 0 })})
              </ControlButton>
              <ControlButton
                id="fastModePassButton"
                icon={<SkipForward size={18} />}
                onClick={(e) => {
                  if (!isDoubleClick(e)) setIndex(findNext(rows, index, (r) => !isAnswered(r)) ?? index);
                }}
              >
                {t("Pass")}
              </ControlButton>
            </div>
            <ControlButton
              id="fastModeStartRevealingButton"
              variant={timerCompleted ? "primary" : "neutral"}
              icon={<Eye size={18} />}
              onClick={startRevealing}
            >
              {t("Start revealing")}
            </ControlButton>
          </>
        ) : (
          !rows.some((r) => r.revealed) && (
            <ControlButton
              id="fastModeBackToQuestionsButton"
              size="sm"
              icon={<ArrowLeft size={16} />}
              onClick={() => {
                setRevealing(false);
                setIndex(findNext(rows, rows.length - 1, (r) => !isAnswered(r)) ?? 0);
              }}
            >
              {t("Back to the questions")}
            </ControlButton>
          )
        )}
      </div>

      <FinalRoundPointTotals game={game} setGame={setGame} send={send} />
    </div>
  );
}
