# Demo: Listening Underwater for Crime

**To run:** double-click `index.html`. No installation and no internet needed. Keep all the files in the same folder.

## 3-minute presentation script

1. **Problem (20 s).** Vessels that switch AIS off are invisible to AIS-based tools. We listen for them underwater.
2. **Dark trawler at night.** Press *Listen*. Walk through steps S1 to S7: detected, classified as a trawler, not an approved signature, located, no AIS, priority **P1**.
3. **Human gate.** Show that *Dispatch patrol* is locked. Tick the review box, write a reason, dispatch.
4. **False alarm and appeal.** Click *No violation found*, file an appeal, then open *Audit & appeals*, rule on it and click *Check integrity*.
5. **Fairness cases.** Run *Licensed boat without AIS* (P2, not P1), *Small unlicensed craft* (advisory only) and *Unfamiliar vessel* (stays UNKNOWN).
6. **Spoofing.** Run *False AIS identity*: it claims to be cargo but sounds like a trawler.
7. **Trade-off.** Open *Reliability report*. A smaller δ lets fewer strangers through but suspects more licensed fishers.

## What is real and what is simulated

| Computed live | Simulated or simplified |
|---|---|
| Energy detector, spectrograms, propeller pulse rate | The audio itself is synthetic (8 kHz, 3 s clips) |
| Open-set test with thresholds τ and δ | A nearest-prototype classifier stands in for the CNN |
| GCC-PHAT bearings and position from two nodes | No tracking over time |
| Priority rules of Table 4 | AIS messages, vessel registry and zone are fictional |
| Error rates on 210 test recordings | Those rates describe synthetic data only |
| Audit log with chained fingerprints | Held in memory, cleared on page reload; no retraining |

## Likely jury questions

- **"Is this a trained AI model?"** It learns from labelled synthetic examples and compares new sounds with them. It is not the CNN of the design, which needs real recordings (ShipsEar, DeepShip and local passes).
- **"Does it prove illegal fishing?"** No. It recognises vessel sounds, not fishing behaviour. A patrol must verify.
- **"How accurate would it be at sea?"** Unknown until a pilot with local recordings.

## Files

`index.html`, `style.css`, `app.js` (interface) · `engine.js` (signal processing and rules) · `scenarios.js` (sample inputs) · `test.js` (checks, run with `node test.js`)
