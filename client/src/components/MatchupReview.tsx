import { ChevronDown } from "lucide-react";
import type { Matchup, MatchupVerdict } from "@shared/matchup";
import {
  formatAsOf,
  formatGamesSampled,
  formatProjection,
  formatSideComparison,
  formatSources,
  hasUnitDetails,
  resolveVerdictView,
} from "@/lib/matchupReview";

export interface MatchupReviewProps {
  matchup?: Matchup | null;
  decision?: MatchupVerdict | null;
  /** True for player props so team scoring is clearly labeled as context only. */
  isProp?: boolean;
  /** Compact padding for dense rows such as Game Scan or PASS/WATCH rows. */
  compact?: boolean;
  /** Collapsed by default so card heights stay compact on mobile. */
  defaultOpen?: boolean;
  /** Optional prefix label override (defaults to "Offense vs defense"). */
  label?: string;
  /** Optional fallback note when no matchup object is attached (e.g. out-of-season league). */
  unavailableNote?: string;
}

/**
 * Display-only offense vs. opposing defense evidence review.
 * Reads verdict and text directly from backend matchupDecision and never changes tier, action, or stake.
 */
export function MatchupReview({
  matchup,
  decision,
  isProp = false,
  compact = false,
  defaultOpen = false,
  label = "Offense vs defense",
  unavailableNote,
}: MatchupReviewProps) {
  const view = resolveVerdictView(decision, matchup, { isProp, unavailableNote });
  const showDetails = hasUnitDetails(matchup);
  const away = showDetails && matchup ? formatSideComparison(matchup.away, matchup.home.team, matchup.sport) : null;
  const home = showDetails && matchup ? formatSideComparison(matchup.home, matchup.away.team, matchup.sport) : null;
  const projection = showDetails ? formatProjection(matchup) : null;
  const gamesText = showDetails ? formatGamesSampled(matchup) : null;
  const asOfText = formatAsOf(matchup?.asOf);
  const sources = formatSources(matchup?.sources);
  const limitedNote = matchup?.status === "limited" && matchup.note?.trim() ? matchup.note.trim() : null;
  const noteMatchesSummary = Boolean(limitedNote && limitedNote === view.summaryText.trim());

  return (
    <details
      className="ciq-mr"
      data-testid="matchup-review"
      data-tone={view.tone}
      data-compact={compact ? "true" : undefined}
      open={defaultOpen || undefined}
      onClick={(e) => e.stopPropagation()}
    >
      <summary className="ciq-mr-sum">
        <span className="ciq-mr-head">
          <span className="ciq-mr-dot" aria-hidden="true" />
          <span className="ciq-mr-label">{label}:</span>
          <strong className="ciq-mr-verdict">{view.word}</strong>
        </span>
        <ChevronDown size={14} className="ciq-mr-chev" aria-hidden="true" />
      </summary>

      <div className="ciq-mr-body">
        <p className={noteMatchesSummary ? "ciq-mr-caution" : "ciq-mr-note"}>{view.summaryText}</p>
        {limitedNote && !noteMatchesSummary && <p className="ciq-mr-caution">{limitedNote}</p>}

        {away && home && (
          <div className="ciq-mr-sides">
            {[away, home].map((side) => (
              <div className="ciq-mr-side" key={side.team}>
                <div className="ciq-mr-side-title">{side.headline}</div>
                <dl className="ciq-mr-metrics">
                  <div className="ciq-mr-metric">
                    <dt>{side.shortTeam} offense</dt>
                    <dd>{side.offenseText}</dd>
                  </div>
                  <div className="ciq-mr-metric">
                    <dt>{side.shortOpp} defense</dt>
                    <dd>{side.defenseText}</dd>
                  </div>
                </dl>
                {side.factors.length > 0 && (
                  <div className="ciq-mr-factors">
                    {side.factors.map((f) => (
                      <span className="ciq-mr-factor" key={f.label}>
                        {f.label}: {f.offense} vs {f.defense}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {projection && (
          <div className="ciq-mr-proj" aria-label="Projected scoring">
            <div className="ciq-mr-proj-item">
              <span>Projected score</span>
              <b>{projection.scoreLine}</b>
            </div>
            <div className="ciq-mr-proj-item">
              <span>Projected margin</span>
              <b>{projection.marginLine}</b>
            </div>
            <div className="ciq-mr-proj-item">
              <span>Projected total</span>
              <b>{projection.totalLine}</b>
            </div>
          </div>
        )}

        {(gamesText || asOfText || sources.length > 0) && (
          <div className="ciq-mr-meta">
            {gamesText && <span>Sample: {gamesText}</span>}
            {asOfText && <span>As of {asOfText}</span>}
            {sources.length > 0 && (
              <span>
                {sources.length === 1 ? "Source" : "Sources"}:{" "}
                {sources.map((s, i) => (
                  <span key={s.label + i}>
                    {i > 0 ? ", " : ""}
                    {s.href ? (
                      <a href={s.href} target="_blank" rel="noreferrer">
                        {s.label}
                      </a>
                    ) : (
                      s.label
                    )}
                  </span>
                ))}
                {sources.length === 1 ? " (one source)" : ""}
              </span>
            )}
          </div>
        )}

        <p className="ciq-mr-disclaimer">
          Evidence only. Does not change pick tier, action, or stake.
        </p>
      </div>
    </details>
  );
}
