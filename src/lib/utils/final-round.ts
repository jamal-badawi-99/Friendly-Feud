import { FinalRound, Game } from "@/src/types/game";

/**
 * In a team vs team final round, the team a final round player (0 or 1) plays for.
 * Player 1 plays for the first team unless the host swapped the teams.
 */
export function getFinalRoundTeam(game: Game, player: number): number {
  return game.settings.final_round_teams_swapped ? 1 - player : player;
}

/** In a team vs team final round, whether a player's (0 or 1) points were already given to their team. */
export function isFinalRoundPointsGiven(game: Game, player: number): boolean {
  return game.final_round_points_given?.[player] === true;
}

/** Whether any final round player's points were already given to their team. */
export function anyFinalRoundPointsGiven(game: Game): boolean {
  return [0, 1].some((player) => isFinalRoundPointsGiven(game, player));
}

/**
 * The final round points multiplier. It only applies in team vs team mode, so the normal
 * final round still plays to 200. Rooms saved before it existed count as x1.
 */
export function getFinalRoundMultiplier(game: Game): number {
  if (!game.settings.final_round_teams) return 1;
  const multiply = game.final_round_multiply ?? 1;
  return multiply >= 1 ? multiply : 1;
}

/** One final round player's points, with the final round multiplier applied. */
export function getFinalRoundPoints(game: Game, rows: FinalRound[]): number {
  return rows.reduce((sum, row) => sum + row.points, 0) * getFinalRoundMultiplier(game);
}

/**
 * The survey answer picked for a row, counted from 1, or 0 for no answer.
 * The selection is stored negative (-(n + 1)) until points are awarded.
 */
export function getPickedFinalAnswer(row: FinalRound): number {
  return row.selection >= 0 ? row.selection : -row.selection - 1;
}

/** Picks a survey answer (counted from 1, or 0 for no answer) without awarding its points yet. */
export function pickFinalAnswer(row: FinalRound, picked: number): FinalRound {
  return { ...row, selection: -(picked + 1) };
}

export function isFinalAnswerAwarded(row: FinalRound): boolean {
  return row.revealed && row.selection >= 0;
}

/** Shows what the player said on the TV, without its points. */
export function revealFinalAnswer(row: FinalRound): FinalRound {
  // Old saved games stored a non-negative selection before points were awarded.
  const notAwarded = row.points === 0 && row.selection >= 0;
  return { ...(notAwarded ? pickFinalAnswer(row, row.selection) : row), revealed: true };
}

/** Awards the points of the picked survey answer. */
export function awardFinalAnswer(row: FinalRound): FinalRound {
  const picked = getPickedFinalAnswer(row);
  const answer = picked !== 0 ? row.answers[picked - 1] : null;
  return { ...row, points: answer ? Number(answer[1]) || 0 : 0, selection: picked };
}

/** Changes one row of the final round player who is playing now. */
export function updateActiveFinalRow(game: Game, index: number, change: (row: FinalRound) => FinalRound): Game {
  const key = game.is_final_second ? "final_round_2" : "final_round";
  return { ...game, [key]: game[key].map((row, i) => (i === index ? change(row) : row)) };
}
