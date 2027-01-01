# Ready-made bot library

These eleven XML strategies are bundled for the Trading Bots tab. They use the existing Deriv Blockly engine and import via the repository's standard `load` function. Clicking a bot only imports it; it does **not** start trading.

| File | Entry conditions |
| --- | --- |
| rsi-direction.xml | RSI(14) >= 70 → Fall; <= 30 → Rise |
| moving-average.xml | SMA(10) > SMA(21) → Rise; lower → Fall |
| bollinger-bands.xml | Close above upper BB → Fall; below lower BB → Rise |
| macd-momentum.xml | MACD histogram > 0 → Rise; below 0 → Fall |
| digit-differs.xml | Digit Differs versus predicted digit 5 |
| digit-over-under.xml | Last digit >= 5 → Under 5; otherwise Over 5 |

Defaults for the six original example strategies: Volatility 100, 0.35 USD stake per trade, 5 ticks (1 tick on digit contracts), maximum 20 completed trades, stop scheduling subsequent trades at session P/L <= -3 USD or >= +5 USD. These are after-settlement rules: losses can exceed the threshold before another trade is prevented. Actual minimum stake/duration/available contract types depend on the market and user's account. All six have fixed stakes and no martingale.

These strategies demonstrate automation; they do **not** provide a verified statistical trading advantage or guaranteed profitability. Check import compatibility, contract availability and run/stop behavior on a Deriv demo account before enabling real trading. The Digit Over/Under last-digit selection is an example of conditional automation, not a predictive signal.

The six original XML templates are generated in this repo from built-in Blockly primitives. The following two owner-supplied XML files are preserved byte-for-byte, and have different defaults and risk rules from the original examples:

| File | Display name | Original contract configuration |
| --- | --- | --- |
| master-even-and-odd.xml | Master Even and Odd | Legacy Even/Odd XML, Volatility 50, DIGITEVEN purchase block, variable stake |
| nexah-matches-pro.xml | Nexah Matches pro | Rise/Fall, Volatility 10 (1s), CALL purchase block, 0.35 fixed stake, repeat until stopped |

Master uses the existing legacy XML conversion path. Verify both imports in Bot Builder on a demo account before use. The Nexah filename is not a description of its actual contract type.

## Additional Digits bots

- Market Smasher buys one-tick Even on R_100 at stake 5 until stopped.
- EXPERTS E&O Bot buys one-tick Odd on 1HZ75V. It starts at 5 and increases the stake by 1.1× on a loss. The session checks are +5 and −30.
- King Version 1 uses one-tick Even after an odd digit and Over 2 in recovery on R_100. It starts at 1 with 1.2× recovery for up to six steps, with session checks at +20 and −20. The legacy XML is adapted to current Blockly. The dedicated Even entry keeps the Over/Under dropdown from replacing it and ignores the recovery prediction on that leg.

The session checks run after settlement. Importing a template never starts a purchase.
