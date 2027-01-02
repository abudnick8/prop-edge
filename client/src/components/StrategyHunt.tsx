import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FUNNEL_STAGES,
  HUNT_GRADED_TARGET,
  buildHuntEventBody,
  entryBadgeLabel,
  entryBadgeState,
  filterIdeasBySport,
  formatBacktest,
  formatClv,
  formatDrawdown,
  formatMoney,
  formatPct,
  formatPf,
  formatRecord,
  formatRuleText,
  formatScore,
  formatStamp,
  formatSurprise,
  gradedCount,
  groupBracketRounds,
  plainSurpriseType,
  progressPct,
  resolveIdeaName,
  stageTone,
  type HuntAction,
  type HuntBacktest,
  type HuntBracketMatch,
  type HuntIdeaView,
  type HuntMetrics,
  type HuntReport,
  type HuntTarget,
} from "@/lib/strategyHunt";

export interface StrategyHuntProps {
  sport: string;
  isOwner: boolean;
}

interface PendingConfirm {
  key: string;
  action: HuntAction;
  label: string;
  detail: string;
  idea?: HuntTarget;
}

async function fetchHuntReport(): Promise<HuntReport> {
  const res = await fetch("/api/hunt");
  if (!res.ok) {
    throw new Error(`Could not load Strategy Hunt (${res.status}).`);
  }
  return res.json();
}

async function postHuntEvent(
  action: HuntAction,
  idea?: HuntTarget | null,
): Promise<{ ok?: boolean; error?: string }> {
  const token = typeof window !== "undefined" ? localStorage.getItem("ciq_token") : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const body = buildHuntEventBody(action, idea);
  const res = await fetch("/api/hunt/event", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  let payload: { ok?: boolean; error?: string } = {};
  try {
    payload = await res.json();
  } catch {
    payload = {};
  }
  if (!res.ok || payload.error) {
    throw new Error(payload.error || `Request failed (${res.status}).`);
  }
  return payload;
}

function MetricsColumn({
  title,
  subtitle,
  metrics,
}: {
  title: string;
  subtitle: string;
  metrics: HuntMetrics;
}) {
  return (
    <div className="sh-metrics-col" aria-label={title}>
      <div className="sh-metrics-head">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </div>
      <div className="sh-stats-grid">
        <div>
          <span>Record</span>
          <b>{formatRecord(metrics)}</b>
        </div>
        <div>
          <span>Win %</span>
          <b>{formatPct(metrics.winPct)}</b>
        </div>
        <div>
          <span>Return</span>
          <b>{formatPct(metrics.returnPct, true)}</b>
        </div>
        <div>
          <span>Profit factor</span>
          <b>{formatPf(metrics.pf)}</b>
        </div>
        <div>
          <span>Max drawdown</span>
          <b>{formatDrawdown(metrics)}</b>
        </div>
        <div>
          <span>CLV</span>
          <b>{formatClv(metrics.averageClv)}</b>
        </div>
      </div>
    </div>
  );
}

function BacktestRecords({ rows }: { rows: HuntBacktest[] }) {
  return (
    <section className="sh-backtests" aria-label="Backtest record">
      <div className="sh-section-head">
        <h4>Backtest record</h4>
        <small>Past seasons at old sportsbook prices. Not counted in the paper results below.</small>
      </div>
      <ul className="sh-bt-list">
        {rows.map((row) => {
          const f = formatBacktest(row);
          const direction = row.units > 0 ? "up" : row.units < 0 ? "down" : undefined;
          return (
            <li key={`${row.rule}-${row.live}-${row.seasons}`} className="sh-bt">
              <div className="sh-bt-head">
                <div>
                  <b>{row.seasons}</b>
                  <span>{f.ruleLabel}</span>
                </div>
                <strong className="sh-chip" data-state={f.tone}>
                  {row.result}
                </strong>
              </div>
              <div className="sh-bt-stats">
                <div>
                  <span>Record</span>
                  <b>{f.record}</b>
                </div>
                <div>
                  <span>Win rate</span>
                  <b>{f.winRate}</b>
                  <small>Needed {f.needed}</small>
                </div>
                <div>
                  <span>Units</span>
                  <b data-direction={direction}>{f.units}</b>
                  <small>{f.worseUnits} at a worse price</small>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <small>
        Needed is the win rate to break even. Worse price means paying 2 cents more per $1 contract.
      </small>
    </section>
  );
}

function ConfirmBar({
  pending,
  busy,
  onConfirm,
  onCancel,
}: {
  pending: PendingConfirm;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="sh-confirm" role="alertdialog" aria-label={`Confirm ${pending.label}`}>
      <p>
        <b>{pending.label}:</b> {pending.detail}
      </p>
      <div className="sh-confirm-actions">
        <button
          type="button"
          className="sh-btn sh-btn-primary"
          disabled={busy}
          onClick={onConfirm}
          aria-label={`Confirm ${pending.label}`}
        >
          {busy ? "Saving..." : "Confirm"}
        </button>
        <button
          type="button"
          className="sh-btn"
          disabled={busy}
          onClick={onCancel}
          aria-label={`Cancel ${pending.label}`}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function BracketMatchCard({
  match,
  ideas,
}: {
  match: HuntBracketMatch;
  ideas: HuntIdeaView[];
}) {
  const leftName = resolveIdeaName(match.left, ideas);
  const rightName = resolveIdeaName(match.right, ideas);
  const leftWon = Boolean(match.winner && match.left && match.winner === match.left);
  const rightWon = Boolean(match.winner && match.right && match.winner === match.right);

  return (
    <div className="sh-match" role="group" aria-label={`${match.round}: ${leftName} versus ${rightName}`}>
      <div className={"sh-match-row" + (leftWon ? " sh-winner" : "")}>
        <span className="sh-match-name">{leftWon ? <b>{leftName}</b> : leftName}</span>
        <b className="sh-match-score">{formatScore(match.leftScore)}</b>
      </div>
      <div className={"sh-match-row" + (rightWon ? " sh-winner" : "")}>
        <span className="sh-match-name">{rightWon ? <b>{rightName}</b> : rightName}</span>
        <b className="sh-match-score">{formatScore(match.rightScore)}</b>
      </div>
      {match.winner && (
        <div className="sh-match-foot">
          Winner: <b>{resolveIdeaName(match.winner, ideas)}</b>
        </div>
      )}
    </div>
  );
}

function IdeaCard({
  idea,
  isOwner,
  pending,
  busy,
  onRequestAction,
  onConfirm,
  onCancel,
}: {
  idea: HuntIdeaView;
  isOwner: boolean;
  pending: PendingConfirm | null;
  busy: boolean;
  onRequestAction: (p: PendingConfirm) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const graded = gradedCount(idea.saved);
  const pctDone = progressPct(graded, HUNT_GRADED_TARGET);
  const approveKey = `approve-${idea.id}-${idea.version}`;
  const fundKey = `fund-${idea.id}-${idea.version}`;
  const raiseKey = `raise-${idea.id}-${idea.version}-${idea.nextRiskPct}`;
  const raiseLabel = `Raise paper risk to ${idea.nextRiskPct?.toFixed(2)}%`;
  const cardPending = pending && [approveKey,fundKey,raiseKey].includes(pending.key) ? pending : null;
  const visibleEntries = idea.entries.slice(0, 4);
  const extraEntries = idea.entries.slice(4);

  return (
    <article className="sh-card sh-idea" aria-label={`Strategy idea ${idea.name}`}>
      <div className="sh-idea-top">
        <div className="sh-chips" role="group" aria-label="Idea status labels">
          <strong className="sh-chip" data-state={stageTone(idea.stage)}>
            {idea.stage}
          </strong>
          <strong className="sh-chip" data-state="WATCH">
            Tracking
          </strong>
          <span className="sh-sport-tag">{idea.sport.toUpperCase()}</span>
          {idea.approved && (
            <strong className="sh-chip" data-state="LEAN">
              Approved
            </strong>
          )}
        </div>
        <small className="sh-idea-id">
          {idea.id} v{idea.version}
        </small>
      </div>

      <h3 className="sh-idea-name">{idea.name}</h3>
      <p className="sh-idea-desc">{idea.description}</p>

      <div className="sh-rule-box">
        <span className="sh-rule-label">Rule in plain words</span>
        <p>{formatRuleText(idea.ruleText)}</p>
        {idea.reason && <small className="sh-rule-reason">Status note: {idea.reason}</small>}
        {idea.evidenceLine && !idea.backtests?.length && (
          <small className="sh-rule-reason">{idea.evidenceLine}</small>
        )}
      </div>

      {idea.backtests?.length ? <BacktestRecords rows={idea.backtests} /> : null}

      <details className="sh-details">
        <summary>Premortem (two failure stories and warnings)</summary>
        <div className="sh-details-body">
          {idea.premortem ? (
            <>
              <div className="sh-story">
                <b>Likely loss story</b>
                <p>{idea.premortem.likelyLoss || "Not written yet."}</p>
              </div>
              <div className="sh-story">
                <b>Worst loss story</b>
                <p>{idea.premortem.worstLoss || "Not written yet."}</p>
              </div>
              <div className="sh-story">
                <b>Warnings</b>
                {idea.premortem.warnings?.length ? (
                  <ul className="sh-list">
                    {idea.premortem.warnings.map((w, idx) => (
                      <li key={idx}>
                        <span>{w.text}</span>
                        {w.assessment && (
                          <div className="sh-muted">
                            <b>Assessment:</b> {w.assessment}
                          </div>
                        )}
                        {w.quickCheck && (
                          <div className="sh-muted">
                            <b>Quick check:</b> {w.quickCheck}
                          </div>
                        )}
                        {w.rejectIf && (
                          <div className="sh-muted">
                            <b>Reject if:</b> {w.rejectIf}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No warnings listed.</p>
                )}
              </div>
              <small className="sh-muted">Saved {formatStamp(idea.premortem.savedAt)}</small>
            </>
          ) : (
            <p>No premortem recorded yet.</p>
          )}
        </div>
      </details>

      {idea.evidence && (
        <details className="sh-details">
          <summary>Test results and decision checks</summary>
          <div className="sh-details-body">
            <p>{idea.evidence.source} · {idea.evidence.range}</p>
            <ul className="sh-list">{idea.evidence.gates.map(g=>
              <li key={g.name}>{g.name}{g.name.includes("not applicable")?"":g.pass?": Passed":": Failed"}</li>)}</ul>
          </div>
        </details>
      )}
      <div className="sh-section-head">
        <h4>Paper results so far</h4>
        <small>New games only, tracked at zero stake.</small>
      </div>
      <div className="sh-metrics-pair">
        <MetricsColumn title="At saved price" subtitle="Recorded quote at entry" metrics={idea.saved} />
        <MetricsColumn title="2 cents worse" subtitle="2 cents of chance worse" metrics={idea.worse} />
      </div>

      <div className="sh-progress-wrap">
        <div className="sh-progress-head">
          <span>
            <b>{graded}</b> of {HUNT_GRADED_TARGET} graded bets
          </span>
          <span>{pctDone}%</span>
        </div>
        <progress
          value={Math.min(graded, HUNT_GRADED_TARGET)}
          max={HUNT_GRADED_TARGET}
          aria-label={`${idea.name} progress: ${graded} of ${HUNT_GRADED_TARGET} graded bets`}
        />
      </div>

      <div className="sh-account-bar" role="group" aria-label="Paper account and risk">
        <div>
          <span>Risk level</span>
          <b>{idea.riskPct.toFixed(2)}%</b>
        </div>
        <div>
          <span>Paper account</span>
          <b>{formatMoney(idea.account)}</b>
        </div>
        <div>
          <span>Blocked</span>
          <b>{idea.blocked}</b>
        </div>
      </div>

      <div className="sh-entries">
        <div className="sh-entries-head">
          <h4>Latest entries</h4>
          <small>{idea.entries.length} logged</small>
        </div>
        {idea.entries.length === 0 ? (
          <p className="sh-empty-inline">
            {idea.stage === "Rejected"
              ? "No paper entries. This idea was rejected and takes no new ones."
              : "No paper entries logged yet. This rule records only when it triggers."}
          </p>
        ) : (
          <>
            <ul className="sh-entry-list" aria-label={`Latest entries for ${idea.name}`}>
              {visibleEntries.map((entry) => (
                <li key={entry.id} className="sh-entry">
                  <div className="sh-entry-main">
                    <b>{entry.play}</b>
                    <small>{formatStamp(entry.start)}</small>
                    {entry.clvNote && <small>{entry.clvNote}</small>}
                  </div>
                  <strong className="sh-chip" data-state={entryBadgeState(entry.result)}>
                    {entryBadgeLabel(entry.result)}
                  </strong>
                </li>
              ))}
            </ul>
            {extraEntries.length > 0 && (
              <details className="sh-details">
                <summary>Show {extraEntries.length} earlier entries</summary>
                <ul className="sh-entry-list">
                  {extraEntries.map((entry) => (
                    <li key={entry.id} className="sh-entry">
                      <div className="sh-entry-main">
                        <b>{entry.play}</b>
                        <small>{formatStamp(entry.start)}</small>
                        {entry.clvNote && <small>{entry.clvNote}</small>}
                      </div>
                      <strong className="sh-chip" data-state={entryBadgeState(entry.result)}>
                        {entryBadgeLabel(entry.result)}
                      </strong>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>

      {isOwner && (idea.canApprove || idea.canFund || idea.canRaise) && (
        <div className="sh-owner-controls" role="group" aria-label={`Owner actions for ${idea.name}`}>
          <div className="sh-btn-row">
            {idea.canRaise && idea.nextRiskPct != null && (
              <button type="button" className="sh-btn sh-btn-primary" disabled={busy}
                onClick={()=>onRequestAction({key:raiseKey,action:"raise_risk",label:raiseLabel,
                  detail:raiseLabel+" for "+idea.name+" (v"+idea.version+")? This applies only to future paper entries.",
                  idea:{id:idea.id,version:idea.version,nextRiskPct:idea.nextRiskPct}})}>
                {raiseLabel}
              </button>
            )}
            {idea.canApprove && (
              <button
                type="button"
                className="sh-btn sh-btn-primary"
                disabled={busy}
                onClick={() =>
                  onRequestAction({
                    key: approveKey,
                    action: "approve_ticket",
                    label: "Approve ticket",
                    detail: `Approve paper ticket for ${idea.name} (v${idea.version})?`,
                    idea: { id: idea.id, version: idea.version },
                  })
                }
                aria-label={`Approve ticket for ${idea.name}`}
              >
                Approve ticket
              </button>
            )}
            {idea.canFund && (
              <button
                type="button"
                className="sh-btn sh-btn-primary"
                disabled={busy}
                onClick={() =>
                  onRequestAction({
                    key: fundKey,
                    action: "fund",
                    label: "Fund on paper",
                    detail: `Move ${idea.name} (v${idea.version}) to Funded on paper?`,
                    idea: { id: idea.id, version: idea.version },
                  })
                }
                aria-label={`Fund on paper for ${idea.name}`}
              >
                Fund on paper
              </button>
            )}
          </div>
          {cardPending && (
            <ConfirmBar pending={cardPending} busy={busy} onConfirm={onConfirm} onCancel={onCancel} />
          )}
        </div>
      )}
    </article>
  );
}

export function StrategyHunt({ sport, isOwner }: StrategyHuntProps) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const query = useQuery<HuntReport>({
    queryKey: ["/api/hunt"],
    queryFn: fetchHuntReport,
    refetchInterval: 60000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const data = query.data;

  async function executePending() {
    if (!pending) return;
    setBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      await postHuntEvent(pending.action, pending.idea);
      setActionMessage(`${pending.label} saved.`);
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: ["/api/hunt"] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save owner action.");
    } finally {
      setBusy(false);
    }
  }

  if (query.isLoading) {
    return (
      <section className="sh-root" aria-label="Strategy hunt" aria-busy="true">
        <div className="sh-card sh-state" role="status">
          <h2>Strategy hunt</h2>
          <p>Loading paper strategy hunt status, morning report, bracket and idea cards...</p>
        </div>
      </section>
    );
  }

  if (query.isError || !data) {
    return (
      <section className="sh-root" aria-label="Strategy hunt">
        <div className="sh-card sh-state sh-error" role="alert">
          <h2>Strategy hunt unavailable</h2>
          <p>
            {query.error instanceof Error
              ? query.error.message
              : "Could not read Strategy Hunt right now."}
          </p>
          <button
            type="button"
            className="sh-btn sh-btn-primary"
            onClick={() => void query.refetch()}
            aria-label="Retry loading Strategy hunt"
          >
            Retry
          </button>
        </div>
      </section>
    );
  }

  const ideas = filterIdeasBySport(data.ideas ?? [], sport);
  const { quarterfinals, semifinals, other } = groupBracketRounds(data.bracket);
  const hasBracket = Boolean(data.bracket && data.bracket.matches.length > 0);
  const decisions = (data.morning?.decisions ?? []).slice(0, 3);
  const morningSurprises = data.morning?.surprises ?? [];
  const morningNews = data.morning?.news ?? [];
  const morningPaused = data.morning?.paused ?? [];
  const surprises = data.surprises ?? [];
  const patterns = data.patterns ?? [];
  const rejected = data.rejectedFamilies ?? [];
  const statusStopped = Boolean(data.stopped || data.hardStop);

  return (
    <section className="sh-root" aria-label="Strategy hunt">
      {/* (a) Status line */}
      <section className="sh-card sh-status" aria-labelledby="sh-status-heading">
        <div className="sh-status-top">
          <div>
            <h2 id="sh-status-heading">Strategy hunt</h2>
            <div className="sh-status-line" role="status">
              <strong className="sh-chip" data-state={statusStopped ? "PASS" : "LEAN"}>
                {statusStopped ? "Stopped" : "Running"}
              </strong>
              {data.hardStop && (
                <strong className="sh-chip" data-state="PASS">
                  Hard stop active
                </strong>
              )}
              <span className="sh-paper-note">
                Paper only. No real bets. Nothing here changes official picks or records.
              </span>
            </div>
          </div>

          {isOwner && !data.hardStop && (
            <div className="sh-btn-row" role="group" aria-label="Hunt run controls">
              {statusStopped ? (
                <button
                  type="button"
                  className="sh-btn sh-btn-primary"
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      key: "global-resume",
                      action: "resume",
                      label: "Resume",
                      detail: "Resume paper Strategy Hunt evaluations?",
                    })
                  }
                  aria-label="Resume Strategy hunt"
                >
                  Resume
                </button>
              ) : (
                <button
                  type="button"
                  className="sh-btn sh-btn-danger"
                  disabled={busy}
                  onClick={() =>
                    setPending({
                      key: "global-stop",
                      action: "stop",
                      label: "Stop",
                      detail: "Stop Strategy Hunt from logging new paper entries?",
                    })
                  }
                  aria-label="Stop Strategy hunt"
                >
                  Stop
                </button>
              )}
            </div>
          )}
        </div>

        {isOwner && !data.hardStop && pending && (pending.key === "global-stop" || pending.key === "global-resume") && (
          <ConfirmBar
            pending={pending}
            busy={busy}
            onConfirm={() => void executePending()}
            onCancel={() => setPending(null)}
          />
        )}

        {actionError && (
          <p className="sh-feedback sh-feedback-err" role="alert">
            {actionError}
          </p>
        )}
        {actionMessage && (
          <p className="sh-feedback sh-feedback-ok" role="status">
            {actionMessage}
          </p>
        )}

        <div className="sh-funnel" role="group" aria-label="Total ideas and counts by stage">
          {FUNNEL_STAGES.map(({ key, fallbackKey, label }) => (
            <div key={key} className="sh-funnel-item">
              <span>{label}</span>
              <b>{data.funnel?.[key] ?? (fallbackKey ? data.funnel?.[fallbackKey] : undefined) ?? 0}</b>
            </div>
          ))}
        </div>
      </section>

      {/* (b) Morning report */}
      <section className="sh-card" aria-labelledby="sh-morning-heading">
        <div className="sh-section-head">
          <h2 id="sh-morning-heading">Morning report</h2>
          <small>Overnight summary and owner queue</small>
        </div>

        <div className="sh-morning-grid">
          <div className="sh-subbox" role="group" aria-label="Last night surprises">
            <h3>Last night surprises</h3>
            {morningSurprises.length === 0 ? (
              <p className="sh-empty-inline">No surprises logged overnight.</p>
            ) : (
              <ul className="sh-list">
                {morningSurprises.map((s, i) => {
                  const f = formatSurprise(s);
                  return (
                    <li key={s.day + s.type + i} title={f.detail || undefined}>
                      <b>{f.title}.</b> {f.sentence}{" "}
                      <small className="sh-muted">({f.dateLabel})</small>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="sh-subbox" role="group" aria-label="Bracket news">
            <h3>Bracket news</h3>
            {morningNews.length === 0 ? (
              <p className="sh-empty-inline">No bracket updates overnight.</p>
            ) : (
              <ul className="sh-list">
                {morningNews.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="sh-subbox" role="group" aria-label="Paused ideas">
            <h3>Paused ideas</h3>
            {morningPaused.length === 0 ? (
              <p className="sh-empty-inline">No paused ideas right now.</p>
            ) : (
              <ul className="sh-list">
                {morningPaused.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="sh-subbox" role="group" aria-label="Decisions waiting for owner">
            <h3>Waiting for owner (up to 3)</h3>
            {decisions.length === 0 ? (
              <p className="sh-empty-inline">No owner decisions waiting.</p>
            ) : (
              <ol className="sh-ol">
                {decisions.map((item, i) => (
                  <li key={i}>
                    <b>{item}</b>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>

      {/* (c) Tournament bracket */}
      <section className="sh-card" aria-labelledby="sh-bracket-heading">
        <div className="sh-section-head">
          <div>
            <h2 id="sh-bracket-heading">Tournament bracket</h2>
            {hasBracket && data.bracket && (
              <small>
                {data.bracket.day===0?"Starts":"Started"} {data.bracket.startDay} · Day {data.bracket.day} · Round: <b>{data.bracket.round}</b>
              </small>
            )}
          </div>
          {isOwner && data.canStart && (
            <button
              type="button"
              className="sh-btn sh-btn-primary"
              disabled={busy}
              onClick={() =>
                setPending({
                  key: "global-start-tournament",
                  action: "start_tournament",
                  label: "Start tournament",
                  detail: "Start a new paper tournament with the approved tickets?",
                })
              }
              aria-label="Start paper tournament"
            >
              Start tournament
            </button>
          )}
        </div>

        {isOwner && pending && pending.key === "global-start-tournament" && (
          <ConfirmBar
            pending={pending}
            busy={busy}
            onConfirm={() => void executePending()}
            onCancel={() => setPending(null)}
          />
        )}

        {!hasBracket ? (
          <p className="sh-empty-inline">
            No tickets yet. An idea needs to pass its tests and your approval first.
          </p>
        ) : (
          <>
            <div className="sh-bracket-grid">
              <div className="sh-round" role="group" aria-label="Quarterfinals">
                <h3>Quarterfinals</h3>
                {quarterfinals.length === 0 ? (
                  <p className="sh-empty-inline">No quarterfinal matches listed.</p>
                ) : (
                  quarterfinals.map((m, i) => (
                    <BracketMatchCard key={`qf-${i}`} match={m} ideas={data.ideas} />
                  ))
                )}
              </div>

              <div className="sh-round" role="group" aria-label="Semifinals">
                <h3>Semifinals</h3>
                {semifinals.length === 0 ? (
                  <p className="sh-empty-inline">Semifinal matchups will fill in after quarterfinals.</p>
                ) : (
                  semifinals.map((m, i) => (
                    <BracketMatchCard key={`sf-${i}`} match={m} ideas={data.ideas} />
                  ))
                )}
              </div>

              {other.length > 0 && (
                <div className="sh-round" role="group" aria-label="Other rounds">
                  <h3>Final and other matches</h3>
                  {other.map((m, i) => (
                    <BracketMatchCard key={`ot-${i}`} match={m} ideas={data.ideas} />
                  ))}
                </div>
              )}
            </div>

            {data.bracket && data.bracket.finalists.length > 0 && (
              <div className="sh-finalists">
                Finalists:{" "}
                <b>{data.bracket.finalists.map((f) => resolveIdeaName(f, data.ideas)).join(", ")}</b>
              </div>
            )}
          </>
        )}
      </section>

      {/* (d) Idea cards */}
      <section className="sh-ideas-section" aria-labelledby="sh-ideas-heading">
        <div className="sh-section-head">
          <h2 id="sh-ideas-heading">
            Ideas {sport !== "All" ? `(${sport})` : ""}
          </h2>
          <small>
            {ideas.length} {ideas.length === 1 ? "idea" : "ideas"} shown
          </small>
        </div>

        {ideas.length === 0 ? (
          <div className="sh-card">
            <p className="sh-empty-inline">
              {sport !== "All"
                ? `No ${sport} strategy ideas in the hunt right now.`
                : "No strategy ideas in the hunt yet."}
            </p>
          </div>
        ) : (
          <div className="sh-ideas-grid">
            {ideas.map((idea) => (
              <IdeaCard
                key={`${idea.id}-${idea.version}`}
                idea={idea}
                isOwner={isOwner}
                pending={pending}
                busy={busy}
                onRequestAction={setPending}
                onConfirm={() => void executePending()}
                onCancel={() => setPending(null)}
              />
            ))}
          </div>
        )}
      </section>

      {/* (e) Surprises and repeated patterns */}
      <section className="sh-card" aria-labelledby="sh-surprises-heading">
        <div className="sh-section-head">
          <h2 id="sh-surprises-heading">Surprises and repeated patterns</h2>
          <small>Tracked exceptions that can inspire or retire rules</small>
        </div>

        <div className="sh-two-col">
          <div className="sh-subbox" role="group" aria-label="Recent surprises">
            <h3>Recent surprises</h3>
            {surprises.length === 0 ? (
              <p className="sh-empty-inline">No surprises recorded yet.</p>
            ) : (
              <ul className="sh-surprise-list">
                {surprises.map((s, i) => {
                  const f = formatSurprise(s);
                  return (
                    <li
                      key={`${s.day}-${s.type}-${i}`}
                      className="sh-surprise-item"
                      title={f.detail || undefined}
                    >
                      <div className="sh-surprise-head">
                        <b>{f.title}</b>
                        <small>{f.dateLabel}</small>
                      </div>
                      <p>{f.sentence}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="sh-subbox" role="group" aria-label="Repeated patterns">
            <h3>Repeated patterns</h3>
            {patterns.length === 0 ? (
              <p className="sh-empty-inline">No repeated patterns counted yet.</p>
            ) : (
              <ul className="sh-pattern-list">
                {patterns.map((p, i) => (
                  <li key={`${p.type}-${i}`} className="sh-pattern-item">
                    <b>{plainSurpriseType(p.type)}</b>
                    <strong className="sh-chip">{p.count} times</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* (f) Already rejected list */}
      <section className="sh-card" aria-labelledby="sh-rejected-heading">
        <div className="sh-section-head">
          <h2 id="sh-rejected-heading">Already rejected</h2>
          <small>Rule families retired so the bot does not repeat them</small>
        </div>

        {rejected.length === 0 ? (
          <p className="sh-empty-inline">No rejected rule families recorded yet.</p>
        ) : (
          <ul className="sh-list">
            {rejected.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
