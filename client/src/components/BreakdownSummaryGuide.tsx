import { BookOpen, Tv, Trophy, TrendingUp, SlidersHorizontal, HelpCircle } from "lucide-react";

export type AllBreakdownId =
  | "mlb-innings"
  | "nfl-qb-betrayal"
  | "nfl-punter-epa"
  | "mlb-swing-profiles"
  | "mlb-pitch-movement"
  | "mlb-october-shifts"
  | "mlb-postseason-pool";

interface GuideSection {
  title: string;
  overview: string;
  viewsAndFilters: Array<{ name: string; whatItShows: string }>;
  followingSport: string[];
  fantasyUse: string[];
  bettingUse: string[];
  glossary: Array<{ term: string; meaning: string }>;
}

const GUIDES: Record<AllBreakdownId, GuideSection> = {
  "mlb-innings": {
    title: "MLB — Runs & Hits by Inning",
    overview:
      "Breaks down every MLB run, hit, scoring frequency, and hit frequency inning-by-inning (1st through 9th + Extras), with home vs. road splits and an upcoming matchup Slate Matrix.",
    viewsAndFilters: [
      {
        name: "Season Explorer — Radial Wheel",
        whatItShows:
          "9-inning radial wheel showing where scoring and hitting peak across the game (1st inning spikes, mid-game starter fatigue in innings 5–6, and late bullpen innings).",
      },
      {
        name: "Season Explorer — Team Leaderboard",
        whatItShows:
          "Ranks all 30 MLB clubs by total runs, hits, 1st-inning scoring %, and late-inning output. Click any club to drill into its individual inning profile.",
      },
      {
        name: "Season Explorer — Home vs. Road Split",
        whatItShows:
          "Compares Top-of-Inning (road offense) vs. Bottom-of-Inning (home offense) to spot ballpark effects and home-field late-inning edges.",
      },
      {
        name: "Upcoming Slate Matrix",
        whatItShows:
          "Pairs the two teams in each upcoming game (regular season, playoffs, or offseason Spring Training / Opening Day) to flag YRFI/NRFI lean, 1st-inning danger, and late-inning surge matchups.",
      },
      {
        name: "Metric & Game-Type Filters",
        whatItShows:
          "Switch between Total Runs, Total Hits, Scoring Freq % (how often at least 1 run scores in that inning), and Hit Freq % (how often at least 1 hit occurs), filtered by Regular Season, Postseason, or Combined.",
      },
    ],
    followingSport: [
      "See immediately why the 1st inning is consistently the highest-scoring frame in baseball (guaranteed top of the lineup + cold starting pitchers).",
      "Spot which teams rely on early jump-starts vs. late-inning comebacks against opposing bullpens.",
      "Compare how scoring tightens in October postseason games vs. the 162-game regular season.",
    ],
    fantasyUse: [
      "Beat the Streak (BTS): Target hitters on teams with high Hit Freq % in innings 1–5 so your pick gets early, high-probability plate appearances.",
      "DFS Stacking: Stack lineups facing teams whose 4th–6th inning scoring allowed spikes (third time through the batting order).",
      "Relief Pitcher / Saves Streaming: Avoid middle relievers on clubs that consistently surrender 7th–8th inning runs.",
    ],
    bettingUse: [
      "NRFI / YRFI (1st-Inning Run Props): Use 1st-inning Scoring Freq % and the Slate Matrix tags to identify high-probability Yes/No Run First Inning games.",
      "First 5 Innings (F5) vs. Full Game Totals: If two clubs score heavily in innings 7–9 (weak bullpens), Full Game Overs have more value than F5 Overs.",
      "Live Betting: Teams with elite 6th–9th inning scoring rates are prime live-underdog targets when trailing early.",
    ],
    glossary: [
      { term: "Scoring Freq %", meaning: "Percentage of innings in which at least 1 run is scored." },
      { term: "Hit Freq %", meaning: "Percentage of innings in which at least 1 base hit is recorded." },
      { term: "Top vs. Bot", meaning: "Top of the inning = visiting team batting; Bottom = home team batting." },
      { term: "NRFI / YRFI", meaning: "No Run First Inning / Yes Run First Inning prop market." },
    ],
  },

  "nfl-qb-betrayal": {
    title: "NFL — QB Betrayal Index",
    overview:
      "Separates a quarterback's individual passing/playmaking value (QB EPA per dropback) from how much his defense and special teams help or hurt him.",
    viewsAndFilters: [
      {
        name: "QB Performance vs. Defensive Support Scatter Plot",
        whatItShows:
          "Plots every qualified QB (60+ dropbacks) across 4 quadrants: Betrayed Stars (top-right), Elite Contenders (bottom-right), Carried by Defense (bottom-left), and Struggling Teams (top-left).",
      },
      {
        name: "QB Betrayal Leaderboard & Search",
        whatItShows:
          "Ranks QBs from most betrayed to most supported with W-L record, dropbacks, QB EPA/dropback, Defense EPA allowed/game, Points Allowed/game, and Betrayal Tier.",
      },
      {
        name: "Season Filter (Auto / 2026 / 2025 / 2024)",
        whatItShows:
          "Auto-updates with the latest live nflverse play-by-play season and lets you compare prior seasons.",
      },
    ],
    followingSport: [
      "Cut through win-loss narratives: see which QBs are playing at an elite level despite a losing record caused by a bottom-tier defense.",
      "Identify quarterbacks whose winning records are heavily cushioned by top-5 defensive support.",
    ],
    fantasyUse: [
      "Target 'Severely Betrayed' QBs and their WR1/WR2s — bad defenses create negative game scripts, forcing high pass volume and garbage-time touchdowns.",
      "Be cautious starting 'Carried by Defense' QBs in fantasy; low-scoring, run-heavy game scripts cap passing attempts and ceiling.",
    ],
    bettingUse: [
      "Game Totals (Overs): Games featuring two 'Severely Betrayed' QBs (strong offense + leaky defense) are prime Over candidates.",
      "Passing Yards & Attempts Props: Betrayed QBs routinely clear passing-attempt and yardage props when playing from behind.",
      "Fade Overvalued Records: Teams 'Carried by Defense' with negative QB EPA are prime regression candidates against strong offenses.",
    ],
    glossary: [
      { term: "QB EPA / DB", meaning: "Expected Points Added per quarterback dropback (pass, sack, or scramble). Positive = above-average play." },
      { term: "Def EPA / G", meaning: "Offensive EPA allowed by the QB's defense per game. Positive = leaky defense; Negative = elite defense." },
      { term: "Betrayal Index", meaning: "Composite score combining QB EPA/game generated plus Defensive EPA allowed minus Special Teams EPA. Higher = more betrayed." },
    ],
  },

  "nfl-punter-epa": {
    title: "NFL — Punter Field Position & EPA",
    overview:
      "Quantifies the hidden field-position battle by tracking how much Expected Points Added (EPA) each NFL punter generates, where opponents start drives, and how often opponents score touchdowns after punts.",
    viewsAndFilters: [
      {
        name: "Top KPI Cards",
        whatItShows:
          "Highlights the #1 EPA punter, qualified punter count (15+ punts), total punts tracked, and league-average opponent starting yardline.",
      },
      {
        name: "Punter Field Position & EPA Leaderboard",
        whatItShows:
          "Ranks every qualified punter by Total Punt EPA, with Avg Kick Yards, Inside-20 %, Touchback %, Avg Opponent Starting Yardline, Opponent TD % after punts, and Weapon Tier.",
      },
      {
        name: "Season Filter",
        whatItShows:
          "Automatically pulls the current NFL season from nflverse play-by-play and lets you compare past seasons.",
      },
    ],
    followingSport: [
      "See why gross punt yards alone can mislead — a 55-yard kick into the end zone (touchback to the 20) is often worth less EPA than a 42-yard directional punt pinned at the 6-yard line.",
      "Track which special-teams units consistently force opponents into 85+ yard touchdown drives.",
    ],
    fantasyUse: [
      "D/ST Streaming: Pair a solid defense with an 'Elite Weapon' punter — pinning opponents inside their own 15 increases sacks, safeties, and forced interceptions.",
      "Lower Opponent Ceiling: Opposing offenses facing elite field-position punters have fewer short fields and lower TD efficiency.",
    ],
    bettingUse: [
      "Game Totals (Unders): Matchups between two 'Elite Weapon' punters and disciplined defenses create long fields and suppress scoring, favoring Unders.",
      "Underdog Spreads: Hidden special-teams EPA (+0.12 to +0.20 per punt) quietly flips 1–2 points of expected margin in tight 3-point spreads.",
    ],
    glossary: [
      { term: "Punt EPA", meaning: "Expected Points Added on punt plays relative to league-average outcomes from the same yardline." },
      { term: "Inside 20%", meaning: "Percentage of punts downed or fair-caught inside the opponent's 20-yard line." },
      { term: "Opp Start YL", meaning: "Average yardline (from opponent's own goal line) where the opponent begins its drive after a punt. Lower is better." },
      { term: "Opp TD%", meaning: "Percentage of opponent drives immediately following a punt that end in a touchdown." },
    ],
  },

  "mlb-swing-profiles": {
    title: "MLB — Hitter Swing Profiles (Bat Tracking)",
    overview:
      "Maps every qualified MLB hitter's Statcast bat speed against swing length to reveal who generates effortless power with a compact path vs. who swings long for maximum leverage.",
    viewsAndFilters: [
      {
        name: "Bat Speed vs. Swing Length Scatter Map",
        whatItShows:
          "4-quadrant Statcast map separating Compact Whips (fast + short), Power Levers (fast + long), Contact Precision (short + controlled), and Balanced Paths.",
      },
      {
        name: "Archetype Filter Pills & Search",
        whatItShows:
          "Filter the hitter table by Compact Whip, Power Lever, Contact Precision, or Balanced Path, or search any individual batter.",
      },
      {
        name: "Statcast Bat-Tracking Table",
        whatItShows:
          "Shows Avg Bat Speed (mph), Swing Length (ft), Fast Swing Rate %, Squared-Up %, Blast %, Whiff %, and Batter Run Value.",
      },
    ],
    followingSport: [
      "Understand why two .280 hitters look completely different: a 'Compact Whip' crushes high-velocity fastballs inside, while a 'Contact Precision' hitter rarely whiffs and sprays line drives.",
      "Watch Blast % (fast swing + squared-up contact simultaneously) — it is one of the strongest predictors of sustained extra-base power.",
    ],
    fantasyUse: [
      "Buy-Low / Breakout Targets: Hitters with top-tier Bat Speed and Blast % whose batting average lags early in the season are prime positive-regression targets.",
      "Beat the Streak / High-Floor DFS: Favor 'Contact Precision' and 'Compact Whip' profiles with low Whiff % and high Squared-Up %.",
      "Home Run Upside: Target 'Power Lever' and 'Compact Whip' hitters with Fast Swing Rate > 40%.",
    ],
    bettingUse: [
      "Total Bases & Home Run Props: Prioritize hitters with both high Bat Speed (74+ mph) and Blast % (>14%) facing fly-ball pitchers.",
      "Hitter Strikeout Props: 'Power Lever' hitters with long swing lengths (>7.5 ft) and high Whiff % are vulnerable to high-IVB four-seamers and sweepers.",
    ],
    glossary: [
      { term: "Bat Speed", meaning: "Average speed of the sweet spot of the bat (mph) on competitive swings." },
      { term: "Swing Length", meaning: "Total distance (feet) the bat barrel travels during the swing. Shorter = quicker to the zone." },
      { term: "Squared-Up %", meaning: "How often a swing captures at least 80% of the maximum possible exit velocity." },
      { term: "Blast %", meaning: "Swings that are both fast AND squared up — the highest-value contact in baseball." },
    ],
  },

  "mlb-pitch-movement": {
    title: "MLB — Pitcher Movement Fingerprints",
    overview:
      "Visualizes every qualified MLB pitcher's unique movement fingerprint by plotting Horizontal Break against Induced Vertical Break (IVB) for each pitch in their arsenal.",
    viewsAndFilters: [
      {
        name: "Pitcher Selector & Search",
        whatItShows:
          "Pick any of 200+ qualified pitchers (by name or team) to inspect their full pitch-type repertoire, velocity, and handedness.",
      },
      {
        name: "Movement Fingerprint SVG Plot",
        whatItShows:
          "Plots each pitch by Horizontal Break (X-axis) and Induced Vertical Break (Y-axis). Larger circles represent higher pitch usage %.",
      },
      {
        name: "Arsenal Breakdown Table",
        whatItShows:
          "Lists Usage %, Avg Velocity, IVB (inches), Horizontal Break (inches), and movement above/below MLB average for each pitch type.",
      },
    ],
    followingSport: [
      "See what makes elite pitchers unhittable: wide separation ('Arsenal Spread') between pitches that tunnel out of the same release point.",
      "High-IVB four-seamers (+17\" or more) appear to 'rise' through the top of the zone, generating whiffs even at 93–94 mph.",
    ],
    fantasyUse: [
      "Strikeout Upside: Target pitchers with wide Arsenal Spread (35\"+) or outlier IVB/Sweeper horizontal break — they maintain high K/9 even when velocity dips.",
      "Matchup Checks: Cross-check a pitcher's primary pitch movement against opposing hitters' swing profiles (long-swing hitters struggle against high-IVB fastballs).",
    ],
    bettingUse: [
      "Pitcher Strikeout Props (Overs): Pitchers with +2\" or more movement above league average on their primary put-away pitch consistently outperform K projections.",
      "NRFI / Under Spots: Starters with 4+ distinct movement clusters limit first-time-through-the-order hard contact.",
    ],
    glossary: [
      { term: "IVB (Induced Vertical Break)", meaning: "Vertical movement caused by spin (ignoring gravity). High positive IVB = 'rising' fastball; negative = sharp curveball drop." },
      { term: "HB (Horizontal Break)", meaning: "Side-to-side movement in inches (arm-side run vs. glove-side sweep)." },
      { term: "Arsenal Spread", meaning: "Combined vertical + horizontal range across a pitcher's repertoire — wider separation makes pitches harder to read." },
    ],
  },

  "mlb-october-shifts": {
    title: "MLB — October Shifts (Reg vs. Postseason)",
    overview:
      "Directly compares official regular-season production against October postseason performance for every qualified playoff hitter and pitcher to quantify how the game changes in the playoffs.",
    viewsAndFilters: [
      {
        name: "League-Wide October Shift KPIs",
        whatItShows:
          "Displays the overall league OPS shift, ERA shift, biggest October riser, and biggest October faller for the selected season.",
      },
      {
        name: "Hitters vs. Pitchers Toggle + Search",
        whatItShows:
          "Switch between qualified postseason hitters (12+ PA) and pitchers (4+ IP) to inspect Reg vs. Oct OPS, K%, ERA, and K/9 deltas.",
      },
      {
        name: "Season Filter",
        whatItShows:
          "Auto-loads the latest completed/active postseason and lets you compare 2026, 2025, and 2024.",
      },
    ],
    followingSport: [
      "See the 'October Tax' in real numbers: league-wide OPS typically drops and strikeout rates rise because teams face only top-3 starters and high-leverage bullpen arms.",
      "Spot true playoff risers whose plate discipline (lower K% shift) holds up against elite velocity.",
    ],
    fantasyUse: [
      "Postseason DFS / Playoff Pools: Favor hitters whose K% stays flat or drops in October and high-leverage relievers who gain K/9 in short bursts.",
      "Dynasty / Next-Season Drafts: Beware overpaying for small-sample October hot streaks if a hitter's underlying regular-season profile was mediocre.",
    ],
    bettingUse: [
      "Postseason Unders: When league OPS drops meaningfully in October while starter/bullpen usage tightens, Under totals historically gain an edge.",
      "Series & Player Props: Track pitchers whose ERA drops and K/9 rises in October when evaluating postseason strikeout and outs-recorded props.",
    ],
    glossary: [
      { term: "OPS Shift", meaning: "Postseason OPS minus Regular Season OPS. Positive (green) = performed better in October." },
      { term: "K% Shift", meaning: "Postseason Strikeout % minus Regular Season K%. Negative (green) = made more contact in October." },
      { term: "ERA Shift", meaning: "Postseason ERA minus Regular Season ERA. Negative (green) = pitched better in October." },
    ],
  },

  "mlb-postseason-pool": {
    title: "MLB — Postseason Bonus Pool & Pay Leverage",
    overview:
      "Connects live MLB postseason bracket finishes with MLB's official CBA players' pool distribution formula (36% / 24% / 12% / 3.25% / 0.75%) to show how much a playoff run actually pays each roster.",
    viewsAndFilters: [
      {
        name: "Top Pool & Champion KPIs",
        whatItShows:
          "Shows the season's World Series Champion, estimated champion full-share payout, pre-arb league-minimum pay boost %, and total players' pool.",
      },
      {
        name: "Interactive Roster Pay Leverage Calculator",
        whatItShows:
          "Select any postseason finish round and player base salary preset ($780K Min, $2.5M Arb, $12M Vet, $35M Star) to calculate the exact bonus check and % salary increase.",
      },
      {
        name: "Postseason Clubs & Estimated Shares Table",
        whatItShows:
          "Lists every playoff team from the live MLB bracket with its pool share %, total club pool, estimated full share, and minimum-salary boost.",
      },
    ],
    followingSport: [
      "Understand why postseason runs are life-changing financially for young, pre-arbitration rosters: a World Series full share can equal +70% to +80% of a rookie's entire annual salary, compared to ~1.5% for a $35M superstar.",
      "See how quickly pool shares jump between Wild Card (0.75%), Division Series (3.25%), LCS (12%), and World Series (24%–36%).",
    ],
    fantasyUse: [
      "Late-Season Motivation & Call-Ups: Contending clubs with young pre-arb cores often have extra clubhouse energy during September wild-card pushes and clinching series.",
    ],
    bettingUse: [
      "September & Wild Card Series Context: While talent still drives odds, young, low-payroll contenders fighting for a Wild Card or LDS berth have massive per-player financial upside compared to eliminated teams.",
      "Series Pricing Awareness: Remember that the biggest jump in pool payout occurs by winning the LDS (3.25% → 12% per club).",
    ],
    glossary: [
      { term: "Players' Pool", meaning: "Gate-receipt pool funded by MLB postseason games and split strictly by CBA round percentages." },
      { term: "Full Share", meaning: "One full player share voted by teammates (typically ~66–79 full shares plus partial shares per club)." },
      { term: "Pay Leverage", meaning: "Full-share bonus divided by a player's annual base salary — highest for pre-arbitration league-minimum players." },
    ],
  },
};

export function BreakdownSummaryGuide({ moduleId }: { moduleId: AllBreakdownId }) {
  const g = GUIDES[moduleId];
  if (!g) return null;

  return (
    <div className="space-y-4" data-testid={`summary-guide-${moduleId}`}>
      {/* Overview Header */}
      <div className="bg-card border border-primary/25 rounded-xl p-4 space-y-1.5">
        <div className="flex items-center gap-2 text-primary">
          <BookOpen size={16} />
          <h3 className="text-sm font-extrabold uppercase tracking-wide">How to Read: {g.title}</h3>
        </div>
        <p className="text-xs text-foreground/85 leading-relaxed">{g.overview}</p>
      </div>

      {/* Views, Filters & Data Sections Explained */}
      <div className="bg-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={15} className="text-primary" />
          <h4 className="text-sm font-bold text-foreground">Views, Filters &amp; Sections Explained</h4>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {g.viewsAndFilters.map(item => (
            <div key={item.name} className="rounded-lg border border-border/70 bg-background/60 p-3 space-y-1">
              <p className="text-xs font-extrabold text-foreground">{item.name}</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.whatItShows}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 3 Practical Lenses: Sport, Fantasy, Betting */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="bg-card border border-sky-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-sky-400">
            <Tv size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Following the Sport</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.followingSport.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="bg-card border border-amber-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-400">
            <Trophy size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Fantasy &amp; DFS Angle</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.fantasyUse.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>

        <div className="bg-card border border-emerald-500/25 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-emerald-400">
            <TrendingUp size={15} />
            <h4 className="text-xs font-extrabold uppercase tracking-wide">Betting &amp; Market Angle</h4>
          </div>
          <ul className="space-y-1.5 text-xs text-foreground/85 list-disc pl-4 leading-relaxed">
            {g.bettingUse.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </div>

      {/* Key Terms Glossary */}
      <div className="bg-card border border-border rounded-xl p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <HelpCircle size={15} className="text-muted-foreground" />
          <h4 className="text-sm font-bold text-foreground">Key Metrics Glossary</h4>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {g.glossary.map(item => (
            <div key={item.term} className="text-xs bg-background/50 border border-border/60 rounded-lg px-3 py-2">
              <span className="font-extrabold text-foreground">{item.term}: </span>
              <span className="text-muted-foreground">{item.meaning}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
