import {club} from "./ml-pricing";
import type {League} from "./ml-propline-match";

export const NFL_TEAMS: Readonly<Record<string, string>> = Object.freeze({
  ARI: "Arizona Cardinals", ATL: "Atlanta Falcons", BAL: "Baltimore Ravens", BUF: "Buffalo Bills",
  CAR: "Carolina Panthers", CHI: "Chicago Bears", CIN: "Cincinnati Bengals", CLE: "Cleveland Browns",
  DAL: "Dallas Cowboys", DEN: "Denver Broncos", DET: "Detroit Lions", GB: "Green Bay Packers",
  HOU: "Houston Texans", IND: "Indianapolis Colts", JAX: "Jacksonville Jaguars", KC: "Kansas City Chiefs",
  LA: "Los Angeles Rams", LAC: "Los Angeles Chargers", LV: "Las Vegas Raiders", MIA: "Miami Dolphins",
  MIN: "Minnesota Vikings", NE: "New England Patriots", NO: "New Orleans Saints", NYG: "New York Giants",
  NYJ: "New York Jets", PHI: "Philadelphia Eagles", PIT: "Pittsburgh Steelers", SEA: "Seattle Seahawks",
  SF: "San Francisco 49ers", TB: "Tampa Bay Buccaneers", TEN: "Tennessee Titans", WAS: "Washington Commanders",
});

// League IDs checked against PropLine's /teams directory. Accept the full name
// or a known city abbreviation with the FULL team name, never just a nickname.
const nflIds: Record<string, number> = {
  ATL:1, BUF:2, CHI:3, CIN:4, CLE:5, DAL:6, DEN:7, DET:8, GB:9, TEN:10, IND:11,
  KC:12, LV:13, LA:14, MIA:15, MIN:16, NE:17, NO:18, NYG:19, NYJ:20, PHI:21,
  ARI:22, PIT:23, LAC:24, SF:25, SEA:26, TB:27, WAS:28, CAR:29, JAX:30, BAL:33, HOU:34
};
const nbaNames: Record<number, string> = {
  1610612737:"Atlanta Hawks", 1610612738:"Boston Celtics", 1610612739:"Cleveland Cavaliers",
  1610612740:"New Orleans Pelicans", 1610612741:"Chicago Bulls", 1610612742:"Dallas Mavericks",
  1610612743:"Denver Nuggets", 1610612744:"Golden State Warriors", 1610612745:"Houston Rockets",
  1610612746:"Los Angeles Clippers", 1610612747:"Los Angeles Lakers", 1610612748:"Miami Heat",
  1610612749:"Milwaukee Bucks", 1610612750:"Minnesota Timberwolves", 1610612751:"Brooklyn Nets",
  1610612752:"New York Knicks", 1610612753:"Orlando Magic", 1610612754:"Indiana Pacers",
  1610612755:"Philadelphia 76ers", 1610612756:"Phoenix Suns", 1610612757:"Portland Trail Blazers",
  1610612758:"Sacramento Kings", 1610612759:"San Antonio Spurs", 1610612760:"Oklahoma City Thunder",
  1610612761:"Toronto Raptors", 1610612762:"Utah Jazz", 1610612763:"Memphis Grizzlies",
  1610612764:"Washington Wizards", 1610612765:"Detroit Pistons", 1610612766:"Charlotte Hornets"
};
const directory = new Map<string, string>();
for (const [code, id] of Object.entries(nflIds)) {
  const name = NFL_TEAMS[code], nick = name.split(" ").pop();
  const names = [name, code+" "+nick];
  if (code === "LA") names.push("LAR Rams");
  if (code === "WAS") names.push("WSH Commanders");
  for (const alias of names) directory.set("nfl:"+club(alias), "espn.nfl:"+id);
}
for (const [id,name] of Object.entries(nbaNames)) directory.set("nba:"+club(name), "nba:"+id);

const nameOf = (s: unknown) => typeof s === "string" ? club(s) : "";
export const team = (sport: League, name: unknown) => directory.get(sport+":"+nameOf(name));
