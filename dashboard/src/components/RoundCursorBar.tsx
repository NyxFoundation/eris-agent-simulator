// The competition's round cursor: the clock the whole competition is read against.
//
// One segment per round, spanning every scenario at once — at round k all 35 worlds are at their
// own round k, which is what makes independent scenarios watchable as a single competition. Playing
// advances the cursor; it is not a separate "replay" mode, because replay, round selection and a
// live head are the same act of putting a position on this axis.
//
// Scenarios are not all the same length (in full-8h the depeg regime ran 9 rounds against everyone
// else's 29). Past a scenario's last round its world has ended and its result is final, so it stays in the
// standings — dropping it would move the field for a reason that is not a result — and the bar says
// how many are in that state instead of leaving the change unexplained.

import {
  CURSOR_SPEEDS,
  seekCursor,
  setCursorPlaying,
  setCursorSpeed,
  type CursorSpeed,
  type CursorState,
} from "@/data/roundCursor";
import { t } from "@/i18n/messages";

const LABEL = {
  font: "var(--weight-medium) 9px var(--font-mono)",
  letterSpacing: "var(--tracking-widest)",
  textTransform: "uppercase" as const,
  color: "var(--text-tertiary)",
};

function Segment({
  index,
  state,
  dense,
  onSelect,
}: {
  index: number;
  state: "past" | "current" | "future";
  /** Too many rounds for a number each: a bare progress strip (see .seg-strip.dense). */
  dense: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      title={t("rounds.heading", { i: index })}
      className="seg"
      data-status={state === "future" ? "upcoming" : "done"}
      aria-pressed={state === "current"}
      style={{ height: "28px" }}
    >
      <span
        className="seg-fill"
        style={{
          width: state === "future" ? "0%" : "100%",
          background:
            state === "current" ? "var(--pink-500)" : "var(--purple-500)",
        }}
      />
      {dense ? null : (
        <span className="seg-num">
          <span style={state === "current" ? { color: "var(--gray-950)" } : undefined}>
            {String(index).padStart(2, "0")}
          </span>
        </span>
      )}
    </button>
  );
}

export function RoundCursorBar({
  cursor,
  scenarioCount,
  endedScenarios,
  inProgress = false,
  note,
}: {
  cursor: CursorState;
  scenarioCount: number;
  endedScenarios: number;
  /**
   * More results are coming: a run of this competition is live, or the plan has epochs left. The
   * end of the cursor is then the newest round, not the final one — labelling it "Final" told a
   * reader watching a period in progress that it had finished (issue #84 C).
   */
  inProgress?: boolean;
  /** Extra context for the current position, e.g. what landed in this round. */
  note?: string;
}) {
  const { round, maxRound, playing, speed } = cursor;
  if (maxRound <= 0) return null;
  const at = round ?? maxRound;
  const atEnd = round === null;

  return (
    <div
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        background: "var(--bg-sunken)",
        position: "sticky",
        top: "var(--header-h)",
        zIndex: 5,
      }}
    >
      <div className={maxRound > 48 ? "seg-strip dense" : "seg-strip"}>
        {Array.from({ length: maxRound }, (_, i) => i + 1).map((i) => (
          <Segment
            key={i}
            dense={maxRound > 48}
            index={i}
            state={i === at ? "current" : i < at ? "past" : "future"}
            onSelect={() => seekCursor(i)}
          />
        ))}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "16px",
          minHeight: "52px",
          padding: "var(--space-2) var(--space-4)",
          flexWrap: "wrap",
          background: "var(--bg-surface-raised)",
          borderTop: "1px solid var(--border-subtle)",
          boxShadow: "0 1px 2px rgba(0,0,0,0.35), 0 2px 8px rgba(0,0,0,0.25)",
        }}
      >
        <span
          style={{
            font: "var(--weight-semibold) var(--text-sm) var(--font-mono)",
            color: "var(--text-primary)",
            minWidth: "150px",
          }}
        >
          {atEnd
            ? inProgress
              ? t("cursor.soFar", { n: maxRound })
              : t("cursor.final", { n: maxRound })
            : t("cursor.at", { at: String(at).padStart(2, "0"), max: maxRound })}
        </span>

        <button
          type="button"
          onClick={() => setCursorPlaying(!playing)}
          className="btn btn-sm btn-primary"
          aria-pressed={playing}
        >
          {playing ? t("cursor.pause") : t("cursor.play")}
        </button>

        <div style={{ display: "flex", gap: "4px" }}>
          {CURSOR_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setCursorSpeed(s as CursorSpeed)}
              className="btn btn-sm btn-mono"
              aria-pressed={s === speed}
            >
              {s}x
            </button>
          ))}
        </div>

        {!atEnd && (
          <button
            type="button"
            onClick={() => seekCursor(null)}
            style={{
              border: "none",
              background: "transparent",
              color: "var(--text-link)",
              font: "var(--text-xs) var(--font-mono)",
              cursor: "pointer",
              padding: 0,
            }}
          >
            {t("cursor.jumpFinal")}
          </button>
        )}

        <span style={{ ...LABEL, marginLeft: "auto", textAlign: "right" }}>
          {atEnd && inProgress
            ? scenarioCount === 1
              ? t("cursor.atRoundOne", { at: maxRound })
              : t("cursor.atRound", { n: scenarioCount, at: maxRound })
            : atEnd
              ? scenarioCount === 1
                ? t("cursor.completeOne")
                : t("cursor.complete", { n: scenarioCount })
              : endedScenarios > 0
                ? t("cursor.running", {
                    running: scenarioCount - endedScenarios,
                    total: scenarioCount,
                    ended: endedScenarios,
                  })
                : scenarioCount === 1
                  ? t("cursor.atRoundOne", { at })
                  : t("cursor.atRound", { n: scenarioCount, at })}
        </span>
      </div>

      {note && (
        <div
          style={{
            padding: "0 16px 9px",
            font: "var(--text-xs) var(--font-sans)",
            color: "var(--text-secondary)",
            lineHeight: 1.6,
          }}
        >
          {note}
        </div>
      )}
    </div>
  );
}
