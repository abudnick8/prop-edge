"""Offline only: aggregate weekly player stats and prior NBA boxes for the component checks.

Requires pandas and pyarrow; writes only the analytical inputs to stdout.
Never infer starting fives from the game being scored.
"""
from collections import defaultdict
from pathlib import Path
import json
import sys

import pandas as pd


def football(root):
    cols = ["season", "week", "game_id", "team", "opponent_team", "player_id", "player_display_name",
            "position", "season_type", "attempts", "passing_yards"]
    for year in (2024, 2025, 2026):
        df = pd.read_csv(root / f"stats_player_week_{year}.csv", usecols=cols)
        df = df[(df.position == "QB") & (df.season_type == "REG") & (df.season == year)].dropna()
        assert not df.duplicated(["game_id", "player_id"]).any()
        for _, group in df.groupby("player_id"):
            log = []
            for row in group.sort_values("week").itertuples():
                if row.week > 15 and year == 2026:
                    continue
                if len(log) >= 6 and sum(x["opportunities"] >= 15 for x in log) >= 5:
                    yield dict(year=year, week=row.week, game=row.game_id, player=row.player_display_name,
                               team=row.team, opponent=row.opponent_team, prior=log[::-1], actual=row.passing_yards)
                log.append(dict(opportunities=row.attempts, value=row.passing_yards))


def absences(root, year):
    cols = ["game_date", "report_datetime", "game_id", "team_id", "person_id", "current_status"]
    df = pd.read_parquet(root / f"injury_report_{year}.parquet", columns=cols)
    age = pd.to_datetime(df.game_date) - df.report_datetime
    df = df[(age > pd.Timedelta(0)) & (age <= pd.Timedelta(days=1)) & df.game_id.notna()]
    # Use a single pre-date bulletin per game. Do not mix superseded reports
    # or infer zero absences when a team has not submitted a report.
    df = df[df.report_datetime == df.groupby("game_id").report_datetime.transform("max")]
    out = {}
    for (gid, team), group in df.groupby(["game_id", "team_id"]):
        if group.current_status.isna().any() or group.person_id.isna().any() or group.person_id.duplicated().any():
            continue
        out[gid, int(team)] = set(group.loc[group.current_status == "Out", "person_id"].astype(int))
    return out


def archived_lines(root):
    """Optional BetMGM single-book comparison, never an entry-time feed."""
    path = root / "nba_archive.csv"
    if not path.exists():
        return {}
    cities = ("Atlanta|Boston|Cleveland|New Orleans|Chicago|Dallas|Denver|Golden State|Houston|"
              "LA Clippers|LA Lakers|Miami|Milwaukee|Minnesota|Brooklyn|New York|Orlando|Indiana|"
              "Philadelphia|Phoenix|Portland|Sacramento|San Antonio|Oklahoma City|Toronto|Utah|"
              "Memphis|Washington|Detroit|Charlotte")
    ids = {city: 1610612737 + i for i, city in enumerate(cities.split("|"))}
    df = pd.read_csv(path)
    df["day"] = pd.to_datetime(df.game_date.str[:10], format="%Y-%m-%d").dt.date
    df["home"] = df.home_team.map(ids)
    df["away"] = df.away_team.map(ids)
    bad = df.game_id.duplicated(keep=False) | df.duplicated(["day", "away", "home"], keep=False)
    keys = ["game_id", "day", "home", "away"]
    out = {}
    for row in df[~bad].dropna(subset=keys).itertuples():
        pair = {}
        for market, a, b in [("ml", "money_home", "money_away"), ("total", "total_over", "total_under")]:
            price, other = getattr(row, a + "_odds"), getattr(row, b + "_odds")
            won, lost = getattr(row, a + "_won"), getattr(row, b + "_won")
            if pd.isna(price) or pd.isna(other) or pd.isna(won) or pd.isna(lost) or won == lost:
                continue
            line = None
            if market == "total":
                line = row.total_over_points
                if line != row.total_under_points or line <= 0 or line % 1 != .5:
                    continue
            pair[market] = dict(first=price, second=other, line=line, won=bool(won))
        out[row.day, int(row.away), int(row.home)] = pair
    return out


def basketball(root):
    stats = ["pts", "fga", "fta", "oreb", "tov", "min"]
    keys = ["game_date", "game_id", "team_id"]
    lines = archived_lines(root)
    for year in (2025, 2026):
        unavailable = absences(root, year)
        data = pd.read_parquet(root / f"players_{year}.parquet", columns=keys + stats + ["player_id", "home"])
        data = data[data.game_id.str.startswith("002")].copy()
        assert not data.duplicated(["game_id", "player_id"]).any()
        data["team_id"] = data.team_id.astype(int)
        data["player_id"] = data.player_id.astype(int)
        prior = defaultdict(list)
        for (day, gid), group in data.groupby(["game_date", "game_id"], sort=True):
            if group[stats + ["home"]].isna().any().any() or group.team_id.nunique() != 2:
                continue
            summary = group.groupby("team_id")[stats].sum()
            poss = (summary.fga + .44 * summary.fta - summary.oreb + summary.tov).mean()
            duration = summary["min"].mean() / 5
            if not (47.5 <= duration <= 78 and 65 < poss * 48 / duration < 140):
                continue
            sides, recorded = {}, []
            for team, rows in group.groupby("team_id"):
                side = "home" if rows.home.iloc[0] else "away"
                previous = prior[team][-10:][::-1]
                outs = unavailable.get((gid, team))
                if outs is not None and len(previous) == 10:
                    days = [(day - b["day"]).days for b in previous]
                    assert min(days) > 0 and len(set(days)) == 10
                    missing = sum(b["minutes"].get(p, 0) for p in outs for b in previous) / 10
                    form = {k: sum(b[k] for b in previous) / 10 for k in ("pace", "offense", "defense")}
                    sides[side] = dict(**form, team=int(team), days=days, absent=missing, actual=float(summary.loc[team, "pts"]))
                pts = summary.loc[team, "pts"]
                recorded.append((team, dict(day=day, offense=100 * pts / poss,
                    defense=100 * (summary.pts.sum() - pts) / poss, pace=poss * 48 / duration,
                    minutes=dict(zip(rows.player_id, rows["min"])))))
            if len(sides) == 2:
                prices = lines.get((day, sides["away"]["team"], sides["home"]["team"]), {})
                yield dict(year=year, day=day.isoformat(), prices=prices, **sides)
            for team, box in recorded:
                prior[team].append(box)


if __name__ == "__main__":
    root = Path(sys.argv[1])
    json.dump(dict(qb=list(football(root)), nba=list(basketball(root))), sys.stdout, allow_nan=False)
