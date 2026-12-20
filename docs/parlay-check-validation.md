# Parlay Check validation report

Generated 2026-12-20 by `npx tsx script/parlay-check-validate.ts`. Rerunning the script rebuilds this file and server/data/parlay-check-status.json from the committed history files.

## How the check works

Each sport's leg models are trained only on older seasons and then tested on the newest full season, which the models never saw. A leg type is validated only when it passes all of these gates:

1. Calibration: every chance bucket with at least 200 test legs is within 3 points of the real hit rate.
2. Accuracy: on the main closing line, the Brier score is no worse than the no-vig market price plus 0.002.
3. Size: at least 200 test games.

A leg type that fails a gate is a market check only: the card still shows the chance and break-even, but it can never say BET. Player props have no history here, so they are always a market check only. Moneylines use the no-vig closing price itself, so the gate checks whether that price was calibrated.

## Summary

| Sport | Test season | Train games | Test games | Moneyline | Spread | Total | Props |
|---|---|---|---|---|---|---|---|
| NFL | 2025 | 2476 | 285 | market check only | market check only | market check only | market check only |
| NBA | 2025-26 | 2629 | 1276 | validated | validated | validated | market check only |
| MLB | 2026 | 4921 | 2469 | market check only | validated | validated | market check only |
| NHL | 2025-26 | 2788 | 1350 | market check only | market check only | market check only | market check only |

| Sport | Leg type | Worst gated gap | Brier (model) | Brier (no-vig market) | Main-line legs |
|---|---|---|---|---|---|
| NFL | Moneyline | none (no bucket of 200) | 0.2109 | n/a | 284 |
| NFL | Spread | 4.4 pts | 0.2472 | 0.2495 | 284 |
| NFL | Total | 3.9 pts | 0.2507 | 0.2502 | 285 |
| NBA | Moneyline | 1.6 pts | 0.1991 | n/a | 1270 |
| NBA | Spread | 1.6 pts | 0.2500 | 0.2515 | 1262 |
| NBA | Total | 1.8 pts | 0.2501 | 0.2507 | 1264 |
| MLB | Moneyline | 3.5 pts | 0.2430 | n/a | 2458 |
| MLB | Run line | 2.1 pts | 0.2468 | 0.2469 | 2275 |
| MLB | Total | 1.3 pts | 0.2503 | 0.2506 | 2386 |
| NHL | Moneyline | 3.8 pts | 0.2431 | n/a | 1341 |
| NHL | Puck line | 5.9 pts | 0.2191 | 0.2184 | 1308 |
| NHL | Total | 2.2 pts | 0.2513 | 0.2479 | 1325 |

## NFL

Trained on seasons 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024 (2476 games). Tested on 2025 (285 games).

### Moneyline: market check only

No-vig closing moneyline, favorite side. 284 test legs. Calibration gate failed (no bucket reached 200 test legs, so there is not enough data to pass). No market comparison needed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 50 to 55% | 37 | 52.3% | 48.6% | -3.7 | too few |
| 55 to 60% | 58 | 57.7% | 63.8% | +6.1 | too few |
| 60 to 65% | 47 | 62.7% | 57.4% | -5.2 | too few |
| 65 to 70% | 37 | 67.6% | 54.1% | -13.6 | too few |
| 70 to 75% | 29 | 72.1% | 82.8% | +10.7 | too few |
| 75 to 80% | 39 | 77.4% | 69.2% | -8.2 | too few |
| 80 to 85% | 13 | 82.3% | 84.6% | +2.3 | too few |
| 85 to 90% | 21 | 87.2% | 95.2% | +8.1 | too few |
| 90 to 95% | 3 | 90.5% | 100.0% | +9.5 | too few |

### Spread: market check only

Main closing line plus alternate lines. 1974 test legs. Calibration gate failed (worst gated gap 4.4 points). Brier 0.2472 vs market 0.2495 on 284 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 10 to 20% | 2 | 16.8% | 50.0% | +33.2 | too few |
| 20 to 30% | 227 | 25.8% | 25.1% | -0.6 | pass |
| 30 to 40% | 416 | 35.3% | 39.7% | +4.4 | fail |
| 40 to 50% | 351 | 44.4% | 43.6% | -0.8 | pass |
| 50 to 60% | 341 | 55.9% | 60.1% | +4.2 | fail |
| 60 to 70% | 406 | 64.5% | 65.3% | +0.8 | pass |
| 70 to 80% | 231 | 74.2% | 73.6% | -0.6 | pass |

### Total: market check only

Over at the closing total and -7, -3, +3, +7. 1425 test legs. Calibration gate failed (worst gated gap 3.9 points). Brier 0.2507 vs market 0.2502 on 285 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 20 to 30% | 285 | 28.3% | 30.2% | +1.8 | pass |
| 30 to 40% | 285 | 39.7% | 40.4% | +0.6 | pass |
| 40 to 50% | 285 | 48.6% | 51.9% | +3.3 | fail |
| 50 to 60% | 285 | 57.9% | 61.8% | +3.9 | fail |
| 70 to 80% | 285 | 70.1% | 71.6% | +1.5 | pass |

### Whole parlays

2248 random parlays (2 to 4 legs, one per game, same night, random leg types). Brier 0.1245. Informational: shows that multiplying calibrated legs from different games gives calibrated parlays.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 0 to 10% | 703 | 5.8% | 5.8% | +0.1 | pass |
| 10 to 20% | 624 | 13.8% | 14.7% | +0.9 | pass |
| 20 to 30% | 722 | 24.9% | 20.9% | -3.9 | fail |
| 30 to 40% | 144 | 34.5% | 29.9% | -4.6 | too few |
| 40 to 50% | 43 | 43.4% | 44.2% | +0.8 | too few |
| 50 to 60% | 10 | 54.3% | 50.0% | -4.3 | too few |
| 60 to 70% | 2 | 60.1% | 0.0% | -60.1 | too few |

## NBA

Trained on seasons 2023-24, 2024-25 (2629 games). Tested on 2025-26 (1276 games).

### Moneyline: validated

No-vig closing moneyline, favorite side. 1270 test legs. Calibration gate passed (worst gated gap 1.6 points). No market comparison needed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 50 to 55% | 156 | 52.6% | 42.9% | -9.6 | too few |
| 55 to 60% | 210 | 57.5% | 59.0% | +1.6 | pass |
| 60 to 65% | 180 | 62.5% | 58.3% | -4.1 | too few |
| 65 to 70% | 161 | 67.5% | 68.3% | +0.8 | too few |
| 70 to 75% | 154 | 72.4% | 77.9% | +5.5 | too few |
| 75 to 80% | 140 | 77.5% | 75.0% | -2.5 | too few |
| 80 to 85% | 119 | 82.5% | 77.3% | -5.1 | too few |
| 85 to 90% | 104 | 87.3% | 90.4% | +3.1 | too few |
| 90 to 95% | 45 | 91.8% | 100.0% | +8.2 | too few |
| 95 to 100% | 1 | 95.2% | 100.0% | +4.8 | too few |

### Spread: validated

Main closing line plus alternate lines. 6325 test legs. Calibration gate passed (worst gated gap 1.6 points). Brier 0.2500 vs market 0.2515 on 1262 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 20 to 30% | 1265 | 26.3% | 26.6% | +0.4 | pass |
| 30 to 40% | 1263 | 36.5% | 37.8% | +1.4 | pass |
| 50 to 60% | 1269 | 50.0% | 51.6% | +1.6 | pass |
| 60 to 70% | 1266 | 63.5% | 62.2% | -1.3 | pass |
| 70 to 80% | 1262 | 73.7% | 73.1% | -0.6 | pass |

### Total: validated

Over at the closing total and -10, -5, +5, +10. 6340 test legs. Calibration gate passed (worst gated gap 1.8 points). Brier 0.2501 vs market 0.2507 on 1264 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 20 to 30% | 1270 | 28.7% | 29.8% | +1.1 | pass |
| 30 to 40% | 1270 | 39.8% | 38.0% | -1.8 | pass |
| 50 to 60% | 1267 | 50.8% | 49.7% | -1.1 | pass |
| 60 to 70% | 1268 | 61.5% | 61.5% | -0.0 | pass |
| 70 to 80% | 1265 | 71.4% | 71.7% | +0.3 | pass |

### Whole parlays

4640 random parlays (2 to 4 legs, one per game, same night, random leg types). Brier 0.1215. Informational: shows that multiplying calibrated legs from different games gives calibrated parlays.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 0 to 10% | 1774 | 5.6% | 5.5% | -0.1 | pass |
| 10 to 20% | 1295 | 13.8% | 14.7% | +0.8 | pass |
| 20 to 30% | 1202 | 24.7% | 25.6% | +1.0 | pass |
| 30 to 40% | 247 | 35.0% | 32.0% | -3.0 | pass |
| 40 to 50% | 101 | 43.3% | 37.6% | -5.7 | too few |
| 50 to 60% | 14 | 54.0% | 85.7% | +31.7 | too few |
| 60 to 70% | 6 | 65.6% | 66.7% | +1.1 | too few |
| 70 to 80% | 1 | 72.1% | 100.0% | +27.9 | too few |

## MLB

Trained on seasons 2024, 2025 (4921 games). Tested on 2026 (2469 games).

### Moneyline: market check only

No-vig closing moneyline, favorite side. 2458 test legs. Calibration gate failed (worst gated gap 3.5 points). No market comparison needed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 50 to 55% | 1050 | 52.4% | 54.1% | +1.7 | pass |
| 55 to 60% | 840 | 57.2% | 56.5% | -0.7 | pass |
| 60 to 65% | 380 | 62.2% | 58.7% | -3.5 | fail |
| 65 to 70% | 128 | 66.9% | 70.3% | +3.4 | too few |
| 70 to 75% | 55 | 71.7% | 72.7% | +1.1 | too few |
| 75 to 80% | 5 | 76.4% | 100.0% | +23.6 | too few |

### Run line: validated

Home -1.5 and +1.5 every game; main line is the one the book posted. 4916 test legs. Calibration gate passed (worst gated gap 2.1 points). Brier 0.2468 vs market 0.2469 on 2275 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 10 to 20% | 22 | 18.0% | 13.6% | -4.3 | too few |
| 20 to 30% | 541 | 26.5% | 27.9% | +1.4 | pass |
| 30 to 40% | 1321 | 35.1% | 36.6% | +1.5 | pass |
| 40 to 50% | 582 | 44.0% | 43.1% | -0.9 | pass |
| 50 to 60% | 635 | 55.6% | 53.5% | -2.1 | pass |
| 60 to 70% | 1340 | 65.0% | 64.7% | -0.3 | pass |
| 70 to 80% | 456 | 73.4% | 74.6% | +1.2 | pass |
| 80 to 90% | 19 | 81.5% | 73.7% | -7.8 | too few |

### Total: validated

Over at the closing total and -1, +1. 7126 test legs. Calibration gate passed (worst gated gap 1.3 points). Brier 0.2503 vs market 0.2506 on 2386 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 0 to 10% | 11 | 0.0% | 27.3% | +27.3 | too few |
| 20 to 30% | 2 | 28.6% | 50.0% | +21.4 | too few |
| 30 to 40% | 1534 | 39.0% | 40.2% | +1.2 | pass |
| 40 to 50% | 2395 | 45.7% | 45.8% | +0.1 | pass |
| 50 to 60% | 2489 | 55.4% | 56.7% | +1.3 | pass |
| 60 to 70% | 695 | 61.3% | 60.6% | -0.7 | pass |

### Whole parlays

5168 random parlays (2 to 4 legs, one per game, same night, random leg types). Brier 0.1214. Informational: shows that multiplying calibrated legs from different games gives calibrated parlays.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 0 to 10% | 2102 | 6.2% | 7.1% | +0.9 | pass |
| 10 to 20% | 1649 | 14.3% | 14.4% | +0.1 | pass |
| 20 to 30% | 949 | 24.7% | 25.3% | +0.6 | pass |
| 30 to 40% | 376 | 34.0% | 35.4% | +1.4 | pass |
| 40 to 50% | 83 | 43.8% | 45.8% | +2.0 | too few |
| 50 to 60% | 9 | 51.8% | 88.9% | +37.1 | too few |

## NHL

Trained on seasons 2023-24, 2024-25 (2788 games). Tested on 2025-26 (1350 games).

### Moneyline: market check only

No-vig closing moneyline, favorite side. 1341 test legs. Calibration gate failed (worst gated gap 3.8 points). No market comparison needed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 50 to 55% | 488 | 52.4% | 50.4% | -2.0 | pass |
| 55 to 60% | 443 | 57.3% | 53.5% | -3.8 | fail |
| 60 to 65% | 261 | 62.2% | 59.0% | -3.2 | fail |
| 65 to 70% | 88 | 67.0% | 69.3% | +2.3 | too few |
| 70 to 75% | 52 | 72.3% | 76.9% | +4.6 | too few |
| 75 to 80% | 9 | 76.6% | 88.9% | +12.3 | too few |

### Puck line: market check only

Home -1.5 and +1.5 every game; main line is the one the book posted. 2684 test legs. Calibration gate failed (worst gated gap 5.9 points). Brier 0.2191 vs market 0.2184 on 1308 main-line legs, gate passed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 10 to 20% | 35 | 17.5% | 11.4% | -6.1 | too few |
| 20 to 30% | 465 | 26.0% | 25.6% | -0.4 | pass |
| 30 to 40% | 578 | 35.0% | 29.1% | -5.9 | fail |
| 40 to 50% | 221 | 43.5% | 38.9% | -4.5 | fail |
| 50 to 60% | 113 | 55.6% | 54.9% | -0.7 | too few |
| 60 to 70% | 403 | 66.1% | 69.0% | +2.9 | pass |
| 70 to 80% | 695 | 75.1% | 74.1% | -1.0 | pass |
| 80 to 90% | 174 | 83.1% | 85.6% | +2.5 | too few |

### Total: market check only

Over at the closing total and -1, +1. 3993 test legs. Calibration gate passed (worst gated gap 2.2 points). Brier 0.2513 vs market 0.2479 on 1325 main-line legs, gate failed.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 10 to 20% | 2 | 14.9% | 50.0% | +35.1 | too few |
| 20 to 30% | 748 | 26.3% | 27.7% | +1.3 | pass |
| 30 to 40% | 79 | 30.7% | 30.4% | -0.3 | too few |
| 40 to 50% | 1250 | 44.3% | 46.6% | +2.2 | pass |
| 50 to 60% | 1339 | 55.4% | 57.1% | +1.7 | pass |
| 70 to 80% | 575 | 73.8% | 74.6% | +0.8 | pass |

### Whole parlays

4630 random parlays (2 to 4 legs, one per game, same night, random leg types). Brier 0.1197. Informational: shows that multiplying calibrated legs from different games gives calibrated parlays.

| Chance bucket | Legs | Predicted | Real | Gap (points) | Gate |
|---|---|---|---|---|---|
| 0 to 10% | 1817 | 5.8% | 5.4% | -0.4 | pass |
| 10 to 20% | 1436 | 14.3% | 15.4% | +1.0 | pass |
| 20 to 30% | 917 | 24.7% | 25.2% | +0.5 | pass |
| 30 to 40% | 316 | 34.2% | 31.0% | -3.2 | fail |
| 40 to 50% | 113 | 43.8% | 44.2% | +0.5 | too few |
| 50 to 60% | 26 | 54.7% | 57.7% | +3.0 | too few |
| 60 to 70% | 5 | 63.6% | 60.0% | -3.6 | too few |

## Limits

- Same-game combinations use past games with a similar spread (or win chance) and total; when fewer than 150 such games exist the estimate is marked thin data.
- Same-game legs that include a player prop are never measured, so those tickets show "correlation not measured" and cannot say BET.
- The history comes from free public pages (Action Network scoreboard archive, ESPN core odds, nflverse). A few days could not be loaded and are left out.
- The live card fits the same models on every season, including the test season, so it uses the most data. The gates above judge only the out-of-sample run.
- One season of NFL games is small: about 285 games, so most 10-point buckets have fewer than 200 legs. NFL stays a market check only until more seasons are tested.
- College game lines are not part of this phase.
