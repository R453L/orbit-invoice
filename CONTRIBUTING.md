# Contributing

Zero dependencies is a feature, not an accident: a judge, a freelancer or
an agent should be able to clone this and run it with Node 20 or newer and
no install step. Please keep it that way.

```
npm test          # offline, recorded Horizon fixtures, no network
npm run scan      # secret scan publish gate
npm start         # http://localhost:3000, seeded proof cases
```

Rules that keep the project honest:

- Money is never a float. Amounts travel as decimal strings and become
  BigInt stroops at the door.
- A refusal always names every reason, with a stable code a program can
  act on. Never collapse a refusal into a bare "not paid".
- Testnet only. No custody, no secret seeds, no mainnet mode in a pull
  request without a design discussion first.
- Claims in the README must run from a clone. If a path is unit tested but
  not ledger proven, the README says so in those words.
