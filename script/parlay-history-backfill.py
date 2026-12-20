#!/usr/bin/env python3
"""
One-time backfill for the all-sports Parlay Check (Clubhouse IQ).

Free, keyless sources only:
  - NBA, MLB, NHL: Action Network public scoreboard by date
    (https://api.actionnetwork.com/web/v2/scoreboard/{league}?bookIds=15,68&date=YYYYMMDD).
    Book 15 is the cross-book consensus, 68 is DraftKings. These are the last pregame lines.
  - NFL: nflverse games.csv (https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv).

Writes server/data/parlay-history-{nfl,nba,mlb,nhl}.json. Row layout (see shared/parlay-check.ts):
  [date, season, post, home, away, homeScore, awayScore,
   mlHome, mlAway, spreadHome, spreadHomeOdds, spreadAwayOdds, total, overOdds, underOdds]
Missing prices are null. Polite rate: one request at a time per league with a short pause.

Usage: python3 script/parlay-history-backfill.py [nba|mlb|nhl|nfl ...]
"""
import csv, io, json, sys, time, datetime as dt, urllib.request

HEAD = {"User-Agent": "Mozilla/5.0", "Accept": "application/json", "Referer": "https://www.actionnetwork.com/"}
OUT = "server/data/parlay-history-{}.json"

# Season windows (start-year label, first day, last day). Each league: 3 full seasons plus the current one so far.
WINDOWS = {
    "nba": [(2023, "2023-10-24", "2024-06-20"), (2024, "2024-10-22", "2025-06-25"),
            (2025, "2025-10-21", "2026-06-25"), (2026, "2026-10-20", None)],
    "nhl": [(2023, "2023-10-10", "2024-06-26"), (2024, "2024-10-04", "2025-06-20"),
            (2025, "2025-10-07", "2026-06-25"), (2026, "2026-10-06", None)],
    "mlb": [(2024, "2024-03-20", "2024-11-03"), (2025, "2025-03-18", "2025-11-03"),
            (2026, "2026-03-25", "2026-11-08")],
}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=HEAD)
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 + 3 * i)


def pick(markets, kind):
    """Consensus (15) first, then DraftKings (68). Returns the outcome list or []."""
    for b in ("15", "68"):
        ev = (markets or {}).get(b, {}).get("event", {})
        if ev.get(kind):
            return ev[kind]
    return []


def side(lst, s):
    for o in lst:
        if o.get("side") == s:
            return o
    return None


def an_row(g, season):
    if g.get("status") != "complete":
        return None
    b = g.get("boxscore") or {}
    hs, as_ = b.get("total_home_points"), b.get("total_away_points")
    if hs is None or as_ is None:
        st = b.get("stats") or {}
        hs, as_ = (st.get("home") or {}).get("runs"), (st.get("away") or {}).get("runs")
    if hs is None or as_ is None:
        return None
    teams = {t["id"]: t.get("abbr") for t in g.get("teams", [])}
    home, away = teams.get(g.get("home_team_id")), teams.get(g.get("away_team_id"))
    if not home or not away:
        return None
    m = g.get("markets")
    ml, sp, tot = pick(m, "moneyline"), pick(m, "spread"), pick(m, "total")
    mh, ma = side(ml, "home"), side(ml, "away")
    sh, sa = side(sp, "home"), side(sp, "away")
    ov, un = side(tot, "over"), side(tot, "under")
    if not (mh and ma) and not (sh and sa) and not (ov and un):
        return None
    day = g["start_time"][:10]
    # start_time is UTC; convert to US Eastern calendar day (approximate, fixed -5h is fine for night games).
    t = dt.datetime.fromisoformat(g["start_time"].replace("Z", "+00:00")) - dt.timedelta(hours=5)
    day = t.date().isoformat()
    return [day, season, 1 if g.get("type") == "post" else 0, home, away, int(hs), int(as_),
            mh["odds"] if mh else None, ma["odds"] if ma else None,
            sh["value"] if sh else None, sh["odds"] if sh else None, sa["odds"] if sa else None,
            ov["value"] if ov else None, ov["odds"] if ov else None, un["odds"] if un else None]


ESPN_PATH = {"nba": "basketball/nba", "nhl": "hockey/nhl", "mlb": "baseball/mlb"}
ESPN_CORE = {"nba": "basketball/leagues/nba", "nhl": "hockey/leagues/nhl", "mlb": "baseball/leagues/mlb"}
BOOK_ORDER = ("DraftKings", "ESPN BET", "Caesars", "MGM", "FanDuel")


def am(v):
    try:
        return int(float(str(v).replace("+", "")))
    except Exception:  # noqa: BLE001
        return None


def espn_day(lg, d, season):
    """Fallback when Action Network has no prices for a day: ESPN scoreboard plus ESPN core odds per event."""
    sb = json.loads(get(f"https://site.api.espn.com/apis/site/v2/sports/{ESPN_PATH[lg]}/scoreboard?dates={d:%Y%m%d}&limit=50"))
    out = []
    for e in sb.get("events", []):
        c = e["competitions"][0]
        if c["status"]["type"].get("name") != "STATUS_FINAL" or (e.get("season") or {}).get("type") not in (2, 3):
            continue
        h = next(t for t in c["competitors"] if t["homeAway"] == "home")
        a = next(t for t in c["competitors"] if t["homeAway"] == "away")
        try:
            od = json.loads(get(f"https://sports.core.api.espn.com/v2/sports/{ESPN_CORE[lg]}/events/{e['id']}/competitions/{e['id']}/odds"))
        except Exception:  # noqa: BLE001
            continue
        items = [it for it in od.get("items", []) if (it.get("homeTeamOdds") or {}).get("close") and "Live" not in it["provider"].get("name", "")]
        items.sort(key=lambda it: next((i for i, b in enumerate(BOOK_ORDER) if b in it["provider"].get("name", "")), 99))
        if not items:
            continue
        g = lambda o, k: (o.get(k) or {}).get("american")
        imp = lambda o: None if o is None else (-o / (-o + 100) if o < 0 else 100 / (o + 100))
        ml = sp = tot = None
        for it in items:
            hc, ac, tc = it["homeTeamOdds"]["close"], it["awayTeamOdds"].get("close", {}), it.get("close") or {}
            mh, ma = am(g(hc, "moneyLine")), am(g(ac, "moneyLine"))
            if ml is None and mh and ma and abs(mh) >= 100 and abs(ma) >= 100 and 1.0 < imp(mh) + imp(ma) < 1.12:
                ml = (mh, ma)
            sh, so, sa = (hc.get("pointSpread") or {}).get("value"), am(g(hc, "spread")), am(g(ac, "spread"))
            if sp is None and sh is not None and so and sa and 1.0 < imp(so) + imp(sa) < 1.12:
                sp = (sh, so, sa)
            tv, oo, uo = (tc.get("total") or {}).get("value"), am(g(tc, "over")), am(g(tc, "under"))
            if tot is None and tv and oo and uo and 1.0 < imp(oo) + imp(uo) < 1.12:
                tot = (tv, oo, uo)
        if not (ml or sp or tot):
            continue
        out.append([d.isoformat(), season, 1 if e["season"]["type"] == 3 else 0,
                    h["team"]["abbreviation"], a["team"]["abbreviation"], int(h["score"]), int(a["score"]),
                    *(ml or (None, None)), *(sp or (None, None, None)), *(tot or (None, None, None))])
        time.sleep(0.15)
    return out


def backfill_an(lg):
    today = dt.date.today()
    rows, seen = [], set()
    for season, a, z in WINDOWS[lg]:
        d = dt.date.fromisoformat(a)
        end = dt.date.fromisoformat(z) if z else today - dt.timedelta(days=1)
        end = min(end, today - dt.timedelta(days=1))
        while d <= end:
            url = f"https://api.actionnetwork.com/web/v2/scoreboard/{lg}?bookIds=15,68&date={d:%Y%m%d}"
            try:
                data = json.loads(get(url))
            except Exception as e:  # noqa: BLE001
                print(lg, d, "error", e, file=sys.stderr)
                d += dt.timedelta(days=1)
                continue
            games = [g for g in data.get("games", []) if g.get("type") in ("reg", "post")]
            done = [g for g in games if g.get("status") == "complete"]
            if done and not any(g.get("markets") for g in done):
                try:
                    rows.extend(espn_day(lg, d, season))
                except Exception as e:  # noqa: BLE001
                    print(lg, d, "espn error", e, file=sys.stderr)
            for g in games:
                if g.get("id") in seen:
                    continue
                r = an_row(g, season)
                if r:
                    seen.add(g.get("id"))
                    rows.append(r)
            d += dt.timedelta(days=1)
            time.sleep(0.25)
        print(lg, season, "rows so far", len(rows), file=sys.stderr)
    rows.sort(key=lambda r: (r[0], r[3]))
    return rows


def backfill_nfl():
    raw = get("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv").decode()
    rows = []
    num = lambda v: None if v in ("", "NA", None) else float(v)
    for r in csv.DictReader(io.StringIO(raw)):
        if int(r["season"]) < 2016 or r["home_score"] in ("", "NA"):
            continue
        sl = num(r["spread_line"])  # nflverse: positive means the home team is favored by that many
        ml = lambda v: None if num(v) is None else int(num(v))
        rows.append([r["gameday"], int(r["season"]), 0 if r["game_type"] == "REG" else 1,
                     r["home_team"], r["away_team"], int(r["home_score"]), int(r["away_score"]),
                     ml(r["home_moneyline"]), ml(r["away_moneyline"]),
                     None if sl is None else -sl, ml(r["home_spread_odds"]), ml(r["away_spread_odds"]),
                     num(r["total_line"]), ml(r["over_odds"]), ml(r["under_odds"])])
    rows.sort(key=lambda r: (r[0], r[3]))
    return rows


SOURCES = {
    "nfl": "nflverse games.csv (scores, closing moneyline, spread, total with prices)",
    "nba": "Action Network public scoreboard archive (consensus, DraftKings fallback)",
    "mlb": "Action Network public scoreboard archive (consensus, DraftKings fallback)",
    "nhl": "Action Network public scoreboard archive (consensus, DraftKings fallback); ESPN public odds feed (DraftKings close) where Action Network has no prices (2023-24)",
}

if __name__ == "__main__":
    for lg in sys.argv[1:] or ["nfl", "nba", "mlb", "nhl"]:
        rows = backfill_nfl() if lg == "nfl" else backfill_an(lg)
        doc = {"sport": lg, "source": SOURCES[lg], "builtAt": dt.date.today().isoformat(),
               "from": rows[0][0] if rows else None, "through": rows[-1][0] if rows else None,
               "columns": ["date", "season", "post", "home", "away", "hs", "as", "mlHome", "mlAway",
                           "spreadHome", "spreadHomeOdds", "spreadAwayOdds", "total", "overOdds", "underOdds"],
               "games": rows}
        with open(OUT.format(lg), "w") as f:
            f.write(json.dumps(doc, separators=(",", ":")))
        print(lg, "wrote", len(rows), "games", file=sys.stderr)
