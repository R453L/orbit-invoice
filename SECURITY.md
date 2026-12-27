# Security

Orbit Invoice is testnet only, holds no keys and never asks for a secret
seed. A destination that starts with S is refused, and destinations pass
the full StrKey checksum before an invoice exists. Payments go wallet to
wallet; this server only reads Horizon and judges what it finds.

Known limits, stated plainly: there is no account system, so whoever holds
an invoice link can see that invoice. Storage is one JSON file. Do not run
this as a business backend as it stands.

Found something? Open a GitHub issue with "security" in the title, or
contact the maintainer through the repository. Please do not include any
real secret seed in a report; if one was ever pasted anywhere, treat that
account as compromised and move funds first.
