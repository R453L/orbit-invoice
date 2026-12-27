// The three real testnet proof invoices, mirrored from demo/seed-invoices.json
// for the Cloudflare Worker bundle (src/worker.js), which cannot read files.
// A test asserts this mirror never drifts from the JSON the Node server seeds.
export default [
  {
    "schema": "orbit-invoice/1",
    "id": "KHo93njuNnGa",
    "network": "testnet",
    "asset": {
      "code": "XLM",
      "issuer": null
    },
    "destination": "GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR",
    "payeeName": "Orbit Studio (demo)",
    "description": "Logo and brand sheet, December",
    "amount": "12.5",
    "amountStroops": "125000000",
    "memo": "OI1-KHo93njuNnGa",
    "status": "paid",
    "createdAt": "2026-12-20T10:15:07.747Z",
    "dueAt": null,
    "payment": {
      "transactionHash": "feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3",
      "ledger": 6347612,
      "closedAt": "2026-12-20T10:15:16Z",
      "from": "GCM4KCETD7QSZKR4P4AYE37D4GZKEETSTCJZQVUKBPR6G3D7DECRGGF5",
      "amountPaid": "12.5",
      "overpaidBy": "0",
      "explorerUrl": "https://stellar.expert/explorer/testnet/tx/feaa5b1198903a3f3597e189b885501e19a03291c49503257754e4a91fb371b3",
      "verifiedFrom": "Horizon testnet"
    }
  },
  {
    "schema": "orbit-invoice/1",
    "id": "HVP-apUNtcnh",
    "network": "testnet",
    "asset": {
      "code": "XLM",
      "issuer": null
    },
    "destination": "GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR",
    "payeeName": "Orbit Studio (demo)",
    "description": "Landing page build, paid one stroop short on purpose",
    "amount": "20",
    "amountStroops": "200000000",
    "memo": "OI1-HVP-apUNtcnh",
    "status": "open",
    "createdAt": "2026-12-20T10:15:18.832Z",
    "dueAt": null,
    "payment": null
  },
  {
    "schema": "orbit-invoice/1",
    "id": "na5d4lY7XOFP",
    "network": "testnet",
    "asset": {
      "code": "XLM",
      "issuer": null
    },
    "destination": "GBXUQHVZAZQL2WAIMMA6YYXHLYGKARAFUYK42G53WSDO5337SODZ2RIR",
    "payeeName": "Orbit Studio (demo)",
    "description": "Rush banner set, client added a bonus",
    "amount": "8",
    "amountStroops": "80000000",
    "memo": "OI1-na5d4lY7XOFP",
    "status": "paid",
    "createdAt": "2026-12-20T10:15:28.209Z",
    "dueAt": null,
    "payment": {
      "transactionHash": "d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb",
      "ledger": 6347616,
      "closedAt": "2026-12-20T10:15:36Z",
      "from": "GCM4KCETD7QSZKR4P4AYE37D4GZKEETSTCJZQVUKBPR6G3D7DECRGGF5",
      "amountPaid": "9.25",
      "overpaidBy": "1.25",
      "explorerUrl": "https://stellar.expert/explorer/testnet/tx/d1e3ceb547878ac9f4c61c397899ea3368dd60092142e8118536ffae9be992cb",
      "verifiedFrom": "Horizon testnet"
    }
  }
];
